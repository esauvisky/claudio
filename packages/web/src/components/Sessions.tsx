import { type CSSProperties, type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AgentSummary, AnswerPayload, ListFilters, ListHolder, ListSection, ListView, MessageMatch, PendingRequest, SessionSummary, WorkflowSummary } from '@claudio/protocol';
import { api, postJson } from '../api.js';
import { activityName } from '../chat.js';
import { BranchIcon, CheckIcon, ChevronIcon, CloseIcon, FilterIcon, PlusIcon, StarIcon, TerminalIcon } from '../icons.js';
import { MOD, focusPrompt } from '../keys.js';
import { Link, navigate } from '../nav.js';
import { toggleFavorite, updateListPrefs, useFavorites, useListPrefs } from '../prefs.js';
import { ago, clock, span, useNow } from '../time.js';
import { Markdown, optionHtml } from './Conversation.js';

export function folderName(cwd: string): string {
  // cwd is empty for transcripts written before Claude Code recorded it
  if (cwd.length === 0) return 'no folder recorded';
  return cwd.slice(cwd.lastIndexOf('/') + 1) || '/';
}

// The name the naming model gave the session, once it has one; until then Claude Code's own title.
export const titleOf = (session: SessionSummary): string => session.autoTitle ?? session.title;

const needsYou = (session: SessionSummary): boolean => session.state === 'waiting' || session.state === 'conflict';

const RETIRED_MARKERS = new Set<string | undefined>(['✅', '🚀', '👀', '🐛', '🎯']);

export function FavoriteButton({ sessionId, favorite: saved, placement = 'row' }: {
  sessionId: string;
  favorite: string | undefined;
  placement?: 'row' | 'header';
}) {
  const favorite = RETIRED_MARKERS.has(saved) ? 'star' : saved;
  const label = favorite === undefined ? 'Add to favorites' : `Favorite: ${favorite}. Click again within 2 seconds to change the icon.`;
  return (
    <button
      className={placement === 'header' ? 'icon-button star' : 'icon-button row-favorite'}
      aria-pressed={favorite !== undefined}
      aria-label={label}
      title={placement === 'header' ? `${label} (Alt+S to toggle)` : label}
      onClick={(event) => toggleFavorite(sessionId, event.timeStamp)}
    >
      {favorite === undefined || favorite === 'star' ? <StarIcon filled={favorite === 'star'} /> : favorite}
    </button>
  );
}

// The second line of a row. While the session works it stays one line, whatever Claude is doing, and the activity gives
// way first, so the rows under it do not move.
function RowMeta({ session, now }: { session: SessionSummary; now: number }) {
  const terminal = session.owner === 'terminal';
  const folder = <span className="meta-folder">{folderName(session.cwd)}</span>;
  if (session.state === 'running') {
    return (
      <span className="row-sub">
        {folder}
        <span className="meta-activity">
          {/* No tool call yet in this turn: Claude is still thinking or writing. */}
          {session.activity === undefined ? 'Thinking…' : activityName(session.activity.tool)}
        </span>
        {session.turnStartedAt !== undefined && <span className="meta-time">{clock(session.turnStartedAt, now)}</span>}
        {terminal && (
          <span className="meta-icon" title="In a terminal">
            <TerminalIcon />
            <span className="visually-hidden">in a terminal</span>
          </span>
        )}
      </span>
    );
  }
  if (session.state === 'waiting' || session.state === 'conflict') {
    return (
      <span className="row-sub">
        {folder}
        <span className="meta-state">{session.state === 'waiting' ? `needs you${terminal ? ' in a terminal' : ''}` : 'open in more than one place'}</span>
        <span className="meta-time">waiting {span(session.lastModified, now)}</span>
      </span>
    );
  }
  return (
    <span className="row-sub">
      {folder}
      {session.state === 'background' && <span className="meta-background">in the background</span>}
      {session.state === 'idle' && <span className="meta-plain">idle{terminal ? ' in a terminal' : ''}</span>}
      <span className="meta-time">{ago(session.lastModified, now)}</span>
    </span>
  );
}

// How many subagents or workflow runs show under a row before the rest fold into "more".
const CHILDREN_SHOWN = 5;

// Rows under a session or a workflow run, the first few showing and the rest behind a "more" toggle.
function Children<T>({ items, render }: { items: T[]; render: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, CHILDREN_SHOWN);
  return (
    <>
      {shown.map(render)}
      {items.length > CHILDREN_SHOWN && (
        <button className="text-button child-more" onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : `${items.length - CHILDREN_SHOWN} more`}
        </button>
      )}
    </>
  );
}

// A subagent or a workflow run under its session: running ones pulse, finished ones are greyed out.
function ChildRow({
  to,
  label,
  meta,
  running,
  startedAt,
  now,
  active,
  depth,
}: {
  to: string;
  label: string;
  meta: string;
  running: boolean;
  startedAt: number | undefined;
  now: number;
  active: boolean;
  depth: number;
}) {
  return (
    <div className="row child-row" data-running={running ? '' : undefined} style={{ '--depth': depth } as CSSProperties}>
      <Link to={to} className="row-link" aria-current={active ? 'page' : undefined}>
        <span className="dot" data-state={running ? 'running' : undefined} />
        <span className="row-title">{label}</span>
        <span className="row-sub">
          <span>{running ? 'working' : 'finished'}</span>
          {startedAt !== undefined && <span>{clock(startedAt, now)}</span>}
          {meta.length > 0 && <span>{meta}</span>}
        </span>
      </Link>
    </div>
  );
}

function agentMeta(agent: AgentSummary, now: number): string {
  return [agent.agentType, agent.model, agent.running ? null : ago(agent.lastModified, now)].filter((part) => part !== null && part !== undefined).join(' · ');
}

function SessionChildren({ session, activePath, now }: { session: SessionSummary; activePath: string; now: number }) {
  type Child = { kind: 'agent'; agent: AgentSummary } | { kind: 'workflow'; workflow: WorkflowSummary };
  // Absent when the session never started one.
  const children: Child[] = [
    ...(session.workflows === undefined ? [] : session.workflows.map((workflow): Child => ({ kind: 'workflow', workflow }))),
    ...(session.agents === undefined ? [] : session.agents.map((agent): Child => ({ kind: 'agent', agent }))),
  ];
  if (children.length === 0) return null;
  const base = `/s/${session.sessionId}`;
  return (
    <Children
      items={children}
      render={(child) => {
        if (child.kind === 'agent') {
          const to = `${base}/agent/${child.agent.agentId}`;
          return (
            <ChildRow
              key={child.agent.agentId}
              to={to}
              label={child.agent.label}
              meta={agentMeta(child.agent, now)}
              running={child.agent.running}
              startedAt={child.agent.startedAt}
              now={now}
              active={activePath === to}
              depth={1}
            />
          );
        }
        const { workflow } = child;
        return (
          <div className="child-group" key={workflow.runId}>
            <ChildRow
              to={base}
              label={workflow.name === undefined ? 'Workflow' : `Workflow ${workflow.name}`}
              meta={`${workflow.agents.length} ${workflow.agents.length === 1 ? 'agent' : 'agents'}${workflow.running ? '' : ` · ${ago(workflow.lastModified, now)}`}`}
              running={workflow.running}
              startedAt={workflow.startedAt}
              now={now}
              active={false}
              depth={1}
            />
            <Children
              items={workflow.agents}
              render={(agent) => {
                const to = `${base}/workflow/${workflow.runId}/agent/${agent.agentId}`;
                return (
                  <ChildRow
                    key={agent.agentId}
                    to={to}
                    label={agent.label}
                    meta={agentMeta(agent, now)}
                    running={agent.running}
                    startedAt={agent.startedAt}
                    now={now}
                    active={activePath === to}
                    depth={2}
                  />
                );
              }}
            />
          </div>
        );
      }}
    />
  );
}

// `snippet` is where a search matched in the session's messages, every second piece a matched word.
function Row({ session, active, favorite, now, snippet }: { session: SessionSummary; active: boolean; favorite: string | undefined; now: number; snippet?: string[] }) {
  return (
    <div
      className="row"
      data-state={session.state}
      data-unread={session.unread === true ? '' : undefined}
    >
      <Link
        to={`/s/${session.sessionId}`}
        className="row-link"
        aria-current={active ? 'page' : undefined}
        title={new Date(session.lastModified).toLocaleString()}
      >
        <span className="dot" />
        <span className={session.naming ? 'row-title cut' : 'row-title'}>
          {session.cloneOf !== undefined && (
            <span className="row-clone" title="Fork of another session">
              <BranchIcon />
            </span>
          )}
          {titleOf(session)}
        </span>
        <RowMeta session={session} now={now} />
        {snippet !== undefined && <span className="row-snippet">{snippet.map((piece, i) => (i % 2 === 1 ? <b key={i}>{piece}</b> : piece))}</span>}
      </Link>
      <FavoriteButton sessionId={session.sessionId} favorite={favorite} />
    </div>
  );
}

// How far a finger moves before it drags the row, and how far the row is dragged before letting go marks it as read.
const SWIPE_SLOP_PX = 10;
const SWIPE_READ_PX = 88;

// The row of a session with a new reply. On a touch screen it can be dragged to either side, off "Mark as read".
function SwipeToRead({ sessionId, onChanged, children }: { sessionId: string; onChanged: () => Promise<void>; children: ReactNode }) {
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState('');
  const start = useRef<{ x: number; y: number } | null>(null);

  const markRead = (): void => {
    setError('');
    postJson(`/api/sessions/${sessionId}/read`, {})
      .then(onChanged)
      .catch((caught: unknown) => setError(`Could not mark the session as read. ${String(caught)}`))
      .finally(() => setOffset(0));
  };

  const drop = (): void => {
    start.current = null;
    setDragging(false);
    setOffset(0);
  };

  return (
    <>
      <div
        className="swipe"
        data-dragging={dragging || undefined}
        data-armed={Math.abs(offset) >= SWIPE_READ_PX || undefined}
        onPointerDown={(event) => {
          if (event.pointerType !== 'mouse') start.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerMove={(event) => {
          if (start.current === null) return;
          const x = event.clientX - start.current.x;
          if (!dragging) {
            if (Math.abs(x) < SWIPE_SLOP_PX || Math.abs(x) < Math.abs(event.clientY - start.current.y)) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
          }
          setOffset(x);
        }}
        onPointerUp={(event) => {
          if (!dragging || Math.abs(offset) < SWIPE_READ_PX) {
            drop();
            return;
          }
          start.current = null;
          setDragging(false);
          setOffset(Math.sign(offset) * event.currentTarget.clientWidth);
          markRead();
        }}
        // The browser took the gesture over to scroll the list.
        onPointerCancel={drop}
      >
        {offset !== 0 && (
          <span className="swipe-action" data-side={offset > 0 ? 'left' : 'right'}>
            <CheckIcon />
            Mark as read
          </span>
        )}
        <div className="swipe-row" style={{ translate: `${offset}px` }}>
          {children}
        </div>
      </div>
      {error.length > 0 && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

type Question = { question: string; header: string; multiSelect: boolean; options: Array<{ label: string; description: string; preview?: string }> };

// A permission, or a single question with one answer to pick, fits a row of buttons; anything longer, or with previews to
// compare, is answered in the session.
function fitsInline(request: PendingRequest): boolean {
  if (request.kind === 'permission') return true;
  const questions = (request.payload as { questions: Question[] }).questions;
  return questions.length === 1 && !questions[0]!.multiSelect && questions[0]!.options.every((option) => option.preview === undefined);
}

function InlineAnswer({
  request,
  sessionId,
  busy,
  onAnswer,
  onError,
}: {
  request: PendingRequest;
  sessionId: string;
  busy: boolean;
  onAnswer: (result: AnswerPayload) => void;
  onError: (message: string) => void;
}) {
  if (request.kind === 'permission') {
    const permission = request.payload as { toolName: string; input: Record<string, unknown>; canAlwaysAllow: boolean };
    const target = Object.values(permission.input).find((value) => typeof value === 'string');
    return (
      <>
        <p className="card-ask">Claude wants to use {permission.toolName}</p>
        {target !== undefined && <p className="card-target">{target}</p>}
        <div className="card-actions">
          <button className="button accent" disabled={busy} onClick={() => onAnswer({ kind: 'permission', behavior: 'allow', alwaysAllow: false })}>
            Allow once
          </button>
          {permission.canAlwaysAllow && (
            <button className="button" disabled={busy} onClick={() => onAnswer({ kind: 'permission', behavior: 'allow', alwaysAllow: true })}>
              Always allow
            </button>
          )}
          {/* Deny stands apart, so a thumb aiming for Allow cannot land on it. */}
          <span className="card-gap" />
          <button className="button" disabled={busy} onClick={() => onAnswer({ kind: 'permission', behavior: 'deny', alwaysAllow: false })}>
            Deny
          </button>
        </div>
      </>
    );
  }
  const question = (request.payload as { questions: Question[] }).questions[0]!;
  return (
    <>
      <div>
        <p className="card-ask">{question.header}</p>
        {/* The image viewer belongs to the session, so an image opens the session. */}
        <Markdown text={question.question} typed sessionId={sessionId} onOpenImage={() => navigate(`/s/${sessionId}`)} onError={onError} />
      </div>
      <div className="card-options">
        {question.options.map((option) => (
          <button
            className="card-option"
            key={option.label}
            disabled={busy}
            onClick={() => onAnswer({ kind: 'question', answers: { [question.question]: option.label } })}
          >
            <span className="option-label" dangerouslySetInnerHTML={{ __html: optionHtml(option.label) }} />
            {option.description.length > 0 && <span className="option-desc" dangerouslySetInnerHTML={{ __html: optionHtml(option.description) }} />}
          </button>
        ))}
      </div>
    </>
  );
}

type CardProps = { session: SessionSummary; active: boolean; favorite: string | undefined; now: number; snippet?: string[]; onChanged: () => Promise<void> };

function NeedsYouCard({ session, active, favorite, now, snippet, onChanged }: CardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const answer = (result: AnswerPayload): void => {
    setBusy(true);
    setError('');
    postJson(`/api/sessions/${session.sessionId}/answer`, { requestId: session.request!.requestId, result }).then(onChanged, (caught: unknown) => {
      setError(`The answer did not reach Claude. ${String(caught)}`);
      setBusy(false);
    });
  };

  const inline = session.request !== undefined && fitsInline(session.request);
  const open = `/s/${session.sessionId}`;

  return (
    <article className="card" aria-labelledby={`card-${session.sessionId}`}>
      <div className="card-top">
        <Link to={open} className="card-head" aria-current={active ? 'page' : undefined}>
          <span className="dot" data-state={session.state} />
          <span className={session.naming ? 'card-title cut' : 'card-title'} id={`card-${session.sessionId}`}>
            {titleOf(session)}
          </span>
          <RowMeta session={session} now={now} />
          {snippet !== undefined && <span className="row-snippet">{snippet.map((piece, i) => (i % 2 === 1 ? <b key={i}>{piece}</b> : piece))}</span>}
        </Link>
        <FavoriteButton sessionId={session.sessionId} favorite={favorite} />
      </div>
      {session.state === 'conflict' && <p className="card-note">Close the extra terminal, then continue here.</p>}
      {inline && <InlineAnswer request={session.request!} sessionId={session.sessionId} busy={busy} onAnswer={answer} onError={setError} />}
      {session.state === 'waiting' && session.owner === 'daemon' && !inline && (
        <Link to={open} className="text-button card-open">
          Open to answer
        </Link>
      )}
      {inline && session.request!.kind === 'question' && (
        <Link to={open} className="text-button card-open">
          Open to write your own answer
        </Link>
      )}
      {error.length > 0 && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

type Props = {
  sessions: SessionSummary[];
  activeId: string | null;
  // The open page, so a subagent's row can show as open.
  activePath: string;
  // The model Deep search asks; null while it is off in Settings.
  searchModel: string | null;
  onChanged: () => Promise<void>;
};

type Deep =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; description: string; sessionIds: string[] }
  | { status: 'failed'; message: string };

// What the daemon found in message text, and for which query.
type InMessages = { query: string; matches: MessageMatch[]; error: string };

// A pause in typing this long sends the query to the daemon.
const SEARCH_DELAY_MS = 200;

// How often a query that stays in the box is asked again, as the sessions go on.
const SEARCH_REFRESH_MS = 15_000;

// The answer for `query` once there is one; until then the previous query's, so the list does not blink on each key.
function useMessageSearch(query: string): InMessages | null {
  const [found, setFound] = useState<InMessages | null>(null);
  useEffect(() => {
    if (query.length === 0) {
      setFound(null);
      return;
    }
    const controller = new AbortController();
    const search = (): void => {
      api<MessageMatch[]>(`/api/search/messages?q=${encodeURIComponent(query)}`, { signal: controller.signal }).then(
        (matches) => setFound({ query, matches, error: '' }),
        (caught: unknown) => {
          // A newer query cancelled this one.
          if (controller.signal.aborted) return;
          // A repeat that fails leaves what this query had found.
          setFound((current) => ({
            query,
            matches: current !== null && current.query === query ? current.matches : [],
            error: `Message search failed. ${String(caught)}`,
          }));
        },
      );
    };
    const timer = setTimeout(search, SEARCH_DELAY_MS);
    const repeat = setInterval(() => {
      if (document.visibilityState === 'visible') search();
    }, SEARCH_REFRESH_MS);
    return () => {
      clearTimeout(timer);
      clearInterval(repeat);
      controller.abort();
    };
  }, [query]);
  return query.length === 0 ? null : found;
}

const NO_FILTERS: ListFilters = { favorites: false, replies: false, holder: 'any' };
const setFilters = (filters: ListFilters): void => updateListPrefs({ filters });

// The idle sessions Claudio held last, newest first.
const RECENTS = 10;

// Who holds the session: the owner states a filter can narrow to.
const HOLDERS: Array<{ value: ListHolder; label: string }> = [
  { value: 'any', label: 'Anyone' },
  { value: 'daemon', label: 'Claudio' },
  { value: 'terminal', label: 'A terminal' },
];

function FilterMenu({ filters, onChange }: { filters: ListFilters; onChange: (filters: ListFilters) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const count = Number(filters.favorites) + Number(filters.replies) + Number(filters.holder !== 'any');

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent): void => {
      if (!root.current!.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      button.current!.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return (
    <div className="filter" ref={root}>
      <button
        ref={button}
        className="icon-button filter-button"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={count === 0 ? 'Filters' : `Filters, ${count} on`}
        title="Filters"
        data-on={count > 0 ? '' : undefined}
        onClick={() => setOpen(!open)}
      >
        <FilterIcon />
        {count > 0 && <span className="filter-count">{count}</span>}
      </button>
      {open && (
        <div className="filter-menu" role="group" aria-label="Filters">
          <label className="filter-option">
            <input type="checkbox" checked={filters.favorites} onChange={(event) => onChange({ ...filters, favorites: event.target.checked })} />
            <span className="filter-label">Favorites</span>
            <StarIcon filled />
          </label>
          <label className="filter-option">
            <input type="checkbox" checked={filters.replies} onChange={(event) => onChange({ ...filters, replies: event.target.checked })} />
            <span className="filter-label">New replies</span>
            <span className="unread-dot" />
          </label>
          <fieldset className="filter-holder">
            <legend className="filter-legend">Held by</legend>
            {HOLDERS.map((holder) => (
              <label className="filter-option" key={holder.value}>
                <input type="radio" name="holder" checked={filters.holder === holder.value} onChange={() => onChange({ ...filters, holder: holder.value })} />
                <span className="filter-label">{holder.label}</span>
              </label>
            ))}
          </fieldset>
          <button className="text-button filter-clear" disabled={count === 0} onClick={() => onChange(NO_FILTERS)}>
            Clear filters
          </button>
        </div>
      )}
    </div>
  );
}

// The filters that are on, each one a chip that turns it off.
function FilterChips({ filters, onChange }: { filters: ListFilters; onChange: (filters: ListFilters) => void }) {
  const chips: Array<{ label: string; off: ListFilters }> = [];
  if (filters.favorites) chips.push({ label: 'Favorites', off: { ...filters, favorites: false } });
  if (filters.replies) chips.push({ label: 'New replies', off: { ...filters, replies: false } });
  if (filters.holder !== 'any') chips.push({ label: filters.holder === 'daemon' ? 'Held by Claudio' : 'In a terminal', off: { ...filters, holder: 'any' } });
  if (chips.length === 0) return null;
  return (
    <div className="filter-chips">
      {chips.map((chip) => (
        <button className="filter-chip" key={chip.label} aria-label={`Remove filter: ${chip.label}`} onClick={() => onChange(chip.off)}>
          {chip.label}
          <CloseIcon />
        </button>
      ))}
    </div>
  );
}

const VIEWS: Array<{ value: ListView; label: string }> = [
  { value: 'status', label: 'Status' },
  { value: 'folders', label: 'Folders' },
];

// Switches the sessions list between sessions by what they are doing and sessions under their folder.
export function ViewSwitch() {
  const { view } = useListPrefs();
  return (
    <div className="view-switch" role="radiogroup" aria-label="Arrange sessions by" title="Switch view (Alt+V)">
      {VIEWS.map((option) => (
        <button
          className="view-option"
          role="radio"
          aria-checked={view === option.value}
          key={option.value}
          onClick={() => updateListPrefs({ view: option.value })}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export default function Sessions({ sessions, activeId, activePath, searchModel, onChanged }: Props) {
  const [query, setQuery] = useState('');
  const [deep, setDeep] = useState<Deep>({ status: 'idle' });
  const { view, filters, collapsed, folders: toggled } = useListPrefs();
  const favorites = useFavorites();
  const now = useNow(1000);

  // The open session stays where it is until the computer counts it as read, so it does not jump out of New replies
  // on opening and back in when left before then.
  const isUnread = (session: SessionSummary): boolean => session.unread === true;

  const text = query.trim().toLowerCase();
  const filtered = filters.favorites || filters.replies || filters.holder !== 'any';
  const searching = text.length > 0;
  const narrowing = searching || filtered;
  const passing = sessions.filter(
    (session) =>
      (!filters.favorites || favorites.has(session.sessionId)) &&
      (!filters.replies || isUnread(session)) &&
      (filters.holder === 'any' || session.owner === filters.holder),
  );
  // A title or folder matches when it has every word, in any order.
  const words = text.split(/\s+/);
  const visible = passing.filter((session) =>
    [titleOf(session), session.title, session.cwd].some((field) => words.every((word) => field.toLowerCase().includes(word))),
  );
  const inMessages = useMessageSearch(text);
  const searchingMessages = text.length > 0 && (inMessages === null || inMessages.query !== text);
  const snippets = new Map(inMessages === null ? [] : inMessages.matches.map((match) => [match.sessionId, match.snippet]));
  // The sessions found by their messages alone follow the ones found by title or folder.
  const onlyInMessages = passing.filter((session) => snippets.has(session.sessionId) && !visible.includes(session)).sort((a, b) => b.lastModified - a.lastModified);

  // Sessions arrive with the working ones first, each in the place it keeps while it works, then the others newest first.
  // In the Status view a session shows once, in the first section it belongs to.
  const waiting = visible.filter(needsYou).sort((a, b) => a.lastModified - b.lastModified);
  const isWorking = (session: SessionSummary): boolean =>
    session.state === 'running' || (session.state === 'background' && !isUnread(session));
  const working = visible.filter(isWorking);
  const settled = visible.filter((session) => !needsYou(session) && !isWorking(session));
  const replies = settled.filter(isUnread);
  const starred = settled.filter((session) => !isUnread(session) && favorites.has(session.sessionId));
  const quiet = settled.filter((session) => !isUnread(session) && !favorites.has(session.sessionId));
  const recents = quiet.slice(0, RECENTS);
  // Sessions in no section are left to the Folders view, unless a search or a filter is looking for them.
  const others = narrowing ? quiet.filter((session) => !recents.includes(session)) : [];
  const folders = Map.groupBy(visible, (session) => session.cwd);

  const row = (session: SessionSummary) => {
    const line = (
      <Row
        session={session}
        active={activePath === `/s/${session.sessionId}`}
        favorite={favorites.get(session.sessionId)}
        now={now}
        snippet={snippets.get(session.sessionId)}
      />
    );
    return (
      <div className="row-group" key={session.sessionId}>
        {isUnread(session) ? (
          <SwipeToRead sessionId={session.sessionId} onChanged={onChanged}>
            {line}
          </SwipeToRead>
        ) : (
          line
        )}
        <SessionChildren session={session} activePath={activePath} now={now} />
      </div>
    );
  };

  const card = (session: SessionSummary) => (
    <NeedsYouCard
      session={session}
      active={activePath === `/s/${session.sessionId}`}
      favorite={favorites.get(session.sessionId)}
      now={now}
      snippet={snippets.get(session.sessionId)}
      onChanged={onChanged}
      key={session.sessionId}
    />
  );
  // A search hit that waits for the owner can be answered where it is listed, over its subagents and workflow runs.
  const hit = (session: SessionSummary) =>
    needsYou(session) ? (
      <div className="row-group" key={session.sessionId}>
        {card(session)}
        <SessionChildren session={session} activePath={activePath} now={now} />
      </div>
    ) : (
      row(session)
    );

  // A search shows every hit, so nothing folds until it is cleared.
  const keepOpen = searching ? (event: MouseEvent) => event.preventDefault() : undefined;

  // A section folds away when the owner closes it, on every device.
  const section = (key: ListSection, title: string, list: SessionSummary[], body: (session: SessionSummary) => ReactNode = row) => {
    if (list.length === 0) return null;
    const open = searching || !collapsed.includes(key);
    return (
      <details
        className="section"
        open={open}
        // Fires for the open state React sets too; only a change the owner made is kept.
        onToggle={(event) => {
          if (event.currentTarget.open === open) return;
          updateListPrefs({ collapsed: open ? [...collapsed, key] : collapsed.filter((other) => other !== key) });
        }}
      >
        <summary className={key === 'needs' ? 'group folder-summary needs' : 'group folder-summary'} onClick={keepOpen} data-fixed={searching || undefined}>
          <h2>
            {title} · {list.length}
          </h2>
          {!searching && <ChevronIcon className="folder-chevron" />}
        </summary>
        {list.map(body)}
      </details>
    );
  };

  const write = (value: string): void => {
    setQuery(value);
    setDeep({ status: 'idle' });
  };

  // Deep results ignore the filters, so changing one goes back to the list it narrows.
  const changeFilters = (next: ListFilters): void => {
    setDeep({ status: 'idle' });
    setFilters(next);
  };

  const runDeep = (): void => {
    const description = query.trim();
    const asked: Deep = { status: 'running' };
    setDeep(asked);
    // An answer for words or filters that have changed since is dropped.
    const answer = (next: Deep): void => setDeep((current) => (current === asked ? next : current));
    postJson<{ sessionIds: string[] }>('/api/search', { description }).then(
      (found) => answer({ status: 'done', description, sessionIds: found.sessionIds }),
      (caught: unknown) => answer({ status: 'failed', message: `Deep search failed. ${String(caught)}` }),
    );
  };

  // Deep results are read from the top, wherever the list they replace was scrolled to.
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (deep.status === 'done') scroller.current!.scrollTop = 0;
  }, [deep]);

  const canDeep = searchModel !== null && text.length > 0 && deep.status !== 'running';
  // A session the search found can be gone from the list by the time the answer arrives.
  const found = deep.status === 'done' ? deep.sessionIds.map((id) => sessions.find((session) => session.sessionId === id)).filter((session) => session !== undefined) : [];
  const statusEmpty = waiting.length + working.length + replies.length + starred.length + recents.length + others.length === 0;

  return (
    <nav className="list" aria-label="Sessions">
      <div className="search">
        <input
          className="field"
          type="search"
          value={query}
          onChange={(event) => write(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && canDeep) runDeep();
            if (event.key === 'Escape') {
              event.preventDefault();
              if (query.length > 0 || deep.status !== 'idle') {
                write('');
              } else {
                event.currentTarget.blur();
                focusPrompt();
              }
            }
          }}
          placeholder={searchModel === null ? 'Search sessions' : 'Search, or describe a session'}
          aria-label="Search sessions by title, folder or message"
          title={`Search sessions (${MOD}+K)`}
        />
        <FilterMenu filters={filters} onChange={changeFilters} />
      </div>
      <FilterChips filters={filters} onChange={changeFilters} />
      {searchModel !== null && text.length > 0 && deep.status !== 'done' && (
        <button className="button deep" disabled={!canDeep} onClick={runDeep} title="Asks the model picked in Settings to find the session you describe">
          {deep.status === 'running' ? 'Searching…' : 'Deep search'}
        </button>
      )}
      {deep.status === 'failed' && (
        <p className="notice error" role="alert">
          {deep.message}
        </p>
      )}

      {/* Only the sessions scroll, so the scrollbar never narrows the search field above them. */}
      <div className="list-scroll" ref={scroller}>
        {deep.status === 'done' && (
          <section className="section" aria-label="Deep search results">
            <h2 className="group">
              Deep search · {found.length} {found.length === 1 ? 'match' : 'matches'}, most likely first
            </h2>
            {found.length === 0 && <p className="empty">No session fits “{deep.description}”.</p>}
            {found.map(hit)}
            <button className="text-button deep-back" onClick={() => write('')}>
              Back to all sessions
            </button>
          </section>
        )}

        {deep.status !== 'done' && (
          <>
            {sessions.length === 0 && (
              <p className="empty">
                No sessions yet. Start one with New session, or run <code>claude</code> in a terminal on the computer and it appears here.
              </p>
            )}
            {sessions.length > 0 && visible.length === 0 && onlyInMessages.length === 0 && !searchingMessages && (
              <p className="empty">
                {text.length > 0 ? `Nothing to show for “${query.trim()}”.` : 'No session matches these filters.'}{' '}
                <button
                  className="text-button"
                  onClick={() => {
                    write('');
                    setFilters(NO_FILTERS);
                  }}
                >
                  Show all sessions
                </button>
              </p>
            )}

            {view === 'status' && visible.length > 0 && statusEmpty && (
              <p className="empty">
                Nothing is going on. Every session is under Folders.{' '}
                <button className="text-button" onClick={() => updateListPrefs({ view: 'folders' })}>
                  Show folders
                </button>
              </p>
            )}
            {view === 'status' && !statusEmpty && (
              <>
                {!narrowing && waiting.length === 0 && <p className="all-clear">Nothing needs you right now.</p>}
                {section('needs', 'Needs you', waiting, card)}
                {section('working', 'Working', working)}
                {section('replies', 'New replies', replies)}
                {section('favorites', 'Favorites', starred)}
                {section('recents', 'Recents', recents)}
                {section('others', 'Other matches', others)}
              </>
            )}

            {view === 'folders' &&
              [...folders].map(([cwd, list]) => {
                // Closed unless the open session is one of its rows or a filter is narrowing the list; a click overrides
                // either, on every device. A search opens them all.
                const open = searching || (toggled[cwd] ?? (list.some((session) => session.sessionId === activeId) || narrowing));
                return (
                  <details
                    className="folder-group"
                    open={open}
                    key={cwd}
                    // Fires for the open state React sets too; only a change the owner made is kept.
                    onToggle={(event) => {
                      if (event.currentTarget.open !== open) updateListPrefs({ folders: { ...toggled, [cwd]: event.currentTarget.open } });
                    }}
                  >
                    <summary className="group folder-summary" onClick={keepOpen} data-fixed={searching || undefined}>
                      <span className="folder-label" title={cwd}>
                        {folderName(cwd)}
                      </span>
                      <span className="folder-count">{list.length}</span>
                      {list.some(needsYou) && <span className="folder-needs">needs you</span>}
                      {/* A folder that was never recorded cannot be started in again. */}
                      {open && cwd.length > 0 && (
                        <button
                          className="icon-button folder-new"
                          aria-label={`New session in ${folderName(cwd)}`}
                          title={`New session in ${cwd}`}
                          onClick={(event) => {
                            // Keeps the click from reaching the summary, which would fold the group.
                            event.preventDefault();
                            navigate(`/new${cwd.split('/').map(encodeURIComponent).join('/')}`);
                          }}
                        >
                          <PlusIcon />
                        </button>
                      )}
                      {!searching && <ChevronIcon className="folder-chevron" />}
                    </summary>
                    {list.map(searching ? hit : row)}
                  </details>
                );
              })}

            {onlyInMessages.length > 0 && (
              <section className="section" aria-label="Matches in messages">
                <h2 className="group">In messages · {onlyInMessages.length}</h2>
                {onlyInMessages.map(hit)}
              </section>
            )}
            {inMessages !== null && inMessages.error.length > 0 && !searchingMessages && (
              <p className="notice error" role="alert">
                {inMessages.error}
              </p>
            )}
            {text.length > 0 && (
              <p className="search-scope" role="status">
                {searchingMessages ? 'Searching messages…' : 'Messages searched: prompts and replies that hold every word, not tool output or subagents.'}
              </p>
            )}
          </>
        )}
      </div>
    </nav>
  );
}
