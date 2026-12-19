import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Link, navigate } from '../nav.js';
import { Connection } from '../ws.js';

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || '/';
}

export default function NewSession({ recentFolders }: { recentFolders: string[] }) {
  // Nothing is recent before the first session exists, so browsing starts at the root.
  const [folder, setFolder] = useState(recentFolders.length > 0 ? recentFolders[0]! : '/');
  const [typed, setTyped] = useState(folder);
  const [subfolders, setSubfolders] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  // The folder only changes once the computer has listed it, so `folder` is always one that exists.
  const open = (path: string): void => {
    api<string[]>(`/api/dirs?parent=${encodeURIComponent(path)}`).then(
      (list) => {
        setFolder(path);
        setTyped(path);
        setSubfolders(list);
        setError('');
      },
      (caught: unknown) => setError(`Cannot open ${path}. ${String(caught)}`),
    );
  };

  useEffect(() => open(folder), []);

  // Typing past the open folder narrows its subfolders, so a path can be completed without a request per key.
  const prefix = folder === '/' ? '/' : `${folder}/`;
  const partial = typed.startsWith(prefix) ? typed.slice(prefix.length).toLowerCase() : '';
  const shown = subfolders.filter((path) => nameOf(path).toLowerCase().startsWith(partial));
  const parent = folder.slice(0, folder.lastIndexOf('/')) || '/';

  const create = (): void => {
    setCreating(true);
    const connection = new Connection({
      onOpen: () => connection.send({ type: 'create', cwd: folder }),
      onMessage: (message) => {
        if (message.type === 'error') {
          setError(message.message);
          setCreating(false);
          connection.close();
        }
        if (message.type === 'sessionCreated') {
          connection.close();
          navigate(`/s/${message.sessionId}`);
        }
      },
      onConnection: () => {},
    });
  };

  return (
    <main className="session">
      <header className="session-head">
        <Link to="/" className="back" aria-label="Sessions">
          <svg viewBox="0 0 8 12" width="8" height="12" aria-hidden="true">
            <path d="M7 1L2 6l5 5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </Link>
        <div className="session-heading">
          <h1 className="session-title">New session</h1>
          <p className="session-meta plain">Pick the folder Claude works in. Model, effort and permissions are set in the session.</p>
        </div>
      </header>

      <div className="chat">
        <div className="column">
          {error.length > 0 && (
            <div className="notice error" role="alert">
              <span>{error}</span>
              <button className="button" onClick={() => setError('')}>
                Dismiss
              </button>
            </div>
          )}

          {recentFolders.length > 0 && (
            <section className="panel">
              <h2 className="panel-title">Recent folders</h2>
              {recentFolders.map((path) => (
                <button className="folder" aria-pressed={path === folder} key={path} onClick={() => open(path)}>
                  <span className="folder-name">{nameOf(path)}</span>
                  <span className="folder-path">{path}</span>
                </button>
              ))}
            </section>
          )}

          <section className="panel">
            <h2 className="panel-title">Browse</h2>
            <form
              className="path-form"
              onSubmit={(event) => {
                event.preventDefault();
                open(partial.length > 0 && shown.length === 1 ? shown[0]! : typed);
              }}
            >
              <input
                className="field path-input"
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                aria-label="Folder path"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
              />
              <button className="button" type="submit">
                Open
              </button>
            </form>
            {folder !== '/' && (
              <button className="folder" onClick={() => open(parent)}>
                <span className="folder-name">Up one level</span>
                <span className="folder-path">{parent}</span>
              </button>
            )}
            {shown.map((path) => (
              <button className="folder" key={path} onClick={() => open(path)}>
                <span className="folder-name">{nameOf(path)}</span>
              </button>
            ))}
            {shown.length === 0 && <p className="quiet panel-note">{subfolders.length === 0 ? 'This folder has no subfolders.' : 'No subfolder starts with that.'}</p>}
          </section>
        </div>
      </div>

      <div className="composer-wrap start-wrap">
        <div className="start">
          <p className="start-target">
            Starts in <strong>{folder}</strong>
          </p>
          <button className="button accent" onClick={create} disabled={creating}>
            {creating ? 'Starting…' : `Start session in ${nameOf(folder)}`}
          </button>
        </div>
      </div>
    </main>
  );
}
