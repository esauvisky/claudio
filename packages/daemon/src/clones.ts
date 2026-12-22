import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CloneOf } from '@claudio/protocol';
import { stateDir } from './config.js';

// Which session claudio cloned from which, by the clone's id.
export class Clones {
  private path = join(stateDir(), 'clones.json');
  private clones: Record<string, CloneOf>;

  constructor() {
    // A missing file means nothing was cloned yet.
    this.clones = existsSync(this.path) ? (JSON.parse(readFileSync(this.path, 'utf8')) as Record<string, CloneOf>) : {};
  }

  // Undefined for a session that is not a clone.
  of(sessionId: string): CloneOf | undefined {
    return this.clones[sessionId];
  }

  add(cloneId: string, clone: CloneOf): void {
    this.clones[cloneId] = clone;
    writeFileSync(this.path, JSON.stringify(this.clones, null, 2));
  }
}
