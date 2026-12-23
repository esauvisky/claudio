import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir } from './config.js';

// `since` is when read-tracking began: a session never opened since then is compared against it, so the
// sessions that existed before are not all unread.
type Stored = { since: number; seen: Record<string, number> };

// When the end of each session was last read on a screen, on any paired device.
export class Seen {
  private path = join(stateDir(), 'seen.json');
  private stored: Stored;
  private readingCounts = new Map<string, number>();

  constructor() {
    // A missing file means read-tracking starts now.
    this.stored = existsSync(this.path) ? (JSON.parse(readFileSync(this.path, 'utf8')) as Stored) : { since: Date.now(), seen: {} };
    if (!existsSync(this.path)) this.save();
  }

  // Counts the clients that have held the end of the session on screen for a few seconds. Both reaching it and
  // leaving it count as having read it up to now.
  setReading(sessionId: string, reading: boolean): void {
    const count = (this.readingCounts.get(sessionId) ?? 0) + (reading ? 1 : -1);
    if (count === 0) this.readingCounts.delete(sessionId);
    else this.readingCounts.set(sessionId, count);
    this.markRead(sessionId);
  }

  markRead(sessionId: string): void {
    this.stored.seen[sessionId] = Date.now();
    this.save();
  }

  // Whether the session's transcript moved after it was last read. One whose end is on a screen now is being read.
  isUnread(sessionId: string, lastModified: number): boolean {
    if (this.readingCounts.has(sessionId)) return false;
    return lastModified > (this.stored.seen[sessionId] ?? this.stored.since);
  }

  private save(): void {
    writeFileSync(this.path, JSON.stringify(this.stored));
  }
}
