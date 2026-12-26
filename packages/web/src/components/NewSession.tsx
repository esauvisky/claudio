import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Attachment, ClientMessage, ModelInfo } from '@claudio/protocol';
import { api } from '../api.js';
import { Link, navigate } from '../nav.js';
import { setLatestFolder } from '../prefs.js';
import { Connection } from '../ws.js';
import Composer, { type ComposerHandle } from './Composer.js';
import SessionControls, { type Settings, SessionControlShortcuts, settingsSummary } from './SessionControls.js';
import Sheet from './Sheet.js';

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1) || '/';
}

function termRank(term: string, name: string, path: string): number {
  if (name.startsWith(term)) return 1;
  if (name.includes(term)) return 2;
  if (path.includes(term)) return 3;

  let offset = 0;
  for (const letter of term) {
    const index = name.indexOf(letter, offset);
    if (index === -1) return Infinity;
    offset = index + letter.length;
  }
  return 4;
}

function folderMatches(query: string, recent: string[], children: string[]): string[] {
  const terms = query.split(/\s+/);
  const matches: { path: string; rank: number; length: number }[] = [];
  for (const path of new Set([...recent, ...children])) {
    const full = path.toLowerCase();
    const name = nameOf(full);
    const rank = full === query || name === query ? 0 : terms.reduce((sum, term) => sum + termRank(term, name, full), 0);
    if (rank !== Infinity) matches.push({ path, rank, length: name.length });
  }
  return matches.sort((a, b) => a.rank - b.rank || a.length - b.length).map(({ path }) => path);
}

// The composer's draft and uploads belong to a session that does not exist yet, so they are kept under this name.
export const DRAFT_ID = 'new';

// initialFolder is null when no folder is picked: the session then starts in the home folder on the computer.
export default function NewSession({ initialFolder, recentFolders }: { initialFolder: string | null; recentFolders: string[] }) {
  const [folder, setFolder] = useState(initialFolder);
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const activeRow = useRef<HTMLButtonElement>(null);
  // The folder the browser lists. Nothing is recent before the first session exists, so browsing then starts at the root.
  const [browsed, setBrowsed] = useState(initialFolder !== null ? initialFolder : recentFolders.length > 0 ? recentFolders[0]! : '/');
  const [typed, setTyped] = useState(browsed);
  const [subfolders, setSubfolders] = useState<string[]>([]);
  const [browseError, setBrowseError] = useState('');
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [models, setModels] = useState<ModelInfo[]>([]);
  // What the session starts with; null leaves what Claude Code loads from its settings.
  const [settings, setSettings] = useState<Settings>({ model: null, effort: null, permissionMode: null });
  const composer = useRef<ComposerHandle>(null);

  // The browser only moves once the computer has listed a folder, so `browsed` is always one that exists.
  const browse = (path: string): void => {
    api<string[]>(`/api/dirs?parent=${encodeURIComponent(path)}`).then(
      (list) => {
        setBrowsed(path);
        setTyped(path);
        setSubfolders(list);
        setBrowseError('');
      },
      (caught: unknown) => setBrowseError(`Cannot open ${path}. ${String(caught)}`),
    );
  };

  useEffect(() => browse(browsed), []);
  useEffect(() => {
    api<ModelInfo[]>('/api/models').then(setModels, (caught: unknown) => setError(`Cannot load the model list. ${String(caught)}`));
  }, []);

  // The pickers are the session's own; until the session exists, what they set is kept here and sent with the prompt.
  const pick = useCallback((message: ClientMessage): void => {
    switch (message.type) {
      case 'setModel':
        setSettings((current) => ({ ...current, model: message.model }));
        return;
      case 'setEffort':
        setSettings((current) => ({ ...current, effort: message.effort }));
        return;
      case 'setPermissionMode':
        setSettings((current) => ({ ...current, permissionMode: message.permissionMode }));
        return;
      default:
        throw new Error(`not a setting: ${message.type}`);
    }
  }, []);

  // Typing past the listed folder narrows its subfolders, so a path can be completed without a request per key.
  const prefix = browsed === '/' ? '/' : `${browsed}/`;
  const partial = typed.startsWith(prefix) ? typed.slice(prefix.length).toLowerCase() : '';
  const shown = subfolders.filter((path) => nameOf(path).toLowerCase().startsWith(partial));
  const parent = browsed.slice(0, browsed.lastIndexOf('/')) || '/';

  const filter = picking ? query.trim().toLowerCase() : '';
  const matches = filter === '' ? [] : folderMatches(filter, recentFolders, subfolders);
  const active = Math.min(activeIndex, matches.length - 1);

  useLayoutEffect(() => {
    if (picking) search.current!.focus();
  }, [picking]);

  useLayoutEffect(() => {
    if (active >= 0) activeRow.current!.scrollIntoView({ block: 'nearest' });
  }, [active, filter]);

  const choose = (path: string | null): void => {
    setFolder(path);
    setPicking(false);
  };

  const create = (text: string, attachments: Attachment[]): void => {
    // Claudio's own commands act on a conversation, and there is none here yet.
    const command = /^\/(retry|fork|btw)(\s|$)/i.exec(text);
    if (command !== null) {
      const refusals = {
        retry: 'There is nothing to retry yet.',
        fork: 'There is nothing to fork yet. Send a message first.',
        btw: 'There is nothing to ask about yet. Send a message first.',
      };
      setError(refusals[command[1]!.toLowerCase() as keyof typeof refusals]);
      // The composer emptied itself on send; what is refused goes back in it, a bare command with its space: what is
      // typed next is not more of its name.
      composer.current!.fill(/\s/.test(text) ? text : `${text} `, attachments);
      return;
    }
    setCreating(true);
    setError('');
    const connection = new Connection({
      onOpen: () => connection.send({ type: 'create', cwd: folder, text, attachments, ...settings }),
      onMessage: (message) => {
        if (message.type === 'error') {
          setError(message.message);
          setCreating(false);
          connection.close();
          // The composer emptied itself on send; the prompt goes back so it can be sent again.
          composer.current!.fill(text, attachments);
        }
        if (message.type === 'sessionCreated') {
          connection.close();
          setLatestFolder(folder);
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
          <p className="session-meta plain">Pick the model and effort, and write the first prompt.</p>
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
        </div>
      </div>

      <div className="composer-wrap">
        <div className="new-folder">
          <button
            className="folder-chip"
            onClick={() => {
              setQuery('');
              setPicking(true);
            }}
            title={folder === null ? 'Starts in your home folder' : folder}
          >
            <span className="folder-chip-label">Folder</span>
            <span className="folder-chip-name">{folder === null ? 'No folder' : nameOf(folder)}</span>
          </button>
        </div>
        <Composer
          ref={composer}
          sessionId={DRAFT_ID}
          commands={[]}
          canPrompt={!creating}
          placeholder={folder === null ? 'Ask Claude, in your home folder' : `Ask Claude, in ${nameOf(folder)}`}
          canStop={false}
          onQueue={null}
          settings={{
            pickers: <SessionControls sessionId={DRAFT_ID} models={models} settings={settings} send={pick} />,
            summary: settingsSummary(models, settings),
          }}
          onSend={create}
          onStop={() => {}}
          onError={setError}
        />
        <SessionControlShortcuts
          sessionId={DRAFT_ID}
          models={models}
          settings={settings}
          currentEffort={settings.effort === null ? undefined : settings.effort}
          send={pick}
          onDone={() => composer.current!.focus()}
        />
      </div>

      <Sheet open={picking} title="Folder" className="sheet folder-sheet" onClose={() => setPicking(false)}>
        <input
          ref={search}
          className="field"
          placeholder="Search folders"
          aria-label="Search folders"
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={filter !== ''}
          aria-controls={filter !== '' ? 'folder-results' : undefined}
          aria-activedescendant={active >= 0 ? `folder-result-${active}` : undefined}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || matches.length === 0) return;
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setActiveIndex((active + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              choose(matches[active]!);
            }
          }}
        />
        {filter !== '' ? (
          <div className="folder-results" id="folder-results" role="listbox" aria-label="Matching folders">
            {matches.map((path, index) => (
              <button
                className="folder"
                key={path}
                role="option"
                tabIndex={-1}
                id={`folder-result-${index}`}
                aria-selected={index === active}
                ref={index === active ? activeRow : undefined}
                onClick={() => choose(path)}
              >
                <span className="folder-name">{nameOf(path)}</span>
                <span className="folder-path">{path}</span>
              </button>
            ))}
            {matches.length === 0 && <p className="quiet panel-note">No matching folders.</p>}
          </div>
        ) : (
          <>
            <button className="folder" aria-pressed={folder === null} onClick={() => choose(null)}>
              <span className="folder-name">No folder</span>
              <span className="folder-path">Starts in your home folder</span>
            </button>

            {recentFolders.length > 0 && (
              <section className="panel">
                <h2 className="panel-title">Recent folders</h2>
                {recentFolders.map((path) => (
                  <button className="folder" aria-pressed={path === folder} key={path} onClick={() => choose(path)}>
                    <span className="folder-name">{nameOf(path)}</span>
                    <span className="folder-path">{path}</span>
                  </button>
                ))}
              </section>
            )}

            <section className="panel">
              <h2 className="panel-title">Browse</h2>
              {browseError.length > 0 && (
                <p className="notice error" role="alert">
                  {browseError}
                </p>
              )}
              <form
                className="path-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  browse(partial.length > 0 && shown.length === 1 ? shown[0]! : typed);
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
              {browsed !== '/' && (
                <button className="folder" onClick={() => browse(parent)}>
                  <span className="folder-name">Up one level</span>
                  <span className="folder-path">{parent}</span>
                </button>
              )}
              {shown.map((path) => (
                <button className="folder" key={path} onClick={() => browse(path)}>
                  <span className="folder-name">{nameOf(path)}</span>
                </button>
              ))}
              {shown.length === 0 && <p className="quiet panel-note">{subfolders.length === 0 ? 'This folder has no subfolders.' : 'No subfolder starts with that.'}</p>}
              <button className="button accent folder-use" onClick={() => choose(browsed)}>
                Use {nameOf(browsed)}
              </button>
            </section>
          </>
        )}
      </Sheet>
    </main>
  );
}
