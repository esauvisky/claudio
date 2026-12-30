import { type CSSProperties, Fragment, type MouseEvent, type ReactNode, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { type Token, marked } from 'marked';
import { postJson } from '../api.js';
import { type Picture, type Segment, type Step, type Task, type Trail, type TurnGroup, activityName, foldTrails, groupTurns, stepsOf } from '../chat.js';
import { CheckIcon, ChevronIcon, CopyIcon, PencilIcon } from '../icons.js';
import { Link } from '../nav.js';
import { clock, fullTime, shortDuration, stamp, useNow } from '../time.js';
import AskedCard from './AskedCard.js';
import TaskActions, { type TaskControls } from './TaskActions.js';
import WorkflowCard from './WorkflowCard.js';

const COPIED_MS = 2000;

// GFM also strikes through single tildes, which replies use for "approximately" (~3 min). Only ~~text~~ strikes.
marked.use({
  tokenizer: {
    del(src) {
      const match = /^~~(?=[^\s~])([\s\S]*?[^\s~])~~(?!~)/.exec(src);
      if (match === null) return undefined;
      const text = match[1]!;
      return { type: 'del', raw: match[0], text, tokens: this.lexer.inlineTokens(text) };
    },
  },
});

// "[Image #1]: broken" is a sentence, not the address of a link: read as one, the line would be gone from the message.
marked.use({
  tokenizer: {
    def() {
      return this.options.breaks === true ? undefined : false;
    },
  },
});

// A fence names its language in its first word; a bare fence is guessed, and a language outside highlight.js's
// common set stays plain.
marked.use({
  renderer: {
    code({ text, lang }) {
      const language = lang === undefined ? '' : lang.split(/\s/)[0]!;
      if (language === '') return `<pre><code class="hljs">${hljs.highlightAuto(text).value}</code></pre>\n`;
      if (hljs.getLanguage(language) === undefined) return false;
      return `<pre><code class="hljs language-${language}">${hljs.highlight(text, { language }).value}</code></pre>\n`;
    },
  },
});

export type OpenImage = (src: string, name: string) => void;

// A reply can point at an image or file on the computer by path; the daemon serves it or opens it on the desktop.
function filesUrl(sessionId: string, path: string): string {
  return `/api/files?session=${encodeURIComponent(sessionId)}&path=${encodeURIComponent(path)}`;
}

// The daemon's list of playable extensions is the same.
const PLAYABLE = { audio: /\.(mp3|m4a|ogg|opus|wav|flac|aac)$/i, video: /\.(mp4|webm|mov)$/i };

type Media = { kind: 'audio' | 'video'; src: string; name: string };

// The player a link or image address calls for. A web address may carry a query after the file's name; a path may not.
function mediaKind(href: string): Media['kind'] | undefined {
  const path = /^https?:/.test(href) ? href.split(/[?#]/)[0]! : href;
  return (['audio', 'video'] as const).find((kind) => PLAYABLE[kind].test(path));
}

// The last part of an address, percent escapes decoded. URLSearchParams takes a stray % as written instead of throwing.
function mediaName(href: string): string {
  const last = href.split('/').pop()!.replaceAll('+', '%2B').replaceAll('&', '%26');
  return new URLSearchParams(`name=${last}`).get('name')!;
}

// Nothing plays until asked, and only the metadata is fetched. A file the browser cannot play takes its player with
// it, which leaves the link in the text.
function Player({ kind, src, name }: Media) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  const Element = kind;
  return (
    // A drag along the seek bar is the player's, not the message's slide.
    <figure className="player" onPointerDown={(event) => event.stopPropagation()}>
      <Element
        controls
        preload="metadata"
        playsInline
        src={src}
        aria-label={name}
        onError={(event) => {
          const { code, message } = event.currentTarget.error!;
          console.warn(`cannot play ${src}: media error ${code} ${message}`);
          setFailed(true);
        }}
      />
      <figcaption>
        {/* A browser ignores `download` for another origin's file, which then opens beside Claudio. */}
        <a href={src} download={name} target="_blank" rel="noopener noreferrer">
          {name}
        </a>
      </figcaption>
    </figure>
  );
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

// Questions, and what the owner types, are mostly plain text, where <name> is a placeholder and __DEV__ a name: both show as typed.
function showAsTyped(token: Token): void {
  if (token.type === 'html' || (token.type === 'strong' && token.raw.startsWith('__'))) {
    Object.assign(token, { type: 'text', text: token.raw, tokens: undefined });
  }
}

// The label or description of an option: only what fits inside a line, and no links, since the whole option is one control.
export function optionHtml(text: string): string {
  return DOMPurify.sanitize(marked.parseInline(text, { async: false, walkTokens: showAsTyped }), {
    ALLOWED_TAGS: ['strong', 'em', 'del', 'code'],
    ALLOWED_ATTR: [],
  });
}

// Memoised because a streaming reply re-renders the whole conversation on every delta.
export const Markdown = memo(function Markdown({
  text,
  typed = false,
  writing = false,
  sessionId,
  onOpenImage,
  onError,
}: {
  text: string;
  // A question or the owner's own words: line breaks are kept, and what looks like HTML shows as typed.
  typed?: boolean;
  // The reply is still streaming.
  writing?: boolean;
  sessionId: string;
  onOpenImage: OpenImage;
  onError: (message: string) => void;
}) {
  const tokens = marked.lexer(text, { ...marked.defaults, breaks: typed });
  // The markdown is cut after each top-level block that names a media file, and its players go there as elements of
  // their own: any render may write the markup anew, and a player inside it would start over. A streaming reply gets its
  // players once it is written, since the finished message replaces the one being written.
  const parts: { html: string; media: Media[] }[] = [];
  const played = new Set<string>();
  let from = 0;
  tokens.forEach((block, index) => {
    const media: Media[] = [];
    marked.walkTokens([block], (token) => {
      if (typed) showAsTyped(token);
      if (token.type !== 'link' && token.type !== 'image') return;
      const image = token.type === 'image';
      const href = token.href;
      const kind = mediaKind(href);
      // A media link written as a bare path is a file on the computer, as an image written that way is.
      const onComputer = image
        ? !/^(https?|data):/.test(href)
        : href.startsWith('file://') || (kind !== undefined && !/^[a-z][\w+.-]*:/i.test(href));
      if (onComputer) {
        // Marked leaves title null or undefined when the markdown link has no explicit title.
        if (!image && !token.title) token.title = href.replace(/^file:\/\//, '');
        token.href = filesUrl(sessionId, href);
      }
      if (kind === undefined) return;
      const name = mediaName(href);
      // Media written as an image stands in the text as a link to the file.
      if (image) Object.assign(token, { type: 'link', tokens: [{ type: 'text', raw: token.text, text: token.text || name }] });
      // A link to the web gets no player: it would be fetched unasked.
      if (writing || (!image && !onComputer) || played.has(token.href)) return;
      played.add(token.href);
      media.push({ kind, src: token.href, name });
    });
    if (media.length === 0 && index < tokens.length - 1) return;
    // Added after sanitising, so the copy control is the app's own markup and not something a reply can forge.
    const html = DOMPurify.sanitize(marked.parser(tokens.slice(from, index + 1)), { FORBID_ATTR: ['autoplay'] })
      .replaceAll('<pre>', `<div class="code">${CODE_COPY}<pre>`)
      .replaceAll('</pre>', '</pre></div>')
      // A link in a reply opens beside Claudio, never in its place.
      .replaceAll('<a ', '<a target="_blank" rel="noopener noreferrer" ');
    parts.push({ html, media });
    from = index + 1;
  });
  const onClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    const copy = target.closest<HTMLButtonElement>('.code-copy');
    if (copy !== null) {
      void navigator.clipboard.writeText(copy.nextElementSibling!.textContent!).then(() => flashCopied(copy));
      return;
    }
    if (target instanceof HTMLImageElement) {
      onOpenImage(target.src, target.alt);
      return;
    }
    const link = target.closest<HTMLAnchorElement>('a');
    if (
      link !== null &&
      link.origin === window.location.origin &&
      link.pathname === '/api/files' &&
      !window.matchMedia('(pointer: coarse)').matches &&
      event.button === 0 &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    ) {
      event.preventDefault();
      const params = new URLSearchParams(link.search);
      const path = params.get('path')!;
      void postJson('/api/open-file', { sessionId: params.get('session')!, path }).catch((caught: unknown) => {
        onError(`Could not open ${path.replace(/^file:\/\//, '')}. ${String(caught)}`);
      });
    }
  };
  return parts.map((part, index) => (
    <Fragment key={index}>
      {part.html.length > 0 && <div className="md" dangerouslySetInnerHTML={{ __html: part.html }} onClick={onClick} />}
      {part.media.map((media) => (
        <Player {...media} key={media.src} />
      ))}
    </Fragment>
  ));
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

// The text of a message being edited in place of the message. Ctrl+Enter or Cmd+Enter saves, Escape cancels.
function EditBox({ initial, note, onSave, onCancel }: { initial: string; note: string; onSave: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const element = field.current!;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [text]);
  const save = (): void => {
    if (text.trim().length > 0 && text !== initial) onSave(text);
  };
  return (
    <div className="edit-box">
      <textarea
        ref={field}
        className="field edit-field"
        value={text}
        autoFocus
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onCancel();
          }
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) save();
        }}
      />
      <div className="edit-actions">
        <span className="edit-note">{note}</span>
        <button className="button" onClick={onCancel}>
          Cancel
        </button>
        <button className="button accent" disabled={text.trim().length === 0 || text === initial} onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}

function EditButton({
  label,
  takeFocus,
  onTookFocus,
  onClick,
}: {
  label: string;
  takeFocus: boolean;
  onTookFocus: () => void;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  // Not autoFocus: the message's strip, which slides in on focus, has its ref only once the whole message is mounted.
  useEffect(() => {
    if (!takeFocus) return;
    button.current!.focus();
    onTookFocus();
  }, [takeFocus]);
  return (
    <button ref={button} className="copy message-edit" aria-label={label} title={label} onClick={onClick}>
      <PencilIcon />
    </button>
  );
}

// How far a finger moves before it drags the message.
const SLIDE_SLOP_PX = 10;
// How far a mouse moves between press and release before it selects text rather than clicks.
const CLICK_SLOP_PX = 4;
// Half the height of the time and the actions, which stay inside the message they belong to.
const META_HALF_PX = 20;

// A message with its time and its actions. Where nothing hovers they are off the screen, and dragging the message to the
// left brings them in at the height of the finger, until a tap elsewhere. A tap on the owner's message does the same.
function Message({
  anchor,
  className,
  metaClassName,
  meta,
  tapOpens,
  children,
}: {
  // The key the view holds its place by.
  anchor: string;
  className: string;
  metaClassName: string;
  meta: ReactNode;
  tapOpens: boolean;
  children: ReactNode;
}) {
  const row = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  // Where the finger went down, and how far to the left the message was by then.
  const start = useRef<{ x: number; y: number; slide: number } | null>(null);
  const [slide, setSlide] = useState(0);
  const [height, setHeight] = useState(0);
  const [dragging, setDragging] = useState(false);

  const slid = slide > 0;
  useEffect(() => {
    if (!slid) return;
    const outside = (event: PointerEvent): void => {
      if (!row.current!.contains(event.target as Node)) setSlide(0);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [slid]);

  const placeAt = (clientY: number): void => {
    const box = row.current!.getBoundingClientRect();
    setHeight(box.height < 2 * META_HALF_PX ? box.height / 2 : Math.min(Math.max(clientY - box.top, META_HALF_PX), box.height - META_HALF_PX));
  };

  const settle = (to: number): void => {
    start.current = null;
    setDragging(false);
    setSlide(to);
  };

  return (
    <div
      ref={row}
      className={className}
      data-anchor={anchor}
      data-dragging={dragging || undefined}
      style={{ '--slide': `${-slide}px`, '--slide-at': `${height}px` } as CSSProperties}
      onPointerDown={(event) => {
        if (event.pointerType !== 'mouse') start.current = { x: event.clientX, y: event.clientY, slide };
      }}
      onPointerMove={(event) => {
        if (start.current === null) return;
        const left = start.current.x - event.clientX;
        if (!dragging) {
          if (Math.abs(left) < SLIDE_SLOP_PX || Math.abs(left) < Math.abs(event.clientY - start.current.y)) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          if (start.current.slide === 0) placeAt(start.current.y);
          setDragging(true);
        }
        setSlide(Math.min(Math.max(start.current.slide + left, 0), strip.current!.offsetWidth));
      }}
      onPointerUp={() => {
        if (!dragging) {
          start.current = null;
          return;
        }
        // A third of the way in the direction of the drag is enough.
        const width = strip.current!.offsetWidth;
        settle(slide > (start.current!.slide === 0 ? width / 3 : (width * 2) / 3) ? width : 0);
      }}
      // The browser took the gesture over, to scroll the conversation or a code block.
      onPointerCancel={() => {
        if (start.current !== null) settle(start.current.slide);
      }}
      onClick={(event) => {
        const target = event.target as Element;
        if (strip.current!.contains(target)) return;
        if (slid) {
          setSlide(0);
          return;
        }
        // Selecting the text or opening an attachment is not a tap on the message.
        if (!tapOpens || target.closest('.said') === null || target.closest('button, a, img, .player') !== null || !window.getSelection()!.isCollapsed) return;
        placeAt(event.clientY);
        setSlide(strip.current!.offsetWidth);
      }}
    >
      {children}
      <div
        ref={strip}
        className={`message-meta ${metaClassName}`}
        // Reached with a keyboard or a screen reader, not the focus a tap on Cancel leaves on Edit.
        onFocus={(event) => {
          if (!slid && event.target.matches(':focus-visible')) setSlide(strip.current!.offsetWidth);
        }}
      >
        {meta}
      </div>
    </div>
  );
}

// A segment's key is its message's id and the index of its block in the message's content.
function messageOf(key: string): { messageId: string; block: number } {
  const [messageId, block] = key.split(':');
  return { messageId: messageId!, block: Number(block) };
}

export type EditMessage = (messageId: string, block: number, text: string) => void;

// The page of the subagent a step started or writes to, null for a step about none.
export type AgentPath = (step: Step) => string | null;

// What an unanswered tool call is doing: running, waiting on the user, or null once its turn is over.
export type Pending = 'running' | 'waiting' | null;

// The status of a running step and for how long it has run. Ticks on its own, like WorkingLine.
function RunningStatus({ startedAt }: { startedAt: number | undefined }) {
  const now = useNow(1000);
  return <span className="tool-status running">running{startedAt !== undefined && ` ${clock(startedAt, now)}`}</span>;
}

// Soft on a finished step, so the ones that failed or are running stand out.
// A call waiting on the user says nothing: the request card under it does.
// A call that started a task, such as a subagent or a background command, is as far along as its task.
function StepStatus({ step, task, pending }: { step: Step; task: Task | undefined; pending: Pending }) {
  if (step.result === null) {
    if (pending === 'waiting') return null;
    if (pending === 'running') return <RunningStatus startedAt={step.startedAt} />;
    return <span className="tool-status">no result</span>;
  }
  if (step.result.isError) return <span className="tool-status failed">failed</span>;
  if (task === undefined || task.status === 'completed') return <span className="tool-status">done</span>;
  if (task.status === 'running') return <RunningStatus startedAt={step.startedAt} />;
  return <span className={`tool-status ${task.status}`}>{task.status}</span>;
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

// The task a tool call started, if it started one.
function taskOf(step: Step, tasks: Map<string, Task>): Task | undefined {
  return step.toolUseId === null ? undefined : tasks.get(step.toolUseId);
}

// The harness writes a SendMessage call back with fields derived from its own: the recipient again, and the
// message cut short as content.
const SEND_MESSAGE_ECHOES = ['type', 'recipient', 'recipient_kind', 'content'];

function shownArgs(step: Step): Record<string, unknown> {
  if (step.name !== 'SendMessage') return step.args;
  return Object.fromEntries(Object.entries(step.args).filter(([name]) => !SEND_MESSAGE_ECHOES.includes(name)));
}

// One tool call: a row that opens to its arguments and its result. Images a tool returned show under the row without
// opening it.
function ToolRow({
  step,
  task,
  pending,
  agentPath,
  withPictures,
  taskControls,
  onOpenImage,
}: {
  step: Step;
  task: Task | undefined;
  pending: Pending;
  // The page of the subagent the step started or writes to, null when it is about none.
  agentPath: string | null;
  // False when the response shows the same images.
  withPictures: boolean;
  taskControls: TaskControls | null;
  onOpenImage: OpenImage;
}) {
  const doing = task === undefined ? null : (task.summary ?? (task.status === 'running' && task.lastTool !== null ? activityName(task.lastTool) : null));
  return (
    <div className="step" data-step={step.key}>
      <details className="tool">
        <summary>
          <ChevronIcon className="tool-chevron" />
          <span className="tool-name">{step.name}</span>
          <StepPreview step={step} />
          <StepStatus step={step} task={task} pending={pending} />
          {agentPath !== null && (
            <Link to={agentPath} className="tool-open" title="Open the agent's conversation">
              Open agent
            </Link>
          )}
          <TaskActions step={step} task={task} controls={taskControls} />
        </summary>
        {Object.keys(step.args).length > 0 ? <Fields args={shownArgs(step)} /> : step.input.length > 0 && <pre>{step.input}</pre>}
        {step.result !== null && step.result.text.length > 0 && (
          <>
            <p className="tool-label">{step.result.isError ? 'Error' : 'Result'}</p>
            <pre>{step.result.text}</pre>
          </>
        )}
        {task !== undefined && (
          <>
            <p className="tool-label">Task</p>
            <p className="task">
              {task.status}
              {doing !== null && ` · ${doing}`}
              {/* A task reports its counts with its first progress, after its first tool; a resumed agent starts again from none. */}
              {task.durationMs > 0 && ` · ${task.toolUses} ${task.toolUses === 1 ? 'tool' : 'tools'} · ${duration(task.durationMs)}`}
            </p>
          </>
        )}
      </details>
      {withPictures && step.result !== null && step.result.pictures.length > 0 && <Thumbs pictures={step.result.pictures} name={step.name} onOpenImage={onOpenImage} />}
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

// Workflows and shown images stand on their own, outside the line a run of work folds into.
function inFold(step: Step): boolean {
  return step.kind !== 'image' && step.tool !== 'Workflow';
}

function readImage(step: Step): boolean {
  return step.tool === 'Read' && step.result !== null && step.result.pictures.length > 0;
}

// The paths of the images a turn's response shows: with the show-image tool, or in the markdown of an answer. A path can
// be relative to the session's folder.
function responseImages(turn: TurnGroup): string[] {
  return turn.segments.flatMap((segment) => {
    if (segment.kind === 'reply' && !segment.interim) return [...segment.text.matchAll(/!\[[^\]]*\]\(<?(?:file:\/\/)?([^)>\s]+)/g)].map((match) => match[1]!);
    return stepsOf(segment)
      .filter((step) => step.kind === 'image' && step.result !== null && !step.result.isError)
      .map((step) => step.args.path as string);
  });
}

function foldedParts(trail: Trail): Trail['parts'] {
  return trail.parts.filter((part) => part.kind !== 'step' || inFold(part.step));
}

// The way to an answer, folded into one line: how many steps, which tools, how many messages and questions between them,
// how many failed, and how many tasks its steps started are still running, since those can outlast it. Opens to all of it, in order.
function WorkGroup({
  anchor,
  steps,
  messages,
  questions,
  tasks,
  turnMeta,
  children,
}: {
  anchor: string;
  steps: Step[];
  messages: number;
  questions: number;
  tasks: Map<string, Task>;
  turnMeta?: { endedAt?: number; durationMs?: number; now: number };
  children: ReactNode;
}) {
  const byName = Map.groupBy(steps, (step) => step.name);
  const failed = steps.filter((step) => step.result !== null && step.result.isError).length;
  const running = steps.filter((step) => taskOf(step, tasks)?.status === 'running').length;
  return (
    <details className="turn work-group" data-anchor={anchor}>
      <summary>
        <span className="work-label">
          {steps.length > 0 && (
            <>
              <span>
                {steps.length} {steps.length === 1 ? 'step' : 'steps'}
              </span>
              <span className="work-tools"> · {[...byName].map(([name, list]) => (list.length === 1 ? name : `${name} ${list.length}`)).join(' · ')}</span>
            </>
          )}
          {messages > 0 && (
            <span>
              {steps.length > 0 && ' · '}
              {messages} {messages === 1 ? 'message' : 'messages'}
            </span>
          )}
          {questions > 0 && (
            <span>
              {steps.length + messages > 0 && ' · '}
              {questions} {questions === 1 ? 'question' : 'questions'}
            </span>
          )}
          {failed > 0 && <span className="turn-failed"> · {failed} failed</span>}
          {running > 0 && <span className="turn-running"> · {running} running</span>}
        </span>
        {turnMeta !== undefined && (turnMeta.endedAt !== undefined || turnMeta.durationMs !== undefined) && (
          <span className="work-meta">
            {turnMeta.endedAt !== undefined && (
              <time dateTime={new Date(turnMeta.endedAt).toISOString()} title={fullTime(turnMeta.endedAt)}>
                {stamp(turnMeta.endedAt, turnMeta.now)}
              </time>
            )}
            {turnMeta.durationMs !== undefined && (
              <span title={`Turn took ${shortDuration(turnMeta.durationMs)}`}>
                {turnMeta.endedAt !== undefined ? ` · ${shortDuration(turnMeta.durationMs)}` : shortDuration(turnMeta.durationMs)}
              </span>
            )}
          </span>
        )}
        <ChevronIcon className="tool-chevron" />
      </summary>
      <div className="tools">{children}</div>
    </details>
  );
}

// A turn: a card with its prompt as the header, over what followed it, which folds away to one line saying what it holds.
function TurnBlock({
  turn,
  folding,
  tasks,
  now,
  children,
}: {
  turn: TurnGroup;
  folding: Folding | null;
  tasks: Map<string, Task>;
  now: number;
  children: ReactNode[];
}) {
  const folded = folding !== null && folding.folded.has(turn.key);
  // The prompt's wrapper is there whether or not the turn can fold now, so nothing in it is mounted again when its
  // work ends. A closed details is also what the browser opens for a search hit inside it.
  if (turn.segments[0]!.kind !== 'said') {
    return (
      <section className="turn-block" data-turn={turn.key}>
        <div className="turn-rest">{children}</div>
      </section>
    );
  }
  if (folding === null || children.length === 1) {
    return (
      <section className="turn-block turn-card" data-turn={turn.key} data-folded={folded || undefined}>
        {children[0]}
        {children.length > 1 && <div className="turn-rest">{children.slice(1)}</div>}
      </section>
    );
  }
  const steps = turn.segments.flatMap((segment) => (segment.kind === 'work' ? segment.steps : []));
  const questions = turn.segments.filter((segment) => segment.kind === 'question').length;
  const replies = turn.segments.filter((segment) => segment.kind === 'reply').length;
  const notes = turn.segments.filter((segment) => segment.kind === 'note').length;
  const failed = steps.filter((step) => step.result !== null && step.result.isError).length;
  const running = steps.filter((step) => taskOf(step, tasks)?.status === 'running').length;
  const held = [
    steps.length > 0 && `${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`,
    questions > 0 && `${questions} ${questions === 1 ? 'question' : 'questions'}`,
    replies > 0 && `${replies} ${replies === 1 ? 'reply' : 'replies'}`,
    notes > 0 && `${notes} ${notes === 1 ? 'note' : 'notes'}`,
  ].filter((part) => part !== false);
  return (
    <section className="turn-block turn-card" data-turn={turn.key} data-folded={folded || undefined}>
      {children[0]}
      <details
        className="turn-fold"
        open={!folded}
        // Opened by the browser and not from here: the state follows.
        onToggle={(event) => {
          if (folded && event.currentTarget.open) folding.onReveal(turn.key);
        }}
      >
        <summary
          onClick={(event) => {
            event.preventDefault();
            const block = event.currentTarget.closest<HTMLElement>('.turn-block')!;
            folding.onFold(turn.key, false, block);
            // The summary is gone once open. The focus goes to the chevron, or to the edit box that stands in its place.
            block.querySelector<HTMLElement>('.fold-turn, .edit-field')!.focus({ preventScroll: true });
          }}
        >
          <span className="work-label">
            {held.join(' · ')}
            {failed > 0 && <span className="turn-failed"> · {failed} failed</span>}
            {running > 0 && <span className="turn-running"> · {running} running</span>}
          </span>
          {turn.endedAt !== undefined && (
            <span className="work-meta">
              <time dateTime={new Date(turn.endedAt).toISOString()} title={fullTime(turn.endedAt)}>
                {stamp(turn.endedAt, now)}
              </time>
              {turn.durationMs !== undefined && ` · ${shortDuration(turn.durationMs)}`}
            </span>
          )}
        </summary>
        <div className="turn-rest">{children.slice(1)}</div>
      </details>
    </section>
  );
}

// Ticks on its own, so the conversation around it is not re-rendered every second.
function WorkingLine({ turnStartedAt, retry }: { turnStartedAt: number | undefined; retry: string | undefined }) {
  const now = useNow(1000);
  return (
    <p className="working turn-working" role="status">
      <span className="dot" data-state="running" />
      <span className="working-pulse">{retry === undefined ? 'Working' : retry}</span>
      {turnStartedAt !== undefined && <span className="working-clock">{clock(turnStartedAt, now)}</span>}
    </p>
  );
}

// The tasks tool calls started that have not ended, pinned over the composer so they show wherever the chat is scrolled:
// they outlast their turn. A task opens to its row.
export function RunningTray({
  segments,
  tasks,
  agentPath,
  taskControls,
  onShowStep,
}: {
  segments: Segment[];
  tasks: Map<string, Task>;
  agentPath: AgentPath;
  taskControls: TaskControls | null;
  onShowStep: (key: string) => void;
}) {
  const running = segments.flatMap(stepsOf).filter((step) => taskOf(step, tasks)?.status === 'running');
  if (running.length === 0) return null;
  return (
    <div className="running-tray">
      {running.map((step) => {
        const task = taskOf(step, tasks)!;
        const doing = task.summary ?? (task.lastTool !== null ? activityName(task.lastTool) : null);
        const content = (
          <>
            <span className="tool-name">{step.name}</span>
            <StepPreview step={step} />
            {doing !== null && <span className="running-doing">{doing}</span>}
            <RunningStatus startedAt={step.startedAt} />
            <ChevronIcon className="tool-chevron" />
          </>
        );
        // A subagent opens to its own conversation, anything else to its row in this one.
        const path = agentPath(step);
        return (
          <div className="running-row" key={step.key}>
            {path !== null ? (
              <Link to={path} className="running-item">
                {content}
              </Link>
            ) : (
              <button type="button" className="running-item" onClick={() => onShowStep(step.key)}>
                {content}
              </button>
            )}
            <TaskActions step={step} task={task} controls={taskControls} />
          </div>
        );
      })}
    </div>
  );
}

// Which turns are folded to their prompt line, by turn key.
export type Folding = {
  foldable: ReadonlyMap<string, number>;
  folded: ReadonlySet<string>;
  // From a turn's own controls; the view holds its place around `turn`.
  onFold: (key: string, fold: boolean, turn: HTMLElement) => void;
  // The browser opened a folded turn itself, for a search hit or a link into it.
  onReveal: (key: string) => void;
};

type Props = {
  sessionId: string;
  // Null where turns do not fold: a subagent's transcript and a side question.
  folding: Folding | null;
  folder?: string | null;
  segments: Segment[];
  // The tasks tool calls started, keyed by the id of the call.
  tasks: Map<string, Task>;
  // Null where a task cannot be stopped or sent to the background from here.
  taskControls: TaskControls | null;
  // The state of the turn in progress, here or in the terminal that holds the session.
  pending: Pending;
  // What the working line says while a failed request waits to be sent again.
  retry?: string;
  loaded: boolean;
  now: number;
  turnStartedAt: number | undefined;
  // The cards of the questions and permissions that wait for an answer here, by the tool call that asks; none where
  // nobody can answer.
  requests?: ReadonlyMap<string, ReactNode>;
  // Null while a prompt cannot be edited: the computer is not connected, a terminal holds the session, or this is a
  // workflow agent's transcript.
  onEditPrompt: EditMessage | null;
  // Null while a reply cannot be edited: as for prompts, and while a turn is in progress.
  onEditReply: EditMessage | null;
  agentPath: AgentPath;
  onOpenImage: OpenImage;
  onError: (message: string) => void;
};

export default function Conversation({
  sessionId,
  folding,
  folder = null,
  segments,
  tasks,
  taskControls,
  pending,
  retry,
  loaded,
  now,
  turnStartedAt,
  requests,
  onEditPrompt,
  onEditReply,
  agentPath,
  onOpenImage,
  onError,
}: Props) {
  const turns = useMemo(() => groupTurns(segments), [segments]);
  // The replies that ended a turn on this page.
  const settled = useRef(new Set<string>());
  const shown = useMemo(() => {
    if (pending === null) for (const segment of segments) if (segment.kind === 'reply' && segment.newest) settled.current.add(segment.key);
    return foldTrails(turns, pending !== null, settled.current);
  }, [turns, segments, pending]);
  // The key of the segment being edited.
  const [editing, setEditing] = useState<string | null>(null);
  // The key of the segment whose edit was just cancelled: its Edit button takes the focus back.
  const [cancelled, setCancelled] = useState<string | null>(null);
  // Where the mouse went down on a prompt, to tell a click from a drag that selects.
  const pressed = useRef({ x: 0, y: 0 });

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

  const replyRow = (segment: Extract<Segment, { kind: 'reply' }>): ReactNode => {
    if (editing === segment.key && onEditReply !== null) {
      const { messageId, block } = messageOf(segment.key);
      return (
        <EditBox
          key={segment.key}
          initial={segment.text}
          note="Rewrites this reply in the session. Claude reads the new text from the next turn on."
          onCancel={() => {
            setEditing(null);
            setCancelled(segment.key);
          }}
          onSave={(text) => {
            setEditing(null);
            onEditReply(messageId, block, text);
          }}
        />
      );
    }
    return (
      <Message
        key={segment.key}
        anchor={segment.key}
        className={segment.interim ? 'reply interim' : 'reply'}
        metaClassName="reply-actions"
        tapOpens={false}
        meta={
          <>
            {segment.at !== undefined && (
              <time
                className="message-time"
                dateTime={new Date(segment.at).toISOString()}
                title={fullTime(segment.at)}
              >
                {stamp(segment.at, now)}
              </time>
            )}
            {onEditReply !== null && (
              <EditButton
                label="Edit this reply"
                takeFocus={cancelled === segment.key}
                onTookFocus={() => setCancelled(null)}
                onClick={() => setEditing(segment.key)}
              />
            )}
            <CopyText text={segment.text} label="Copy this reply" />
          </>
        }
      >
        <Markdown
          text={segment.text}
          writing={segment.key.startsWith('writing:')}
          sessionId={sessionId}
          onOpenImage={onOpenImage}
          onError={onError}
        />
      </Message>
    );
  };

  const thinkingRow = (step: Step): ReactNode => (
    <div className="thinking" data-step={step.key} key={step.key}>
      <Markdown text={step.input} typed writing={step.key.startsWith('writing:')} sessionId={sessionId} onOpenImage={onOpenImage} onError={onError} />
    </div>
  );

  const askedCard = ({ key, step }: Extract<Segment, { kind: 'question' }>): ReactNode => (
    <AskedCard anchor={key} step={step} pending={pending} sessionId={sessionId} onOpenImage={onOpenImage} onError={onError} key={key} />
  );

  // The permission requests of a run of work, under it.
  const permissionCards = (steps: Step[]): ReactNode =>
    requests !== undefined && steps.map((step) => step.toolUseId !== null && <Fragment key={step.key}>{requests.get(step.toolUseId)}</Fragment>);

  // What of a run of work stands outside its card, under it.
  const apartRows = (steps: Step[]): ReactNode => (
    <>
      {permissionCards(steps)}
      {steps
        .filter((step) => step.tool === 'Workflow')
        .map((step) => (
          <WorkflowCard sessionId={sessionId} step={step} task={taskOf(step, tasks)} taskControls={taskControls} now={now} key={step.key} />
        ))}
      {steps
        .filter((step) => step.kind === 'image')
        .map((step) => (
          <ShownImage step={step} onOpenImage={onOpenImage} key={step.key} />
        ))}
    </>
  );

  return (
    <>
      {turns.map((turn, turnIndex) => {
        // The last turn and any earlier one with an outstanding call have no finish time yet.
        const unfinished =
          pending !== null &&
          (turnIndex === turns.length - 1 ||
            turn.segments.flatMap(stepsOf).some((step) => step.kind !== 'thinking' && step.result === null));
        // The last folded run of work in this turn carries the turn's finish time and duration on its own line, with
        // zero extra height.
        let lastWorkKey: string | null = null;
        for (const piece of shown[turnIndex]!) {
          if (piece.kind === 'trail' && foldedParts(piece).length > 0) {
            lastWorkKey = piece.key;
          }
        }
        if (unfinished) lastWorkKey = null;
        const folded = folding !== null && folding.folded.has(turn.key);
        const rows = shown[turnIndex]!.map((segment): ReactNode => {
          switch (segment.kind) {
            case 'steer':
            case 'said': {
              const header = segment.kind === 'said';
              const showDurationOnUser = header && !unfinished && lastWorkKey === null && turn.durationMs !== undefined;
              const canFold = header && folding !== null && folding.foldable.has(turn.key);
              const titleParts: string[] = [];
              if (segment.at !== undefined) titleParts.push(`Sent ${fullTime(segment.at)}`);
              if (showDurationOnUser && turn.endedAt !== undefined && turn.durationMs !== undefined) {
                titleParts.push(`Replied ${fullTime(turn.endedAt)} (${shortDuration(turn.durationMs)})`);
              }
              const { messageId, block } = messageOf(segment.key);
              if (editing === segment.key && onEditPrompt !== null) {
                return (
                  <EditBox
                    key={segment.key}
                    initial={segment.text}
                    note={`Replaces this message and drops everything after it.${pending === null ? '' : ' The turn in progress is stopped.'} Files Claude changed stay changed.`}
                    onCancel={() => {
                      setEditing(null);
                      setCancelled(segment.key);
                    }}
                    onSave={(text) => {
                      setEditing(null);
                      onEditPrompt(messageId, block, text);
                    }}
                  />
                );
              }
              return (
                <Message
                  key={segment.key}
                  anchor={segment.key}
                  className={header ? 'said-row' : 'said-row steering'}
                  metaClassName="said-meta"
                  tapOpens
                  meta={
                    <>
                      {segment.at !== undefined && (
                        <time
                          className="message-time"
                          dateTime={new Date(segment.at).toISOString()}
                          title={titleParts.join(' · ')}
                        >
                          {stamp(segment.at, now)}
                          {showDurationOnUser && turn.durationMs !== undefined && ` · ${shortDuration(turn.durationMs)}`}
                        </time>
                      )}
                      {segment.text.length > 0 && (
                        <div className="said-actions">
                          {onEditPrompt !== null && (
                            <EditButton
                              label="Edit this message"
                              takeFocus={cancelled === segment.key}
                              onTookFocus={() => setCancelled(null)}
                              onClick={(event) => {
                                // Opened, to show what the edit is about to replace.
                                if (folded) folding!.onFold(turn.key, false, event.currentTarget.closest<HTMLElement>('.turn-block')!);
                                setEditing(segment.key);
                              }}
                            />
                          )}
                          <CopyText text={segment.text} label="Copy your message" />
                        </div>
                      )}
                    </>
                  }
                >
                  {!header && <strong>You</strong>}
                  <div
                    className="said"
                    onMouseDown={(event) => {
                      pressed.current = { x: event.clientX, y: event.clientY };
                    }}
                    onClick={(event) => {
                      // A click folds and unfolds, as the chevron does. Where nothing hovers, a tap is for the actions.
                      if (!canFold || !window.matchMedia('(hover: hover)').matches || (event.target as Element).closest('button, a, img, .player') !== null) return;
                      // Selecting by drag or Shift is not a click. A double click toggles twice and keeps its word, and
                      // the third click of a triple one keeps the paragraph.
                      const moved = Math.hypot(event.clientX - pressed.current.x, event.clientY - pressed.current.y);
                      if (moved > CLICK_SLOP_PX || event.shiftKey || event.detail > 2) return;
                      folding.onFold(turn.key, !folded, event.currentTarget.closest<HTMLElement>('.turn-block')!);
                    }}
                  >
                    {segment.text.length > 0 && <Markdown text={segment.text} typed sessionId={sessionId} onOpenImage={onOpenImage} onError={onError} />}
                    {segment.attachments.length > 0 && (
                      <div className="said-attachments">
                        {segment.attachments.map(({ name, picture }, index) =>
                          picture === null ? (
                            <span className="said-file" key={index}>
                              {name}
                            </span>
                          ) : (
                            <button
                              className="thumb"
                              key={index}
                              title={name}
                              onClick={() => onOpenImage(picture.src, name)}
                              aria-label={`Open ${name}`}
                            >
                              <img src={picture.src} alt="" />
                            </button>
                          ),
                        )}
                      </div>
                    )}
                  </div>
                  {canFold && (
                    <button
                      type="button"
                      className="icon-button fold-turn"
                      aria-expanded={!folded}
                      aria-label={folded ? 'Unfold this turn' : 'Fold this turn'}
                      title={folded ? 'Unfold this turn' : 'Fold this turn'}
                      onClick={(event) => folding.onFold(turn.key, !folded, event.currentTarget.closest<HTMLElement>('.turn-block')!)}
                    >
                      <ChevronIcon className="tool-chevron" />
                    </button>
                  )}
                </Message>
              );
            }
            case 'reply':
              return replyRow(segment);
            case 'note':
              return (
                <p className="quiet note" key={segment.key}>
                  {segment.label}
                </p>
              );
            case 'question': {
              const { step } = segment;
              const request = step.toolUseId === null || requests === undefined ? undefined : requests.get(step.toolUseId);
              if (request !== undefined) return <Fragment key={segment.key}>{request}</Fragment>;
              // Still being written: the working line says so.
              if (step.args.questions === undefined) return null;
              return askedCard(segment);
            }
            case 'trail': {
              const parts = foldedParts(segment);
              const steps = parts.flatMap((part) => (part.kind === 'step' ? [part.step] : []));
              const inResponse = responseImages(turn);
              const repeated = steps.filter((step) => {
                if (!readImage(step)) return false;
                const file = step.args.file_path as string;
                return inResponse.some((path) => file === path || file.endsWith(`/${path}`));
              });
              const read = steps.filter((step) => readImage(step) && !repeated.includes(step));
              return (
                <div className="work-cluster" key={segment.key}>
                  {parts.length > 0 && (
                    <div className="work-card">
                      <WorkGroup
                        anchor={segment.key}
                        steps={steps}
                        messages={parts.filter((part) => part.kind === 'said').length}
                        questions={parts.filter((part) => part.kind === 'asked').length}
                        tasks={tasks}
                        turnMeta={segment.key === lastWorkKey ? { endedAt: turn.endedAt, durationMs: turn.durationMs, now } : undefined}
                      >
                        {parts.map((part) => {
                          if (part.kind === 'said') return replyRow(part.reply);
                          if (part.kind === 'asked') return askedCard(part.question);
                          if (part.step.kind === 'thinking') return thinkingRow(part.step);
                          return (
                            <ToolRow
                              step={part.step}
                              task={taskOf(part.step, tasks)}
                              pending={null}
                              agentPath={agentPath(part.step)}
                              withPictures={!repeated.includes(part.step)}
                              taskControls={taskControls}
                              onOpenImage={onOpenImage}
                              key={part.step.key}
                            />
                          );
                        })}
                      </WorkGroup>
                      {read.length > 0 && (
                        <div className="read-images">
                          {read.map((step) => (
                            <Thumbs pictures={step.result!.pictures} name={step.preview} onOpenImage={onOpenImage} key={step.key} />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {apartRows(segment.parts.flatMap((part) => (part.kind === 'step' ? [part.step] : [])))}
                </div>
              );
            }
            case 'work': {
              const own = turnIndex === turns.length - 1 ? pending : null;
              return (
                <Fragment key={segment.key}>
                  <div className="tools">
                    {segment.steps.map((step) => {
                      if (step.tool === 'Workflow') {
                        return (
                          <WorkflowCard
                            sessionId={sessionId}
                            step={step}
                            task={taskOf(step, tasks)}
                            taskControls={taskControls}
                            now={now}
                            key={step.key}
                          />
                        );
                      }
                      if (step.kind === 'image') return <ShownImage step={step} onOpenImage={onOpenImage} key={step.key} />;
                      if (step.kind === 'thinking') return thinkingRow(step);
                      return <ToolRow step={step} task={taskOf(step, tasks)} pending={own} agentPath={agentPath(step)} withPictures taskControls={taskControls} onOpenImage={onOpenImage} key={step.key} />;
                    })}
                  </div>
                  {permissionCards(segment.steps)}
                </Fragment>
              );
            }
          }
        });
        // The working line stands over the work it is on, and under what came before that.
        if (folding !== null && pending === 'running' && turnIndex === turns.length - 1) {
          rows.splice(shown[turnIndex]!.at(-1)!.kind === 'work' ? -1 : rows.length, 0, <WorkingLine turnStartedAt={turnStartedAt} retry={retry} key="working" />);
        }

        return (
          <TurnBlock turn={turn} folding={folding} tasks={tasks} now={now} key={turn.key}>
            {rows}
          </TurnBlock>
        );
      })}
    </>
  );
}
