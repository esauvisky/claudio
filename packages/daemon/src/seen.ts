import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { stateDir } from './config.js';

// `since` is when read-tracking began: a session never opened since then is compared against it, so the
// sessions that existed before are not all unread.
type Stored = { since: number; seen: Record<string, number> };

// When each session was last on a screen, on any paired device.
export class Seen {
  private path = join(stateDir(), 'seen.json');
  private stored: Stored;
  private visibleCounts = new Map<string, number>();

  constructor() {
    // A missing file means read-tracking starts now.
    this.stored = existsSync(this.path) ? (JSON.parse(readFileSync(this.path, 'utf8')) as Stored) : { since: Date.now(), seen: {} };
    if (!existsSync(this.path)) this.save();
  }

  // Counts the clients that have the session on screen. Both opening and leaving it count as having read it up to now.
  setVisible(sessionId: string, visible: boolean): void {
    const count = (this.visibleCounts.get(sessionId) ?? 0) + (visible ? 1 : -1);
    if (count === 0) this.visibleCounts.delete(sessionId);
    else this.visibleCounts.set(sessionId, count);
    this.stored.seen[sessionId] = Date.now();
    this.save();
  }

  // Whether the session's transcript moved after it was last looked at. One that is on a screen now is being read.
  isUnread(sessionId: string, lastModified: number): boolean {
    if (this.visibleCounts.has(sessionId)) return false;
    return lastModified > (this.stored.seen[sessionId] ?? this.stored.since);
  }

  private save(): void {
    writeFileSync(this.path, JSON.stringify(this.stored));
  }
}
