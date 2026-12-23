import type { ClientMessage, DaemonMessage, ModelInfo } from '@claudio/protocol';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const PERMISSION_MODES: Array<{ value: string; label: string }> = [
  { value: 'default', label: 'Ask each time' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan only' },
  { value: 'bypassPermissions', label: 'Bypass' },
  { value: 'auto', label: 'Auto' },
  { value: 'dontAsk', label: 'Deny unlisted' },
];

export type Settings = Omit<Extract<DaemonMessage, { type: 'settings' }>, 'type' | 'sessionId'>;

// Claude Code reports the model as a full id, while the list offers aliases such as "opus".
function listedModel(models: ModelInfo[], settings: Settings): ModelInfo | undefined {
  return models.find((model) => model.value === settings.model || model.resolvedModel === settings.model);
}

// A model as the header and the settings chip name it. The API's own ids read as names ("claude-opus-5-6" is
// "Opus 5.6"); an alias or a gateway's id takes the name it is listed under, or stays as it is when it is not listed.
export function modelName(models: ModelInfo[], id: string): string {
  const claude = /^claude-([a-z])([a-z]*)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (claude !== null) {
    const [, initial, rest, major, minor] = claude;
    return `${initial!.toUpperCase()}${rest} ${major}${minor === undefined ? '' : `.${minor}`}`;
  }
  const listed = models.find((model) => model.value === id || model.resolvedModel === id);
  return (listed === undefined ? id : listed.displayName).replace(/^Claude /, '');
}

// The three settings in one line, for the chip that opens them on a phone.
export function settingsSummary(models: ModelInfo[], settings: Settings): string {
  const model = settings.model === null ? 'Default model' : modelName(models, settings.model);
  const effort = settings.effort === null ? 'default effort' : settings.effort;
  const mode = PERMISSION_MODES.find((entry) => entry.value === settings.permissionMode);
  return [model, effort, mode === undefined ? 'default permissions' : mode.label].join(' · ');
}

type Props = {
  sessionId: string;
  models: ModelInfo[];
  settings: Settings;
  send: (message: ClientMessage) => void;
};

// The pickers of a session the daemon holds. A value Claude Code has not reported yet reads as its default,
// led by the picker's name so a cut label can still be told apart: model and permission mode arrive with the
// first turn, effort once it was set from here. Each picker carries a visible name, shown in the settings
// sheet and hidden in the composer row where the value speaks for itself.
export default function SessionControls({ sessionId, models, settings, send }: Props) {
  const listed = listedModel(models, settings);

  return (
    <>
      <label className="control">
        <span className="control-name">Model</span>
        <select
          className="picker"
          title="Model. Reported when the first turn starts."
          value={settings.model === null ? '' : listed === undefined ? settings.model : listed.value}
          onChange={(event) => send({ type: 'setModel', sessionId, model: event.target.value })}
        >
          {settings.model === null && (
            <option value="" disabled>
              Model: default
            </option>
          )}
          {settings.model !== null && listed === undefined && <option>{settings.model}</option>}
          {models.map((model) => (
            <option value={model.value} key={model.value}>
              {model.displayName}
            </option>
          ))}
        </select>
      </label>
      <label className="control">
        <span className="control-name">Effort</span>
        <select
          className="picker"
          title="Effort. Claude Code's default until you set it here."
          value={settings.effort === null ? '' : settings.effort}
          onChange={(event) => send({ type: 'setEffort', sessionId, effort: event.target.value })}
        >
          {settings.effort === null && (
            <option value="" disabled>
              Effort: default
            </option>
          )}
          {EFFORTS.map((effort) => (
            <option key={effort}>{effort}</option>
          ))}
        </select>
      </label>
      <label className="control">
        <span className="control-name">Permissions</span>
        <select
          className="picker"
          title="Permissions. Reported when the first turn starts."
          value={settings.permissionMode === null ? '' : settings.permissionMode}
          onChange={(event) => send({ type: 'setPermissionMode', sessionId, permissionMode: event.target.value })}
        >
          {settings.permissionMode === null && (
            <option value="" disabled>
              Permissions: default
            </option>
          )}
          {PERMISSION_MODES.map((mode) => (
            <option value={mode.value} key={mode.value}>
              {mode.label}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}
