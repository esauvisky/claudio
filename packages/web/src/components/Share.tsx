import { useEffect, useState } from 'react';
import type { SessionSummary } from '@claudio/protocol';
import { addToDraft } from '../drafts.js';
import { BackIcon } from '../icons.js';
import { Link, redirect } from '../nav.js';
import { ago, useNow } from '../time.js';
import { DRAFT_ID } from './NewSession.js';
import { folderName, titleOf } from './Sessions.js';

const SHOWN_SESSIONS = 20;

type Shared = { text: string; files: File[] };

// What another app on the phone shared, as the service worker kept it, or null when nothing is waiting.
async function readShared(): Promise<Shared | null> {
  const kept = await caches.match('/share/form', { cacheName: 'share' });
  if (kept === undefined) return null;
  const form = await kept.formData();
  const lines = ['title', 'text', 'url'].flatMap((name) => form.getAll(name) as string[]).filter((line) => line.length > 0);
  return { text: lines.join('\n'), files: form.getAll('files') as File[] };
}

export default function Share({ sessions }: { sessions: SessionSummary[] }) {
  // Undefined until it has been read.
  const [shared, setShared] = useState<Shared | null>();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const now = useNow(30_000);

  useEffect(() => {
    readShared().then(setShared, (caught: unknown) => setError(`Cannot read what was shared. ${String(caught)}`));
  }, []);

  const add = async ({ text, files }: Shared, draftId: string, path: string): Promise<void> => {
    setAdding(true);
    setError('');
    try {
      await addToDraft(draftId, text, files);
      await caches.delete('share');
      redirect(path);
    } catch (caught) {
      setError(`Nothing was added. ${String(caught)}`);
      setAdding(false);
    }
  };

  return (
    <main className="session">
      <header className="session-head">
        <Link to="/" className="back" aria-label="Sessions">
          <BackIcon />
        </Link>
        <div className="session-heading">
          <h1 className="session-title">Share to Claudio</h1>
          <p className="session-meta plain">Pick where it goes. Nothing is sent until you send it.</p>
        </div>
      </header>

      <div className="chat">
        <div className="column">
          {error.length > 0 && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}
          {shared === null && <p className="quiet">Nothing is waiting to be shared. Share a file to Claudio from another app.</p>}
          {shared && (
            <>
              <section className="panel">
                <h2 className="panel-title">{adding ? 'Adding…' : 'Shared'}</h2>
                {shared.files.map((file, index) => (
                  <p className="panel-note shared-item" key={index}>
                    {file.name}
                  </p>
                ))}
                {shared.text.length > 0 && <p className="panel-note shared-item">{shared.text}</p>}
              </section>

              <section className="panel">
                <h2 className="panel-title">Add to</h2>
                <button className="folder" disabled={adding} onClick={() => void add(shared, DRAFT_ID, '/new')}>
                  <span className="folder-name">New session</span>
                </button>
                {sessions.slice(0, SHOWN_SESSIONS).map((session) => (
                  <button
                    className="folder"
                    disabled={adding}
                    key={session.sessionId}
                    onClick={() => void add(shared, session.sessionId, `/s/${session.sessionId}`)}
                  >
                    <span className="folder-name">{titleOf(session)}</span>
                    <span className="folder-path">
                      {folderName(session.cwd)} · {ago(session.lastModified, now)}
                    </span>
                  </button>
                ))}
              </section>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
