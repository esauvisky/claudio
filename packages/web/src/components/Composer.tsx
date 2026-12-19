import { type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Attachment, SlashCommand } from '@claudio/protocol';
import { uploadFile } from '../api.js';
import { CloseIcon, SlidersIcon } from '../icons.js';
import Sheet from './Sheet.js';

const MAX_IMAGES = 5;
const MAX_FILES = 10;

type Attached = { attachment: Attachment; label: string };

// What the owner was writing in a session, kept on this device until it is sent.
type Draft = { text: string; attached: Attached[] };

const draftKey = (sessionId: string): string => `claudio.draft.${sessionId}`;

function loadDraft(sessionId: string): Draft {
  const stored = localStorage.getItem(draftKey(sessionId));
  return stored === null ? { text: '', attached: [] } : (JSON.parse(stored) as Draft);
}

export type ComposerHandle = {
  // Puts a message back in the field, as when a queued message is taken back to be edited.
  fill: (text: string, attachments: Attachment[]) => void;
};

type Props = {
  ref: Ref<ComposerHandle>;
  sessionId: string;
  commands: SlashCommand[];
  canPrompt: boolean;
  placeholder: string;
  canStop: boolean;
  // While a turn runs, a message waits in the queue for it to end.
  sendLabel: 'Send' | 'Queue';
  // The session's model, effort and permission pickers with a one-line summary of them, or null for a
  // session the daemon does not hold.
  settings: { pickers: ReactNode; summary: string } | null;
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
  onError: (message: string) => void;
};

export default function Composer({ ref, sessionId, commands, canPrompt, placeholder, canStop, sendLabel, settings, onSend, onStop, onError }: Props) {
  const [draft, setDraft] = useState(() => loadDraft(sessionId).text);
  const [attached, setAttached] = useState(() => loadDraft(sessionId).attached);
  const [uploading, setUploading] = useState(0);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const input = useRef<HTMLTextAreaElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (draft.length === 0 && attached.length === 0) localStorage.removeItem(draftKey(sessionId));
    else localStorage.setItem(draftKey(sessionId), JSON.stringify({ text: draft, attached } satisfies Draft));
  }, [sessionId, draft, attached]);

  useImperativeHandle(ref, () => ({
    fill: (text, attachments) => {
      setDraft(text);
      setAttached(attachments.map((attachment) => ({ attachment, label: attachment.kind === 'file' ? attachment.name : 'image' })));
      input.current!.focus();
    },
  }));

  // The menu is for a draft that is only a command name being typed.
  const slash = /^\/(\S*)$/.exec(draft);
  const matches =
    slash === null || menuClosed
      ? []
      : commands.filter((command) => [command.name, ...(command.aliases ?? [])].some((name) => name.startsWith(slash[1]!)));
  const activeIndex = Math.min(menuIndex, matches.length - 1);

  const canSend = canPrompt && uploading === 0 && (draft.trim().length > 0 || attached.length > 0);

  const write = (text: string): void => {
    setDraft(text);
    setMenuIndex(0);
    setMenuClosed(false);
  };

  const pick = (command: SlashCommand): void => {
    write(`/${command.name} `);
    input.current!.focus();
  };

  const submit = (): void => {
    onSend(
      draft.trim(),
      attached.map((entry) => entry.attachment),
    );
    setDraft('');
    setAttached([]);
  };

  const attach = async (files: File[]): Promise<void> => {
    const isImage = (file: File): boolean => file.type.startsWith('image/');
    const images = attached.filter((entry) => entry.attachment.kind === 'image').length + files.filter(isImage).length;
    if (images > MAX_IMAGES || attached.length + files.length - images > MAX_FILES) {
      onError(`A message takes at most ${MAX_IMAGES} images and ${MAX_FILES} files.`);
      return;
    }
    setUploading((count) => count + files.length);
    try {
      for (const file of files) {
        const upload = await uploadFile(sessionId, file);
        const attachment: Attachment = isImage(file)
          ? { kind: 'image', path: upload.path, mediaType: upload.mediaType }
          : { kind: 'file', path: upload.path, name: upload.name };
        setAttached((current) => [...current, { attachment, label: upload.name }]);
      }
    } finally {
      setUploading((count) => count - files.length);
    }
  };

  const attachAndReport = (files: File[]): void => {
    attach(files).catch((caught: unknown) => onError(String(caught)));
  };

  return (
    <footer className="composer">
      {matches.length > 0 && (
        <div className="slash-menu" role="listbox" id="slash-menu" aria-label="Commands">
          {matches.map((command, index) => (
            <div
              className="slash-row"
              role="option"
              id={`slash-${command.name}`}
              aria-selected={index === activeIndex}
              key={command.name}
              // Keeps the focus in the text field, so the keyboard stays up on a phone.
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(command)}
            >
              <span className="slash-name">
                /{command.name} {command.argumentHint}
              </span>
              <span className="slash-desc">{command.description}</span>
            </div>
          ))}
        </div>
      )}

      {(attached.length > 0 || uploading > 0) && (
        <ul className="attachments" aria-label="Attachments">
          {attached.map((entry) => (
            <li className="attachment" key={entry.attachment.path}>
              <span className="attachment-name">{entry.label}</span>
              <button
                className="attachment-remove"
                aria-label={`Remove ${entry.label}`}
                onClick={() => setAttached(attached.filter((other) => other !== entry))}
              >
                <CloseIcon />
              </button>
            </li>
          ))}
          {uploading > 0 && <li className="attachment quiet">Uploading {uploading}…</li>}
        </ul>
      )}

      <textarea
        ref={input}
        className="field composer-input"
        value={draft}
        onChange={(event) => write(event.target.value)}
        onPaste={(event) => {
          const files = [...event.clipboardData.files];
          if (files.length === 0) return;
          event.preventDefault();
          attachAndReport(files);
        }}
        onKeyDown={(event) => {
          // On a touch keyboard Enter has to stay a line break; commands are picked by tapping them.
          const touch = window.matchMedia('(pointer: coarse)').matches;
          if (matches.length > 0) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setMenuIndex((activeIndex + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
              return;
            }
            if (event.key === 'Tab' || (event.key === 'Enter' && !touch)) {
              event.preventDefault();
              pick(matches[activeIndex]!);
              return;
            }
            if (event.key === 'Escape') {
              setMenuClosed(true);
              return;
            }
          }
          if (event.key !== 'Enter' || event.shiftKey || touch) return;
          event.preventDefault();
          if (canSend) submit();
        }}
        placeholder={placeholder}
        aria-label="Message"
        role="combobox"
        aria-expanded={matches.length > 0}
        aria-controls="slash-menu"
        aria-activedescendant={matches.length > 0 ? `slash-${matches[activeIndex]!.name}` : undefined}
        disabled={!canPrompt}
        rows={1}
      />

      <div className="composer-row">
        <button className="button" disabled={!canPrompt} onClick={() => filePicker.current!.click()}>
          Attach
        </button>
        <input
          ref={filePicker}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            attachAndReport([...event.target.files!]);
            event.target.value = '';
          }}
        />
        {commands.length > 0 && (
          <button
            className="button commands-button"
            disabled={!canPrompt || draft.length > 0}
            onClick={() => {
              write('/');
              input.current!.focus();
            }}
          >
            Commands
          </button>
        )}
        {settings !== null && (
          <>
            <div className="composer-pickers">{settings.pickers}</div>
            <button className="settings-chip" onClick={() => setSettingsOpen(true)} aria-label={`Session settings: ${settings.summary}`}>
              <SlidersIcon />
              <span className="settings-chip-text">{settings.summary}</span>
            </button>
            <Sheet open={settingsOpen} title="Session settings" className="sheet" onClose={() => setSettingsOpen(false)}>
              <div className="sheet-controls">{settings.pickers}</div>
            </Sheet>
          </>
        )}
        <span className="composer-space" />
        {canStop && (
          <button className="button" onClick={onStop}>
            Stop
          </button>
        )}
        <button
          className="button accent"
          disabled={!canSend}
          onClick={submit}
          title={sendLabel === 'Queue' ? 'Sends when this turn ends' : 'Enter sends, Shift+Enter adds a line'}
        >
          {sendLabel}
        </button>
      </div>
    </footer>
  );
}
