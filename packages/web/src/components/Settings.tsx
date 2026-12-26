import { useEffect, useState } from 'react';
import type { DaemonSettings, ModelInfo } from '@claudio/protocol';
import { api, postJson } from '../api.js';
import { BackIcon } from '../icons.js';
import { Link } from '../nav.js';
import { setTheme, useTheme, type Theme } from '../prefs.js';
import { ago, useNow } from '../time.js';
import Notifications from './Notifications.js';
import TextSize from './TextSize.js';

function NamingStatus({ settings }: { settings: DaemonSettings }) {
  const now = useNow(30_000);
  if (settings.namingModel === null) return null;
  return (
    <p className="quiet panel-note">
      Names new sessions on the first prompt, including those started outside Claudio. Checks for a new topic on takeover and each prompt sent here.{' '}
      {settings.lastNamingRun === null ? 'No naming call yet.' : `Last call ${ago(settings.lastNamingRun, now)}.`}
    </p>
  );
}

const THEMES: Array<{ value: Theme; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function ThemeSwitch() {
  const theme = useTheme();
  return (
    <div className="view-switch" role="radiogroup" aria-label="Theme">
      {THEMES.map((option) => (
        <button className="view-option" role="radio" aria-checked={theme === option.value} key={option.value} onClick={() => setTheme(option.value)}>
          {option.label}
        </button>
      ))}
    </div>
  );
}

export default function Settings() {
  const [settings, setSettings] = useState<DaemonSettings | null>(null);
  const [error, setError] = useState('');
  const [models, setModels] = useState<ModelInfo[] | null>(null);

  useEffect(() => {
    api<DaemonSettings>('/api/settings').then(setSettings, (caught: unknown) => setError(`Cannot load the settings. ${String(caught)}`));
    api<ModelInfo[]>('/api/models').then(setModels, (caught: unknown) => setError(`Cannot load the model list. ${String(caught)}`));
  }, []);

  const pickSearch = (value: string): void => {
    setError('');
    postJson<DaemonSettings>('/api/settings/search', { model: value === '' ? null : value }).then(setSettings, (caught: unknown) =>
      setError(`The setting was not saved. ${String(caught)}`),
    );
  };

  const pick = (value: string): void => {
    setError('');
    postJson<DaemonSettings>('/api/settings', { namingModel: value === '' ? null : value }).then(setSettings, (caught: unknown) => setError(`The setting was not saved. ${String(caught)}`));
  };

  return (
    <main className="session">
      <header className="session-head">
        <Link to="/" className="back" aria-label="Sessions">
          <BackIcon />
        </Link>
        <div className="session-heading">
          <h1 className="session-title">Settings</h1>
        </div>
      </header>

      <div className="chat">
        <div className="column">
          {error.length > 0 && (
            <p className="notice error" role="alert">
              {error}
            </p>
          )}

          <section className="panel">
            <h2 className="panel-title">Session names</h2>
            <p className="quiet panel-note">
              A model reads your prompts and the start of Claude's last reply, and gives each session a short name. It runs on the computer with
              your Claude Code login, and applies on every device. A small, fast model is enough for names. Off keeps the title Claude Code gives.
            </p>
            <div className="panel-row">
              {settings === null || models === null ? (
                <p className="quiet">Loading the model list…</p>
              ) : (
                <select className="field" aria-label="Naming model" value={settings.namingModel === null ? '' : settings.namingModel} onChange={(event) => pick(event.target.value)}>
                  <option value="">Off</option>
                  {models.map((model) => (
                    <option value={model.value} key={model.value}>
                      {model.displayName}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {settings !== null && <NamingStatus settings={settings} />}
            {settings !== null && settings.lastNamingError !== null && (
              <p className="notice error" role="alert">
                The last naming call failed. {settings.lastNamingError}
              </p>
            )}
          </section>

          <section className="panel">
            <h2 className="panel-title">Deep search</h2>
            <p className="quiet panel-note">
              Finds a session from a description, such as “the one where I fixed the routes menu and added dragging”. Type it in the search box
              and press Enter or Deep search. The model reads the name, folder, first prompt and last three prompts of your 400 newest sessions,
              on the computer with your Claude Code login, and lists the matches most likely first. Each search is one call.
            </p>
            <div className="panel-row">
              {settings === null || models === null ? (
                <p className="quiet">Loading the model list…</p>
              ) : (
                <select
                  className="field"
                  aria-label="Deep search model"
                  value={settings.searchModel === null ? '' : settings.searchModel}
                  onChange={(event) => pickSearch(event.target.value)}
                >
                  <option value="">Off</option>
                  {models.map((model) => (
                    <option value={model.value} key={model.value}>
                      {model.displayName}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </section>

          <section className="panel">
            <h2 className="panel-title">Text size</h2>
            <p className="quiet panel-note">Smaller text fits more of a conversation on the screen. Kept on this device.</p>
            <div className="panel-row">
              <TextSize />
            </div>
          </section>

          <section className="panel">
            <h2 className="panel-title">Theme</h2>
            <p className="quiet panel-note">Auto follows the light or dark setting of this device. Kept on this device.</p>
            <div className="panel-row">
              <ThemeSwitch />
            </div>
          </section>

          <section className="panel">
            <h2 className="panel-title">Notifications</h2>
            <p className="quiet panel-note">A push when a session needs you or finishes. Turned on for each device.</p>
            <div className="panel-row">
              <Notifications />
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
