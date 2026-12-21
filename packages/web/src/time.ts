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

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

// Full local timestamp for hover tooltips: "2026-12-21 14:32:08".
export function fullTime(time: number): string {
  const d = new Date(time);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

// Compact 24-hour message timestamp: "14:32" today, "Yesterday 14:32", "Dec 18, 14:32", or "Dec 18, 2025, 14:32".
export function stamp(time: number, now: number): string {
  const d = new Date(time);
  const ref = new Date(now);
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (sameDay(d, ref)) return hm;
  const yesterday = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate() - 1);
  if (sameDay(d, yesterday)) return `Yesterday ${hm}`;
  const opts: Intl.DateTimeFormatOptions =
    d.getFullYear() === ref.getFullYear()
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' };
  return `${d.toLocaleDateString('en-US', opts)}, ${hm}`;
}

// Compact duration for a finished turn or workflow agent: "<1s", "14s", "3m 12s", "1h 4m".
export function shortDuration(ms: number): string {
  if (ms < 1000) return '<1s';
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (totalMin < 60) return sec === 0 ? `${totalMin}m` : `${totalMin}m ${sec}s`;
  const hours = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return min === 0 ? `${hours}h` : `${hours}h ${min}m`;
}
