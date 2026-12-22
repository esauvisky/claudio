import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type {
  ClientMessage,
  DaemonMessage,
  ModelInfo,
  QueuedPrompt,
  SessionOwner,
  SessionState,
  SessionSummary,
  SlashCommand,
} from '@claudio/protocol';
import { api } from '../api.js';
import { type ChatItem, type Task, type WritingBlock, applyStreamEvent, applyTaskEvent, isTaskEvent, dropFinished, groupTurns, toChatItem, toSegments, upsertItem } from '../chat.js';
import { ArrowDownIcon, ArrowUpIcon, BackIcon, CloseIcon, MoreIcon, StarIcon, TerminalIcon } from '../icons.js';
import { Link } from '../nav.js';
import { toggleFavorite, useFavorites } from '../prefs.js';
import { ago, useNow } from '../time.js';
import { Connection } from '../ws.js';
import Composer, { type ComposerHandle } from './Composer.js';
import Conversation, { type Pending } from './Conversation.js';
import ImageViewer, { type ViewedImage } from './ImageViewer.js';
import RequestCard, { type Request } from './Requests.js';
import SessionControls, { type Settings, settingsSummary } from './SessionControls.js';
import { titleOf } from './Sessions.js';
import Sheet from './Sheet.js';

const STICK_TO_BOTTOM_PX = 120;
const CHAT_PADDING_PX = 20;
// How much of a request has to show before it counts as on screen.
const REQUEST_PEEK_PX = 40;
const COPIED_MS = 2000;
// How long the end of the conversation has to stay on screen before its last message counts as seen.
const READ_MS = 3000;

const STATE_WORDS: Record<SessionState, string> = {
  stored: 'stored',
  running: 'working',
  waiting: 'needs you',
  idle: 'idle',
  conflict: 'open in more than one place',
};

type Props = {
  sessionId: string;
  // Absent for a session created a moment ago: it reaches the list with its first message.
  summary: SessionSummary | undefined;
  onStateChange: () => void;
};

function placeholderFor(connected: boolean, state: SessionState, owner: SessionOwner, asked: boolean): string {
  if (!connected) return 'Reconnecting to the computer…';
  if (state === 'conflict') return 'Close the extra terminal to continue here';
  if (owner === 'terminal') return 'Take over to message Claude from here';
  if (asked) return 'Answer above, or message Claude';
  return 'Message Claude, or type / for commands';
}

export default function Session({ sessionId, summary, onStateChange }: Props) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [writing, setWriting] = useState<WritingBlock[]>([]);
  const [tasks, setTasks] = useState<Map<string, Task>>(new Map());
  const [loaded, setLoaded] = useState(false);
  const [state, setState] = useState<SessionState>('stored');
  const [owner, setOwner] = useState<SessionOwner>('none');
  const [requests, setRequests] = useState<Request[]>([]);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [settings, setSettings] = useState<Settings>({ model: null, effort: null, permissionMode: null });
  const [takeOverPending, setTakeOverPending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const [away, setAway] = useState(false);
  const [requestOffScreen, setRequestOffScreen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [queued, setQueued] = useState<QueuedPrompt[]>([]);
  const [image, setImage] = useState<ViewedImage | null>(null);
  const [actionsOpen, setActionsOpen] = useState(false);
  const [activeTurnIndex, setActiveTurnIndex] = useState<number | null>(null);
  const favorites = useFavorites();
  const now = useNow(30_000);

  const connection = useRef<Connection>(null);
  const reading = useRef(false);
  const composer = useRef<ComposerHandle>(null);
  const chat = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const onMessage = (message: DaemonMessage): void => {
    switch (message.type) {
      case 'event': {
        const payload = message.message as { type: string; subtype?: string; parent_tool_use_id?: string | null; event?: never };
        if (isTaskEvent(payload)) {
          setTasks((current) => applyTaskEvent(current, payload));
          return;
        }
        if (payload.type === 'stream_event') {
          // A subagent streams its own replies; only the main thread's reply is shown being written.
          if (payload.parent_tool_use_id === null) setWriting((blocks) => applyStreamEvent(blocks, payload.event!));
          return;
        }
        const item = toChatItem(payload, Date.now());
        if (item === null) return;
        setItems((current) => upsertItem(current, item));
        if (item.role === 'assistant') setWriting((blocks) => dropFinished(blocks, item));
        return;
      }
      case 'sessionState':
        setState(message.state);
        setOwner(message.owner);
        if (message.owner !== 'terminal') setTakeOverPending(false);
        // A queue lives in the daemon's process for the session and ends with it.
        if (message.owner !== 'daemon') setQueued([]);
        // So do its tasks. A resumed process reports them stopped, but nothing does when the session is not resumed.
        if (message.owner !== 'daemon') {
          setTasks((current) => new Map([...current].map(([id, task]) => [id, task.status === 'running' ? { ...task, status: 'stopped' } : task])));
        }
        if (message.state === 'idle' || message.state === 'stored') setWriting([]);
        onStateChange();
        return;
      case 'request':
        setRequests((current) => [...current.filter((request) => request.requestId !== message.requestId), message]);
        return;
      case 'requestResolved':
        setRequests((current) => current.filter((request) => request.requestId !== message.requestId));
        return;
      case 'commands':
        setCommands(message.commands);
        setModels(message.models);
        return;
      case 'queued':
        setQueued(message.prompts);
        return;
      case 'settings':
        setSettings({ model: message.model, effort: message.effort, permissionMode: message.permissionMode });
        return;
      case 'takeOverPending':
        setTakeOverPending(true);
        return;
      case 'takeOverCancelled':
        setTakeOverPending(false);
        return;
      case 'error':
        setError(message.message);
        return;
      case 'sessionCreated':
        return;
    }
  };

  useEffect(() => {
    api<unknown[]>(`/api/sessions/${sessionId}/messages`).then(
      (history) => {
        const stored = history.map((entry) => toChatItem(entry)).filter((item) => item !== null);
        setItems((current) => current.reduce(upsertItem, stored));
        setLoaded(true);
      },
      (caught: unknown) => {
        setError(`The conversation so far could not be loaded. ${String(caught)}`);
        setLoaded(true);
      },
    );

    const live = new Connection({
      onOpen: () => {
        live.send({ type: 'watch', sessionId });
        live.send({ type: 'visibility', sessionId, visible: document.visibilityState === 'visible' });
        if (reading.current) live.send({ type: 'reading', sessionId, reading: true });
      },
      onMessage,
      onConnection: setConnected,
    });
    connection.current = live;
    const reportVisibility = (): void => {
      // While the socket is reconnecting there is nothing to tell; onOpen reports visibility again.
      if (live.isOpen()) live.send({ type: 'visibility', sessionId, visible: document.visibilityState === 'visible' });
    };
    document.addEventListener('visibilitychange', reportVisibility);
    return () => {
      document.removeEventListener('visibilitychange', reportVisibility);
      live.close();
    };
  }, [sessionId]);

  const atEnd = loaded && !away;
  useEffect(() => {
    const live = connection.current!;
    let timer: number | undefined;
    const report = (value: boolean): void => {
      if (reading.current === value) return;
      reading.current = value;
      // While the socket is reconnecting there is nothing to tell; onOpen reports reading again.
      if (live.isOpen()) live.send({ type: 'reading', sessionId, reading: value });
    };
    const update = (): void => {
      clearTimeout(timer);
      if (atEnd && document.visibilityState === 'visible') timer = window.setTimeout(() => report(true), READ_MS);
      else report(false);
    };
    update();
    document.addEventListener('visibilitychange', update);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      report(false);
    };
  }, [atEnd, sessionId]);

  const folder = summary === undefined ? null : summary.cwd;
  const segments = useMemo(
    () =>
      toSegments(
        writing.length === 0 ? items : [...items, { id: 'writing', role: 'assistant', blocks: writing.map((entry) => entry.block) }],
        folder,
      ),
    [items, writing, folder],
  );
  const userTurnCount = useMemo(
    () => groupTurns(segments).filter((turn) => turn.userIndex !== null).length,
    [segments],
  );

  useEffect(() => {
    setActiveTurnIndex(null);
  }, [sessionId]);

  const focusTurn = (index: number): void => {
    if (userTurnCount === 0) return;
    const clamped = Math.max(0, Math.min(userTurnCount - 1, index));
    setActiveTurnIndex(clamped);
    stickToBottom.current = false;
    const target = chat.current?.querySelector<HTMLElement>(`[data-user-turn="${clamped}"]`);
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const stepTurn = (delta: -1 | 1): void => {
    if (userTurnCount === 0) return;
    if (activeTurnIndex !== null) {
      focusTurn(activeTurnIndex + delta);
      return;
    }
    const scroller = chat.current;
    if (scroller === null) {
      focusTurn(userTurnCount - 1);
      return;
    }
    const nodes = [...scroller.querySelectorAll<HTMLElement>('[data-user-turn]')];
    const top = scroller.scrollTop + 24;
    if (delta === -1) {
      const above = nodes.findLast((el) => el.offsetTop < top - 4);
      focusTurn(above !== undefined ? Number(above.dataset.userTurn) : 0);
    } else {
      const below = nodes.find((el) => el.offsetTop > top + 4);
      focusTurn(below !== undefined ? Number(below.dataset.userTurn) : userTurnCount - 1);
    }
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (document.querySelector('dialog[open]') !== null) return;
      if (event.key === 'Escape' && activeTurnIndex !== null) {
        setActiveTurnIndex(null);
        return;
      }
      if (event.key !== 'PageUp' && event.key !== 'PageDown') return;
      const activeEl = document.activeElement;
      if (activeEl instanceof HTMLTextAreaElement && activeEl.scrollHeight > activeEl.clientHeight + 2) return;
      if (userTurnCount === 0) return;
      event.preventDefault();
      stepTurn(event.key === 'PageUp' ? -1 : 1);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTurnIndex, userTurnCount]);

  // Records where the view stands relative to the end and to a pending request; returns whether it is at the end.
  const measure = (): boolean => {
    const element = chat.current!;
    const atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_PX;
    setAway(!atEnd);
    const card = element.querySelector<HTMLElement>('.request');
    setRequestOffScreen(
      card !== null &&
        (card.offsetTop > element.scrollTop + element.clientHeight - REQUEST_PEEK_PX ||
          card.offsetTop + card.offsetHeight < element.scrollTop + REQUEST_PEEK_PX),
    );
    return atEnd;
  };

  // Shows as much of the conversation above the request as fits, but never at the cost of the request's first line.
  const showRequest = (): void => {
    const element = chat.current!;
    const card = element.querySelector<HTMLElement>('.request')!;
    element.scrollTop = Math.min(element.scrollHeight - element.clientHeight, card.offsetTop - CHAT_PADDING_PX);
  };

  useLayoutEffect(() => {
    if (stickToBottom.current) {
      if (requests.length > 0) showRequest();
      else chat.current!.scrollTop = chat.current!.scrollHeight;
    }
    measure();
  }, [segments, requests]);

  // The working line, queued prompts and notices change the height without a new segment, and so does a composer that
  // grows or a keyboard that opens: a view that follows the end keeps following it.
  useEffect(() => {
    const element = chat.current!;
    const observer = new ResizeObserver(() => {
      if (!stickToBottom.current) return;
      if (element.querySelector('.request') !== null) showRequest();
      else element.scrollTop = element.scrollHeight;
      measure();
    });
    observer.observe(element);
    observer.observe(element.querySelector('.column')!);
    return () => observer.disconnect();
  }, []);

  const send = (message: ClientMessage): void => {
    setError('');
    connection.current!.send(message);
  };

  const jumpToLatest = (): void => {
    stickToBottom.current = true;
    chat.current!.scrollTop = chat.current!.scrollHeight;
  };

  const resumeCommand = `claude --resume ${sessionId}`;
  const copyCommand = async (): Promise<void> => {
    await navigator.clipboard.writeText(resumeCommand);
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };

  const pending: Pending = state === 'running' ? 'running' : state === 'waiting' ? 'waiting' : null;
  const held = owner === 'terminal' ? ' in a terminal' : '';
  // While Claude works a message can go two ways: into the turn now, or held until the turn ends.
  const working = owner === 'daemon' && state === 'running';

  // The handoff actions for whoever holds the session now: inline on a wide screen, in a sheet on a phone.
  const act = (message: ClientMessage): void => {
    setActionsOpen(false);
    send(message);
  };
  const actions: ReactNode[] = [];
  if (owner === 'daemon') {
    actions.push(
      <button className="button" key="release" onClick={() => act({ type: 'release', sessionId })} title="Closes the session here so a terminal can resume it">
        Release to terminal
      </button>,
    );
  }
  if (owner === 'none') {
    actions.push(
      <button className="button" key="open" disabled={!connected} onClick={() => act({ type: 'open', sessionId })}>
        Resume here
      </button>,
      <button
        className="button with-icon"
        key="terminal"
        disabled={!connected}
        onClick={() => act({ type: 'openInTerminal', sessionId })}
        title={`Opens a terminal window on the computer running claude --resume ${sessionId}`}
      >
        <TerminalIcon />
        Open in terminal
      </button>,
    );
  }
  // A terminal that waits for an answer never ends its turn on its own, so there the forced takeover is the one that works.
  const midTurn = owner === 'terminal' && (state === 'running' || state === 'waiting');
  if (owner === 'terminal' && state !== 'conflict' && !takeOverPending) {
    actions.push(
      <button
        className={state === 'waiting' ? 'button' : 'button accent'}
        key="takeover"
        disabled={!connected}
        onClick={() => {
          if (window.confirm('Take over this session? The terminal that has it open will be closed.')) act({ type: 'takeOver', sessionId, force: false });
        }}
      >
        Take over{state !== 'idle' && ' when this turn ends'}
      </button>,
    );
  }
  if (takeOverPending) {
    actions.push(
      <button className="button" key="cancel" onClick={() => act({ type: 'takeOverCancel', sessionId })}>
        Cancel takeover
      </button>,
    );
  }
  if (midTurn) {
    actions.push(
      <button
        className={state === 'waiting' ? 'button accent' : 'button'}
        key="takeover-now"
        disabled={!connected}
        onClick={() => {
          const consequence =
            state === 'waiting'
              ? 'Its unanswered question or permission request is dropped, and Claude is told to ask it again here.'
              : 'Its turn is cut off where it stands.';
          if (window.confirm(`Take over now? The terminal that has this session open is closed right away. ${consequence}`)) {
            act({ type: 'takeOver', sessionId, force: true });
          }
        }}
      >
        Take over now
      </button>,
    );
  }
  const favorite = favorites.has(sessionId);
  const title = summary === undefined ? 'New session' : titleOf(summary);

  return (
    <main className="session">
      <header className="session-head">
        <Link to="/" className="back" aria-label="Sessions">
          <BackIcon />
        </Link>
        <div className="session-heading">
          <h1 className="session-title">{title}</h1>
          {/* The state and the time always show. The folders above the session's own give way first, then the branch. */}
          <p className="session-meta">
            <span className="session-state" data-state={state}>
              {STATE_WORDS[state]}
              {state !== 'stored' && state !== 'conflict' && held}
            </span>
            {summary !== undefined && state !== 'running' && state !== 'waiting' && <span className="session-time">{ago(summary.lastModified, now)}</span>}
            {summary !== undefined && summary.cwd.length > 0 && (
              <>
                <span className="session-parent" title={summary.cwd}>
                  <bdi>{summary.cwd.slice(0, summary.cwd.lastIndexOf('/') + 1)}</bdi>
                </span>
                <span className="session-folder" title={summary.cwd}>
                  {summary.cwd.slice(summary.cwd.lastIndexOf('/') + 1)}
                </span>
              </>
            )}
            {summary !== undefined && summary.gitBranch !== undefined && <span className="session-branch">{summary.gitBranch}</span>}
          </p>
        </div>
        <button
          className="icon-button star"
          aria-pressed={favorite}
          aria-label={favorite ? 'Remove from favorites' : 'Add to favorites'}
          title={favorite ? 'Remove from favorites' : 'Add to favorites'}
          onClick={() => toggleFavorite(sessionId)}
        >
          <StarIcon filled={favorite} />
        </button>
        {actions.length > 0 && <div className="head-actions">{actions}</div>}
        {actions.length > 0 && (
          <button className="icon-button head-more" aria-label="Session actions" onClick={() => setActionsOpen(true)}>
            <MoreIcon />
          </button>
        )}
        <Sheet open={actionsOpen} title={title} className="sheet" onClose={() => setActionsOpen(false)}>
          <div className="sheet-actions">{actions}</div>
        </Sheet>
      </header>

      <div className="chat-wrap">
        <div
          className="chat"
          ref={chat}
          onScroll={() => {
            stickToBottom.current = measure();
          }}
        >
          <div className="column">
            {!connected && (
              <p className="notice" role="status">
                Reconnecting to the computer…
              </p>
            )}
            {state === 'conflict' && (
              <p className="notice error" role="alert">
                This session is open in more than one place. Close the extra terminal before continuing here.
              </p>
            )}
            {owner === 'terminal' && state !== 'conflict' && (
              <p className="notice">
                {takeOverPending
                  ? 'Taking over when the terminal finishes this turn. Its output keeps streaming here.'
                  : state === 'waiting'
                    ? 'A terminal holds this session and waits for an answer there. To answer from here, take over now.'
                    : 'A terminal holds this session. Its output streams here.'}
              </p>
            )}
            {owner === 'none' && loaded && (
              <div className="notice">
                <span>
                  Stored on the computer. Sending a message resumes it here; in a terminal, run <code className="resume">{resumeCommand}</code>
                </span>
                <button className="button" onClick={() => void copyCommand()}>
                  {copied ? 'Copied' : 'Copy command'}
                </button>
              </div>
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
              tasks={tasks}
              pending={pending}
              loaded={loaded}
              now={now}
              turnStartedAt={summary === undefined ? undefined : summary.turnStartedAt}
              activeTurnIndex={activeTurnIndex}
              onOpenImage={(src, name) => setImage({ src, name })}
            />
            {requests.map((request) => (
              <RequestCard
                request={request}
                key={request.requestId}
                onAnswer={(result) => {
                  stickToBottom.current = true;
                  send({ type: 'answer', sessionId, requestId: request.requestId, result });
                }}
              />
            ))}
            {queued.map((prompt) => (
              <div className="queued" key={prompt.id}>
                <p className="said">{prompt.text.length > 0 ? prompt.text : `${prompt.attachments.length} attachments`}</p>
                <p className="queued-meta">
                  {pending === 'running' ? 'Sends when this turn ends' : 'Held because the turn was stopped'}
                  <span className="queued-actions">
                    {pending !== 'running' && (
                      <button
                        className="text-button"
                        onClick={() => {
                          send({ type: 'dequeue', sessionId, queueId: prompt.id });
                          send({ type: 'prompt', sessionId, text: prompt.text, attachments: prompt.attachments });
                        }}
                      >
                        Send now
                      </button>
                    )}
                    <button
                      className="text-button"
                      onClick={() => {
                        send({ type: 'dequeue', sessionId, queueId: prompt.id });
                        composer.current!.fill(prompt.text, prompt.attachments);
                      }}
                    >
                      Edit
                    </button>
                    <button className="text-button" onClick={() => send({ type: 'dequeue', sessionId, queueId: prompt.id })}>
                      Cancel
                    </button>
                  </span>
                </p>
              </div>
            ))}
          </div>
        </div>
        {userTurnCount > 0 && requests.length === 0 && (
          <div className="turn-nav" role="toolbar" aria-label="Turn navigation">
            {userTurnCount > 1 && (
              <>
                <button
                  type="button"
                  className="turn-nav-btn"
                  onClick={() => stepTurn(-1)}
                  disabled={activeTurnIndex === 0}
                  aria-label="Previous turn"
                  title="Previous turn (PageUp)"
                >
                  <ArrowUpIcon />
                </button>
                {activeTurnIndex !== null && (
                  <span className="turn-nav-count">
                    {activeTurnIndex + 1}/{userTurnCount}
                  </span>
                )}
                <button
                  type="button"
                  className="turn-nav-btn"
                  onClick={() => stepTurn(1)}
                  disabled={activeTurnIndex === userTurnCount - 1}
                  aria-label="Next turn"
                  title="Next turn (PageDown)"
                >
                  <ArrowDownIcon />
                </button>
              </>
            )}
            <button
              type="button"
              className="turn-nav-last"
              onClick={() => focusTurn(userTurnCount - 1)}
              title="Jump to last user message and reply"
            >
              Last turn
            </button>
            {activeTurnIndex !== null && (
              <button
                type="button"
                className="turn-nav-btn"
                onClick={() => setActiveTurnIndex(null)}
                aria-label="Clear turn highlight"
                title="Clear highlight (Esc)"
              >
                <CloseIcon />
              </button>
            )}
          </div>
        )}
        {requestOffScreen ? (
          <button className="button accent jump" onClick={showRequest}>
            Claude is waiting for you. Show the request
          </button>
        ) : (
          // A request on screen is where the owner is working; a control floating over its options would be in the way.
          away &&
          requests.length === 0 && (
            <button className="button jump" onClick={jumpToLatest}>
              Jump to latest
            </button>
          )
        )}
      </div>

      <div className="composer-wrap">
        <Composer
          ref={composer}
          sessionId={sessionId}
          commands={commands}
          canPrompt={connected && owner !== 'terminal' && state !== 'conflict'}
          placeholder={placeholderFor(connected, state, owner, requests.length > 0)}
          canStop={owner === 'daemon' && pending !== null}
          onQueue={
            working
              ? (text, attachments) => {
                  stickToBottom.current = true;
                  send({ type: 'enqueue', sessionId, text, attachments });
                }
              : null
          }
          settings={
            owner === 'daemon'
              ? {
                  pickers: <SessionControls sessionId={sessionId} models={models} settings={settings} send={send} />,
                  summary: settingsSummary(models, settings),
                }
              : null
          }
          onSend={(text, attachments) => {
            stickToBottom.current = true;
            send({ type: 'prompt', sessionId, text, attachments });
          }}
          onStop={() => send({ type: 'interrupt', sessionId })}
          onError={setError}
        />
      </div>
      <ImageViewer image={image} onClose={() => setImage(null)} />
    </main>
  );
}
