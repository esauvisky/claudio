import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import type {
  AnswerPayload,
  Attachment,
  ClientMessage,
  DaemonMessage,
  ModelInfo,
  SessionOwner,
  SessionState,
  SessionSummary,
  SlashCommand,
} from '@claudio/protocol';
import { api, uploadFile } from '../api.js';
import { type ChatBlock, type ChatItem, applyStreamEvent, toChatItem, upsertItem } from '../chat.js';
import { Connection } from '../ws.js';
import StateBadge from './StateBadge.js';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'bypassPermissions', 'auto', 'dontAsk'];
const MAX_IMAGES = 5;
const MAX_FILES = 10;
const STICK_TO_BOTTOM_PX = 120;

type Request = Extract<DaemonMessage, { type: 'request' }> & { status: string };

type Question = {
  question: string;
  header: string;
  multiSelect: boolean;
  options: Array<{ label: string; description: string }>;
};

type Permission = {
  toolName: string;
  input: unknown;
  canAlwaysAllow: boolean;
};

function Markdown({ text }: { text: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { async: false }));
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} />;
}

function Block({ block }: { block: ChatBlock }) {
  switch (block.type) {
    case 'text':
      return <Markdown text={block.text} />;
    case 'thinking':
      return (
        <details className="tool">
          <summary>Thinking</summary>
          <pre>{block.text}</pre>
        </details>
      );
    case 'tool_use':
      return (
        <details className="tool">
          <summary>
            {block.name} <span className="tool-preview">{block.preview}</span>
          </summary>
          <pre>{block.input}</pre>
        </details>
      );
    case 'tool_result':
      return (
        <details className={block.isError ? 'tool failed' : 'tool'}>
          <summary>{block.isError ? 'Tool error' : 'Tool result'}</summary>
          <pre>{block.text}</pre>
        </details>
      );
    case 'other':
      return <div className="muted mono">[{block.label}]</div>;
  }
}

function Message({ item }: { item: ChatItem }) {
  // A user row that only carries tool results is plumbing between Claude's steps, not something the user said.
  const said = item.role === 'user' && item.blocks.some((block) => block.type === 'text');
  return (
    <div className={said ? 'msg user' : 'msg'}>
      {item.blocks.map((block, index) => (
        <Block block={block} key={index} />
      ))}
    </div>
  );
}

function QuestionCard({ request, onAnswer }: { request: Request; onAnswer: (result: AnswerPayload) => void }) {
  const questions = (request.payload as { questions: Question[] }).questions;
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [written, setWritten] = useState<Record<string, string>>({});
  const open = request.status === 'pending';

  const pickedFor = (question: Question): string[] => picked[question.question] ?? [];
  const writtenFor = (question: Question): string => written[question.question] ?? '';
  const answerFor = (question: Question): string => writtenFor(question).trim() || pickedFor(question).join(', ');

  const toggle = (question: Question, label: string): void => {
    const current = pickedFor(question);
    const next = !question.multiSelect ? [label] : current.includes(label) ? current.filter((other) => other !== label) : [...current, label];
    setPicked({ ...picked, [question.question]: next });
  };

  return (
    <div className="request-card">
      {questions.map((question) => (
        <fieldset className="question" key={question.question} disabled={!open}>
          <legend className="question-text">{question.question}</legend>
          {question.options.map((option) => (
            <button
              type="button"
              className={pickedFor(question).includes(option.label) ? 'option selected' : 'option'}
              aria-pressed={pickedFor(question).includes(option.label)}
              key={option.label}
              onClick={() => toggle(question, option.label)}
            >
              <span className="option-label">{option.label}</span>
              <span className="option-desc">{option.description}</span>
            </button>
          ))}
          <input
            className="text-input"
            value={writtenFor(question)}
            onChange={(event) => setWritten({ ...written, [question.question]: event.target.value })}
            placeholder="Or write your own answer"
            aria-label={`Your own answer to: ${question.question}`}
          />
        </fieldset>
      ))}
      {open ? (
        <button
          className="primary"
          disabled={questions.some((question) => answerFor(question).length === 0)}
          onClick={() =>
            onAnswer({
              kind: 'question',
              answers: Object.fromEntries(questions.map((question) => [question.question, answerFor(question)])),
            })
          }
        >
          Send {questions.length === 1 ? 'answer' : 'answers'}
        </button>
      ) : (
        <div className="muted">{request.status}</div>
      )}
    </div>
  );
}

function PermissionCard({ request, onAnswer }: { request: Request; onAnswer: (result: AnswerPayload) => void }) {
  const permission = request.payload as Permission;
  return (
    <div className="request-card">
      <div className="question-text">
        Claude wants to use <span className="mono">{permission.toolName}</span>
      </div>
      <pre className="tool-input">{JSON.stringify(permission.input, null, 2)}</pre>
      {request.status === 'pending' ? (
        <div className="request-actions">
          <button className="primary" onClick={() => onAnswer({ kind: 'permission', behavior: 'allow', alwaysAllow: false })}>
            Allow once
          </button>
          {permission.canAlwaysAllow && (
            <button className="ghost" onClick={() => onAnswer({ kind: 'permission', behavior: 'allow', alwaysAllow: true })}>
              Always allow
            </button>
          )}
          <button className="ghost" onClick={() => onAnswer({ kind: 'permission', behavior: 'deny', alwaysAllow: false })}>
            Deny
          </button>
        </div>
      ) : (
        <div className="muted">{request.status}</div>
      )}
    </div>
  );
}

export default function Session({ sessionId, summary }: { sessionId: string; summary: SessionSummary | undefined }) {
  const [items, setItems] = useState<ChatItem[]>([]);
  const [writing, setWriting] = useState<ChatBlock[]>([]);
  const [state, setState] = useState<SessionState>('stored');
  const [owner, setOwner] = useState<SessionOwner>('none');
  const [requests, setRequests] = useState<Request[]>([]);
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [takeOverPending, setTakeOverPending] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);

  const connection = useRef<Connection>(null);
  const chat = useRef<HTMLElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const stickToBottom = useRef(true);

  const onMessage = (message: DaemonMessage): void => {
    switch (message.type) {
      case 'event': {
        const payload = message.message as { type: string; subtype?: string; event?: never };
        if (payload.type === 'stream_event') {
          setWriting((blocks) => applyStreamEvent(blocks, payload.event!));
          return;
        }
        const item = toChatItem(payload);
        if (item === null) return;
        setItems((current) => upsertItem(current, item));
        if (item.role === 'assistant') setWriting([]);
        return;
      }
      case 'sessionState':
        setState(message.state);
        setOwner(message.owner);
        if (message.owner !== 'terminal') setTakeOverPending(false);
        if (message.state === 'idle' || message.state === 'stored') setWriting([]);
        return;
      case 'request':
        setRequests((current) => [...current.filter((request) => request.requestId !== message.requestId), { ...message, status: 'pending' }]);
        return;
      case 'requestResolved':
        setRequests((current) =>
          current.map((request) => (request.requestId === message.requestId ? { ...request, status: message.status } : request)),
        );
        return;
      case 'commands':
        setCommands(message.commands);
        setModels(message.models);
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
        const stored = history.map(toChatItem).filter((item) => item !== null);
        setItems((current) => current.reduce(upsertItem, stored));
      },
      (caught: unknown) => setError(String(caught)),
    );

    const live = new Connection({
      onOpen: () => {
        live.send({ type: 'watch', sessionId });
        live.send({ type: 'visibility', sessionId, visible: document.visibilityState === 'visible' });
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

  useLayoutEffect(() => {
    if (stickToBottom.current) chat.current!.scrollTop = chat.current!.scrollHeight;
  }, [items, writing, requests]);

  const send = (message: ClientMessage): void => {
    setError('');
    connection.current!.send(message);
  };

  const sendPrompt = (): void => {
    send({ type: 'prompt', sessionId, text: draft.trim(), attachments });
    stickToBottom.current = true;
    setDraft('');
    setAttachments([]);
  };

  const attach = async (files: File[]): Promise<void> => {
    const added: Attachment[] = [];
    for (const file of files) {
      const upload = await uploadFile(sessionId, file);
      added.push(
        file.type.startsWith('image/')
          ? { kind: 'image', path: upload.path, mediaType: upload.mediaType }
          : { kind: 'file', path: upload.path, name: upload.name },
      );
    }
    const next = [...attachments, ...added];
    const images = next.filter((attachment) => attachment.kind === 'image').length;
    if (images > MAX_IMAGES || next.length - images > MAX_FILES) {
      setError(`A message takes at most ${MAX_IMAGES} images and ${MAX_FILES} files.`);
      return;
    }
    setAttachments(next);
  };

  const slashQuery = /^\/(\S*)$/.exec(draft)?.[1];
  const slashMatches =
    slashQuery === undefined
      ? []
      : commands.filter((command) => [command.name, ...(command.aliases ?? [])].some((name) => name.startsWith(slashQuery)));

  const daemonOwned = owner === 'daemon';
  const canPrompt = connected && owner !== 'terminal' && state !== 'conflict';
  const busy = state === 'running' || state === 'waiting';
  const empty = draft.trim().length === 0 && attachments.length === 0;

  return (
    <div className="session-shell">
      <header className="session-head">
        <div className="session-head-top">
          <a className="back-link" href="/">
            ← Sessions
          </a>
          <StateBadge state={state} owner={owner} />
        </div>
        <h1 className="session-title">{summary === undefined ? 'New session' : summary.title}</h1>
        {summary !== undefined && <div className="session-meta mono">{summary.cwd}</div>}
        {owner === 'none' && <div className="session-meta mono">claude --resume {sessionId}</div>}

        <div className="session-controls">
          {daemonOwned && (
            <>
              <select aria-label="Model" defaultValue="" onChange={(event) => send({ type: 'setModel', sessionId, model: event.target.value })}>
                <option value="" disabled>
                  Model
                </option>
                {models.map((model) => (
                  <option value={model.value} key={model.value}>
                    {model.displayName}
                  </option>
                ))}
              </select>
              <select aria-label="Effort" defaultValue="" onChange={(event) => send({ type: 'setEffort', sessionId, effort: event.target.value })}>
                <option value="" disabled>
                  Effort
                </option>
                {EFFORTS.map((effort) => (
                  <option key={effort}>{effort}</option>
                ))}
              </select>
              <select
                aria-label="Permission mode"
                defaultValue=""
                onChange={(event) => send({ type: 'setPermissionMode', sessionId, permissionMode: event.target.value })}
              >
                <option value="" disabled>
                  Permissions
                </option>
                {PERMISSION_MODES.map((mode) => (
                  <option key={mode}>{mode}</option>
                ))}
              </select>
              <button className="ghost" onClick={() => send({ type: 'release', sessionId })}>
                Release to terminal
              </button>
            </>
          )}
          {owner === 'none' && connected && (
            <button className="ghost" onClick={() => send({ type: 'open', sessionId })}>
              Resume here
            </button>
          )}
          {owner === 'terminal' && state !== 'conflict' && !takeOverPending && (
            <button
              className="primary"
              onClick={() => {
                if (window.confirm('Take over this session? The terminal that has it open will be closed.')) send({ type: 'takeOver', sessionId });
              }}
            >
              {state === 'idle' ? 'Take over' : 'Take over when this turn ends'}
            </button>
          )}
        </div>
      </header>

      {!connected && <div className="banner">Reconnecting to the computer…</div>}
      {state === 'conflict' && (
        <div className="banner">This session is open in more than one place. Close the extra terminal before continuing here.</div>
      )}
      {takeOverPending && (
        <div className="banner">
          <span>Taking over when the terminal finishes this turn. Its output keeps streaming below.</span>
          <button className="ghost" onClick={() => send({ type: 'takeOverCancel', sessionId })}>
            Cancel
          </button>
        </div>
      )}
      {error.length > 0 && <div className="error">{error}</div>}

      <main
        className="chat"
        ref={chat}
        onScroll={(event) => {
          const element = event.currentTarget;
          stickToBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_TO_BOTTOM_PX;
        }}
      >
        {items.map((item) => (
          <Message item={item} key={item.id} />
        ))}
        {writing.length > 0 && <Message item={{ id: 'writing', role: 'assistant', blocks: writing }} />}
        {requests.map((request) =>
          request.kind === 'question' ? (
            <QuestionCard
              request={request}
              key={request.requestId}
              onAnswer={(result) => send({ type: 'answer', sessionId, requestId: request.requestId, result })}
            />
          ) : (
            <PermissionCard
              request={request}
              key={request.requestId}
              onAnswer={(result) => send({ type: 'answer', sessionId, requestId: request.requestId, result })}
            />
          ),
        )}
      </main>

      <footer className="composer">
        {slashMatches.length > 0 && (
          <div className="slash-menu">
            {slashMatches.map((command) => (
              <button className="slash-row" key={command.name} onClick={() => setDraft(`/${command.name} `)}>
                <span className="mono">
                  /{command.name} {command.argumentHint}
                </span>
                <span className="slash-desc">{command.description}</span>
              </button>
            ))}
          </div>
        )}
        {attachments.length > 0 && (
          <div className="attachment-tray">
            {attachments.map((attachment) => (
              <span className="attachment-chip" key={attachment.path}>
                {attachment.kind === 'image' ? 'Image' : attachment.name}
                <button
                  className="chip-remove"
                  aria-label="Remove attachment"
                  onClick={() => setAttachments(attachments.filter((other) => other !== attachment))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <textarea
          className="composer-input"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends only with a hardware keyboard; on a touch keyboard it has to stay a line break.
            if (event.key !== 'Enter' || event.shiftKey || window.matchMedia('(pointer: coarse)').matches) return;
            event.preventDefault();
            if (canPrompt && !empty) sendPrompt();
          }}
          placeholder={owner === 'terminal' ? 'Take over to message Claude from here' : 'Message Claude, or type / for commands'}
          aria-label="Message"
          disabled={!canPrompt}
          rows={2}
        />
        <div className="composer-row">
          <button className="ghost" disabled={!canPrompt} onClick={() => filePicker.current!.click()}>
            Attach
          </button>
          <input
            ref={filePicker}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              attach([...event.target.files!]).catch((caught: unknown) => setError(String(caught)));
              event.target.value = '';
            }}
          />
          <div className="composer-actions">
            {daemonOwned && busy && (
              <button className="ghost" onClick={() => send({ type: 'interrupt', sessionId })}>
                Stop
              </button>
            )}
            <button className="primary" disabled={!canPrompt || empty} onClick={sendPrompt}>
              Send
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
