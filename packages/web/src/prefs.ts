import { useSyncExternalStore } from 'react';
import type { ListPrefs } from '@claudio/protocol';
import { postJson } from './api.js';
import { Connection } from './ws.js';

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) listener();
}

// How the sessions list is arranged, kept by the daemon and shared by every paired device. Null until the
// daemon first sends it, which it does as soon as the socket opens.
let listPrefs: ListPrefs | null = null;
let savingFavorites = false;

export function startListPrefs(): () => void {
  const connection = new Connection({
    onOpen: () => {},
    onMessage: (message) => {
      // This socket watches no session, so the arrangement is all the daemon sends it.
      if (message.type !== 'listPrefs') throw new Error(`unexpected message on the list socket: ${message.type}`);
      // The daemon can echo an earlier click while the user is still cycling icons.
      listPrefs = savingFavorites ? { ...message.prefs, favorites: listPrefs!.favorites } : message.prefs;
      notify();
    },
    onConnection: () => {},
  });
  return () => connection.close();
}

export const useListPrefsReady = (): boolean => useSyncExternalStore(subscribe, () => listPrefs !== null);

export function useListPrefs(): ListPrefs {
  const prefs = useSyncExternalStore(subscribe, () => listPrefs);
  if (prefs === null) throw new Error('the list arrangement has not arrived from the daemon yet');
  return prefs;
}

// Shown at once; the daemon then sends the stored result to every device, this one included.
export function updateListPrefs(change: Partial<ListPrefs>): void {
  listPrefs = { ...listPrefs!, ...change };
  notify();
  void postJson<ListPrefs>('/api/list-prefs', change);
}

function favoriteMarkers(prefs: ListPrefs): Map<string, string> {
  return new Map(prefs.favorites.map((item) => typeof item === 'string' ? [item, 'star'] : [item.sessionId, item.emoji]));
}

export function useFavorites(): Map<string, string> {
  return favoriteMarkers(useListPrefs());
}

const MARKERS = ['star', '❤️', '🔥', '📌', '💡'];
// A row can move between sections after the first click. Alt+S ends the click sequence.
let lastFavoriteClick: { sessionId: string; at: number } | null = null;

export async function toggleFavorite(sessionId: string, clickedAt: number | null = null): Promise<void> {
  const repeat = clickedAt !== null && lastFavoriteClick?.sessionId === sessionId && clickedAt - lastFavoriteClick.at < 2000;
  lastFavoriteClick = clickedAt === null ? null : { sessionId, at: clickedAt };
  const markers = favoriteMarkers(listPrefs!);
  const current = markers.get(sessionId);
  if (current === undefined) markers.set(sessionId, 'star');
  else if (repeat) markers.set(sessionId, MARKERS[(MARKERS.indexOf(current) + 1) % MARKERS.length]!);
  else markers.delete(sessionId);
  const favorites = Array.from(markers, ([id, emoji]) => emoji === 'star' ? id : { sessionId: id, emoji });
  listPrefs = { ...listPrefs!, favorites };
  notify();

  // One writer sends only the latest choice made during each round trip.
  if (savingFavorites) return;
  savingFavorites = true;
  try {
    let sent: ListPrefs['favorites'];
    do {
      sent = listPrefs.favorites;
      await postJson<ListPrefs>('/api/list-prefs', { favorites: sent });
    } while (sent !== listPrefs.favorites);
  } finally {
    savingFavorites = false;
  }
}

export function toggleListView(): void {
  updateListPrefs({ view: listPrefs!.view === 'status' ? 'folders' : 'status' });
}

// Per-device choices, kept in localStorage: nothing below is shared with the computer or other devices.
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
  notify();
}

// The folder the last session was started in (null for none), picked again on the New session screen for a while.
const LATEST_FOLDER = 'claudio.latestFolder';
const LATEST_FOLDER_MS = 60 * 60 * 1000;

export function latestFolder(): string | null {
  const stored = localStorage.getItem(LATEST_FOLDER);
  if (stored === null) return null;
  const { path, at } = JSON.parse(stored) as { path: string | null; at: number };
  return Date.now() - at < LATEST_FOLDER_MS ? path : null;
}

export function setLatestFolder(path: string | null): void {
  localStorage.setItem(LATEST_FOLDER, JSON.stringify({ path, at: Date.now() }));
}

// Light or dark, or Auto to follow the device; nothing is stored for Auto. The script in index.html reads the same key
// and applies it.
export type Theme = 'auto' | 'light' | 'dark';
const THEME = 'claudio.theme';

function readTheme(): Theme {
  const stored = localStorage.getItem(THEME);
  return stored === null ? 'auto' : (stored as Theme);
}

export const useTheme = (): Theme => useSyncExternalStore(subscribe, readTheme);

export function setTheme(theme: Theme): void {
  if (theme === 'auto') localStorage.removeItem(THEME);
  else localStorage.setItem(THEME, theme);
  window.applyTheme();
  notify();
}

// Another tab or window of this browser changed it.
window.addEventListener('storage', (event) => {
  if (event.key !== THEME) return;
  window.applyTheme();
  notify();
});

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
  notify();
}
