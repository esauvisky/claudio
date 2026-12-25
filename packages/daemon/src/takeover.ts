import { setTimeout as delay } from 'node:timers/promises';
import { type Catalog, type RegistryEntry, isProcessAlive } from './catalog.js';
import type { Sessions } from './sessions.js';
import type { TerminalMonitor } from './terminal.js';

const EXIT_TIMEOUT_MS = 10_000;
const POLL_MS = 250;
export const ASK_AGAIN =
  'This session moved from the terminal to the web while you were waiting for my answer, so your last question or ' +
  'permission request was never answered. Ask it again.';

type WaitEnd = 'idle' | 'cancelled' | 'forced';

// Moves a session from a terminal process to the daemon. A running turn is cut short only when the user forces it.
export class Takeover {
  private pending = new Map<string, (end: 'cancelled' | 'forced') => void>();

  constructor(
    private catalog: Catalog,
    private sessions: Sessions,
    private monitor: TerminalMonitor,
  ) {}

  isPending(sessionId: string): boolean {
    return this.pending.has(sessionId);
  }

  async request(sessionId: string, force: boolean, onPending: () => void): Promise<'taken' | 'cancelled'> {
    if (this.pending.has(sessionId)) throw new Error(`takeover already pending for ${sessionId}`);
    const terminal = this.catalog.terminalEntry(sessionId);
    if (!force && terminal.status !== 'idle' && (await this.waitForIdle(sessionId, terminal, onPending)) === 'cancelled') {
      return 'cancelled';
    }
    // Read just before the terminal is closed: undefined once it has exited on its own.
    const atClose = this.catalog.current(terminal);
    const unanswered = atClose !== undefined && atClose.status === 'waiting';
    await this.terminate(terminal);
    this.monitor.stop(sessionId);
    await this.sessions.open(sessionId);
    if (unanswered) this.sessions.send(sessionId, ASK_AGAIN, []);
    return 'taken';
  }

  cancel(sessionId: string): void {
    this.end(sessionId, 'cancelled');
  }

  // Ends the wait of a pending takeover and takes the session now.
  force(sessionId: string): void {
    this.end(sessionId, 'forced');
  }

  private end(sessionId: string, end: 'cancelled' | 'forced'): void {
    const finish = this.pending.get(sessionId);
    if (finish === undefined) throw new Error(`no pending takeover for ${sessionId}`);
    finish(end);
  }

  // The registry status is what Claude Code itself shows as working, blocked or idle. A turn is over when
  // it reads idle, or when the terminal was closed by hand in the meantime.
  private async waitForIdle(sessionId: string, terminal: RegistryEntry, onPending: () => void): Promise<WaitEnd> {
    let ended: WaitEnd | null = null;
    this.pending.set(sessionId, (end) => {
      ended = end;
    });
    try {
      onPending();
      while (ended === null) {
        const current = this.catalog.current(terminal);
        if (current === undefined || current.status === 'idle') return 'idle';
        await delay(POLL_MS);
      }
      return ended;
    } finally {
      this.pending.delete(sessionId);
    }
  }

  private async terminate(terminal: RegistryEntry): Promise<void> {
    if (!isProcessAlive(terminal)) return;
    process.kill(terminal.pid, 'SIGTERM');
    const deadline = Date.now() + EXIT_TIMEOUT_MS;
    while (isProcessAlive(terminal)) {
      if (Date.now() > deadline) {
        throw new Error(`terminal process ${terminal.pid} did not exit within ${EXIT_TIMEOUT_MS / 1000} seconds`);
      }
      await delay(POLL_MS);
    }
  }
}
