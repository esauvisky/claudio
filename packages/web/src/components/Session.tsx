import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type {
  Attachment,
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
import { type ChatItem, type Step, type RateLimit, type RetryEvent, type StreamEvent, type Task, type WritingBlock, agentOf, answeringEffort, answeringModel, applyStreamEvent, applyTaskEvent, isTaskEvent, dropFinished, foldableTurns, groupTurns, limitText, orderItems, retryText, stepsOf, toChatItem, toSegments, toSystemItem, upsertItem } from '../chat.js';
import { ArrowDownIcon, BackIcon, BranchIcon, FoldIcon, MoreIcon, TerminalIcon, UnfoldIcon } from '../icons.js';
import { Link, navigate } from '../nav.js';
import { useFavorites } from '../prefs.js';
import { useHeldView } from '../scroll.js';
import { ago, useNow } from '../time.js';
import { Connection } from '../ws.js';
import BtwDialog, { type BtwState } from './BtwDialog.js';
import Composer, { type ComposerHandle } from './Composer.js';
import Conversation, { Markdown, type Pending, RunningTray } from './Conversation.js';
import type { TaskControls } from './TaskActions.js';
import ImageViewer, { type ViewedImage } from './ImageViewer.js';
import RequestCard, { type Request, dropAnswers } from './Requests.js';
import SessionControls, { type Settings, SessionControlShortcuts, modelName, resolvedModelId, settingsSummary } from './SessionControls.js';
import { FavoriteButton, titleOf } from './Sessions.js';
import Sheet from './Sheet.js';

const STICK_TO_BOTTOM_PX = 120;
const CHAT_PADDING_PX = 20;
// How much of a request has to show before it counts as on screen.
const REQUEST_PEEK_PX = 40;
const COPIED_MS = 2000;
// Tools that leave nothing behind. Agent and Workflow are not among them: what their agents ran is not in this
// conversation.
const READ_ONLY_TOOLS = new Set([
  'Read', 'Grep', 'Glob', 'WebFetch', 'WebSearch', 'Skill', 'ToolSearch', 'AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode',
  'TodoWrite', 'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TaskOutput', 'ListMcpResourcesTool', 'ReadMcpResourceTool',
]);
// How long the end of the conversation has to stay on screen before its last message counts as seen.
const READ_MS = 3000;

const STATE_WORDS: Record<SessionState, string> = {
  stored: 'stored',
  running: 'working',
  waiting: 'needs you',
  background: 'working in the background',
  idle: 'idle',
  conflict: 'open in more than one place',
};

// claudio's own commands, listed with Claude Code's.
const FORK: SlashCommand = {
  name: 'fork',
  description: 'Copy this session into a new one, open it and send it the prompt. This one goes on undisturbed',
  argumentHint: '[prompt]',
};

const BTW: SlashCommand = {
  name: 'btw',
  description: 'Ask a read-only side question with this session’s context in a modal, without touching the conversation',
  argumentHint: '<question>',
};

const RETRY: SlashCommand = {
  name: 'retry',
  description: 'Redo your last prompt, or send new text with its attachments. Drops what followed',
  argumentHint: '[new text]',
};

type Props = {
  sessionId: string;
  // Absent for a session created a moment ago: it reaches the list with its first message.
  summary: SessionSummary | undefined;
  // The session this one was forked from; undefined when it is not a fork, or when the original is gone.
  parent: SessionSummary | undefined;
  // The sessions forked from this one.
  clones: SessionSummary[];
  onStateChange: () => void;
};

function placeholderFor(connected: boolean, state: SessionState, owner: SessionOwner, asked: boolean): string {
  if (!connected) return 'Reconnecting to the computer…';
  if (state === 'conflict') return 'Close the extra terminal to continue here';
  if (owner === 'terminal') return 'Take over to message Claude from here';
  if (asked) return 'Answer above, or message';
  return 'Message Claude';
}

export default function Session({ sessionId, summary, parent, clones, onStateChange }: Props) {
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
  const [modelPending, setModelPending] = useState(false);
  const [streamingModel, setStreamingModel] = useState<string | null>(null);
  const [takeOverPending, setTakeOverPending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  // What to know about the turn /retry removed; empty when there is nothing to say.
  const [retryNote, setRetryNote] = useState('');
  const [away, setAway] = useState(false);
  const [requestOffScreen, setRequestOffScreen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [queued, setQueued] = useState<QueuedPrompt[]>([]);
  const [stopped, setStopped] = useState(false);
  const [undoId, setUndoId] = useState<string | null>(null);
  const [image, setImage] = useState<ViewedImage | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [btw, setBtw] = useState<BtwState | null>(null);
  // The turns folded by hand, each with how much it held then.
  const [folds, setFolds] = useState<ReadonlyMap<string, number>>(new Map());
  // A prompt is with Claude and no result has ended its turn. The CLI says it is running only a moment later.
  const [unanswered, setUnanswered] = useState(false);
  // The failed request Claude Code is about to send again; null once Claude answers.
  const [retry, setRetry] = useState<RetryEvent | null>(null);
  const [limit, setLimit] = useState<RateLimit | null>(null);
  // The prompt Claude Code expects next; empty when it has none.
  const [suggestion, setSuggestion] = useState('');
  const favorites = useFavorites();
  const now = useNow(30_000);

  const connection = useRef<Connection>(null);
  const reading = useRef(false);
  const lastSettingsModel = useRef<string | null>(null);
  const composer = useRef<ComposerHandle>(null);
  // This page sent /retry and waits for the cut it makes.
  const retrying = useRef(false);
  // The items as shown, for the socket's handler, which is the first render's.
  const shown = useRef<ChatItem[]>([]);
  const chat = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);
  const heldView = useHeldView(chat);
  // Stored history comes first (negative integer places). Live/replayed items keep their arrival order (with a
  // reply being written placed where its stream began, above a prompt sent mid-stream) and anchor before any
  // matched stored item that followed them in the replay buffer.
  const storedPlaces = useRef(new Map<string, number>());
  const livePlaces = useRef(new Map<string, number>());
  const arrivals = useRef(0);
  // The place the reply being written began at, null between turns; and how many of its items have arrived.
  const streamAt = useRef<number | null>(null);
  const streamed = useRef(0);
  const placeHistory = (stored: ChatItem[], resetLive = false): void => {
    storedPlaces.current = new Map(stored.map((item, index) => [item.id, index - stored.length]));
    if (resetLive) {
      livePlaces.current.clear();
      arrivals.current = 0;
      streamAt.current = null;
      streamed.current = 0;
    }
  };

  const onMessage = (message: DaemonMessage): void => {
    switch (message.type) {
      case 'event': {
        const payload = message.message as { type: string; subtype?: string; parent_tool_use_id?: string | null; event?: StreamEvent };
        if (isTaskEvent(payload)) {
          setTasks((current) => applyTaskEvent(current, payload));
          return;
        }
        if (payload.type === 'system' && payload.subtype === 'api_retry') {
          setRetry(message.message as RetryEvent);
          return;
        }
        if (payload.type === 'rate_limit_event') {
          setLimit((message.message as { rate_limit_info: RateLimit }).rate_limit_info);
          return;
        }
        if (payload.type === 'prompt_suggestion') {
          setSuggestion((message.message as { suggestion: string }).suggestion);
          return;
        }
        if (payload.type === 'system' && payload.subtype === 'model_refusal_fallback') {
          // What the refusing model had written is gone from the conversation. Older Claude Code versions do not name it.
          const { retracted_message_uuids: retracted } = message.message as { retracted_message_uuids?: string[] };
          if (retracted !== undefined) setItems((current) => current.filter((item) => !retracted.includes(item.id)));
        }
        if (payload.type === 'stream_event') {
          // A subagent streams its own replies; only the main thread's reply is shown being written.
          if (payload.parent_tool_use_id !== null) return;
          if (payload.event!.type === 'message_start') {
            setRetry(null);
            streamAt.current = arrivals.current;
            streamed.current = 0;
            const started = payload.event!.message!.model;
            if (started !== '<synthetic>') setStreamingModel(started);
          }
          if (payload.event!.type === 'message_stop') setStreamingModel(null);
          setWriting((blocks) => applyStreamEvent(blocks, payload.event!));
          return;
        }
        if (payload.type === 'result') {
          setUnanswered(false);
          setRetry(null);
        }
        const item = message.source === 'sdk' && payload.type === 'system' ? toSystemItem(payload) : toChatItem(payload, Date.now());
        if (item === null) return;
        // The conversation went on, so what it expected next is past.
        if (item.role !== 'system') setSuggestion('');
        if (item.role === 'assistant') setRetry(null);
        // The daemon's echo of a prompt it gave Claude.
        if (message.source === 'sdk' && item.origin !== undefined && item.origin.kind === 'human') setUnanswered(true);
        if (!livePlaces.current.has(item.id)) {
          if (item.role === 'assistant' && streamAt.current !== null) {
            streamed.current += 1;
            livePlaces.current.set(item.id, streamAt.current + streamed.current / 1000);
          } else {
            arrivals.current += 1;
            livePlaces.current.set(item.id, arrivals.current);
          }
        }
        setItems((current) => upsertItem(current, item));
        if (item.role === 'assistant') {
          setWriting((blocks) => dropFinished(blocks, item));
          if (item.model !== undefined && item.model !== '<synthetic>') setModelPending(false);
        }
        return;
      }
      case 'sessionState':
        setState(message.state);
        setOwner(message.owner);
        if (message.owner !== 'terminal') setTakeOverPending(false);
        // The queue, settings and tasks live in the daemon's process for the session and end with it.
        if (message.owner !== 'daemon') {
          setUnanswered(false);
          setQueued([]);
          setStopped(false);
          setUndoId(null);
          lastSettingsModel.current = null;
          setSettings({ model: null, effort: null, permissionMode: null });
          setModelPending(false);
          setStreamingModel(null);
          setTasks((current) => new Map([...current].map(([id, task]) => [id, task.status === 'running' ? { ...task, status: 'stopped' } : task])));
        }
        if (message.state === 'idle' || message.state === 'background' || message.state === 'stored') {
          setWriting([]);
          setStreamingModel(null);
          setRetry(null);
          streamAt.current = null;
          // No question outlives the turn that asked it.
          dropAnswers(sessionId);
        }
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
      case 'recovery':
        setStopped(message.stopped);
        setUndoId(message.undoId);
        return;
      case 'restoredDraft':
        composer.current!.append(message.prompt.text, message.prompt.attachments);
        return;
      case 'queued':
        setQueued(message.prompts);
        return;
      case 'settings':
        if (message.modelPending && lastSettingsModel.current !== null && lastSettingsModel.current !== message.model) {
          setStreamingModel(null);
        }
        lastSettingsModel.current = message.model;
        setSettings({ model: message.model, effort: message.effort, permissionMode: message.permissionMode });
        setModelPending(message.modelPending);
        return;
      case 'takeOverPending':
        setTakeOverPending(true);
        return;
      case 'takeOverCancelled':
        setTakeOverPending(false);
        return;
      case 'error':
        retrying.current = false;
        setError(message.message);
        return;
      // The fork this page asked for.
      case 'sessionCreated':
        onStateChange();
        navigate(`/s/${message.sessionId}`);
        return;
      // A reply was edited: the history replaces what is shown.
      case 'rewritten':
        api<unknown[]>(`/api/sessions/${sessionId}/messages`).then(
          (history) => {
            const stored = history.map((entry) => toChatItem(entry)).filter((item) => item !== null);
            placeHistory(stored, true);
            setItems(stored);
            setSuggestion('');
          },
          (caught: unknown) => setError(`The edited conversation could not be loaded. ${String(caught)}`),
        );
        return;
      // A prompt is being edited: what came before it is all that is left, and the edited prompt follows as an event.
      // A request of the turn that was stopped goes with it.
      case 'cut': {
        const stored = message.messages.map((entry) => toChatItem(entry)).filter((item) => item !== null);
        const kept = new Set(stored.map((item) => item.id));
        const removed = shown.current.slice(shown.current.findLastIndex((item) => kept.has(item.id)) + 1);
        const changing = toSegments(removed, null)
          .flatMap(stepsOf)
          // A step with no call is a notification or a message that reached the turn.
          .filter((step) => step.kind === 'tool' && step.toolUseId !== null && !READ_ONLY_TOOLS.has(step.tool));
        const names = [...new Set(changing.map((step) => step.name))];
        setRetryNote(retrying.current && names.length > 0 ? `What the removed turn did was not undone (${names.join(', ')}).` : '');
        retrying.current = false;
        placeHistory(stored, true);
        setItems(stored);
        setRequests([]);
        setStreamingModel(null);
        setSuggestion('');
        return;
      }
      case 'btwEvent': {
        const payload = message.message as { type: string; parent_tool_use_id?: string | null; event?: StreamEvent };
        if (payload.type === 'stream_event') {
          if (payload.parent_tool_use_id !== null) return;
          setBtw((current) =>
            current === null || current.id !== message.btwId
              ? current
              : { ...current, writing: applyStreamEvent(current.writing, payload.event!) },
          );
          return;
        }
        const item = toChatItem(payload, Date.now());
        if (item === null) return;
        setBtw((current) => {
          if (current === null || current.id !== message.btwId) return current;
          return {
            ...current,
            items: upsertItem(current.items, item),
            writing: item.role === 'assistant' ? dropFinished(current.writing, item) : current.writing,
          };
        });
        return;
      }
      case 'btwDone':
        setBtw((current) =>
          current === null || current.id !== message.btwId ? current : { ...current, running: false, writing: [] },
        );
        return;
      case 'btwError':
        setBtw((current) =>
          current === null || current.id !== message.btwId
            ? current
            : { ...current, running: false, writing: [], error: message.message },
        );
        return;
      // The list's own socket keeps the arrangement; the daemon sends it to every socket.
      case 'listPrefs':
        return;
    }
  };

  useEffect(() => {
    api<unknown[]>(`/api/sessions/${sessionId}/messages`).then(
      (history) => {
        const stored = history.map((entry) => toChatItem(entry)).filter((item) => item !== null);
        placeHistory(stored);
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
      onConnection: (isConnected) => {
        setConnected(isConnected);
        if (!isConnected) {
          setBtw((current) =>
            current !== null && current.running
              ? { ...current, running: false, writing: [], error: 'Connection lost while answering.' }
              : current,
          );
        }
      },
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
  const ordered = useMemo(() => {
    const inProgress =
      writing.length > 0
        ? {
            item: { id: 'writing', role: 'assistant' as const, blocks: writing.map((entry) => entry.block) },
            livePlace: streamAt.current === null ? null : streamAt.current + 0.999,
          }
        : undefined;
    return orderItems(items, storedPlaces.current, livePlaces.current, inProgress);
  }, [items, writing]);
  shown.current = ordered;
  const segments = useMemo(() => toSegments(ordered, folder), [ordered, folder]);
  // The card of the question or permission request Claude waits on, here or in a terminal; null when it waits on none.
  const waitingCard = (): HTMLElement | null => chat.current!.querySelector<HTMLElement>('.request, .asked[data-waiting]');
  // How far down the view goes to follow the conversation: to its end, but never past the first line of a request.
  const followTop = (): number => {
    const element = chat.current!;
    const end = element.scrollHeight - element.clientHeight;
    const card = waitingCard();
    if (card === null) return end;
    return Math.min(end, element.scrollTop + card.getBoundingClientRect().top - element.getBoundingClientRect().top - CHAT_PADDING_PX);
  };

  // Records where the view stands relative to the end and to a pending request; returns whether it follows the conversation.
  const measure = (): boolean => {
    const element = chat.current!;
    const atEnd = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_PX;
    setAway(!atEnd);
    const view = element.getBoundingClientRect();
    const card = waitingCard()?.getBoundingClientRect();
    setRequestOffScreen(card !== undefined && (card.top > view.bottom - REQUEST_PEEK_PX || card.bottom < view.top + REQUEST_PEEK_PX));
    return atEnd || Math.abs(element.scrollTop - followTop()) < 2;
  };

  const follow = (): void => {
    chat.current!.scrollTop = followTop();
  };

  const pending: Pending = state === 'running' ? 'running' : state === 'waiting' ? 'waiting' : null;

  useLayoutEffect(() => {
    if (stickToBottom.current) follow();
    else heldView.hold();
    measure();
    heldView.note();
  }, [segments, requests, pending]);

  // The running tasks, queued prompts and notices change the height without a new segment, and so does a composer that
  // grows or a keyboard that opens: a view that follows the end keeps following it.
  useEffect(() => {
    const element = chat.current!;
    const observer = new ResizeObserver(() => {
      if (stickToBottom.current) {
        follow();
        measure();
      }
      heldView.note();
    });
    observer.observe(element);
    observer.observe(element.querySelector('.column')!);
    return () => observer.disconnect();
  }, []);

  const send = useCallback((message: ClientMessage): void => {
    setError('');
    connection.current!.send(message);
  }, []);

  const lastQueued = queued.at(-1);
  const editQueued = (prompt: QueuedPrompt): void => {
    send({ type: 'dequeue', sessionId, queueId: prompt.id });
    composer.current!.fill(prompt.text, prompt.attachments);
  };

  const closeBtw = (): void => {
    if (btw !== null && btw.running && connection.current!.isOpen()) {
      send({ type: 'btwCancel', btwId: btw.id });
    }
    setBtw(null);
    if (!window.matchMedia('(pointer: coarse)').matches) composer.current!.focus();
  };

  // Handles claudio's own /fork, /btw and /retry commands right away, whether sent or queued.
  const say = (type: 'prompt' | 'enqueue', text: string, attachments: Attachment[]): void => {
    setRetryNote('');
    // The composer emptied itself on send, so what is refused goes back in it. A bare command gets its space back:
    // what is typed next is its argument, not more of its name.
    const refuse = (reason: string): void => {
      setError(reason);
      composer.current!.fill(/\s/.test(text) ? text : `${text} `, attachments);
    };
    if (/^\/btw(\s|$)/i.test(text)) {
      const question = text.slice('/btw'.length).trim();
      if (question.length === 0 && attachments.length === 0) {
        refuse('Write a question after /btw.');
        return;
      }
      if (btw !== null && btw.running && connection.current!.isOpen()) {
        send({ type: 'btwCancel', btwId: btw.id });
      }
      const btwId = crypto.randomUUID();
      setBtw({ id: btwId, question, attachments, items: [], writing: [], running: true, startedAt: Date.now(), error: '' });
      send({ type: 'btw', sessionId, btwId, text: question, attachments });
      return;
    }
    if (/^\/retry(\s|$)/i.test(text)) {
      if (attachments.length > 0) {
        refuse('/retry keeps the attachments of your last prompt. Remove the new ones.');
        return;
      }
      // A retry never cuts a turn short.
      if (owner === 'daemon' && pending !== null) {
        refuse('Cannot retry while a turn is running. Stop it first.');
        return;
      }
      const argument = text.slice('/retry'.length).trim();
      // One pair of quotes around the whole text is not part of it.
      const prompt = /^"[^"]*"$/.test(argument) ? argument.slice(1, -1).trim() : argument;
      if (argument.length > 0 && prompt.length === 0) {
        refuse('The new text of /retry is empty.');
        return;
      }
      stickToBottom.current = true;
      retrying.current = true;
      send({ type: 'retry', sessionId, text: prompt });
      return;
    }
    stickToBottom.current = true;
    if (/^\/fork(\s|$)/i.test(text)) send({ type: 'fork', sessionId, text: text.slice('/fork'.length).trim(), attachments });
    else send({ type, sessionId, text, attachments });
  };

  const jumpToLatest = (): void => {
    stickToBottom.current = true;
    follow();
  };

  // Unfolds the rows that hold a step and opens the step itself, then brings it into view.
  const showStep = (key: string): void => {
    const row = chat.current!.querySelector<HTMLElement>(`[data-step="${CSS.escape(key)}"]`)!;
    for (let fold = row.parentElement!.closest('details'); fold !== null; fold = fold.parentElement!.closest('details')) fold.open = true;
    const own = row.querySelector<HTMLDetailsElement>(':scope > details.tool');
    // A workflow's card has no fold of its own.
    if (own !== null) own.open = true;
    stickToBottom.current = false;
    // What is read now is the step, not what stood at the top before the rows unfolded.
    heldView.note();
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const resumeCommand = `claude --resume ${sessionId}`;
  const copyCommand = async (): Promise<void> => {
    await navigator.clipboard.writeText(resumeCommand);
    setCopied(true);
    setTimeout(() => setCopied(false), COPIED_MS);
  };

  const held = owner === 'terminal' && state !== 'stored' && state !== 'conflict' ? ' in a terminal' : '';

  const foldable = useMemo(
    () => foldableTurns(groupTurns(segments), pending !== null || unanswered),
    [segments, pending, unanswered],
  );
  // A folded turn that got something since, such as a background task's answer, is open again.
  const folded = new Set([...foldable].filter(([key, size]) => folds.has(key) && size <= folds.get(key)!).map(([key]) => key));
  const allFolded = folded.size === foldable.size;

  const setTurns = (keys: string[], fold: boolean): void => {
    setFolds((current) => {
      const next = new Map(current);
      for (const key of keys) {
        if (fold) next.set(key, foldable.get(key)!);
        else next.delete(key);
      }
      return next;
    });
  };
  // Folds or unfolds without moving the turn being looked at, `anchor`: its prompt stays where it is, and one that
  // folds from above the view comes to the top of it.
  const foldTurns = (keys: string[], fold: boolean, anchor: HTMLElement): void => {
    const element = chat.current!;
    const top = anchor.getBoundingClientRect().top;
    const held = fold && keys.includes(anchor.dataset.turn!) ? Math.max(top, element.getBoundingClientRect().top) : top;
    // Rendered at once, so the view is put right before it is painted or followed to the end.
    flushSync(() => setTurns(keys, fold));
    element.scrollTop += anchor.getBoundingClientRect().top - held;
    heldView.note();
    // Only a view on the very end keeps following it: one merely near it, which is enough after a scroll, would be
    // pulled off the turn it holds. Said in the next frame, after that scroll's event and before the size observer.
    requestAnimationFrame(() => {
      measure();
      stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 2;
    });
  };
  const foldAll = (): void => {
    const keys = [...(allFolded ? folds : foldable).keys()];
    // A view that follows the end stays there.
    if (stickToBottom.current) {
      flushSync(() => setTurns(keys, !allFolded));
      jumpToLatest();
      return;
    }
    const element = chat.current!;
    const viewTop = element.getBoundingClientRect().top;
    const turns = [...element.querySelectorAll<HTMLElement>('.turn-block')];
    const inView = turns.find((turn) => turn.getBoundingClientRect().bottom > viewTop);
    // The view can be past the whole conversation, in a long queue under it.
    const anchor = inView === undefined ? turns.at(-1)! : inView;
    foldTurns(keys, !allFolded, anchor);
  };

  // The handoff actions for whoever holds the session now: inline on a wide screen, in the details sheet on a phone.
  const act = (message: ClientMessage): void => {
    setDetailsOpen(false);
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
  const limitNotice = limit === null ? null : limitText(limit, now);
  const title = summary === undefined ? 'New session' : titleOf(summary);
  // The model answering now, or the picked model until the next reply arrives, or the last reply's actual API model.
  const lastModel = answeringModel(ordered);
  let rawModel: string | undefined;
  if (streamingModel !== null) rawModel = streamingModel;
  else if (modelPending && settings.model !== null) rawModel = settings.model;
  else if (lastModel !== undefined) rawModel = lastModel;
  else if (settings.model !== null) rawModel = settings.model;
  const model = rawModel === undefined ? undefined : resolvedModelId(models, rawModel);
  // Null until it is set from the web, so until then it is the one the last reply was written with.
  const effort = settings.effort === null ? answeringEffort(ordered) : settings.effort;
  // A turn in progress has a clock of its own over the composer.
  const lastMoved = summary === undefined || state === 'running' || state === 'waiting' ? null : ago(summary.lastModified, now);
  const cloneOf = summary === undefined ? undefined : summary.cloneOf;

  // The session at the other end of a fork, one tap away; several of them are listed in the details.
  const related = parent === undefined ? clones : [parent, ...clones];
  let fork: ReactNode = null;
  if (related.length > 1) {
    fork = (
      <button className="session-fork" onClick={() => setDetailsOpen(true)}>
        <BranchIcon />
        {related.length} forks
      </button>
    );
  } else if (related.length === 1) {
    const relation = parent === undefined ? 'Fork:' : 'Fork of';
    fork = (
      <Link to={`/s/${related[0]!.sessionId}`} className="session-fork" title={`${relation} ${titleOf(related[0]!)}`}>
        <BranchIcon />
        <span className="fork-relation">{relation}</span>
        <span className="cut">{titleOf(related[0]!)}</span>
      </Link>
    );
  } else if (cloneOf !== undefined) {
    fork = (
      <span className="session-fork" title="Fork of a session that is gone">
        <BranchIcon />
        Fork
      </span>
    );
  }

  // The tasks run in the daemon's process for the session, so only a session it holds can control them.
  const taskControls: TaskControls | null =
    connected && owner === 'daemon'
      ? {
          onStop: (taskId) => send({ type: 'stopTask', sessionId, taskId }),
          onBackground: (toolUseId) => send({ type: 'backgroundTask', sessionId, toolUseId }),
        }
      : null;

  const agentPath = (step: Step): string | null => {
    const named = agentOf(step);
    if (named !== null) return `/s/${sessionId}/agent/${named}`;
    // An Agent call that has not answered yet names no agent; the list knows the agent by the call that started it.
    if (step.toolUseId === null || summary === undefined || summary.agents === undefined) return null;
    const listed = summary.agents.find((agent) => agent.toolUseId === step.toolUseId);
    return listed === undefined ? null : `/s/${sessionId}/agent/${listed.agentId}`;
  };

  const requestCard = (request: Request): ReactNode => (
    <RequestCard
      request={request}
      key={request.requestId}
      onAnswer={(result) => {
        stickToBottom.current = true;
        send({ type: 'answer', sessionId, requestId: request.requestId, result });
      }}
      onOpenImage={(src, name) => setImage({ src, name })}
      onError={setError}
    />
  );
  // The calls that stand in the conversation, where the card of one that waits on the owner is.
  const asking = new Set(segments.flatMap(stepsOf).map((step) => step.toolUseId));

  return (
    <main className="session">
      <header className="session-head">
        <Link to="/" className="back" aria-label="Sessions">
          <BackIcon />
        </Link>
        <div className="session-heading">
          <h1 className="session-title cut" title={title}>
            {title}
          </h1>
          {/* A phone shows the project, the model, the effort and the fork, led by the state when the session works or
              needs the owner. The rest of the line is for a wide screen, and is in the details sheet on a phone. */}
          <div className="session-line">
            <p className="session-facts">
              <span className="session-state" data-state={state}>
                {STATE_WORDS[state]}
                {held.length > 0 && <span className="session-held">{held}</span>}
              </span>
              {lastMoved !== null && <span className="session-time">{lastMoved}</span>}
              {summary !== undefined && summary.cwd.length > 0 && (
                <span className="session-project" title={summary.cwd}>
                  <span className="session-parent cut">
                    <bdi>{summary.cwd.slice(0, summary.cwd.lastIndexOf('/') + 1)}</bdi>
                  </span>
                  <span className="cut">{summary.cwd.slice(summary.cwd.lastIndexOf('/') + 1)}</span>
                </span>
              )}
              {summary !== undefined && summary.gitBranch !== undefined && (
                <span className="session-git">
                  <span className="cut">{summary.gitBranch}</span>
                </span>
              )}
              {model !== undefined && (
                <span className="session-model" title={model}>
                  <span className="cut">{modelName(models, model)}</span>
                </span>
              )}
              {effort !== undefined && <span title={`Effort: ${effort}`}>{effort}</span>}
              {fork}
            </p>
            <FavoriteButton sessionId={sessionId} favorite={favorites.get(sessionId)} placement="header" />
            {foldable.size > 0 && (
              <button
                className="icon-button fold-all"
                aria-label={allFolded ? 'Unfold all turns' : 'Fold all turns'}
                title={allFolded ? 'Unfold all turns' : 'Fold all turns'}
                onClick={foldAll}
              >
                {allFolded ? <UnfoldIcon /> : <FoldIcon />}
              </button>
            )}
          </div>
        </div>
        {actions.length > 0 && <div className="head-actions">{actions}</div>}
        <button className="icon-button head-more" aria-label="Session details and actions" onClick={() => setDetailsOpen(true)}>
          <MoreIcon />
        </button>
        <Sheet open={detailsOpen} title={title} className="sheet session-sheet" onClose={() => setDetailsOpen(false)}>
          <dl className="session-details">
            <dt>State</dt>
            <dd>
              {STATE_WORDS[state]}
              {held}
              {lastMoved !== null && ` · ${lastMoved}`}
            </dd>
            {summary !== undefined && summary.cwd.length > 0 && (
              <>
                <dt>Folder</dt>
                <dd>{summary.cwd}</dd>
              </>
            )}
            {summary !== undefined && summary.gitBranch !== undefined && (
              <>
                <dt>Branch</dt>
                <dd>{summary.gitBranch}</dd>
              </>
            )}
            {model !== undefined && (
              <>
                <dt>Model</dt>
                <dd>{model}</dd>
              </>
            )}
            {cloneOf !== undefined && (
              <>
                <dt>Fork of</dt>
                <dd>{parent === undefined ? 'a session that is gone' : <Link to={`/s/${parent.sessionId}`}>{titleOf(parent)}</Link>}</dd>
              </>
            )}
            {clones.length > 0 && (
              <>
                <dt>{clones.length === 1 ? 'Fork' : 'Forks'}</dt>
                {clones.map((clone) => (
                  <dd key={clone.sessionId}>
                    <Link to={`/s/${clone.sessionId}`}>{titleOf(clone)}</Link>
                  </dd>
                ))}
              </>
            )}
          </dl>
          {actions.length > 0 && <div className="sheet-actions">{actions}</div>}
        </Sheet>
      </header>

      <div className="chat-wrap">
        <div
          className="chat"
          ref={chat}
          onScroll={() => {
            stickToBottom.current = measure();
            heldView.note();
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
            <Conversation
              sessionId={sessionId}
              folder={folder}
              segments={segments}
              folding={{
                foldable,
                folded,
                onFold: (key, fold, turn) => foldTurns([key], fold, turn),
                onReveal: (key) => {
                  // The browser is scrolling to something in it, which following the end would undo.
                  stickToBottom.current = false;
                  setTurns([key], false);
                },
              }}
              tasks={tasks}
              taskControls={taskControls}
              pending={pending}
              retry={retry === null ? undefined : retryText(retry, now)}
              loaded={loaded}
              now={now}
              turnStartedAt={summary === undefined ? undefined : summary.turnStartedAt}
              agentPath={agentPath}
              requests={new Map(requests.map((request) => [request.toolUseId, requestCard(request)]))}
              onEditPrompt={
                connected && owner !== 'terminal'
                  ? (messageId, block, text) => {
                      stickToBottom.current = true;
                      send({ type: 'editPrompt', sessionId, messageId, block, text });
                    }
                  : null
              }
              onEditReply={
                connected && owner !== 'terminal' && pending === null && state !== 'conflict'
                  ? (messageId, block, text) => send({ type: 'editReply', sessionId, messageId, block, text })
                  : null
              }
              onOpenImage={(src, name) => setImage({ src, name })}
              onError={setError}
            />
            {/* A request whose call the conversation does not show, such as a subagent's. */}
            {requests.filter((request) => !asking.has(request.toolUseId)).map(requestCard)}
            {connected && loaded && owner === 'daemon' && (
              <>
                {stopped && (state === 'idle' || state === 'background') && (
                  <div className="notice">
                    Stopped
                    <button className="button" onClick={() => send({ type: 'continue', sessionId })}>Continue</button>
                  </div>
                )}
                {undoId !== null && (
                  <div className="notice">
                    Your last message was sent mid-turn.
                    <button
                      className="button"
                      onClick={() => {
                        if (!window.confirm('Move your last message back to the draft and continue the previous task? This stops the current turn and drops its reply. Actions already taken are not undone.')) return;
                        stickToBottom.current = true;
                        send({ type: 'undoAndContinue', sessionId, messageId: undoId });
                      }}
                    >
                      Undo &amp; continue
                    </button>
                  </div>
                )}
              </>
            )}
            {queued.map((prompt) => (
              <div className="queued" key={prompt.id}>
                <div className="said">
                  {prompt.text.length > 0 ? (
                    <Markdown text={prompt.text} typed sessionId={sessionId} onOpenImage={(src, name) => setImage({ src, name })} onError={setError} />
                  ) : (
                    `${prompt.attachments.length} attachments`
                  )}
                </div>
                <p className="queued-meta">
                  {pending === null ? 'Held because the turn was stopped' : 'Sends when this turn ends'}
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
                    <button className="text-button" onClick={() => editQueued(prompt)}>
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
        {requestOffScreen ? (
          <button className="button accent jump" onClick={follow}>
            Claude is waiting for you. Show the request
          </button>
        ) : (
          // A request on screen is where the owner is working; a control floating over its options would be in the way.
          away &&
          requests.length === 0 && (
            <button type="button" className="jump-latest" onClick={jumpToLatest} aria-label="Jump to latest" title="Jump to latest">
              <ArrowDownIcon />
            </button>
          )
        )}
      </div>

      <div className="composer-wrap">
        <RunningTray
          segments={segments}
          tasks={tasks}
          agentPath={agentPath}
          taskControls={taskControls}
          onShowStep={showStep}
        />
        {/* By the composer, not in the conversation, so they show however far it is scrolled. */}
        {retryNote.length > 0 && (
          <div className="notice" role="status">
            <span>{retryNote}</span>
            <button className="button" onClick={() => setRetryNote('')}>
              Dismiss
            </button>
          </div>
        )}
        {limitNotice !== null && (
          <div className="notice" role="status">
            <span>{limitNotice}</span>
            <button className="button" onClick={() => setLimit(null)}>
              Dismiss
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
        <Composer
          ref={composer}
          sessionId={sessionId}
          foldsAtRest
          commands={[FORK, BTW, RETRY, ...commands.filter((command) => !['fork', 'btw', 'retry'].includes(command.name))]}
          canPrompt={connected && owner !== 'terminal' && state !== 'conflict'}
          placeholder={placeholderFor(connected, state, owner, requests.length > 0)}
          suggestion={pending === null && suggestion.length > 0 ? suggestion : undefined}
          waiting={pending === 'waiting'}
          onQueue={owner === 'daemon' && pending !== null ? (text, attachments) => say('enqueue', text, attachments) : null}
          onEditLastQueued={lastQueued === undefined ? undefined : () => editQueued(lastQueued)}
          settings={
            owner === 'daemon'
              ? {
                  pickers: <SessionControls sessionId={sessionId} models={models} settings={settings} send={send} />,
                  summary: settingsSummary(models, settings),
                }
              : null
          }
          onSend={(text, attachments) => say('prompt', text, attachments)}
          onStop={() => send({ type: 'interrupt', sessionId })}
          onError={setError}
        />
      </div>
      {owner === 'daemon' && (
        <SessionControlShortcuts
          sessionId={sessionId}
          models={models}
          settings={settings}
          currentEffort={effort}
          send={send}
          onDone={() => composer.current!.focus()}
        />
      )}
      <BtwDialog
        sessionId={sessionId}
        folder={folder}
        btw={btw}
        now={now}
        onClose={closeBtw}
        onOpenImage={(src, name) => setImage({ src, name })}
        onError={setError}
      />
      <ImageViewer image={image} onClose={() => setImage(null)} />
    </main>
  );
}
