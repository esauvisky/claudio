import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import {
  type Step,
  type Task,
  type WorkflowAgentProgress,
  type WorkflowPhase,
  type WorkflowRunData,
  extractWorkflowMeta,
  extractWorkflowRunId,
  toChatItem,
  toSegments,
} from '../chat.js';
import { ChevronIcon, RefreshIcon } from '../icons.js';
import { fullTime, shortDuration, stamp } from '../time.js';
import Conversation, { type OpenImage } from './Conversation.js';
import Sheet from './Sheet.js';

type AgentTranscriptResponse = {
  agentId: string;
  meta: Record<string, unknown> | null;
  result: unknown;
  messages: unknown[];
};

type Props = {
  sessionId: string;
  folder: string | null;
  step: Step;
  task: Task | undefined;
  now: number;
  onOpenImage: OpenImage;
};

function countAgents(agents: WorkflowAgentProgress[]): { total: number; done: number; running: number; failed: number; queued: number } {
  let done = 0;
  let running = 0;
  let failed = 0;
  let queued = 0;
  for (const agent of agents) {
    if (agent.state === 'done') done += 1;
    else if (agent.state === 'running') running += 1;
    else if (agent.state === 'failed') failed += 1;
    else queued += 1;
  }
  return { total: agents.length, done, running, failed, queued };
}

function statusLabel(status: string): string {
  if (status === 'completed' || status === 'done') return 'completed';
  if (status === 'error' || status === 'failed') return 'failed';
  if (status === 'stopped' || status === 'killed') return 'stopped';
  return 'running';
}

function mergeAgents(stored: WorkflowAgentProgress[] | undefined, live: WorkflowAgentProgress[] | undefined): WorkflowAgentProgress[] {
  if (stored === undefined || stored.length === 0) return live ?? [];
  if (live === undefined || live.length === 0) return stored;
  const merged = new Map<number, WorkflowAgentProgress>();
  for (const agent of stored) merged.set(agent.index, agent);
  for (const agent of live) {
    const prev = merged.get(agent.index);
    merged.set(agent.index, prev === undefined ? agent : { ...prev, ...agent, hasTranscript: agent.hasTranscript || prev.hasTranscript });
  }
  return [...merged.values()].sort((a, b) => a.index - b.index);
}

// A Workflow tool call rendered as a phase-grouped card showing every individual agent.
// Clicking any agent opens its full individual transcript in a sheet.
export default function WorkflowCard({ sessionId, folder, step, task, now, onOpenImage }: Props) {
  const runId = step.result === null ? null : extractWorkflowRunId(step.result.text);
  const scriptMeta = useMemo(() => extractWorkflowMeta(step.args), [step.args]);

  const [runData, setRunData] = useState<WorkflowRunData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [selectedAgent, setSelectedAgent] = useState<WorkflowAgentProgress | null>(null);
  const [agentTranscript, setAgentTranscript] = useState<AgentTranscriptResponse | null>(null);
  const [agentLoading, setAgentLoading] = useState(false);
  const [agentError, setAgentError] = useState<string | null>(null);

  const fetchWorkflow = useCallback(() => {
    if (runId === null) return;
    setLoading(true);
    setLoadError(null);
    api<WorkflowRunData>(`/api/sessions/${encodeURIComponent(sessionId)}/workflows/${encodeURIComponent(runId)}`).then(
      (data) => {
        setRunData(data);
        setLoading(false);
      },
      (err: unknown) => {
        setLoadError(String(err));
        setLoading(false);
      },
    );
  }, [sessionId, runId]);

  useEffect(() => {
    fetchWorkflow();
  }, [fetchWorkflow, task?.status]);

  const fetchAgent = useCallback(
    (agent: WorkflowAgentProgress) => {
      if (runId === null || agent.agentId === undefined) return;
      setAgentLoading(true);
      setAgentError(null);
      api<AgentTranscriptResponse>(
        `/api/sessions/${encodeURIComponent(sessionId)}/workflows/${encodeURIComponent(runId)}/agents/${encodeURIComponent(agent.agentId)}`,
      ).then(
        (data) => {
          setAgentTranscript(data);
          setAgentLoading(false);
        },
        (err: unknown) => {
          setAgentError(String(err));
          setAgentLoading(false);
        },
      );
    },
    [sessionId, runId],
  );

  const openAgent = (agent: WorkflowAgentProgress): void => {
    setSelectedAgent(agent);
    setAgentTranscript(null);
    setAgentError(null);
    if (agent.agentId !== undefined) fetchAgent(agent);
  };

  const title = task?.workflowName ?? runData?.workflowName ?? scriptMeta.name ?? 'Workflow';
  const summary = runData?.summary ?? scriptMeta.description ?? (task !== undefined && task.description.length > 0 ? task.description : null);
  const rawStatus =
    task !== undefined && task.status !== 'completed'
      ? task.status
      : (runData?.status ?? (task !== undefined ? task.status : step.result?.isError ? 'failed' : 'running'));
  const status = statusLabel(rawStatus);
  const agents = mergeAgents(runData?.agents, task?.workflowAgents);
  const phases: WorkflowPhase[] =
    task?.workflowPhases !== undefined && task.workflowPhases.length > 0 ? task.workflowPhases : (runData?.phases ?? []);
  const counts = countAgents(agents);
  const durationMs = runData?.durationMs ?? (task !== undefined && task.durationMs > 0 ? task.durationMs : null);
  const totalTools = runData?.totalToolCalls ?? (task !== undefined && task.toolUses > 0 ? task.toolUses : null);

  // Group agents by phase while keeping unphased agents cleanly listed.
  const groups = useMemo(() => {
    if (phases.length === 0) return [{ title: null as string | null, detail: undefined as string | undefined, agents }];
    const byPhase = new Map<string, { title: string | null; detail?: string; agents: WorkflowAgentProgress[] }>();
    for (const phase of phases) {
      byPhase.set(phase.title, { title: phase.title, detail: phase.detail, agents: [] });
    }
    const unphased: WorkflowAgentProgress[] = [];
    for (const agent of agents) {
      const key = agent.phaseTitle;
      if (key !== undefined) {
        let bucket = byPhase.get(key);
        if (bucket === undefined) {
          bucket = { title: key, agents: [] };
          byPhase.set(key, bucket);
        }
        bucket.agents.push(agent);
      } else {
        unphased.push(agent);
      }
    }
    const result = [...byPhase.values()].filter((g) => g.agents.length > 0 || status === 'running');
    if (unphased.length > 0) result.push({ title: null, agents: unphased });
    return result;
  }, [phases, agents, status]);

  const agentSegments = useMemo(() => {
    if (agentTranscript === null) return [];
    const items = agentTranscript.messages.map((m) => toChatItem(m)).filter((item) => item !== null);
    return toSegments(items, folder);
  }, [agentTranscript, folder]);

  const emptyTasks = useMemo(() => new Map<string, Task>(), []);

  const donePct = counts.total > 0 ? (counts.done / counts.total) * 100 : 0;
  const runPct = counts.total > 0 ? (counts.running / counts.total) * 100 : 0;
  const failPct = counts.total > 0 ? (counts.failed / counts.total) * 100 : 0;

  return (
    <div className="wf-card" data-status={status} data-step={step.key}>
      <div className="wf-head">
        <div className="wf-head-main">
          <div className="wf-title-row">
            <span className="wf-name">{title}</span>
            <span className={`wf-status wf-status-${status}`}>{status}</span>
            {runId !== null && <span className="wf-id">{runId}</span>}
          </div>
          {summary !== null && <p className="wf-summary">{summary}</p>}
        </div>
        <div className="wf-head-meta">
          <span className="wf-stats">
            {counts.total > 0 && `${counts.done}/${counts.total} agents`}
            {counts.running > 0 && ` · ${counts.running} running`}
            {counts.failed > 0 && ` · ${counts.failed} failed`}
            {totalTools !== null && ` · ${totalTools} ${totalTools === 1 ? 'tool' : 'tools'}`}
            {durationMs !== null && ` · ${shortDuration(durationMs)}`}
          </span>
          {runId !== null && (
            <button
              type="button"
              className="icon-button wf-refresh"
              onClick={fetchWorkflow}
              disabled={loading}
              aria-label="Refresh workflow"
              title="Refresh workflow"
            >
              <RefreshIcon />
            </button>
          )}
        </div>
      </div>

      {counts.total > 0 && (
        <div className="wf-bar" aria-hidden="true">
          {donePct > 0 && <span className="wf-bar-done" style={{ width: `${donePct}%` }} />}
          {runPct > 0 && <span className="wf-bar-running" style={{ width: `${runPct}%` }} />}
          {failPct > 0 && <span className="wf-bar-failed" style={{ width: `${failPct}%` }} />}
        </div>
      )}

      {loadError !== null && agents.length === 0 && (
        <p className="wf-note">{loadError}</p>
      )}

      {groups.length > 0 && agents.length > 0 && (
        <div className="wf-phases">
          {groups.map((group, gi) => {
            const pCounts = countAgents(group.agents);
            return (
              <div className="wf-phase" key={group.title ?? `phase-${gi}`}>
                {group.title !== null && (
                  <div className="wf-phase-head">
                    <span className="wf-phase-title">{group.title}</span>
                    {group.detail !== undefined && <span className="wf-phase-detail">{group.detail}</span>}
                    <span className="wf-phase-count">
                      {pCounts.done}/{pCounts.total}
                    </span>
                  </div>
                )}
                <div className="wf-agents">
                  {group.agents.map((agent) => {
                    const preview =
                      agent.error ??
                      (agent.state === 'running' && agent.lastToolName !== undefined
                        ? agent.lastToolSummary !== undefined
                          ? `${agent.lastToolName}: ${agent.lastToolSummary}`
                          : agent.lastToolName
                        : agent.resultPreview ?? agent.promptPreview);
                    const elapsed =
                      agent.durationMs !== undefined
                        ? shortDuration(agent.durationMs)
                        : agent.state === 'running' && agent.startedAt !== undefined
                          ? shortDuration(Math.max(0, now - agent.startedAt))
                          : null;
                    const clickable = agent.agentId !== undefined && runId !== null;
                    return (
                      <button
                        type="button"
                        className="wf-agent"
                        key={agent.index}
                        data-state={agent.state}
                        disabled={!clickable}
                        onClick={() => openAgent(agent)}
                      >
                        <span className={`wf-dot wf-dot-${agent.state}`} aria-hidden="true" />
                        <span className="wf-agent-main">
                          <span className="wf-agent-top">
                            <span className="wf-agent-label">{agent.label}</span>
                            {agent.model !== undefined && <span className="wf-agent-model">{agent.model}</span>}
                          </span>
                          {preview !== undefined && preview.length > 0 && (
                            <span className="wf-agent-preview">{preview}</span>
                          )}
                        </span>
                        <span className="wf-agent-meta">
                          {agent.toolCalls !== undefined && agent.toolCalls > 0 && (
                            <span>
                              {agent.toolCalls} {agent.toolCalls === 1 ? 'tool' : 'tools'}
                            </span>
                          )}
                          {elapsed !== null && <span>{elapsed}</span>}
                        </span>
                        {clickable && <ChevronIcon className="tool-chevron" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {(runData?.result !== undefined || runData?.script !== undefined) && (
        <div className="wf-extras">
          {runData?.result !== undefined && (
            <details className="wf-extra">
              <summary>
                <span>Workflow result</span>
                <ChevronIcon className="tool-chevron" />
              </summary>
              <pre>{typeof runData.result === 'string' ? runData.result : JSON.stringify(runData.result, null, 2)}</pre>
            </details>
          )}
          {runData?.script !== undefined && (
            <details className="wf-extra">
              <summary>
                <span>Script</span>
                <ChevronIcon className="tool-chevron" />
              </summary>
              <pre>{runData.script}</pre>
            </details>
          )}
        </div>
      )}

      <Sheet
        open={selectedAgent !== null}
        title={selectedAgent === null ? '' : selectedAgent.label}
        className="sheet wf-sheet"
        onClose={() => setSelectedAgent(null)}
      >
        {selectedAgent !== null && (
          <div className="wf-sheet-content">
            <div className="wf-sheet-meta">
              <span className={`wf-status wf-status-${selectedAgent.state}`}>{selectedAgent.state}</span>
              {selectedAgent.phaseTitle !== undefined && <span>{selectedAgent.phaseTitle}</span>}
              {selectedAgent.model !== undefined && <span>{selectedAgent.model}</span>}
              {selectedAgent.durationMs !== undefined && <span>{shortDuration(selectedAgent.durationMs)}</span>}
              {selectedAgent.startedAt !== undefined && (
                <time dateTime={new Date(selectedAgent.startedAt).toISOString()} title={fullTime(selectedAgent.startedAt)}>
                  {stamp(selectedAgent.startedAt, now)}
                </time>
              )}
              {selectedAgent.agentId !== undefined && (
                <button
                  type="button"
                  className="button wf-sheet-refresh"
                  onClick={() => fetchAgent(selectedAgent)}
                  disabled={agentLoading}
                >
                  Refresh
                </button>
              )}
            </div>

            {selectedAgent.error !== undefined && (
              <p className="notice error" role="alert">
                {selectedAgent.error}
              </p>
            )}

            {agentLoading && <p className="quiet">Loading agent transcript…</p>}
            {agentError !== null && (
              <p className="notice error" role="alert">
                {agentError}
              </p>
            )}

            {!agentLoading && agentTranscript !== null && (
              <div className="wf-sheet-thread">
                {agentSegments.length > 0 ? (
                  <Conversation
                    sessionId={sessionId}
                    folder={folder}
                    segments={agentSegments}
                    tasks={emptyTasks}
                    pending={selectedAgent.state === 'running' ? 'running' : null}
                    loaded={true}
                    now={now}
                    turnStartedAt={selectedAgent.startedAt}
                    promptLinks={new Map()}
                    onEditPrompt={null}
                    onEditReply={null}
                    onOpenImage={onOpenImage}
                  />
                ) : (
                  <p className="quiet">No transcript messages recorded yet.</p>
                )}
                {agentTranscript.result !== undefined && (
                  <details className="wf-extra" open>
                    <summary>
                      <span>Returned result</span>
                      <ChevronIcon className="tool-chevron" />
                    </summary>
                    <pre>
                      {typeof agentTranscript.result === 'string'
                        ? agentTranscript.result
                        : JSON.stringify(agentTranscript.result, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
            )}
          </div>
        )}
      </Sheet>
    </div>
  );
}