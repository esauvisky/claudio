import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentSummary, DaemonMessage, SessionSummary } from '@claudio/protocol';
import { api } from '../api.js';
import { type ChatItem, type Task, answeringModel, toChatItem, toSegments, upsertItem } from '../chat.js';
import { BackIcon, ChevronIcon } from '../icons.js';
import { Link } from '../nav.js';
import { useNow } from '../time.js';
import { useHeldView } from '../scroll.js';
import { Connection } from '../ws.js';
import Conversation from './Conversation.js';
import ImageViewer, { type ViewedImage } from './ImageViewer.js';
import { modelName } from './SessionControls.js';
import { titleOf } from './Sessions.js';

const STICK_TO_BOTTOM_PX = 120;
const NO_TASKS = new Map<string, Task>();

type Props = {
  sessionId: string;
  agentId: string;
  // The workflow run of a workflow's agent; null for one the Agent tool started.
  runId: string | null;
  // The session that started the agent; undefined while the list has not loaded it.
  parent: SessionSummary | undefined;
};

// A subagent's rows are marked as a side thread of its session; here they are the conversation.
function agentItem(raw: unknown): ChatItem | null {
  return toChatItem({ ...(raw as object), isSidechain: false });
}

// What the list knows of the agent. The list carries the agents that run or ran in the session's last turn; an
// agent it does not carry has finished.
function findAgent(parent: SessionSummary | undefined, agentId: string, runId: string | null): AgentSummary | undefined {
  if (parent === undefined) return undefined;
  if (runId === null) return parent.agents === undefined ? undefined : parent.agents.find((agent) => agent.agentId === agentId);
  if (parent.workflows === undefined) return undefined;
  const run = parent.workflows.find((workflow) => workflow.runId === runId);
  return run === undefined ? undefined : run.agents.find((agent) => agent.agentId === agentId);
}

// One subagent's conversation, following it live while it runs.
export default function Agent({ sessionId, agentId, runId, parent }: Props) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const [image, setImage] = useState<ViewedImage | null>(null);
  // What a workflow's agent returned to its workflow; undefined for other agents and until it returns.
  const [result, setResult] = useState<unknown>(undefined);
  const now = useNow(30_000);
  const chat = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const heldView = useHeldView(chat);

  useEffect(() => {
    const historyUrl =
      runId === null
        ? `/api/sessions/${sessionId}/agents/${agentId}`
        : `/api/sessions/${sessionId}/workflows/${runId}/agents/${agentId}`;
    const live = new Connection({
      // Watched before the history is read, so no row falls between the two; the overlap is folded by id.
      onOpen: () => {
        live.send({ type: 'watchAgent', sessionId, agentId, runId });
        api<{ messages: unknown[]; result?: unknown }>(historyUrl).then(
          (history) => {
            setResult(history.result);
            const stored = history.messages.map(agentItem).filter((item) => item !== null);
            setItems((current) => current.reduce(upsertItem, stored));
            setLoaded(true);
          },
          (caught: unknown) => {
            setError(`The agent's conversation could not be loaded. ${String(caught)}`);
            setLoaded(true);
          },
        );
      },
      onMessage: (message: DaemonMessage) => {
        if (message.type === 'error') {
          setError(message.message);
          return;
        }
        if (message.type !== 'event') return;
        const item = agentItem(message.message);
        if (item !== null) setItems((current) => upsertItem(current, item));
      },
      onConnection: setConnected,
    });
    return () => {
      if (live.isOpen()) live.send({ type: 'unwatchAgent', sessionId, agentId, runId });
      live.close();
    };
  }, [sessionId, agentId, runId]);

  const folder = parent === undefined ? null : parent.cwd;
  const segments = useMemo(() => toSegments(items, folder), [items, folder]);

  const agent = findAgent(parent, agentId, runId);
  const running = agent !== undefined && agent.running;

  useLayoutEffect(() => {
    if (stickToBottom.current) chat.current!.scrollTop = chat.current!.scrollHeight;
    else heldView.hold();
    heldView.note();
  }, [segments, running]);

  const workflow = runId === null || parent === undefined || parent.workflows === undefined ? undefined : parent.workflows.find((run) => run.runId === runId);

  const title = agent !== undefined ? agent.label : agentId;
  const replied = answeringModel(items);
  const model = replied === undefined ? (agent === undefined ? undefined : agent.model) : replied;
  return (
    <main className="session agent-view">
      <header className="session-head">
        <Link to={`/s/${sessionId}`} className="back" aria-label="Back to the session">
          <BackIcon />
        </Link>
        <div className="session-heading">
          <h1 className="session-title">{title}</h1>
          <p className="session-meta">
            <span className="session-state" data-state={running ? 'running' : 'idle'}>
              {running ? 'working' : 'finished'}
            </span>
            {agent !== undefined && agent.agentType !== undefined && <span className="session-folder">{agent.agentType}</span>}
            {model !== undefined && (
              <span className="session-branch" title={model}>
                {modelName([], model)}
              </span>
            )}
          </p>
          <p className="session-clones">
            {runId === null ? 'Subagent of ' : `Agent of workflow ${workflow !== undefined && workflow.name !== undefined ? workflow.name : runId} in `}
            {parent === undefined ? 'its session' : <Link to={`/s/${sessionId}`}>{titleOf(parent)}</Link>}
          </p>
        </div>
      </header>

      <div className="chat-wrap">
        <div
          className="chat"
          ref={chat}
          onScroll={() => {
            const element = chat.current!;
            stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_PX;
            heldView.note();
          }}
        >
          <div className="column">
            {!connected && (
              <p className="notice" role="status">
                Reconnecting to the computer…
              </p>
            )}
            {error.length > 0 && (
              <div className="notice error" role="alert">
                <span>{error}</span>
                <button className="button" onClick={() => setError('')}>
                  Dismiss
                </button>
              </div>
            )}
            <Conversation
              sessionId={sessionId}
              folding={null}
              folder={folder}
              segments={segments}
              tasks={NO_TASKS}
              taskControls={null}
              pending={running ? 'running' : null}
              loaded={loaded}
              now={now}
              turnStartedAt={undefined}
              onEditPrompt={null}
              onEditReply={null}
              agentPath={() => null}
              onOpenImage={(src, name) => setImage({ src, name })}
              onError={setError}
            />
            {result !== undefined && (
              <details className="wf-extra" open>
                <summary>
                  <span>Returned to the workflow</span>
                  <ChevronIcon className="tool-chevron" />
                </summary>
                <pre>{typeof result === 'string' ? result : JSON.stringify(result, null, 2)}</pre>
              </details>
            )}
            {running && (
              <p className="working" role="status">
                <span className="working-pulse">The agent is working</span>
              </p>
            )}
          </div>
        </div>
      </div>

      <ImageViewer image={image} onClose={() => setImage(null)} />
    </main>
  );
}
