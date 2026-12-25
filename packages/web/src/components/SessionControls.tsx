import { useEffect, useRef, useState } from 'react';
import type { ClientMessage, DaemonMessage, ModelInfo } from '@claudio/protocol';
import { CheckIcon } from '../icons.js';
import { altMatch, isEditable, isModalOpen } from '../keys.js';
import Sheet from './Sheet.js';

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

const PERMISSION_MODES: Array<{ value: string; label: string }> = [
  { value: 'default', label: 'Ask each time' },
  { value: 'acceptEdits', label: 'Accept edits' },
  { value: 'plan', label: 'Plan only' },
  { value: 'bypassPermissions', label: 'Bypass' },
  { value: 'auto', label: 'Auto' },
  { value: 'dontAsk', label: 'Deny unlisted' },
];

export type Settings = Pick<Extract<DaemonMessage, { type: 'settings' }>, 'model' | 'effort' | 'permissionMode'>;

// Matches an exact value first, then a non-default alias whose resolvedModel matches, so a full id such as
// "claude-opus-5-5" maps to "Opus" instead of "Default (recommended)".
export function findModel(models: ModelInfo[], id: string): ModelInfo | undefined {
  const exact = models.find((model) => model.value === id);
  if (exact !== undefined) return exact;
  const alias = models.find((model) => model.value !== 'default' && model.resolvedModel === id);
  if (alias !== undefined) return alias;
  return models.find((model) => model.resolvedModel === id);
}

// Expands aliases such as "default" or "opus" to the canonical model id when Claude Code reports one.
export function resolvedModelId(models: ModelInfo[], id: string): string {
  const listed = findModel(models, id);
  if (listed !== undefined && listed.resolvedModel !== undefined && listed.resolvedModel !== id) {
    return listed.resolvedModel;
  }
  return id;
}

// A model as the header and the settings chip name it. The API's own ids read as names ("claude-opus-5-6" is
// "Opus 5.6"); an alias resolves through its canonical id, and a gateway's id takes the name it is listed under.
export function modelName(models: ModelInfo[], id: string): string {
  const claude = /^claude-([a-z])([a-z]*)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(id);
  if (claude !== null) {
    const [, initial, rest, major, minor] = claude;
    return `${initial!.toUpperCase()}${rest} ${major}${minor === undefined ? '' : `.${minor}`}`;
  }
  const listed = findModel(models, id);
  if (listed !== undefined && listed.resolvedModel !== undefined && listed.resolvedModel !== id) {
    return modelName(models, listed.resolvedModel);
  }
  return (listed === undefined ? id : listed.displayName).replace(/^Claude /, '');
}

// The three settings in one line, for the chip that opens them on a phone.
export function settingsSummary(models: ModelInfo[], settings: Settings): string {
  const model = settings.model === null ? 'Default model' : modelName(models, settings.model);
  const effort = settings.effort === null ? 'default effort' : settings.effort;
  const mode = PERMISSION_MODES.find((entry) => entry.value === settings.permissionMode);
  return [model, effort, mode === undefined ? 'default permissions' : mode.label].join(' · ');
}

function nextEffort(current: string | null | undefined): string {
  const index = current === null || current === undefined ? -1 : EFFORTS.indexOf(current);
  return EFFORTS[(index + 1) % EFFORTS.length]!;
}

function nextPermissionMode(current: string | null): string {
  const index = current === null ? -1 : PERMISSION_MODES.findIndex((mode) => mode.value === current);
  return PERMISSION_MODES[(index + 1) % PERMISSION_MODES.length]!.value;
}

// Searchable keyboard-driven model picker modal, opened by Alt+M and returning focus to the composer on close.
function ModelPicker({
  open,
  models,
  currentValue,
  onPick,
  onClose,
  onDone,
}: {
  open: boolean;
  models: ModelInfo[];
  currentValue: string | null;
  onPick: (value: string) => void;
  onClose: () => void;
  onDone: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const activeRow = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 0);
  const filtered =
    terms.length === 0
      ? models
      : models.filter((model) => {
          const resolved = model.resolvedModel === undefined ? '' : model.resolvedModel;
          const haystack = `${model.displayName} ${model.value} ${resolved}`.toLowerCase();
          return terms.every((term) => haystack.includes(term));
        });
  const clampedIndex = filtered.length === 0 ? 0 : Math.min(activeIndex, filtered.length - 1);

  useEffect(() => {
    if (open) {
      setQuery('');
      const index = currentValue === null ? -1 : models.findIndex((model) => model.value === currentValue);
      setActiveIndex(index === -1 ? 0 : index);
      search.current!.focus();
    } else if (wasOpen.current) {
      onDone();
    }
    wasOpen.current = open;
  }, [open]);

  useEffect(() => {
    // Active row is absent when the filter matches no models.
    if (open && activeRow.current !== null) activeRow.current.scrollIntoView({ block: 'nearest' });
  }, [open, clampedIndex]);

  const choose = (value: string): void => {
    if (value !== currentValue) onPick(value);
    onClose();
  };

  return (
    <Sheet open={open} title="Model" className="sheet model-sheet" onClose={onClose}>
      {open && (
        <div
          className="model-picker"
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              if (filtered.length > 0) {
                setActiveIndex((clampedIndex + (event.key === 'ArrowDown' ? 1 : filtered.length - 1)) % filtered.length);
              }
              return;
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              if (filtered.length > 0) choose(filtered[clampedIndex]!.value);
            }
          }}
        >
          <input
            ref={search}
            className="field"
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            placeholder="Filter models"
            aria-label="Filter models"
            role="combobox"
            aria-expanded
            aria-controls="model-listbox"
            aria-activedescendant={filtered.length > 0 ? `model-option-${clampedIndex}` : undefined}
          />
          <div className="model-list" id="model-listbox" role="listbox" aria-label="Models">
            {filtered.map((model, index) => (
              <button
                type="button"
                role="option"
                id={`model-option-${index}`}
                aria-selected={index === clampedIndex}
                data-current={model.value === currentValue || undefined}
                className="model-option"
                key={model.value}
                ref={index === clampedIndex ? activeRow : undefined}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => choose(model.value)}
              >
                <span className="model-option-main">
                  <span className="model-option-name">{model.displayName}</span>
                  {model.resolvedModel !== undefined && model.resolvedModel !== model.value && (
                    <span className="model-option-sub">{modelName(models, model.resolvedModel)}</span>
                  )}
                </span>
                {model.value === currentValue && <CheckIcon />}
              </button>
            ))}
            {filtered.length === 0 && <p className="quiet model-empty">No models match “{query.trim()}”.</p>}
          </div>
        </div>
      )}
    </Sheet>
  );
}

// Mounted once per session (or new-session screen), separate from SessionControls which Composer renders in two places.
export function SessionControlShortcuts({
  sessionId,
  models,
  settings,
  currentEffort,
  send,
  onDone,
}: {
  sessionId: string;
  models: ModelInfo[];
  settings: Settings;
  currentEffort: string | undefined;
  send: (message: ClientMessage) => void;
  onDone: () => void;
}) {
  const [modelOpen, setModelOpen] = useState(false);
  const listed = settings.model === null ? undefined : findModel(models, settings.model);
  const currentValue = listed === undefined ? null : listed.value;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (altMatch(event, 'm', 'KeyM')) {
        if (modelOpen) {
          event.preventDefault();
          setModelOpen(false);
          return;
        }
        if (!isModalOpen() && models.length > 0) {
          event.preventDefault();
          setModelOpen(true);
        }
        return;
      }
      if (isModalOpen()) return;
      if (altMatch(event, 't', 'KeyT')) {
        event.preventDefault();
        send({ type: 'setEffort', sessionId, effort: nextEffort(currentEffort) });
        return;
      }
      if (event.key === 'Tab' && event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.target;
        const inComposer = target instanceof HTMLTextAreaElement && target.classList.contains('composer-input');
        if (inComposer && target.getAttribute('aria-expanded') === 'true') return;
        if (!inComposer && (isEditable(target) || (target instanceof HTMLElement && target.closest('a, button, summary') !== null))) return;
        event.preventDefault();
        send({ type: 'setPermissionMode', sessionId, permissionMode: nextPermissionMode(settings.permissionMode) });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sessionId, models.length, settings.permissionMode, currentEffort, modelOpen, send]);

  return (
    <ModelPicker
      open={modelOpen}
      models={models}
      currentValue={currentValue}
      onPick={(model) => send({ type: 'setModel', sessionId, model })}
      onClose={() => setModelOpen(false)}
      onDone={onDone}
    />
  );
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
  const listed = settings.model === null ? undefined : findModel(models, settings.model);

  return (
    <>
      <label className="control">
        <span className="control-name">Model</span>
        <select
          className="picker"
          title="Model (Alt+M). Reported when the first turn starts."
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
          title="Effort (Alt+T). Claude Code's default until you set it here."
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
          title="Permissions (Shift+Tab). Reported when the first turn starts."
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
