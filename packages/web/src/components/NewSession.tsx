import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Connection } from '../ws.js';

type Props = {
  recentFolders: string[];
  onClose: () => void;
};

export default function NewSession({ recentFolders, onClose }: Props) {
  const [cwd, setCwd] = useState(recentFolders[0]!);
  const [subfolders, setSubfolders] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setError('');
    api<string[]>(`/api/dirs?parent=${encodeURIComponent(cwd)}`).then(setSubfolders, () => {
      setSubfolders([]);
      setError(`${cwd} is not a folder on the computer.`);
    });
  }, [cwd]);

  const create = (): void => {
    setCreating(true);
    const connection = new Connection({
      onOpen: () => connection.send({ type: 'create', cwd }),
      onMessage: (message) => {
        if (message.type === 'error') setError(message.message);
        if (message.type === 'sessionCreated') window.location.assign(`/s/${message.sessionId}`);
      },
      onConnection: () => {},
    });
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="New session" onClick={(event) => event.stopPropagation()}>
        <div className="sheet-head">
          <h2 className="sheet-title">New session</h2>
          <button className="ghost" onClick={onClose}>
            Close
          </button>
        </div>

        <label className="field">
          Folder
          <input className="text-input mono" value={cwd} onChange={(event) => setCwd(event.target.value)} />
        </label>
        {error.length > 0 && <div className="error">{error}</div>}

        <div className="folder-list">
          <button className="folder-row mono" onClick={() => setCwd(cwd.slice(0, cwd.lastIndexOf('/')) || '/')}>
            ..
          </button>
          {subfolders.map((folder) => (
            <button className="folder-row mono" key={folder} onClick={() => setCwd(folder)}>
              {folder.slice(folder.lastIndexOf('/') + 1)}/
            </button>
          ))}
        </div>

        <h3 className="group-title">Recent folders</h3>
        <div className="folder-list">
          {recentFolders.map((folder) => (
            <button className="folder-row mono" key={folder} onClick={() => setCwd(folder)}>
              {folder}
            </button>
          ))}
        </div>

        <button className="primary" onClick={create} disabled={creating || error.length > 0}>
          Start session here
        </button>
      </div>
    </div>
  );
}
