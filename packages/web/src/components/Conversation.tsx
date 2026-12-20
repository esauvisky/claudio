import { memo, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { type Picture, type Segment, type Step, type Task, activityName, activityWords, currentTurnSteps, summarizeTurn } from '../chat.js';
import { CheckIcon, ChevronIcon, CopyIcon } from '../icons.js';
import { clock, useNow } from '../time.js';

const COPIED_MS = 2000;

export type OpenImage = (src: string, name: string) => void;

// A reply can point at an image on the computer by path; the daemon serves it from the session's folder or /tmp.
function filesUrl(sessionId: string, path: string): string {
  return `/api/files?session=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(path)}`;
}

// The same two drawings as CopyIcon and CheckIcon, as markup: a code block's control is added to sanitised HTML.
const CODE_COPY =
  '<button type="button" class="copy code-copy" aria-label="Copy code" title="Copy code">' +
  '<svg class="copy-idle" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
  '<rect x="5.75" y="5.75" width="8" height="8" rx="1.75"/><path d="M10.25 3.5V3A1.25 1.25 0 0 0 9 1.75H3A1.25 1.25 0 0 0 1.75 3v6A1.25 1.25 0 0 0 3 10.25h.5"/></svg>' +
  '<svg class="copy-done" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
  '<path d="M3 8.5l3.25 3.25L13 4.75"/></svg></button>';

function flashCopied(button: HTMLElement): void {
  button.dataset.copied = 'true';
  setTimeout(() => {
    delete button.dataset.copied;
  }, COPIED_MS);
}

// Memoised because a streaming reply re-renders the whole conversation on every delta.
const Markdown = memo(function Markdown({ text, sessionId, onOpenImage }: { text: string; sessionId: string; onOpenImage: OpenImage }) {
  const parsed = marked.parse(text, {
    async: false,
    walkTokens: (token) => {
      if (token.type === 'image' && !/^(https?|data):/.test(token.href)) token.href = filesUrl(sessionId, token.href);
    },
  });
  // Added after sanitising, so the copy control is the app's own markup and not something a reply can forge.
  const html = DOMPurify.sanitize(parsed)
    .replaceAll('<pre>', `<div class="code">${CODE_COPY}<pre>`)
    .replaceAll('</pre>', '</pre></div>')
    // A link in a reply opens beside Claudio, never in its place.
    .replaceAll('<a ', '<a target="_blank" rel="noopener noreferrer" ');
  return (
    <div
      className="md"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        const copy = target.closest<HTMLButtonElement>('.code-copy');
        if (copy !== null) {
          void navigator.clipboard.writeText(copy.nextElementSibling!.textContent!).then(() => flashCopied(copy));
          return;
        }
        if (target instanceof HTMLImageElement) onOpenImage(target.src, target.alt);
      }}
    />
  );
});

// The copy control of a message: an icon that shows while the pointer is over the message, or focus is in it.
function CopyText({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="copy message-copy"
      aria-label={copied ? 'Copied' : label}
      title={copied ? 'Copied' : label}
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), COPIED_MS);
        })
      }
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}

// What an unanswered tool call is doing: running, waiting on the user, or null once its turn is over.
export type Pending = 'running' | 'waiting' | null;

// A finished step says nothing: only the ones that failed, are running or never answered stand out.
// A call waiting on the user says nothing either: the request card under it does.
function StepStatus({ step, pending }: { step: Step; pending: Pending }) {
  if (step.kind === 'thinking' || pending === 'waiting') return null;
  if (step.result === null) {
    return <span className={pending === 'running' ? 'tool-status running' : 'tool-status'}>{pending === null ? 'no result' : pending}</span>;
  }
  if (step.result.isError) return <span className="tool-status failed">failed</span>;
  return null;
}

// A tool's arguments, one row each: text as text with its line breaks, anything nested as JSON.
export function Fields({ args }: { args: Record<string, unknown> }) {
  return (
    <div className="fields">
      {Object.entries(args).map(([name, value]) => (
        <div className="kv" key={name}>
          <span className="kv-key">{name}</span>
          <span className="kv-text">{typeof value === 'string' ? value : JSON.stringify(value, null, 2)}</span>
        </div>
      ))}
    </div>
  );
}

function StepPreview({ step }: { step: Step }) {
  if (step.kind === 'thinking') return <span className="tool-preview">{step.preview}</span>;
  // A path is cut at its head, one whole folder at a time, so the file name survives in a narrow column.
  if (step.preview.includes('/') && !step.preview.includes(' ')) {
    return (
      <span className="tool-preview path">
        <bdi>
          {step.preview.split(/(?<=\/)/).map((part, index) => (
            <span className="path-part" key={index}>
              {part}
            </span>
          ))}
        </bdi>
      </span>
    );
  }
  return <span className="tool-preview">{step.preview}</span>;
}

function Thumbs({ pictures, name, onOpenImage }: { pictures: Picture[]; name: string; onOpenImage: OpenImage }) {
  return (
    <div className="thumbs">
      {pictures.map((picture, index) => (
        <button className="thumb" key={index} onClick={() => onOpenImage(picture.src, name)} aria-label={`Open image ${index + 1} from ${name}`}>
          <img src={picture.src} alt="" />
        </button>
      ))}
    </div>
  );
}

function duration(ms: number): string {
  return clock(0, ms);
}

// How a task a tool call started is getting on: whether it still runs, what it is doing, how far it got.
function TaskLine({ task }: { task: Task }) {
  const doing = task.summary ?? (task.status === 'running' && task.lastTool !== null ? activityName(task.lastTool) : null);
  return (
    <p className="task" data-status={task.status}>
      <span className="task-status">{task.status}</span>
      <span className="task-text">
        <span className="task-description">{task.description}</span>
        {doing !== null && <span className="task-doing"> · {doing}</span>}
      </span>
      <span className="task-meta">
        {task.toolUses} {task.toolUses === 1 ? 'tool' : 'tools'} · {duration(task.durationMs)}
      </span>
    </p>
  );
}

// The tasks the given steps started, in the order the steps ran.
function TaskLines({ steps, tasks }: { steps: Step[]; tasks: Map<string, Task> }) {
  const started = steps.flatMap((step) => {
    const task = step.toolUseId === null ? undefined : tasks.get(step.toolUseId);
    return task === undefined ? [] : [{ key: step.key, task }];
  });
  if (started.length === 0) return null;
  return (
    <div className="tasks">
      {started.map(({ key, task }) => (
        <TaskLine task={task} key={key} />
      ))}
    </div>
  );
}

// One tool call, or one stretch of thinking: a row that opens to its arguments and its result. Images a
// tool returned show under the row without opening it.
function ToolRow({ step, pending, onOpenImage }: { step: Step; pending: Pending; onOpenImage: OpenImage }) {
  return (
    <div className="step">
      <details className="tool">
        <summary>
          <span className="tool-name">{step.name}</span>
          <StepPreview step={step} />
          <StepStatus step={step} pending={pending} />
          <ChevronIcon className="tool-chevron" />
        </summary>
        {Object.keys(step.args).length > 0 ? <Fields args={step.args} /> : step.input.length > 0 && <pre>{step.input}</pre>}
        {step.result !== null && step.result.text.length > 0 && (
          <>
            <p className="tool-label">{step.result.isError ? 'Error' : 'Result'}</p>
            <pre>{step.result.text}</pre>
          </>
        )}
      </details>
      {step.result !== null && step.result.pictures.length > 0 && <Thumbs pictures={step.result.pictures} name={step.name} onOpenImage={onOpenImage} />}
    </div>
  );
}

// An image Claude put in front of the owner with the show-image tool: shown at the width of the column.
function ShownImage({ step, onOpenImage }: { step: Step; onOpenImage: OpenImage }) {
  const caption = step.args.caption as string | undefined;
  const name = caption ?? step.preview;
  if (step.result === null) return <p className="quiet">Claude is showing you {step.preview}…</p>;
  if (step.result.isError) {
    return (
      <p className="notice error" role="alert">
        Claude could not show {step.preview}. {step.result.text}
      </p>
    );
  }
  return (
    <figure className="shown">
      {step.result.pictures.map((picture, index) => (
        <button className="shown-image" key={index} onClick={() => onOpenImage(picture.src, name)} aria-label={`Open ${name} full screen`}>
          <img src={picture.src} alt={name} />
        </button>
      ))}
      <figcaption>{name}</figcaption>
    </figure>
  );
}

// A finished run of work, folded into one line: how many steps, which tools, and how many failed. Opens to the rows.
// The tasks its steps started stay in view under the line, since they can outlast it.
function WorkGroup({ steps, tasks, onOpenImage }: { steps: Step[]; tasks: Map<string, Task>; onOpenImage: OpenImage }) {
  const byName = Map.groupBy(steps, (step) => step.name);
  const failed = steps.filter((step) => step.result !== null && step.result.isError).length;
  return (
    <>
    <details className="turn work-group">
      <summary>
        <span>
          {steps.length} {steps.length === 1 ? 'step' : 'steps'}
        </span>
        <span className="work-tools"> · {[...byName].map(([name, list]) => (list.length === 1 ? name : `${name} ${list.length}`)).join(' · ')}</span>
        {failed > 0 && <span className="turn-failed"> · {failed} failed</span>}
        <ChevronIcon className="tool-chevron" />
      </summary>
      <div className="tools">
        {steps.map((step) => (
          <ToolRow step={step} pending={null} onOpenImage={onOpenImage} key={step.key} />
        ))}
      </div>
    </details>
    <TaskLines steps={steps} tasks={tasks} />
    </>
  );
}

function TurnSummaryLine({ steps }: { steps: Step[] }) {
  const { files, commands, failed } = summarizeTurn(steps);
  if (files.length === 0 && commands.length === 0) return null;
  const parts = [
    files.length > 0 && `${files.length} ${files.length === 1 ? 'file' : 'files'} changed`,
    commands.length > 0 && `${commands.length} ${commands.length === 1 ? 'command' : 'commands'}`,
  ].filter((part) => part !== false);
  return (
    <details className="turn">
      <summary>
        <span>{parts.join(' · ')}</span>
        {failed > 0 && <span className="turn-failed"> · {failed} failed</span>}
        <ChevronIcon className="tool-chevron" />
      </summary>
      {files.length > 0 && (
        <ul className="turn-list" aria-label="Files changed">
          {files.map((file) => (
            <li key={file}>{file}</li>
          ))}
        </ul>
      )}
      {commands.length > 0 && (
        <ul className="turn-list mono" aria-label="Commands run">
          {commands.map((command, index) => (
            <li key={index}>{command}</li>
          ))}
        </ul>
      )}
    </details>
  );
}

// Ticks on its own, so the conversation above it is not re-rendered every second.
function WorkingLine({ segments, turnStartedAt }: { segments: Segment[]; turnStartedAt: number | undefined }) {
  const now = useNow(1000);
  const last = currentTurnSteps(segments).at(-1);
  const doing = last !== undefined && last.kind !== 'thinking' && last.result === null ? activityWords(last.tool, last.preview) : null;
  return (
    <p className="working" role="status">
      <span className="working-pulse">Claude is working</span>
      {doing !== null && <span className="working-doing"> · {doing}</span>}
      {turnStartedAt !== undefined && <span className="working-clock"> · {clock(turnStartedAt, now)}</span>}
    </p>
  );
}

type Props = {
  sessionId: string;
  segments: Segment[];
  // The tasks tool calls started, keyed by the id of the call.
  tasks: Map<string, Task>;
  // The state of the turn in progress, here or in the terminal that holds the session.
  pending: Pending;
  loaded: boolean;
  turnStartedAt: number | undefined;
  onOpenImage: OpenImage;
};

export default function Conversation({ sessionId, segments, tasks, pending, loaded, turnStartedAt, onOpenImage }: Props) {
  if (segments.length === 0 && !loaded) {
    return (
      <div className="skeleton" aria-label="Loading the conversation">
        <span />
        <span />
        <span />
      </div>
    );
  }
  if (segments.length === 0) {
    return (
      <p className="empty">
        Nothing said yet. This session runs with the same settings, skills and MCP servers as <code>claude</code> started in its folder. Type{' '}
        <code>/</code> to list its commands.
      </p>
    );
  }

  // A turn's summary closes it: it goes before the owner's next message, and after the last turn once it is over.
  const shown: React.ReactNode[] = [];
  let turnSteps: Step[] = [];
  const closeTurn = (key: string): void => {
    if (turnSteps.length > 0) shown.push(<TurnSummaryLine steps={turnSteps} key={`turn-${key}`} />);
    turnSteps = [];
  };

  segments.forEach((segment, index) => {
    switch (segment.kind) {
      case 'said':
        closeTurn(segment.key);
        shown.push(
          <div className="said-row" key={segment.key}>
            {segment.text.length > 0 && <CopyText text={segment.text} label="Copy your message" />}
            <div className="said">
              {segment.text.length > 0 && <p>{segment.text}</p>}
              {segment.attachments.length > 0 && (
                <div className="said-attachments">
                  {segment.attachments.map(({ name, picture }, index) =>
                    picture === null ? (
                      <span className="said-file" key={index}>
                        {name}
                      </span>
                    ) : (
                      <button className="thumb" key={index} title={name} onClick={() => onOpenImage(picture.src, name)} aria-label={`Open ${name}`}>
                        <img src={picture.src} alt="" />
                      </button>
                    ),
                  )}
                </div>
              )}
            </div>
          </div>,
        );
        return;
      case 'reply':
        shown.push(
          <div className="reply" key={segment.key}>
            <Markdown text={segment.text} sessionId={sessionId} onOpenImage={onOpenImage} />
            <CopyText text={segment.text} label="Copy this reply" />
          </div>,
        );
        return;
      case 'note':
        shown.push(
          <p className="quiet" key={segment.key}>
            [{segment.label}]
          </p>,
        );
        return;
      case 'work': {
        turnSteps = [...turnSteps, ...segment.steps];
        const own = index === segments.length - 1 ? pending : null;
        // A question still waiting for its answer is shown as the request card, not also as a row above it.
        const steps = segment.steps.filter((step) => !(own === 'waiting' && step.name === 'Question' && step.result === null));
        // Only the run that is happening right now shows its rows. Once a reply follows it, or the turn is over,
        // it folds into one line; an image Claude showed the owner stays in view.
        if (own === null) {
          const rows = steps.filter((step) => step.kind !== 'image');
          if (rows.length > 0) shown.push(<WorkGroup steps={rows} tasks={tasks} onOpenImage={onOpenImage} key={segment.key} />);
          for (const step of steps.filter((step) => step.kind === 'image')) {
            shown.push(<ShownImage step={step} onOpenImage={onOpenImage} key={step.key} />);
          }
          return;
        }
        shown.push(
          <div className="tools" key={segment.key}>
            {steps.map((step) =>
              step.kind === 'image' ? (
                <ShownImage step={step} onOpenImage={onOpenImage} key={step.key} />
              ) : (
                <ToolRow step={step} pending={own} onOpenImage={onOpenImage} key={step.key} />
              ),
            )}
            <TaskLines steps={steps} tasks={tasks} />
          </div>,
        );
      }
    }
  });
  if (pending === null) closeTurn('last');

  return (
    <>
      {shown}
      {pending === 'running' && <WorkingLine segments={segments} turnStartedAt={turnStartedAt} />}
    </>
  );
}
