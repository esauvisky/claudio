import { type ReactNode, type Ref, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { Attachment, SlashCommand } from '@claudio/protocol';
import { LIMITS_NOTICE, fits, lastNumber, loadDraft, numberFiles, saveDraft, token, uploadNumbered } from '../drafts.js';
import { ArrowUpIcon, ChevronIcon, ClipboardIcon, CloseIcon, PaperclipIcon, StopIcon } from '../icons.js';
import { MOD } from '../keys.js';
import Sheet from './Sheet.js';

// A tap elsewhere takes the focus away before it lands, and folding right then would move what is under the finger.
const FOLD_MS = 200;

export type ComposerHandle = {
  // Puts a message back in the field, as when a queued message is taken back to be edited.
  fill: (text: string, attachments: Attachment[]) => void;
  append: (text: string, attachments: Attachment[]) => void;
  focus: () => void;
};

type Props = {
  ref: Ref<ComposerHandle>;
  sessionId: string;
  // On a phone, one line while it is empty and out of use, instead of the text over a row of controls.
  foldsAtRest?: boolean;
  commands: SlashCommand[];
  canPrompt: boolean;
  placeholder: string;
  // The prompt Claude Code expects next: shown in the empty field instead of the placeholder, and taken into it with
  // Tab or a tap.
  suggestion?: string;
  waiting: boolean;
  // Set throughout a live turn, including while a question is open.
  onQueue: ((text: string, attachments: Attachment[]) => void) | null;
  // A stopped turn can still have queued messages even when new ones cannot be queued.
  onEditLastQueued?: () => void;
  // The session's model, effort and permission pickers with a one-line summary of them, or null for a
  // session the daemon does not hold.
  settings: { pickers: ReactNode; summary: string } | null;
  onSend: (text: string, attachments: Attachment[]) => void;
  onStop: () => void;
  onError: (message: string) => void;
};

export default function Composer({ ref, sessionId, foldsAtRest = false, commands, canPrompt, placeholder, suggestion, waiting, onQueue, onEditLastQueued, settings, onSend, onStop, onError }: Props) {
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
    saveDraft(sessionId, { text: draft, attached });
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
    append: (text, attachments) => {
      // Uploads already in progress have reserved numbers but are not yet in the tray.
      const reserved = numbered.current;
      numbered.current = Math.max(reserved, lastNumber(attachments));
      const restored = attachments.map((attachment) => {
        const name = attachment.kind === 'file' ? attachment.name : null;
        const number = attachment.number <= reserved ? ++numbered.current : attachment.number;
        const label = token(number, name);
        if (number !== attachment.number) text = text.replaceAll(token(attachment.number, name), label);
        return { attachment: { ...attachment, number }, label };
      });
      setDraft((current) => [current, text].filter((part) => part.length > 0).join('\n'));
      setAttached((current) => [...current, ...restored]);
      input.current!.focus();
    },
    focus: () => {
      if (!input.current!.disabled) input.current!.focus();
    },
  }));

  const slash = /^\/(\S*)/.exec(draft.trimStart());
  const matches: SlashCommand[] = [];
  let isCommand = false;
  if (slash !== null) {
    const word = slash[1]!.toLowerCase();
    for (const command of commands) {
      // A command need not have aliases. Only a bare name opens the menu, but arguments still go straight to the command.
      const names = [command.name, ...(command.aliases ?? [])].map((name) => name.toLowerCase());
      if (names.includes(word)) isCommand = true;
      if (!menuClosed && slash[0] === draft && names.some((name) => name.startsWith(word))) matches.push(command);
    }
  }
  const activeIndex = Math.min(menuIndex, matches.length - 1);
  const queueByDefault = onQueue !== null && !waiting && !isCommand;
  const primary = queueByDefault ? onQueue : onSend;

  const empty = draft.length === 0 && attached.length === 0 && uploading === 0;
  const folded = foldsAtRest && !inUse && !settingsOpen && empty;
  // Restoring an undone message into another draft can exceed the limit for one send.
  const withinLimits = fits(attached, []);
  const canSend = canPrompt && withinLimits && uploading === 0 && (draft.trim().length > 0 || attached.length > 0);

  const write = (text: string): void => {
    setDraft(text);
    setMenuIndex(0);
    setMenuClosed(false);
  };

  const pick = (command: SlashCommand): void => {
    write(`/${command.name} `);
    input.current!.focus();
  };

  const suggested = empty && canPrompt ? suggestion : undefined;
  const takeSuggestion = (): void => {
    write(suggested!);
    input.current!.focus();
  };

  const submit = (deliver: (text: string, attachments: Attachment[]) => void): void => {
    setDraft('');
    setAttached([]);
    numbered.current = 0;
    setInUse(false);
    // Last, so a message that is refused can put itself back.
    deliver(
      draft.trim(),
      attached.map((entry) => entry.attachment),
    );
  };

  const attach = async (files: File[]): Promise<void> => {
    if (!fits(attached, files)) {
      onError(LIMITS_NOTICE);
      return;
    }
    // The tokens go in at the cursor right away, as in the Claude Code CLI, while the files upload.
    const entries = numberFiles(files, numbered.current);
    numbered.current += files.length;
    const field = input.current!;
    field.setRangeText(`${entries.map((entry) => entry.label).join(' ')} `, field.selectionStart, field.selectionEnd, 'end');
    write(field.value);
    setUploading((count) => count + files.length);
    try {
      for (const entry of entries) {
        const uploaded = await uploadNumbered(sessionId, entry);
        setAttached((current) => [...current, uploaded]);
      }
    } finally {
      setUploading((count) => count - files.length);
    }
  };

  const attachAndReport = (files: File[]): void => {
    attach(files).catch((caught: unknown) => onError(String(caught)));
  };

  const readClipboard = async (): Promise<ClipboardItems> => {
    try {
      return await navigator.clipboard.read();
    } catch (caught) {
      // Chrome's first-use permission prompt still has the focus when the read it allowed runs, which fails that read.
      if (document.hasFocus()) throw caught;
      await new Promise((focused) => window.addEventListener('focus', focused, { once: true }));
      return navigator.clipboard.read();
    }
  };

  // Gboard refuses to insert an image in a web page, so on a touch screen a button reads the clipboard instead.
  const pasteImages = async (): Promise<void> => {
    const files: File[] = [];
    for (const item of await readClipboard()) {
      const type = item.types.find((candidate) => candidate.startsWith('image/'));
      if (type !== undefined) files.push(new File([await item.getType(type)], `image.${type.slice('image/'.length)}`, { type }));
    }
    if (files.length === 0) {
      onError('There is no image on the clipboard.');
      return;
    }
    await attach(files);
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

      {!withinLimits && <div role="alert">{LIMITS_NOTICE}</div>}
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
          const plain = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
          if (event.key === 'ArrowUp' && plain && !event.repeat && !event.nativeEvent.isComposing && empty && onEditLastQueued !== undefined) {
            event.preventDefault();
            onEditLastQueued();
            return;
          }
          if (event.key === 'Tab' && plain && suggested !== undefined) {
            event.preventDefault();
            takeSuggestion();
            return;
          }
          if (event.key === 'Escape' && plain) {
            event.preventDefault();
            event.stopPropagation();
            if (matches.length > 0) setMenuClosed(true);
            return;
          }
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.altKey) {
            event.preventDefault();
            if (canSend) submit(event.shiftKey && onQueue !== null ? onQueue : onSend);
            return;
          }
          // On a touch keyboard commands are picked by tapping them.
          const touch = window.matchMedia('(pointer: coarse)').matches;
          if (matches.length > 0) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              setMenuIndex((activeIndex + (event.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length);
              return;
            }
            if (event.key === 'Tab' || (event.key === 'Enter' && !event.shiftKey && !touch)) {
              event.preventDefault();
              pick(matches[activeIndex]!);
              return;
            }
          }
          if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            !touch &&
            !event.nativeEvent.isComposing &&
            !draft.includes('\n')
          ) {
            event.preventDefault();
            if (canSend) submit(primary);
            return;
          }
        }}
        placeholder={suggested === undefined ? placeholder : suggested}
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
        <button
          className="icon-button paste"
          disabled={!canPrompt}
          onClick={() => void pasteImages().catch((caught: unknown) => onError(`Cannot paste the image. ${String(caught)}`))}
          aria-label="Paste image"
          title="Paste the image on the clipboard"
        >
          <ClipboardIcon />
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
        {suggested !== undefined && (
          <button
            className="button plain use-suggestion"
            // Keeps the composer as it is until the tap lands.
            onMouseDown={(event) => event.preventDefault()}
            onClick={takeSuggestion}
            aria-label={`Use the suggested prompt: ${suggested}`}
            title="Write the suggested prompt in the field (Tab)"
          >
            Use
          </button>
        )}
        {queueByDefault && (
          <button
            className="button plain"
            disabled={!canSend}
            onClick={() => submit(onSend)}
            title={`Claude reads it at the next step in this turn (${MOD}+Enter)`}
          >
            Send now
          </button>
        )}
        {onQueue !== null && (
          <button className="icon-button stop" onClick={onStop} aria-label="Stop Claude" title="Stop Claude">
            <StopIcon />
          </button>
        )}
        <button
          className={queueByDefault ? 'button accent' : 'send'}
          disabled={!canSend}
          onClick={() => submit(primary)}
          aria-label={queueByDefault ? 'Queue' : 'Send'}
          title={queueByDefault ? `Queue for when this turn ends (Enter on one line, or ${MOD}+Shift+Enter)` : `Send (Enter on one line, or ${MOD}+Enter)`}
        >
          {queueByDefault ? 'Queue' : <ArrowUpIcon />}
        </button>
      </div>
    </footer>
  );
}
