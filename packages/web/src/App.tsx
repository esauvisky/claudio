import { type CSSProperties, useCallback, useEffect, useState } from 'react';
import type { DaemonSettings, SessionSummary } from '@claudio/protocol';
import { ApiError, api } from './api.js';
import Agent from './components/Agent.js';
import NewSession from './components/NewSession.js';
import Pair from './components/Pair.js';
import Session from './components/Session.js';
import Sessions, { ViewSwitch } from './components/Sessions.js';
import Settings from './components/Settings.js';
import Share from './components/Share.js';
import { GearIcon, LogoMark, Wordmark } from './icons.js';
import { Link, navigate, usePath } from './nav.js';
import { SIDE_WIDTH, latestFolder, setSideWidth, startListPrefs, useListPrefsReady, useSideWidth } from './prefs.js';

const REFRESH_MS = 5000;

// The session the open one was forked from. Undefined when it is no fork, and when the original is gone.
function parentOf(sessions: SessionSummary[], sessionId: string): SessionSummary | undefined {
  const summary = sessions.find((session) => session.sessionId === sessionId);
  if (summary === undefined || summary.cloneOf === undefined) return undefined;
  const { sessionId: parentId } = summary.cloneOf;
  return sessions.find((session) => session.sessionId === parentId);
}

// What is working writes to its transcript all the time, so the daemon's newest-first order would shuffle it on every
// refresh. It keeps the place it had instead: what starts goes on top, and what is done follows, newest first.
function keepPlaces<T>(previous: T[], next: T[], idOf: (item: T) => string, isWorking: (item: T) => boolean): T[] {
  const places = new Map(previous.filter(isWorking).map((item, index) => [idOf(item), index]));
  const working = next.filter(isWorking);
  return [
    ...working.filter((item) => !places.has(idOf(item))),
    ...working.filter((item) => places.has(idOf(item))).sort((a, b) => places.get(idOf(a))! - places.get(idOf(b))!),
    ...next.filter((item) => !isWorking(item)),
  ];
}

// The refreshed list with every working session, and every running agent and workflow under one, where it was.
function keepSessionPlaces(previous: SessionSummary[], next: SessionSummary[]): SessionSummary[] {
  const before = new Map(previous.map((session) => [session.sessionId, session]));
  const settled = next.map((session) => {
    const old = before.get(session.sessionId);
    if (old === undefined) return session;
    const { agents, workflows } = session;
    return {
      ...session,
      ...(agents !== undefined && old.agents !== undefined && { agents: keepPlaces(old.agents, agents, (agent) => agent.agentId, (agent) => agent.running) }),
      ...(workflows !== undefined && old.workflows !== undefined && { workflows: keepPlaces(old.workflows, workflows, (run) => run.runId, (run) => run.running) }),
    };
  });
  // A session waiting on the owner is still in its turn, and goes back to its place once it is answered.
  return keepPlaces(previous, settled, (session) => session.sessionId, (session) => session.state !== 'idle' && session.state !== 'stored');
}

export default function App() {
  const path = usePath();
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [paired, setPaired] = useState(true);
  const [listError, setListError] = useState('');
  const [searchModel, setSearchModel] = useState<string | null>(null);
  const sideWidth = useSideWidth();
  const listPrefsReady = useListPrefsReady();

  const refresh = useCallback(async (): Promise<void> => {
    if (document.visibilityState !== 'visible') return;
    try {
      const next = await api<SessionSummary[]>('/api/sessions');
      setSessions((previous) => (previous === null ? next : keepSessionPlaces(previous, next)));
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

  useEffect(() => {
    if (!paired) return;
    return startListPrefs();
  }, [paired]);

  // /s/<session>, /s/<session>/agent/<agent> for an agent the Agent tool started, and
  // /s/<session>/workflow/<run>/agent/<agent> for an agent of a workflow run.
  const [sessionId, ...rest] = path.startsWith('/s/') ? path.slice('/s/'.length).split('/') : [null];
  const agentRoute =
    rest.length === 2 && rest[0] === 'agent'
      ? { agentId: rest[1]!, runId: null }
      : rest.length === 4 && rest[0] === 'workflow' && rest[2] === 'agent'
        ? { agentId: rest[3]!, runId: rest[1]! }
        : null;
  useEffect(() => {
    // Alt+Up and Alt+Down step through the sessions the sidebar shows, in its order.
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      // A card links to its session more than once.
      const paths = [
        ...new Set([...document.querySelectorAll<HTMLAnchorElement>('.side .row-link, .side .card-head')].map((link) => link.pathname)),
      ];
      if (paths.length === 0) return;
      event.preventDefault();
      const index = paths.indexOf(path);
      const next =
        index === -1
          ? event.key === 'ArrowDown'
            ? 0
            : paths.length - 1
          : Math.max(0, Math.min(paths.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)));
      navigate(paths[next]!);
      document.querySelector(`.side a[href="${paths[next]}"]`)!.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [path]);

  const onSettings = path === '/settings';
  useEffect(() => {
    // Read again on leaving the settings screen, where the Deep search model is picked.
    if (!paired || onSettings) return;
    api<DaemonSettings>('/api/settings').then(
      (settings) => setSearchModel(settings.searchModel),
      (caught: unknown) => setListError(`Cannot load the settings. ${String(caught)}`),
    );
  }, [paired, onSettings]);

  if (!paired || path === '/pair') return <Pair />;
  if (sessions === null || !listPrefsReady) {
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

  // /new/<folder> is New session with that folder already picked.
  const newSession = path === '/new' || path.startsWith('/new/');
  const view = sessionId !== null ? 'session' : newSession ? 'new' : path === '/settings' ? 'settings' : path === '/share' ? 'share' : 'list';

  return (
    <div className="app" data-view={view} style={{ '--side-width': `${sideWidth}px` } as CSSProperties}>
      <aside className="side">
        <div className="side-head">
          <Link to="/" className="brand">
            <LogoMark />
            <Wordmark />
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
        <Sessions sessions={sessions} activeId={sessionId} activePath={path} searchModel={searchModel} onChanged={refresh} />
        <div className="side-foot">
          <Link to="/settings" className="foot-link" aria-current={view === 'settings' ? 'page' : undefined}>
            <GearIcon />
            Settings
          </Link>
          <ViewSwitch />
        </div>
        <div
          className="resizer"
          role="separator"
          aria-orientation="vertical"
          aria-label="Width of the sessions panel"
          aria-valuemin={SIDE_WIDTH.min}
          aria-valuemax={SIDE_WIDTH.max}
          aria-valuenow={sideWidth}
          tabIndex={0}
          title="Drag to resize. Double-click to reset."
          onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
          onPointerMove={(event) => {
            // The panel starts at the left edge of the window, so the pointer's position is its width.
            if (event.currentTarget.hasPointerCapture(event.pointerId)) setSideWidth(event.clientX);
          }}
          onDoubleClick={() => setSideWidth(SIDE_WIDTH.initial)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft') setSideWidth(sideWidth - 16);
            if (event.key === 'ArrowRight') setSideWidth(sideWidth + 16);
          }}
        />
      </aside>

      {sessionId !== null && agentRoute !== null && (
        <Agent
          key={path}
          sessionId={sessionId}
          agentId={agentRoute.agentId}
          runId={agentRoute.runId}
          parent={sessions.find((session) => session.sessionId === sessionId)}
        />
      )}
      {sessionId !== null && agentRoute === null && (
        <Session
          key={sessionId}
          sessionId={sessionId}
          summary={sessions.find((session) => session.sessionId === sessionId)}
          parent={parentOf(sessions, sessionId)}
          clones={sessions.filter((session) => session.cloneOf !== undefined && session.cloneOf.sessionId === sessionId)}
          onStateChange={refresh}
        />
      )}
      {view === 'new' && (
        <NewSession
          key={path}
          initialFolder={path === '/new' ? latestFolder() : decodeURIComponent(path.slice('/new'.length))}
          recentFolders={[...Map.groupBy(sessions, (session) => session.cwd).keys()].filter((cwd) => cwd.length > 0)}
        />
      )}
      {view === 'settings' && <Settings />}
      {view === 'share' && <Share sessions={sessions} />}
      {view === 'list' && (
        <main className="blank">
          <p className="quiet">Pick a session on the left, or start a new one.</p>
        </main>
      )}
    </div>
  );
}
