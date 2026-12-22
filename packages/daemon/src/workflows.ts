import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const RUN_ID_RE = /^wf_[A-Za-z0-9-]+$/;
const AGENT_ID_RE = /^[A-Za-z0-9_-]+$/;

export type WorkflowPhaseRecord = {
  index: number;
  title: string;
  detail?: string;
};

export type WorkflowAgentRecord = {
  index: number;
  label: string;
  phaseIndex?: number;
  phaseTitle?: string;
  agentId?: string;
  model?: string;
  state: 'queued' | 'running' | 'done' | 'failed';
  startedAt?: number;
  durationMs?: number;
  tokens?: number;
  toolCalls?: number;
  lastToolName?: string;
  lastToolSummary?: string;
  promptPreview?: string;
  resultPreview?: string;
  error?: string;
  hasTranscript: boolean;
};

export type WorkflowRunRecord = {
  runId: string;
  workflowName: string | null;
  summary: string | null;
  status: string;
  durationMs: number | null;
  startTime: number | null;
  totalTokens: number | null;
  totalToolCalls: number | null;
  phases: WorkflowPhaseRecord[];
  agents: WorkflowAgentRecord[];
  result?: unknown;
  script?: string;
};

export type WorkflowAgentTranscript = {
  agentId: string;
  meta: Record<string, unknown> | null;
  result: unknown;
  messages: unknown[];
};

export function isValidRunId(runId: string): boolean {
  return RUN_ID_RE.test(runId);
}

export function isValidAgentId(agentId: string): boolean {
  return AGENT_ID_RE.test(agentId);
}

function normalizeAgentState(raw: string | undefined, startedAt: number | undefined): 'queued' | 'running' | 'done' | 'failed' {
  if (raw === 'error' || raw === 'failed') return 'failed';
  if (raw === 'done' || raw === 'completed') return 'done';
  if (startedAt !== undefined || raw === 'running' || raw === 'progress') return 'running';
  return 'queued';
}

function readJournal(dir: string): Array<Record<string, unknown>> {
  const path = join(dir, 'journal.jsonl');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function readAgentMeta(dir: string, agentId: string): Record<string, unknown> | null {
  const path = join(dir, `agent-${agentId}.meta.json`);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
}

function previewResult(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') return value.slice(0, 240);
  const text = JSON.stringify(value);
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
}

export function readWorkflow(sessionDir: string, runId: string): WorkflowRunRecord | null {
  if (!isValidRunId(runId)) throw new Error(`invalid workflow run id: ${runId}`);
  const summaryPath = join(sessionDir, 'workflows', `${runId}.json`);
  const subagentDir = join(sessionDir, 'subagents', 'workflows', runId);
  const hasTranscript = (agentId: string | undefined): boolean =>
    agentId !== undefined && isValidAgentId(agentId) && existsSync(join(subagentDir, `agent-${agentId}.jsonl`));

  if (existsSync(summaryPath)) {
    const raw = JSON.parse(readFileSync(summaryPath, 'utf8')) as Record<string, unknown>;
    const progress = Array.isArray(raw.workflowProgress) ? (raw.workflowProgress as Array<Record<string, unknown>>) : [];
    const phases: WorkflowPhaseRecord[] = [];
    const agents: WorkflowAgentRecord[] = [];

    for (const row of progress) {
      if (row.type === 'workflow_phase') {
        phases.push({
          index: typeof row.index === 'number' ? row.index : phases.length + 1,
          title: String(row.title),
          detail: typeof row.detail === 'string' ? row.detail : undefined,
        });
      } else if (row.type === 'workflow_agent') {
        const agentId = typeof row.agentId === 'string' ? row.agentId : undefined;
        const startedAt = typeof row.startedAt === 'number' ? row.startedAt : undefined;
        agents.push({
          index: typeof row.index === 'number' ? row.index : agents.length + 1,
          label: typeof row.label === 'string' ? row.label : `agent-${agents.length + 1}`,
          phaseIndex: typeof row.phaseIndex === 'number' ? row.phaseIndex : undefined,
          phaseTitle: typeof row.phaseTitle === 'string' ? row.phaseTitle : undefined,
          agentId,
          model: typeof row.model === 'string' ? row.model : undefined,
          state: normalizeAgentState(typeof row.state === 'string' ? row.state : undefined, startedAt),
          startedAt,
          durationMs: typeof row.durationMs === 'number' ? row.durationMs : undefined,
          tokens: typeof row.tokens === 'number' ? row.tokens : undefined,
          toolCalls: typeof row.toolCalls === 'number' ? row.toolCalls : undefined,
          lastToolName: typeof row.lastToolName === 'string' ? row.lastToolName : undefined,
          lastToolSummary: typeof row.lastToolSummary === 'string' ? row.lastToolSummary : undefined,
          promptPreview: typeof row.promptPreview === 'string' ? row.promptPreview : undefined,
          resultPreview: typeof row.resultPreview === 'string' ? row.resultPreview : undefined,
          error: typeof row.error === 'string' ? row.error : undefined,
          hasTranscript: hasTranscript(agentId),
        });
      }
    }

    if (phases.length === 0 && Array.isArray(raw.phases)) {
      (raw.phases as Array<Record<string, unknown>>).forEach((p, idx) => {
        phases.push({
          index: idx + 1,
          title: String(p.title),
          detail: typeof p.detail === 'string' ? p.detail : undefined,
        });
      });
    }

    return {
      runId,
      workflowName: typeof raw.workflowName === 'string' ? raw.workflowName : null,
      summary: typeof raw.summary === 'string' ? raw.summary : null,
      status: typeof raw.status === 'string' ? raw.status : 'completed',
      durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : null,
      startTime: typeof raw.startTime === 'number' ? raw.startTime : null,
      totalTokens: typeof raw.totalTokens === 'number' ? raw.totalTokens : null,
      totalToolCalls: typeof raw.totalToolCalls === 'number' ? raw.totalToolCalls : null,
      phases,
      agents,
      result: raw.result,
      script: typeof raw.script === 'string' ? raw.script : undefined,
    };
  }

  if (!existsSync(subagentDir)) return null;

  // Live workflow before its final summary JSON is written: synthesize from journal.jsonl and agent meta files.
  const journal = readJournal(subagentDir);
  const phaseTitles: string[] = [];
  const byAgent = new Map<string, WorkflowAgentRecord>();
  let nextIndex = 1;

  for (const entry of journal) {
    const agentId = typeof entry.agentId === 'string' ? entry.agentId : undefined;
    if (entry.type === 'started' && agentId !== undefined) {
      const phaseTitle = typeof entry.phase === 'string' ? entry.phase : undefined;
      if (phaseTitle !== undefined && !phaseTitles.includes(phaseTitle)) phaseTitles.push(phaseTitle);
      const meta = readAgentMeta(subagentDir, agentId);
      byAgent.set(agentId, {
        index: nextIndex++,
        label: typeof entry.label === 'string' ? entry.label : agentId,
        phaseIndex: phaseTitle !== undefined ? phaseTitles.indexOf(phaseTitle) + 1 : undefined,
        phaseTitle,
        agentId,
        model: meta !== null && typeof meta.model === 'string' ? meta.model : undefined,
        state: 'running',
        hasTranscript: hasTranscript(agentId),
      });
    } else if (entry.type === 'result' && agentId !== undefined) {
      const existing = byAgent.get(agentId);
      const toolsUsed = Array.isArray(entry.toolsUsed) ? (entry.toolsUsed as string[]) : [];
      const errText = typeof entry.error === 'string' ? entry.error : undefined;
      if (existing !== undefined) {
        existing.state = errText !== undefined ? 'failed' : 'done';
        existing.resultPreview = previewResult(entry.result);
        existing.error = errText;
        if (toolsUsed.length > 0) existing.lastToolName = toolsUsed.at(-1);
        existing.hasTranscript = hasTranscript(agentId);
      }
    }
  }

  // Include any agent-*.jsonl files that exist on disk even if journal.jsonl missed them.
  for (const name of readdirSync(subagentDir)) {
    const match = /^agent-([A-Za-z0-9_-]+)\.jsonl$/.exec(name);
    if (match === null) continue;
    const agentId = match[1]!;
    if (byAgent.has(agentId)) continue;
    const meta = readAgentMeta(subagentDir, agentId);
    const phaseTitle = meta !== null && typeof meta.workflowPhase === 'string' ? meta.workflowPhase : undefined;
    if (phaseTitle !== undefined && !phaseTitles.includes(phaseTitle)) phaseTitles.push(phaseTitle);
    byAgent.set(agentId, {
      index: nextIndex++,
      label: meta !== null && typeof meta.description === 'string' ? meta.description : agentId,
      phaseIndex: phaseTitle !== undefined ? phaseTitles.indexOf(phaseTitle) + 1 : undefined,
      phaseTitle,
      agentId,
      model: meta !== null && typeof meta.model === 'string' ? meta.model : undefined,
      state: 'running',
      hasTranscript: true,
    });
  }

  return {
    runId,
    workflowName: null,
    summary: null,
    status: 'running',
    durationMs: null,
    startTime: null,
    totalTokens: null,
    totalToolCalls: null,
    phases: phaseTitles.map((title, idx) => ({ index: idx + 1, title })),
    agents: [...byAgent.values()],
  };
}

// The messages of a subagent's transcript. Every row is marked isSidechain because it belongs to a subagent;
// in that agent's own transcript its rows are the primary thread, so the mark goes.
export function readAgentMessages(path: string): unknown[] {
  const messages: unknown[] = [];
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (line.length === 0) continue;
    const row = JSON.parse(line) as Record<string, unknown>;
    if (row.type !== 'user' && row.type !== 'assistant') continue;
    if (row.isMeta === true || row.isSynthetic === true) continue;
    const { isSidechain: _ignored, ...clean } = row;
    messages.push(clean);
  }
  return messages;
}

export function readWorkflowAgent(sessionDir: string, runId: string, agentId: string): WorkflowAgentTranscript | null {
  if (!isValidRunId(runId)) throw new Error(`invalid workflow run id: ${runId}`);
  if (!isValidAgentId(agentId)) throw new Error(`invalid workflow agent id: ${agentId}`);
  const subagentDir = join(sessionDir, 'subagents', 'workflows', runId);
  const transcriptPath = join(subagentDir, `agent-${agentId}.jsonl`);
  if (!existsSync(transcriptPath)) return null;

  const messages = readAgentMessages(transcriptPath);
  const journal = readJournal(subagentDir);
  const resultEntry = journal.findLast((entry) => entry.type === 'result' && entry.agentId === agentId);
  return {
    agentId,
    meta: readAgentMeta(subagentDir, agentId),
    result: resultEntry !== undefined ? resultEntry.result : undefined,
    messages,
  };
}