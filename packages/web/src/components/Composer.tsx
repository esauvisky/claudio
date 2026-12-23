import { type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Attachment, SlashCommand } from '@claudio/protocol';
import { uploadFile } from '../api.js';
import { ArrowUpIcon, ChevronIcon, CloseIcon, PaperclipIcon, StopIcon } from '../icons.js';
import Sheet from './Sheet.js';

const MAX_IMAGES = 5;
const MAX_FILES = 10;

type Attached = { attachment: Attachment; label: string };

// What the owner was writing in a session, kept on this device until it is sent.
type Draft = { text: string; attached: Attached[] };

const draftKey = (sessionId: string): string => `claudio.draft.${sessionId}`;

// What the message text calls an attachment, so the owner can point at it; the daemon labels the attachment with the same.
function token(number: number, fileName: string | null): string {
  return fileName === null ? `[Image #${number}]` : `[File #${number}: ${fileName}]`;
}

const lastNumber = (attachments: Attachment[]): number => Math.max(0, ...attachments.map((attachment) => attachment.number));

function loadDraft(sessionId: string): Draft {
  const stored = localStorage.getItem(draftKey(sessionId));
  return stored === null ? { text: '', attached: [] } : (JSON.parse(stored) as Draft);
}

// A tap elsewhere takes the focus away before it lands, and folding right then would move what is under the finger.
const FOLD_MS = 200;

export type ComposerHandle = {
  // Puts a message back in the field, as when a queued message is taken back to be edited.
  fill: (text: string, attachments: Attachment[]) => void;
};

type Props = {
  ref: Ref<ComposerHandle>;
  sessionId: string;
  // On a phone, one line while it is empty and out of use, instead of the text over a row of controls.
  foldsAtRest?: boolean;
  commands: SlashCommand[];
  canPrompt: boolean;
  placeholder: string;
  canStop: boolean;
  // Set while a turn runs: holds the message until that turn ends, instead of sending it into the turn.
  onQueue: ((text: string, attachments: Attachment[]) => void) | null;
  // The session's model, effort and permission pickers with a one-line summary of them, or null for a
  // session the daemon does not hold.
  settings: { pickers: ReactNode; summary: string } | null;
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
  onError: (message: string) => void;
};

export default function Composer({ ref, sessionId, foldsAtRest = false, commands, canPrompt, placeholder, canStop, onQueue, settings, onSend, onStop, onError }: Props) {
  const [saved] = useState(() => loadDraft(sessionId));
  const [draft, setDraft] = useState(saved.text);
  const [attached, setAttached] = useState(saved.attached);
  const [uploading, setUploading] = useState(0);
  const [menuIndex, setMenuIndex] = useState(0);
  const [menuClosed, setMenuClosed] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [inUse, setInUse] = useState(false);
  const folding = useRef<number>(undefined);

  const input = useRef<HTMLTextAreaElement>(null);
  // The number the last attachment of this message got. Removing one does not free its number: the text may still name it.
  const numbered = useRef(lastNumber(saved.attached.map((entry) => entry.attachment)));
  const filePicker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (draft.length === 0 && attached.length === 0) localStorage.removeItem(draftKey(sessionId));
    else localStorage.setItem(draftKey(sessionId), JSON.stringify({ text: draft, attached } satisfies Draft));
  }, [sessionId, draft, attached]);

  // Opening a session or the new-session screen puts the cursor in the field, except on a touch screen, where it
  // would raise the keyboard over the conversation. A field that is still disabled takes it once it is enabled.
  useEffect(() => {
    if (canPrompt && !window.matchMedia('(pointer: coarse)').matches) input.current!.focus();
  }, [canPrompt]);

  useImperativeHandle(ref, () => ({
    fill: (text, attachments) => {
      setDraft(text);
      setAttached(attachments.map((attachment) => ({ attachment, label: token(attachment.number, attachment.kind === 'file' ? attachment.name : null) })));
      numbered.current = lastNumber(attachments);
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

  const folded = foldsAtRest && !inUse && !settingsOpen && draft.length === 0 && attached.length === 0 && uploading === 0;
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

  const submit = (deliver: (text: string, attachments: Attachment[]) => void): void => {
    deliver(
      draft.trim(),
      attached.map((entry) => entry.attachment),
    );
    setDraft('');
    setAttached([]);
    numbered.current = 0;
    setInUse(false);
  };

  const attach = async (files: File[]): Promise<void> => {
    const isImage = (file: File): boolean => file.type.startsWith('image/');
    const images = attached.filter((entry) => entry.attachment.kind === 'image').length + files.filter(isImage).length;
    if (images > MAX_IMAGES || attached.length + files.length - images > MAX_FILES) {
      onError(`A message takes at most ${MAX_IMAGES} images and ${MAX_FILES} files.`);
      return;
    }
    // The tokens go in at the cursor right away, as in the Claude Code CLI, while the files upload.
    const numbers = files.map(() => ++numbered.current);
    const labels = files.map((file, index) => token(numbers[index]!, isImage(file) ? null : file.name));
    const field = input.current!;
    field.setRangeText(`${labels.join(' ')} `, field.selectionStart, field.selectionEnd, 'end');
    write(field.value);
    setUploading((count) => count + files.length);
    try {
      for (const [index, file] of files.entries()) {
        const upload = await uploadFile(sessionId, file);
        const number = numbers[index]!;
        const attachment: Attachment = isImage(file)
          ? { kind: 'image', number, path: upload.path, mediaType: upload.mediaType }
          : { kind: 'file', number, path: upload.path, name: upload.name };
        setAttached((current) => [...current, { attachment, label: labels[index]! }]);
      }
    } finally {
      setUploading((count) => count - files.length);
    }
  };

  const attachAndReport = (files: File[]): void => {
    attach(files).catch((caught: unknown) => onError(String(caught)));
  };

  return (
    <footer
      className="composer"
      data-folded={folded || undefined}
      onFocus={(event) => {
        clearTimeout(folding.current);
        // The text field, or a control reached with the keyboard. A tap on a control leaves the composer as it is, so
        // the control does not move before the tap lands.
        if (event.target.matches(':focus-visible')) setInUse(true);
      }}
      onBlur={() => {
        folding.current = window.setTimeout(() => setInUse(false), FOLD_MS);
      }}
    >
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
          {attached.map((entry) => {
            const remove = (
              <button
                className="attachment-remove"
                aria-label={`Remove ${entry.label}`}
                onClick={() => setAttached(attached.filter((other) => other !== entry))}
              >
                <CloseIcon />
              </button>
            );
            if (entry.attachment.kind === 'image') {
              return (
                <li className="attachment-thumb" key={entry.attachment.path} title={entry.label}>
                  <img src={`/api/uploads?path=${encodeURIComponent(entry.attachment.path)}`} alt={entry.label} />
                  {remove}
                </li>
              );
            }
            return (
              <li className="attachment" key={entry.attachment.path}>
                <span className="attachment-name">{entry.label}</span>
                {remove}
              </li>
            );
          })}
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
          if (canSend) submit(onSend);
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
        <button
          className="icon-button"
          disabled={!canPrompt}
          onClick={() => filePicker.current!.click()}
          aria-label="Attach files"
          title="Attach files or images. Pasting an image works too."
        >
          <PaperclipIcon />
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
        {settings !== null && (
          <>
            <div className="composer-pickers">{settings.pickers}</div>
            <button className="settings-chip" onClick={() => setSettingsOpen(true)} aria-label={`Session settings: ${settings.summary}`}>
              <span className="settings-chip-text">{settings.summary}</span>
              <ChevronIcon className="settings-chip-chevron" />
            </button>
            <Sheet open={settingsOpen} title="Session settings" className="sheet" onClose={() => setSettingsOpen(false)}>
              <div className="sheet-controls">{settings.pickers}</div>
            </Sheet>
          </>
        )}
        <span className="composer-space" />
        {onQueue !== null && (
          <button className="button plain" disabled={!canSend} onClick={() => submit(onQueue)} title="Holds the message and sends it when this turn ends">
            Queue
          </button>
        )}
        {canStop && (
          <button className="icon-button stop" onClick={onStop} aria-label="Stop Claude" title="Stop Claude">
            <StopIcon />
          </button>
        )}
        <button
          className="send"
          disabled={!canSend}
          onClick={() => submit(onSend)}
          aria-label="Send"
          title={onQueue === null ? 'Send. Enter sends, Shift+Enter adds a line.' : 'Send now: Claude reads it at its next step in this turn. Enter does the same.'}
        >
          <ArrowUpIcon />
        </button>
      </div>
    </footer>
  );
}
