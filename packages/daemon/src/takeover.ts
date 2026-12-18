import { setTimeout as delay } from 'node:timers/promises';
import { type Catalog, type RegistryEntry, isProcessAlive } from './catalog.js';
import type { Sessions } from './sessions.js';
import type { TerminalMonitor } from './terminal.js';

const EXIT_TIMEOUT_MS = 10_000;
const POLL_MS = 250;

// Moves a session from a terminal process to the daemon, never cutting a running turn short.
export class Takeover {
  private cancels = new Map<string, () => void>();

  constructor(
    private catalog: Catalog,
    private sessions: Sessions,
    private monitor: TerminalMonitor,
  ) {}

  isPending(sessionId: string): boolean {
    return this.cancels.has(sessionId);
  }

  async request(sessionId: string, onPending: () => void): Promise<'taken' | 'cancelled'> {
    if (this.cancels.has(sessionId)) throw new Error(`takeover already pending for ${sessionId}`);
    const terminal = this.catalog.terminalEntry(sessionId);
    if (terminal.status !== 'idle' && (await this.waitForIdle(sessionId, terminal, onPending)) === 'cancelled') {
      return 'cancelled';
    }
    await this.terminate(terminal);
    this.monitor.stop(sessionId);
    await this.sessions.open(sessionId);
    return 'taken';
  }

  cancel(sessionId: string): void {
    const cancel = this.cancels.get(sessionId);
    if (cancel === undefined) throw new Error(`no pending takeover for ${sessionId}`);
    cancel();
  }

  // The registry status is what Claude Code itself shows as working, blocked or idle. A turn is over when
  // it reads idle, or when the terminal was closed by hand in the meantime.
  private async waitForIdle(sessionId: string, terminal: RegistryEntry, onPending: () => void): Promise<'idle' | 'cancelled'> {
    let cancelled = false;
    this.cancels.set(sessionId, () => {
      cancelled = true;
    });
    try {
      onPending();
      while (!cancelled) {
        const current = this.catalog.current(terminal);
        if (current === undefined || current.status === 'idle') return 'idle';
        await delay(POLL_MS);
      }
      return 'cancelled';
    } finally {
      this.cancels.delete(sessionId);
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
