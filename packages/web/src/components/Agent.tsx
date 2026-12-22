import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AgentSummary, DaemonMessage, SessionSummary } from '@claudio/protocol';
import { api } from '../api.js';
import { type ChatItem, type Task, toChatItem, toSegments, upsertItem } from '../chat.js';
import { ArrowUpIcon, BackIcon, ChevronIcon, StopIcon } from '../icons.js';
import { Link } from '../nav.js';
import { useNow } from '../time.js';
import { Connection } from '../ws.js';
import Conversation from './Conversation.js';
import ImageViewer, { type ViewedImage } from './ImageViewer.js';
import { titleOf } from './Sessions.js';

const STICK_TO_BOTTOM_PX = 120;
const NO_TASKS = new Map<string, Task>();
const NO_LINKS = new Map();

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

// One subagent's conversation, following it live while it runs. An agent the Agent tool started can be stopped,
// and messaged through its session, which passes the text on with SendMessage.
export default function Agent({ sessionId, agentId, runId, parent }: Props) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState('');
  const [image, setImage] = useState<ViewedImage | null>(null);
  // What a workflow's agent returned to its workflow; undefined for other agents and until it returns.
  const [result, setResult] = useState<unknown>(undefined);
  const now = useNow(30_000);
  const connection = useRef<Connection>(null);
  const chat = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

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
    connection.current = live;
    return () => {
      if (live.isOpen()) live.send({ type: 'unwatchAgent', sessionId, agentId, runId });
      live.close();
    };
  }, [sessionId, agentId, runId]);

  const folder = parent === undefined ? null : parent.cwd;
  const segments = useMemo(() => toSegments(items, folder), [items, folder]);

  useLayoutEffect(() => {
    if (stickToBottom.current) chat.current!.scrollTop = chat.current!.scrollHeight;
  }, [segments]);

  const agent = findAgent(parent, agentId, runId);
  const running = agent !== undefined && agent.running;
  const workflow = runId === null || parent === undefined || parent.workflows === undefined ? undefined : parent.workflows.find((run) => run.runId === runId);
  // Only the process claudio runs for the session can stop the agent, and only by the tool call that started it.
  const canStop = running && parent !== undefined && parent.owner === 'daemon' && agent.toolUseId !== undefined;
  // A workflow's agents take no messages: SendMessage reaches the agents the Agent tool started.
  const canMessage = runId === null && connected && parent !== undefined && parent.owner !== 'terminal';

  const send = (): void => {
    const text = draft.trim();
    if (text.length === 0) return;
    setError('');
    connection.current!.send({ type: 'messageAgent', sessionId, agentId, text });
    setDraft('');
    setNotice(parent!.state === 'idle' || parent!.state === 'stored' ? 'Sent to the session, which passes it on.' : 'Queued in the session: it passes it on when its turn ends.');
  };

  const title = agent !== undefined ? agent.label : agentId;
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
            {agent !== undefined && agent.model !== undefined && <span className="session-branch">{agent.model}</span>}
          </p>
          <p className="session-clones">
            {runId === null ? 'Subagent of ' : `Agent of workflow ${workflow !== undefined && workflow.name !== undefined ? workflow.name : runId} in `}
            {parent === undefined ? 'its session' : <Link to={`/s/${sessionId}`}>{titleOf(parent)}</Link>}
          </p>
        </div>
        {canStop && (
          <button
            className="button with-icon"
            onClick={() => {
              setError('');
              connection.current!.send({ type: 'stopAgent', sessionId, toolUseId: agent.toolUseId! });
            }}
          >
            <StopIcon />
            Stop
          </button>
        )}
      </header>

      <div className="chat-wrap">
        <div
          className="chat"
          ref={chat}
          onScroll={() => {
            const element = chat.current!;
            stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_PX;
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
              folder={folder}
              segments={segments}
              tasks={NO_TASKS}
              pending={running ? 'running' : null}
              loaded={loaded}
              now={now}
              turnStartedAt={undefined}
              promptLinks={NO_LINKS}
              onEditPrompt={null}
              onEditReply={null}
              agentPath={() => null}
              onOpenImage={(src, name) => setImage({ src, name })}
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

      {runId === null && (
        <div className="composer-wrap">
          {notice.length > 0 && <p className="quiet agent-notice">{notice}</p>}
          <form
            className="composer"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <textarea
              className="field composer-input"
              rows={1}
              value={draft}
              disabled={!canMessage}
              placeholder={canMessage ? 'Message this agent through its session' : 'A terminal holds the session: take it over to message its agents'}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
            />
            <div className="composer-row">
              <span className="composer-space" />
              <button className="send" type="submit" disabled={!canMessage || draft.trim().length === 0} aria-label="Send to the agent">
                <ArrowUpIcon />
              </button>
            </div>
          </form>
        </div>
      )}
      <ImageViewer image={image} onClose={() => setImage(null)} />
    </main>
  );
}
