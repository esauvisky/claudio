import { memo, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { type Picture, type Segment, type Step, activityWords, currentTurnSteps, summarizeTurn } from '../chat.js';
import { ChevronIcon } from '../icons.js';
import { clock, useNow } from '../time.js';

const COPIED_MS = 2000;

export type OpenImage = (src: string, name: string) => void;

export const pictureSrc = (picture: Picture): string => `data:${picture.mediaType};base64,${picture.data}`;

// A reply can point at an image on the computer by path; the daemon serves it from the session's folder or /tmp.
function filesUrl(sessionId: string, path: string): string {
  return `/api/files?session=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(path)}`;
}

function flashCopied(button: HTMLElement, label: string): void {
  button.textContent = 'Copied';
  setTimeout(() => {
    button.textContent = label;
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
    .replaceAll('<pre>', '<div class="code"><button type="button" class="code-copy">Copy</button><pre>')
    .replaceAll('</pre>', '</pre></div>');
  return (
    <div
      className="md"
      dangerouslySetInnerHTML={{ __html: html }}
      onClick={(event) => {
        const target = event.target as HTMLElement;
        const copy = target.closest<HTMLButtonElement>('.code-copy');
        if (copy !== null) {
          void navigator.clipboard.writeText(copy.nextElementSibling!.textContent!).then(() => flashCopied(copy, 'Copy'));
          return;
        }
        if (target instanceof HTMLImageElement) onOpenImage(target.src, target.alt);
      }}
    />
  );
});

function CopyReply({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      className="text-button reply-copy"
      onClick={() =>
        void navigator.clipboard.writeText(text).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), COPIED_MS);
        })
      }
    >
      {copied ? 'Copied' : 'Copy'}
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
        <button className="thumb" key={index} onClick={() => onOpenImage(pictureSrc(picture), name)} aria-label={`Open image ${index + 1} from ${name}`}>
          <img src={pictureSrc(picture)} alt="" />
        </button>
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
        <button className="shown-image" key={index} onClick={() => onOpenImage(pictureSrc(picture), name)} aria-label={`Open ${name} full screen`}>
          <img src={pictureSrc(picture)} alt={name} />
        </button>
      ))}
      <figcaption>{name}</figcaption>
    </figure>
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
  // The state of the turn in progress, here or in the terminal that holds the session.
  pending: Pending;
  loaded: boolean;
  turnStartedAt: number | undefined;
  onOpenImage: OpenImage;
};

export default function Conversation({ sessionId, segments, pending, loaded, turnStartedAt, onOpenImage }: Props) {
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

  // Copy sits under the last reply of each turn: the answer, not the narration on the way to it.
  const answers = new Set<string>();
  let answered = false;
  for (const segment of segments.toReversed()) {
    if (segment.kind === 'said') answered = false;
    if (segment.kind !== 'reply' || answered) continue;
    answers.add(segment.key);
    answered = true;
  }

  segments.forEach((segment, index) => {
    switch (segment.kind) {
      case 'said':
        closeTurn(segment.key);
        shown.push(
          <p className="said" key={segment.key}>
            {segment.text}
          </p>,
        );
        return;
      case 'picture':
        shown.push(
          <button className="said-picture" key={segment.key} onClick={() => onOpenImage(pictureSrc(segment.picture), 'Your image')} aria-label="Open your image">
            <img src={pictureSrc(segment.picture)} alt="" />
          </button>,
        );
        return;
      case 'reply':
        shown.push(
          <div className="reply" key={segment.key}>
            <Markdown text={segment.text} sessionId={sessionId} onOpenImage={onOpenImage} />
            {answers.has(segment.key) && <CopyReply text={segment.text} />}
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
        shown.push(
          <div className="tools" key={segment.key}>
            {steps.map((step) =>
              step.kind === 'image' ? (
                <ShownImage step={step} onOpenImage={onOpenImage} key={step.key} />
              ) : (
                <ToolRow step={step} pending={own} onOpenImage={onOpenImage} key={step.key} />
              ),
            )}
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
