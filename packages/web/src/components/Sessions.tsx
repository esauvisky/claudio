import { useState } from 'react';
import type { AnswerPayload, PendingRequest, SessionSummary } from '@claudio/protocol';
import { postJson } from '../api.js';
import { activityWords } from '../chat.js';
import { ChevronIcon, StarIcon, TerminalIcon } from '../icons.js';
import { Link } from '../nav.js';
import { toggleFolder, useCollapsedFolders, useFavorites } from '../prefs.js';
import { ago, clock, span, useNow } from '../time.js';

const FOLDER_CHIPS = 6;

type Filter = { kind: 'all' } | { kind: 'favorites' } | { kind: 'waiting' } | { kind: 'running' } | { kind: 'folder'; cwd: string };

function folderName(cwd: string): string {
  // cwd is empty for transcripts written before Claude Code recorded it
  if (cwd.length === 0) return 'no folder recorded';
  return cwd.slice(cwd.lastIndexOf('/') + 1) || '/';
}

// The name the naming model gave the session, once it has one; until then Claude Code's own title.
export const titleOf = (session: SessionSummary): string => session.autoTitle ?? session.title;

const needsYou = (session: SessionSummary): boolean => session.state === 'waiting' || session.state === 'conflict';

function matches(filter: Filter, session: SessionSummary, favorites: Set<string>): boolean {
  switch (filter.kind) {
    case 'all':
      return true;
    case 'favorites':
      return favorites.has(session.sessionId);
    case 'waiting':
      return needsYou(session);
    case 'running':
      return session.state === 'running';
    case 'folder':
      return session.cwd === filter.cwd;
  }
}

const sameFilter = (a: Filter, b: Filter): boolean => a.kind === b.kind && (a.kind !== 'folder' || a.cwd === (b as { cwd: string }).cwd);

// The second line of a row: the folder gives way first, then the activity; the state and the time always show.
function RowMeta({ session, now }: { session: SessionSummary; now: number }) {
  const terminal = session.owner === 'terminal';
  const folder = <span className="meta-folder">{folderName(session.cwd)}</span>;
  if (session.state === 'running') {
    return (
      <span className="row-sub">
        {folder}
        <span className="meta-activity">
          {session.activity === undefined ? `working${terminal ? ' in a terminal' : ''}` : activityWords(session.activity.tool, session.activity.target)}
        </span>
        {session.turnStartedAt !== undefined && <span className="meta-time">{clock(session.turnStartedAt, now)}</span>}
        {terminal && session.activity !== undefined && (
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
      {session.state === 'idle' && <span className="meta-plain">idle{terminal ? ' in a terminal' : ''}</span>}
      <span className="meta-time">{ago(session.lastModified, now)}</span>
    </span>
  );
}

function Row({ session, active, favorite, now }: { session: SessionSummary; active: boolean; favorite: boolean; now: number }) {
  return (
    <Link
      to={`/s/${session.sessionId}`}
      className="row"
      data-state={session.state}
      aria-current={active ? 'page' : undefined}
      title={new Date(session.lastModified).toLocaleString()}
    >
      <span className="dot" />
      <span className="row-title">
        {favorite && (
          <span className="row-star" aria-label="Favorite">
            <StarIcon filled />
          </span>
        )}
        {titleOf(session)}
      </span>
      <RowMeta session={session} now={now} />
    </Link>
  );
}

type Question = { question: string; multiSelect: boolean; options: Array<{ label: string; description: string }> };

// A permission, or a single question with one answer to pick, fits a row of buttons; anything longer is answered in the session.
function fitsInline(request: PendingRequest): boolean {
  if (request.kind === 'permission') return true;
  const questions = (request.payload as { questions: Question[] }).questions;
  return questions.length === 1 && !questions[0]!.multiSelect;
}

function InlineAnswer({ request, busy, onAnswer }: { request: PendingRequest; busy: boolean; onAnswer: (result: AnswerPayload) => void }) {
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
      <p className="card-ask">{question.question}</p>
      <div className="card-options">
        {question.options.map((option) => (
          <button
            className="card-option"
            key={option.label}
            disabled={busy}
            onClick={() => onAnswer({ kind: 'question', answers: { [question.question]: option.label } })}
          >
            <span className="option-label">{option.label}</span>
            {option.description.length > 0 && <span className="option-desc">{option.description}</span>}
          </button>
        ))}
      </div>
    </>
  );
}

function NeedsYouCard({ session, now, onChanged }: { session: SessionSummary; now: number; onChanged: () => void }) {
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
      <Link to={open} className="card-head">
        <span className="dot" data-state={session.state} />
        <span className="card-title" id={`card-${session.sessionId}`}>
          {titleOf(session)}
        </span>
        <RowMeta session={session} now={now} />
      </Link>
      {session.state === 'conflict' && <p className="card-note">Close the extra terminal, then continue here.</p>}
      {session.state === 'waiting' && session.owner === 'terminal' && <p className="card-note">Answer it in the terminal, or take the session over.</p>}
      {inline && <InlineAnswer request={session.request!} busy={busy} onAnswer={answer} />}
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
  onChanged: () => void;
};

export default function Sessions({ sessions, activeId, onChanged }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>({ kind: 'all' });
  const favorites = useFavorites();
  const collapsed = useCollapsedFolders();
  const now = useNow(1000);

  const text = query.trim().toLowerCase();
  const visible = sessions.filter(
    (session) =>
      matches(filter, session, favorites) &&
      [titleOf(session), session.title, session.cwd].some((field) => field.toLowerCase().includes(text)),
  );

  // Sessions arrive newest first. A session shows once, in the first group it belongs to.
  const waiting = visible.filter(needsYou).toReversed();
  const working = visible.filter((session) => session.state === 'running');
  const rest = visible.filter((session) => !needsYou(session) && session.state !== 'running');
  const starred = rest.filter((session) => favorites.has(session.sessionId));
  const folders = Map.groupBy(
    rest.filter((session) => !favorites.has(session.sessionId)),
    (session) => session.cwd,
  );

  const folderChips = [...new Set(sessions.map((session) => session.cwd))].filter((cwd) => cwd.length > 0).slice(0, FOLDER_CHIPS);
  const chips: Array<{ label: string; filter: Filter }> = [
    { label: 'All', filter: { kind: 'all' } },
    { label: 'Favorites', filter: { kind: 'favorites' } },
    { label: 'Needs you', filter: { kind: 'waiting' } },
    { label: 'Working', filter: { kind: 'running' } },
    ...folderChips.map((cwd) => ({ label: folderName(cwd), filter: { kind: 'folder', cwd } as Filter })),
  ];

  const row = (session: SessionSummary) => (
    <Row session={session} active={session.sessionId === activeId} favorite={favorites.has(session.sessionId)} now={now} key={session.sessionId} />
  );

  return (
    <nav className="list" aria-label="Sessions">
      <input
        className="field"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search sessions"
        aria-label="Search sessions by title or folder"
      />
      <div className="chips" role="group" aria-label="Show">
        {chips.map((chip) => (
          <button className="chip" aria-pressed={sameFilter(chip.filter, filter)} key={chip.label + JSON.stringify(chip.filter)} onClick={() => setFilter(chip.filter)}>
            {chip.filter.kind === 'favorites' && <StarIcon filled={false} />}
            {chip.label}
          </button>
        ))}
      </div>

      {sessions.length === 0 && (
        <p className="empty">
          No sessions yet. Start one with New session, or run <code>claude</code> in a terminal on the computer and it appears here.
        </p>
      )}
      {sessions.length > 0 && visible.length === 0 && (
        <p className="empty">
          Nothing to show{text.length > 0 ? ` for “${query.trim()}”` : ' here'}.{' '}
          <button
            className="text-button"
            onClick={() => {
              setQuery('');
              setFilter({ kind: 'all' });
            }}
          >
            Show all sessions
          </button>
        </p>
      )}
      {sessions.length > 0 && filter.kind === 'all' && text.length === 0 && waiting.length === 0 && (
        <p className="all-clear">Nothing needs you right now.</p>
      )}

      {waiting.length > 0 && (
        <section className="section" aria-label="Needs you">
          <h2 className="group needs">Needs you · {waiting.length}</h2>
          {waiting.map((session) => (
            <NeedsYouCard session={session} now={now} onChanged={onChanged} key={session.sessionId} />
          ))}
        </section>
      )}
      {working.length > 0 && (
        <section className="section">
          <h2 className="group">Working · {working.length}</h2>
          {working.map(row)}
        </section>
      )}
      {starred.length > 0 && (
        <section className="section">
          <h2 className="group">Favorites</h2>
          {starred.map(row)}
        </section>
      )}
      {[...folders].map(([cwd, list]) => (
        <details
          className="folder-group"
          open={!collapsed.has(cwd)}
          key={cwd}
          // Fires for the open state set from storage too; only a change the user made is stored.
          onToggle={(event) => {
            if (event.currentTarget.open === collapsed.has(cwd)) toggleFolder(cwd);
          }}
        >
          <summary className="group folder-summary">
            <span className="folder-label" title={cwd}>
              {folderName(cwd)}
            </span>
            <span className="folder-count">{list.length}</span>
            <ChevronIcon className="folder-chevron" />
          </summary>
          {list.map(row)}
        </details>
      ))}
    </nav>
  );
}
