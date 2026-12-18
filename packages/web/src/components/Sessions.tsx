import { useState } from 'react';
import type { SessionSummary } from '@claudio/protocol';
import NewSession from './NewSession.js';
import Notifications from './Notifications.js';
import StateBadge from './StateBadge.js';

const FOLDER_PREVIEW = 4;

function Row({ session, showFolder }: { session: SessionSummary; showFolder: boolean }) {
  return (
    <a className="session-row" href={`/s/${session.sessionId}`}>
      <div className="session-main">
        <div className="session-title">{session.title}</div>
        <div className="session-sub">
          {showFolder && <span className="mono">{session.cwd}</span>}
          {session.gitBranch !== undefined && <span className="mono">{session.gitBranch}</span>}
          <span>{new Date(session.lastModified).toLocaleString()}</span>
        </div>
      </div>
      <StateBadge state={session.state} owner={session.owner} />
    </a>
  );
}

function Folder({ cwd, sessions }: { cwd: string; sessions: SessionSummary[] }) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? sessions : sessions.slice(0, FOLDER_PREVIEW);
  return (
    <section className="session-group">
      <h2 className="group-title mono">{cwd}</h2>
      {shown.map((session) => (
        <Row session={session} showFolder={false} key={session.sessionId} />
      ))}
      {sessions.length > FOLDER_PREVIEW && (
        <button className="ghost more" onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Show fewer' : `Show all ${sessions.length}`}
        </button>
      )}
    </section>
  );
}

export default function Sessions({ sessions }: { sessions: SessionSummary[] }) {
  const [filter, setFilter] = useState('');
  const [creating, setCreating] = useState(false);

  const query = filter.trim().toLowerCase();
  const matching = sessions.filter(
    (session) => session.title.toLowerCase().includes(query) || session.cwd.toLowerCase().includes(query),
  );
  const live = matching.filter((session) => session.owner !== 'none');
  // Sessions arrive newest first, so folders come out ordered by their latest activity.
  const folders = Map.groupBy(matching, (session) => session.cwd);

  return (
    <div className="sessions-shell">
      <header className="sessions-head">
        <h1 className="brand-mark">Claudio</h1>
        <div className="head-actions">
          <Notifications />
          <button className="primary" onClick={() => setCreating(true)}>
            New session
          </button>
        </div>
      </header>

      <input
        className="text-input"
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        placeholder="Filter by title or folder"
        aria-label="Filter sessions"
      />

      {live.length > 0 && (
        <section className="session-group">
          <h2 className="group-title">Live now</h2>
          {live.map((session) => (
            <Row session={session} showFolder key={session.sessionId} />
          ))}
        </section>
      )}

      {[...folders].map(([cwd, list]) => (
        <Folder cwd={cwd} sessions={list} key={cwd} />
      ))}

      {matching.length === 0 && <div className="empty">No session matches “{filter}”.</div>}

      {creating && <NewSession recentFolders={[...Map.groupBy(sessions, (session) => session.cwd).keys()]} onClose={() => setCreating(false)} />}
    </div>
  );
}
