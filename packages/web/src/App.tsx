import { useEffect, useState } from 'react';
import type { SessionSummary } from '@claudio/protocol';
import { ApiError, api } from './api.js';
import Pair from './components/Pair.js';
import Session from './components/Session.js';
import Sessions from './components/Sessions.js';

const REFRESH_MS = 5000;

export default function App() {
  const [sessions, setSessions] = useState<SessionSummary[] | null>(null);
  const [paired, setPaired] = useState(true);

  useEffect(() => {
    if (!paired) return;
    const refresh = async (): Promise<void> => {
      if (document.visibilityState !== 'visible') return;
      try {
        setSessions(await api<SessionSummary[]>('/api/sessions'));
      } catch (error) {
        // 401 is the daemon saying this device holds no pairing cookie yet.
        if (error instanceof ApiError && error.status === 401) {
          setPaired(false);
          return;
        }
        throw error;
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [paired]);

  if (!paired || window.location.pathname === '/pair') return <Pair />;
  if (sessions === null) return <div className="loading">Loading sessions…</div>;

  const path = window.location.pathname;
  if (path.startsWith('/s/')) {
    const sessionId = path.slice('/s/'.length);
    return <Session sessionId={sessionId} summary={sessions.find((session) => session.sessionId === sessionId)} />;
  }
  return <Sessions sessions={sessions} />;
}
