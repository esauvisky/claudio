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

export const useFavorites = (): Set<string> => useStoredSet(FAVORITES);
export const toggleFavorite = (sessionId: string): void => toggleIn(FAVORITES, sessionId);

// How the sessions list is arranged: by what each session is doing, or under its folder.
export type ListView = 'status' | 'folders';
const LIST_VIEW = 'claudio.listView';

function readListView(): ListView {
  const stored = localStorage.getItem(LIST_VIEW);
  return stored === null ? 'status' : (stored as ListView);
}

export const useListView = (): ListView => useSyncExternalStore(subscribe, readListView);

export function setListView(view: ListView): void {
  localStorage.setItem(LIST_VIEW, view);
  for (const listener of listeners) listener();
}

// The width of the sessions panel beside a session, in px. Only wide screens show the two side by side.
export const SIDE_WIDTH = { min: 220, max: 640, initial: 300 };
const SIDE_WIDTH_KEY = 'claudio.sideWidth';

function readSideWidth(): number {
  const stored = localStorage.getItem(SIDE_WIDTH_KEY);
  return stored === null ? SIDE_WIDTH.initial : Number(stored);
}

export const useSideWidth = (): number => useSyncExternalStore(subscribe, readSideWidth);

export function setSideWidth(width: number): void {
  localStorage.setItem(SIDE_WIDTH_KEY, String(Math.round(Math.min(SIDE_WIDTH.max, Math.max(SIDE_WIDTH.min, width)))));
  for (const listener of listeners) listener();
}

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
