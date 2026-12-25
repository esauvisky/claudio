const MAC = /Mac|iPhone|iPad|iPod/.test(navigator.platform);
export const MOD = MAC ? 'Cmd' : 'Ctrl';

export function modMatch(event: KeyboardEvent, key: string): boolean {
  return (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === key;
}

// On macOS, Option+letter produces a symbol in event.key, so match the physical key code there too.
export function altMatch(event: KeyboardEvent, key: string, code: string): boolean {
  return event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && (event.key.toLowerCase() === key || (MAC && event.code === code));
}

export function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT';
}

export function isModalOpen(): boolean {
  return document.querySelector('dialog[open]') !== null;
}

// Focuses the composer on the current screen, when one exists and is enabled.
export function focusPrompt(): boolean {
  const field = document.querySelector<HTMLTextAreaElement>('.composer-input:not(:disabled)');
  if (field === null) return false;
  field.focus();
  return true;
}