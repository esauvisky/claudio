import { useEffect, useState } from 'react';
import type { AnswerPayload, PendingRequest, SessionSummary } from '@claudio/protocol';
import { postJson } from '../api.js';
import { activityName } from '../chat.js';
import { ChevronIcon, PlusIcon, StarIcon, TerminalIcon } from '../icons.js';
import { Link, navigate } from '../nav.js';
import { toggleFavorite, useFavorites } from '../prefs.js';
import { ago, clock, span, useNow } from '../time.js';

function folderName(cwd: string): string {
  // cwd is empty for transcripts written before Claude Code recorded it
  if (cwd.length === 0) return 'no folder recorded';
  return cwd.slice(cwd.lastIndexOf('/') + 1) || '/';
}

// The name the naming model gave the session, once it has one; until then Claude Code's own title.
export const titleOf = (session: SessionSummary): string => session.autoTitle ?? session.title;

const needsYou = (session: SessionSummary): boolean => session.state === 'waiting' || session.state === 'conflict';

function FavoriteButton({ sessionId, favorite }: { sessionId: string; favorite: boolean }) {
  return (
    <button
      className="icon-button row-favorite"
      aria-pressed={favorite}
      aria-label={favorite ? 'Remove from favorites' : 'Add to favorites'}
      title={favorite ? 'Remove from favorites' : 'Add to favorites'}
      onClick={() => toggleFavorite(sessionId)}
    >
      <StarIcon filled={favorite} />
    </button>
  );
}

// The second line of a row: the folder gives way first, then the activity; the state and the time always show.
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
      {session.state === 'idle' && <span className="meta-plain">idle{terminal ? ' in a terminal' : ''}</span>}
      <span className="meta-time">{ago(session.lastModified, now)}</span>
    </span>
  );
}

function Row({ session, active, favorite, now }: { session: SessionSummary; active: boolean; favorite: boolean; now: number }) {
  return (
    <div className="row" data-state={session.state} data-unread={session.unread === true && !active ? '' : undefined}>
      <Link
        to={`/s/${session.sessionId}`}
        className="row-link"
        aria-current={active ? 'page' : undefined}
        title={new Date(session.lastModified).toLocaleString()}
      >
        <span className="dot" />
        <span className="row-title">{titleOf(session)}</span>
        <RowMeta session={session} now={now} />
      </Link>
      <FavoriteButton sessionId={session.sessionId} favorite={favorite} />
    </div>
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

function NeedsYouCard({ session, favorite, now, onChanged }: { session: SessionSummary; favorite: boolean; now: number; onChanged: () => void }) {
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
        <Link to={open} className="card-head">
          <span className="dot" data-state={session.state} />
          <span className="card-title" id={`card-${session.sessionId}`}>
            {titleOf(session)}
          </span>
          <RowMeta session={session} now={now} />
        </Link>
        <FavoriteButton sessionId={session.sessionId} favorite={favorite} />
      </div>
      {session.state === 'conflict' && <p className="card-note">Close the extra terminal, then continue here.</p>}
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
  // The model Deep search asks; null while it is off in Settings.
  searchModel: string | null;
  onChanged: () => void;
};

type Deep =
  | { status: 'idle' }
  | { status: 'running' }
  | { status: 'done'; description: string; sessionIds: string[] }
  | { status: 'failed'; message: string };

export default function Sessions({ sessions, activeId, searchModel, onChanged }: Props) {
  const [query, setQuery] = useState('');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [deep, setDeep] = useState<Deep>({ status: 'idle' });
  // Folders the owner opened or closed by hand, until another session is opened.
  const [toggled, setToggled] = useState<Record<string, boolean>>({});
  const favorites = useFavorites();
  const now = useNow(1000);

  useEffect(() => setToggled({}), [activeId]);

  const text = query.trim().toLowerCase();
  const visible = sessions.filter(
    (session) =>
      (!onlyFavorites || favorites.has(session.sessionId)) &&
      (!onlyUnread || isUnread(session)) &&
      [titleOf(session), session.title, session.cwd].some((field) => field.toLowerCase().includes(text)),
  );

  // Sessions arrive newest first. A session shows once, in the first group it belongs to.
  const waiting = visible.filter(needsYou).toReversed();
  const working = visible.filter((session) => session.state === 'running');
  const unread = visible.filter(isUnread);
  const rest = visible.filter((session) => !needsYou(session) && session.state !== 'running' && !isUnread(session));
  const starred = rest.filter((session) => favorites.has(session.sessionId));
  const folders = Map.groupBy(
    rest.filter((session) => !favorites.has(session.sessionId)),
    (session) => session.cwd,
  );

  // The open session is being read, whatever the list last heard from the computer.
  function isUnread(session: SessionSummary): boolean {
    return session.unread === true && session.sessionId !== activeId;
  }

  const row = (session: SessionSummary) => (
    <Row session={session} active={session.sessionId === activeId} favorite={favorites.has(session.sessionId)} now={now} key={session.sessionId} />
  );

  const write = (value: string): void => {
    setQuery(value);
    setDeep({ status: 'idle' });
  };

  const runDeep = (): void => {
    const description = query.trim();
    setDeep({ status: 'running' });
    postJson<{ sessionIds: string[] }>('/api/search', { description }).then(
      (found) => setDeep({ status: 'done', description, sessionIds: found.sessionIds }),
      (caught: unknown) => setDeep({ status: 'failed', message: `Deep search failed. ${String(caught)}` }),
    );
  };

  const canDeep = searchModel !== null && text.length > 0 && deep.status !== 'running';
  // A session the search found can be gone from the list by the time the answer arrives.
  const found = deep.status === 'done' ? deep.sessionIds.map((id) => sessions.find((session) => session.sessionId === id)).filter((session) => session !== undefined) : [];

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
          }}
          placeholder={searchModel === null ? 'Search sessions' : 'Search, or describe a session'}
          aria-label="Search sessions by title or folder"
        />
        <button
          className="icon-button search-unread"
          aria-pressed={onlyUnread}
          aria-label="Show only unread"
          title={onlyUnread ? 'Showing only unread' : 'Show only unread: sessions that answered since you last opened them'}
          onClick={() => setOnlyUnread(!onlyUnread)}
        >
          <span className="unread-dot" />
        </button>
        <button
          className="icon-button search-star"
          aria-pressed={onlyFavorites}
          aria-label="Show only favorites"
          title={onlyFavorites ? 'Showing only favorites' : 'Show only favorites'}
          onClick={() => setOnlyFavorites(!onlyFavorites)}
        >
          <StarIcon filled={onlyFavorites} />
        </button>
      </div>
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
      <div className="list-scroll">
        {deep.status === 'done' && (
          <section className="section" aria-label="Deep search results">
            <h2 className="group">
              Deep search · {found.length} {found.length === 1 ? 'match' : 'matches'}, most likely first
            </h2>
            {found.length === 0 && <p className="empty">No session fits “{deep.description}”.</p>}
            {found.map(row)}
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
            {sessions.length > 0 && visible.length === 0 && (
              <p className="empty">
                {text.length > 0
                  ? `Nothing to show for “${query.trim()}”.`
                  : onlyUnread
                    ? 'Nothing unread. Every answer has been opened.'
                    : 'No favorites yet. The star on a session adds it.'}{' '}
                <button
                  className="text-button"
                  onClick={() => {
                    write('');
                    setOnlyFavorites(false);
                    setOnlyUnread(false);
                  }}
                >
                  Show all sessions
                </button>
              </p>
            )}
            {sessions.length > 0 && !onlyFavorites && !onlyUnread && text.length === 0 && waiting.length === 0 && (
              <p className="all-clear">Nothing needs you right now.</p>
            )}

            {waiting.length > 0 && (
              <section className="section" aria-label="Needs you">
                <h2 className="group needs">Needs you · {waiting.length}</h2>
                {waiting.map((session) => (
                  <NeedsYouCard session={session} favorite={favorites.has(session.sessionId)} now={now} onChanged={onChanged} key={session.sessionId} />
                ))}
              </section>
            )}
            {working.length > 0 && (
              <section className="section">
                <h2 className="group">Working · {working.length}</h2>
                {working.map(row)}
              </section>
            )}
            {unread.length > 0 && (
              <section className="section">
                <h2 className="group">Unread · {unread.length}</h2>
                {unread.map(row)}
              </section>
            )}
            {starred.length > 0 && (
              <section className="section">
                <h2 className="group">Favorites</h2>
                {starred.map(row)}
              </section>
            )}
            {[...folders].map(([cwd, list]) => {
              // Closed unless the open session is one of its rows or a search is narrowing the list; a click overrides either.
              // A favorite, working or waiting session is listed above, not here, so it does not open its folder.
              const open = toggled[cwd] ?? (list.some((session) => session.sessionId === activeId) || text.length > 0);
              return (
                <details
                  className="folder-group"
                  open={open}
                  key={cwd}
                  // Fires for the open state React sets too; only a change the owner made is kept.
                  onToggle={(event) => {
                    if (event.currentTarget.open !== open) setToggled({ ...toggled, [cwd]: event.currentTarget.open });
                  }}
                >
                  <summary className="group folder-summary">
                    <span className="folder-label" title={cwd}>
                      {folderName(cwd)}
                    </span>
                    <span className="folder-count">{list.length}</span>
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
                    <ChevronIcon className="folder-chevron" />
                  </summary>
                  {list.map(row)}
                </details>
              );
            })}
          </>
        )}
      </div>
    </nav>
  );
}
