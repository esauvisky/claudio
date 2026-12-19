import { useEffect, useState } from 'react';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

// The current time, refreshed on an interval, for labels that count up while they are on screen.
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}

// When something last happened: "just now", "3 min ago", "2 h ago", "yesterday", then a date.
export function ago(time: number, now: number): string {
  const elapsed = now - time;
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  const startOfToday = new Date(now).setHours(0, 0, 0, 0);
  if (time >= startOfToday) return `${Math.floor(elapsed / HOUR)} h ago`;
  if (time >= startOfToday - 24 * HOUR) return 'yesterday';
  return new Date(time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// How long something has been going on: "6 min", "2 h", for a wait that is not a clock.
export function span(since: number, now: number): string {
  const elapsed = Math.max(0, now - since);
  if (elapsed < MINUTE) return 'under a minute';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min`;
  return `${Math.floor(elapsed / HOUR)} h`;
}

// A running clock: "0:42", "12:48", "1:03:10".
export function clock(since: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  const s = String(seconds % 60).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}:${s}`;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${s}`;
}
