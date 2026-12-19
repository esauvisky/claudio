import { useCallback, useEffect, useState } from 'react';
import type { SessionSummary } from '@claudio/protocol';
import { ApiError, api } from './api.js';
import NewSession from './components/NewSession.js';
import Pair from './components/Pair.js';
import Session from './components/Session.js';
import Sessions from './components/Sessions.js';
import Settings from './components/Settings.js';
import { GearIcon } from './icons.js';
import { Link, usePath } from './nav.js';

const REFRESH_MS = 5000;

export default function App() {
  const path = usePath();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [paired, setPaired] = useState(true);
  const [listError, setListError] = useState('');

  const refresh = useCallback(async (): Promise<void> => {
    if (document.visibilityState !== 'visible') return;
    try {
      setSessions(await api<SessionSummary[]>('/api/sessions'));
      setListError('');
    } catch (error) {
      // 401 is the daemon saying this device holds no pairing cookie yet.
      if (error instanceof ApiError && error.status === 401) {
        setPaired(false);
        return;
      }
      setListError(String(error));
    }
  }, []);

  useEffect(() => {
    if (!paired) return;
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    // Opened from a notification, the page shows the list as it was when the phone went to sleep.
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [paired, refresh]);

  if (!paired || path === '/pair') return <Pair />;
  if (sessions === null) {
    return (
      <div className="solo">
        {listError.length > 0 ? (
          <p className="notice error" role="alert">
            Cannot load sessions from the computer. {listError}
          </p>
        ) : (
          <p className="quiet">Loading sessions…</p>
        )}
      </div>
    );
  }

  const sessionId = path.startsWith('/s/') ? path.slice('/s/'.length) : null;
  const view = sessionId !== null ? 'session' : path === '/new' ? 'new' : path === '/settings' ? 'settings' : 'list';

  return (
    <div className="app" data-view={view}>
      <aside className="side">
        <div className="side-head">
          <Link to="/" className="brand">
            Claudio
          </Link>
          <Link to="/new" className="button dark">
            New session
          </Link>
        </div>
        {listError.length > 0 && (
          <p className="notice error" role="alert">
            The list is not updating. {listError}
          </p>
        )}
        <Sessions sessions={sessions} activeId={sessionId} onChanged={refresh} />
        <div className="side-foot">
          <Link to="/settings" className="foot-link" aria-current={view === 'settings' ? 'page' : undefined}>
            <GearIcon />
            Settings
          </Link>
        </div>
      </aside>

      {sessionId !== null && (
        <Session
          key={sessionId}
          sessionId={sessionId}
          summary={sessions.find((session) => session.sessionId === sessionId)}
          onStateChange={refresh}
        />
      )}
      {view === 'new' && <NewSession recentFolders={[...Map.groupBy(sessions, (session) => session.cwd).keys()].filter((cwd) => cwd.length > 0)} />}
      {view === 'settings' && <Settings />}
      {view === 'list' && (
        <main className="blank">
          <p className="quiet">Pick a session on the left, or start a new one.</p>
        </main>
      )}
    </div>
  );
}
