import { useEffect, useState } from 'react';
import type { DaemonSettings, NamingModel } from '@claudio/protocol';
import { api, postJson } from '../api.js';
import { BackIcon } from '../icons.js';
import { Link } from '../nav.js';
import { ago, useNow } from '../time.js';
import Notifications from './Notifications.js';
import TextSize from './TextSize.js';

const MODELS: Array<{ value: NamingModel; label: string; description: string }> = [
  { value: 'off', label: 'Off', description: 'Sessions keep the title Claude Code gives them.' },
  { value: 'haiku', label: 'Haiku', description: 'Fastest and cheapest. Good enough for short titles.' },
  { value: 'sonnet', label: 'Sonnet', description: 'Better titles for vague or long sessions.' },
  { value: 'opus', label: 'Opus', description: 'The most careful titles, at the highest cost.' },
];

function NamingStatus({ settings }: { settings: DaemonSettings }) {
  const now = useNow(30_000);
  if (settings.namingModel === 'off') return null;
  return (
    <p className="quiet panel-note">
      Names sessions with a prompt since {new Date(settings.namingSince!).toLocaleString()}, in one call every 10 minutes at most, and renames a
      session after its 3rd, 9th and 27th prompt when its topic moved.{' '}
      {settings.lastNamingRun === null ? 'No naming call yet.' : `Last call ${ago(settings.lastNamingRun, now)}.`}
    </p>
  );
}

export default function Settings() {
  const [settings, setSettings] = useState<DaemonSettings | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<DaemonSettings>('/api/settings').then(setSettings, (caught: unknown) => setError(`Cannot load the settings. ${String(caught)}`));
  }, []);

  const pick = (namingModel: NamingModel): void => {
    setError('');
    postJson<DaemonSettings>('/api/settings', { namingModel }).then(setSettings, (caught: unknown) => setError(`The setting was not saved. ${String(caught)}`));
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
              your Claude Code login, and applies on every device.
            </p>
            {settings === null ? (
              <p className="quiet panel-note">Loading…</p>
            ) : (
              <fieldset className="choices" aria-label="Naming model">
                {MODELS.map((model) => (
                  <label className="option" key={model.value}>
                    <input type="radio" name="naming-model" checked={settings.namingModel === model.value} onChange={() => pick(model.value)} />
                    <span className="option-label">{model.label}</span>
                    <span className="option-desc">{model.description}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {settings !== null && <NamingStatus settings={settings} />}
            {settings !== null && settings.lastNamingError !== null && (
              <p className="notice error" role="alert">
                The last naming call failed. {settings.lastNamingError}
              </p>
            )}
          </section>

          <section className="panel">
            <h2 className="panel-title">Text size</h2>
            <p className="quiet panel-note">Smaller text fits more of a conversation on the screen. Kept on this device.</p>
            <div className="panel-row">
              <TextSize />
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
