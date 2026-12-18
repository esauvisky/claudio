import { closeSync, openSync, readSync, statSync } from 'node:fs';
import type { SessionChannel } from './channel.js';

const POLL_MS = 500;
// The rest of a transcript is bookkeeping, including rows that repeat the whole API request on every call.
const MESSAGE_TYPES = ['user', 'assistant'];

// Streams the message rows a Claude process appends to its transcript file from now on.
export class TranscriptTail {
  private offset: number;
  private partialLine = '';
  private timer: NodeJS.Timeout;

  constructor(
    private path: string,
    private channel: SessionChannel,
  ) {
    this.offset = statSync(path).size;
    this.timer = setInterval(() => this.poll(), POLL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private poll(): void {
    const size = statSync(this.path).size;
    if (size === this.offset) return;
    const buffer = Buffer.alloc(size - this.offset);
    const fd = openSync(this.path, 'r');
    readSync(fd, buffer, 0, buffer.length, this.offset);
    closeSync(fd);
    this.offset = size;
    const lines = (this.partialLine + buffer.toString('utf8')).split('\n');
    this.partialLine = lines.pop()!;
    for (const line of lines) {
      if (line.length === 0) continue;
      const row = JSON.parse(line) as { type: string };
      if (MESSAGE_TYPES.includes(row.type)) this.channel.emit('terminal', row);
    }
  }
}
