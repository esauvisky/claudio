import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentSummary, WorkflowSummary } from '@claudio/protocol';
import { lastPromptAt, type ContentBlock } from './transcript.js';
import { isValidAgentId, isValidRunId, readWorkflow } from './workflows.js';

type AgentMeta = {
  description: string;
  agentType: string;
  model?: string;
  toolUseId?: string;
  finished?: boolean;
  stoppedByUser?: boolean;
  sweptByStop?: boolean;
};

const INTERRUPTED_PREFIX = '[Request interrupted';

// Claude Code omits finished/stoppedByUser in .meta.json when a subagent is stopped via TaskStop,
// leaving a trailing `[Request interrupted...]` user row in its transcript instead.
function endedInterrupted(transcriptPath: string): boolean {
  // The meta file is written before the agent's first transcript row.
  if (!existsSync(transcriptPath)) return false;
  const size = statSync(transcriptPath).size;
  if (size === 0) return false;
  const fd = openSync(transcriptPath, 'r');
  try {
    for (let window = 4096; ; window *= 4) {
      const start = Math.max(0, size - window);
      const buffer = Buffer.alloc(size - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.toString('utf8').split('\n');
      // Drop any partial trailing line still being written.
      lines.pop();
      if (start > 0) lines.shift();
      const line = lines.findLast((candidate) => candidate.length > 0);
      if (line === undefined) {
        if (start === 0) return false;
        continue;
      }
      const row = JSON.parse(line) as { type: string; message?: { content: string | ContentBlock[] } };
      if (row.type !== 'user') return false;
      const content = row.message!.content;
      if (typeof content === 'string') return content.startsWith(INTERRUPTED_PREFIX);
      return content.some((block) => block.type === 'text' && block.text.startsWith(INTERRUPTED_PREFIX));
    }
  } finally {
    closeSync(fd);
  }
}

export type SessionAgents = { agents: AgentSummary[]; workflows: WorkflowSummary[] };

// A session's folder of subagent and workflow files sits next to its transcript.
export function sessionDir(transcriptPath: string): string {
  return transcriptPath.slice(0, -'.jsonl'.length);
}

// The transcript of a subagent: one the Agent tool started when runId is null, otherwise one agent of that workflow run.
export function agentTranscriptPath(transcriptPath: string, agentId: string, runId: string | null): string {
  if (!isValidAgentId(agentId)) throw new Error(`invalid agent id: ${agentId}`);
  if (runId === null) return join(sessionDir(transcriptPath), 'subagents', `agent-${agentId}.jsonl`);
  if (!isValidRunId(runId)) throw new Error(`invalid workflow run id: ${runId}`);
  return join(sessionDir(transcriptPath), 'subagents', 'workflows', runId, `agent-${agentId}.jsonl`);
}

// The subagents and workflow runs of a session that are running, or were touched since its last prompt.
// Subagents run inside their session's process, so only one written since the process that holds the session now
// started (`liveSince`, null when none does) can be running: one a crashed process left unfinished never will be.
export function readSessionAgents(transcriptPath: string, liveSince: number | null): SessionAgents {
  const subagents = join(sessionDir(transcriptPath), 'subagents');
  if (!existsSync(subagents)) return { agents: [], workflows: [] };
  // A session with subagents but no prompt of its own, such as an empty clone, has nothing from this turn.
  const since = lastPromptAt(transcriptPath) ?? Number.POSITIVE_INFINITY;

  const agents: AgentSummary[] = [];
  for (const name of readdirSync(subagents)) {
    const match = /^agent-([A-Za-z0-9_-]+)\.meta\.json$/.exec(name);
    if (match === null) continue;
    const agentId = match[1]!;
    const meta = JSON.parse(readFileSync(join(subagents, name), 'utf8')) as AgentMeta;
    const transcript = join(subagents, `agent-${agentId}.jsonl`);
    // The meta file is written before the agent's first row.
    const lastModified = existsSync(transcript) ? statSync(transcript).mtimeMs : statSync(join(subagents, name)).mtimeMs;
    const metaStopped = meta.finished === true || meta.stoppedByUser === true || meta.sweptByStop === true;
    const running = liveSince !== null && lastModified >= liveSince && !metaStopped && !endedInterrupted(transcript);
    if (!running && lastModified < since) continue;
    agents.push({
      agentId,
      label: meta.description,
      agentType: meta.agentType,
      model: meta.model,
      running,
      // Claude Code writes the meta file when it starts or resumes the agent, and not again until the agent ends.
      ...(running && { startedAt: statSync(join(subagents, name)).mtimeMs }),
      lastModified,
      toolUseId: meta.toolUseId,
    });
  }

  const workflows: WorkflowSummary[] = [];
  const runs = join(subagents, 'workflows');
  for (const runId of existsSync(runs) ? readdirSync(runs) : []) {
    const lastModified = statSync(join(runs, runId)).mtimeMs;
    const run = readWorkflow(sessionDir(transcriptPath), runId)!;
    const running = liveSince !== null && lastModified >= liveSince && run.status === 'running';
    if (!running && lastModified < since) continue;
    workflows.push({
      runId,
      ...(run.workflowName !== null && { name: run.workflowName }),
      running,
      ...(running && { startedAt: statSync(join(runs, runId)).birthtimeMs }),
      lastModified,
      agents: run.agents
        .filter((agent) => agent.agentId !== undefined && agent.hasTranscript)
        .map((agent) => {
          const file = statSync(join(runs, runId, `agent-${agent.agentId}.jsonl`));
          const agentRunning = running && agent.state === 'running';
          return {
            agentId: agent.agentId!,
            label: agent.label,
            model: agent.model,
            running: agentRunning,
            ...(agentRunning && { startedAt: file.birthtimeMs }),
            lastModified: file.mtimeMs,
          };
        }),
    });
  }

  const order = (a: { running: boolean; lastModified: number }, b: { running: boolean; lastModified: number }): number =>
    Number(b.running) - Number(a.running) || b.lastModified - a.lastModified;
  return { agents: agents.sort(order), workflows: workflows.sort(order) };
}

// Reading every session's subagents on each list load is slow, and a session no process holds cannot change
// them without changing its transcript, so its answer is kept until the transcript changes.
export class AgentsCache {
  private stored = new Map<string, { lastModified: number; liveSince: number | null; agents: SessionAgents }>();

  get(sessionId: string, transcriptPath: string, lastModified: number, liveSince: number | null): SessionAgents {
    const kept = this.stored.get(sessionId);
    if (liveSince === null && kept !== undefined && kept.liveSince === null && kept.lastModified === lastModified) return kept.agents;
    const agents = readSessionAgents(transcriptPath, liveSince);
    this.stored.set(sessionId, { lastModified, liveSince, agents });
    return agents;
  }
}
