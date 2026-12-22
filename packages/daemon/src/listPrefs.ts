import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ListPrefs } from '@claudio/protocol';
import { stateDir } from './config.js';

const DEFAULTS: ListPrefs = {
  favorites: [],
  view: 'status',
  filters: { favorites: false, replies: false, holder: 'any' },
  collapsed: [],
  folders: {},
};

// How the sessions list is arranged, shared by every paired device.
export class ListPrefsStore {
  private path = join(stateDir(), 'list-prefs.json');
  private prefs: ListPrefs;
  private listeners = new Set<(prefs: ListPrefs) => void>();

  constructor() {
    // A missing file means nothing was arranged yet.
    this.prefs = existsSync(this.path) ? (JSON.parse(readFileSync(this.path, 'utf8')) as ListPrefs) : DEFAULTS;
  }

  get(): ListPrefs {
    return this.prefs;
  }

  // Each field replaces the stored one whole, so two devices changing different fields do not undo each other.
  update(change: Partial<ListPrefs>): ListPrefs {
    this.prefs = { ...this.prefs, ...change };
    writeFileSync(this.path, JSON.stringify(this.prefs));
    for (const listener of this.listeners) listener(this.prefs);
    return this.prefs;
  }

  onChange(listener: (prefs: ListPrefs) => void): void {
    this.listeners.add(listener);
  }
}
