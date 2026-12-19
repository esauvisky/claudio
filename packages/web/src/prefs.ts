import { useSyncExternalStore } from 'react';

// Per-device choices, kept in localStorage: nothing here is shared with the computer or other devices.
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readSet(key: string): string {
  return localStorage.getItem(key) ?? '[]';
}

function useStoredSet(key: string): Set<string> {
  const raw = useSyncExternalStore(subscribe, () => readSet(key));
  return new Set(JSON.parse(raw) as string[]);
}

function toggleIn(key: string, value: string): void {
  const set = new Set(JSON.parse(readSet(key)) as string[]);
  if (set.has(value)) set.delete(value);
  else set.add(value);
  localStorage.setItem(key, JSON.stringify([...set]));
  for (const listener of listeners) listener();
}

const FAVORITES = 'claudio.favorites';
const COLLAPSED = 'claudio.collapsedFolders';

export const useFavorites = (): Set<string> => useStoredSet(FAVORITES);
export const toggleFavorite = (sessionId: string): void => toggleIn(FAVORITES, sessionId);

export const useCollapsedFolders = (): Set<string> => useStoredSet(COLLAPSED);
export const toggleFolder = (cwd: string): void => toggleIn(COLLAPSED, cwd);

// The root font size in px. Every text size in the app is in rem, so this scales all of it at once.
export const TEXT_SIZES = [13, 14, 15, 16, 17, 18];
const TEXT_SIZE = 'claudio.textSize';
const DEFAULT_TEXT_SIZE = 16;

function readTextSize(): number {
  const stored = localStorage.getItem(TEXT_SIZE);
  return stored === null ? DEFAULT_TEXT_SIZE : Number(stored);
}

export function applyTextSize(): void {
  document.documentElement.style.fontSize = `${readTextSize()}px`;
}

export const useTextSize = (): number => useSyncExternalStore(subscribe, readTextSize);

export function setTextSize(size: number): void {
  localStorage.setItem(TEXT_SIZE, String(size));
  applyTextSize();
  for (const listener of listeners) listener();
}
