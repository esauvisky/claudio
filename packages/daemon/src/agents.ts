import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { AgentSummary, WorkflowSummary } from '@claudio/protocol';
import { lastPromptAt } from './transcript.js';
import { isValidAgentId, isValidRunId, readWorkflow } from './workflows.js';

type AgentMeta = { description: string; agentType: string; model?: string; toolUseId?: string; finished?: boolean };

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
    const running = liveSince !== null && lastModified >= liveSince && meta.finished !== true;
    if (!running && lastModified < since) continue;
    agents.push({ agentId, label: meta.description, agentType: meta.agentType, model: meta.model, running, lastModified, toolUseId: meta.toolUseId });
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
      lastModified,
      agents: run.agents
        .filter((agent) => agent.agentId !== undefined && agent.hasTranscript)
        .map((agent) => ({
          agentId: agent.agentId!,
          label: agent.label,
          model: agent.model,
          running: running && agent.state === 'running',
          lastModified: statSync(join(runs, runId, `agent-${agent.agentId}.jsonl`)).mtimeMs,
        })),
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
