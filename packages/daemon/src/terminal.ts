import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import type { DaemonMessage } from '@claudio/protocol';
import type { Catalog } from './catalog.js';
import { SessionChannel } from './channel.js';
import { TranscriptTail } from './transcript.js';

const STATE_POLL_MS = 1000;

// Opens a terminal window on the desktop that resumes the session and leaves a shell behind when Claude exits.
// gnome-terminal's client only asks its server for the window and exits, so its exit code says whether that worked.
export async function openTerminalWindow(cwd: string, sessionId: string): Promise<void> {
  const shell = process.env.SHELL!;
  // The session id travels as a positional argument so the shell never parses it.
  const child = spawn(
    'gnome-terminal',
    ['--working-directory', cwd, '--', shell, '-lic', 'claude --resume "$1"; exec "$SHELL"', shell, sessionId],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const [code] = (await once(child, 'close')) as [number | null];
  if (code !== 0) throw new Error(`gnome-terminal exited with code ${code}: ${stderr.trim()}`);
}

// Opens a file or folder in the desktop's default application. Uses 'exit' rather than 'close' so a launched
// application that inherits stderr does not hold the request open until it exits.
export async function openHostPath(path: string): Promise<void> {
  const child = spawn('xdg-open', [path], { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString();
  });
  const [code] = (await once(child, 'exit')) as [number | null];
  if (code !== 0) {
    await Promise.race([once(child.stderr, 'end'), delay(100)]);
    child.stderr.removeAllListeners('data');
    child.stderr.resume();
    throw new Error(`xdg-open exited with code ${code}: ${stderr.trim()}`);
  }
  // Drain rather than destroy stderr so a launched GUI app that inherited fd 2 does not die of SIGPIPE.
  child.stderr.removeAllListeners('data');
  child.stderr.resume();
}

type Monitor = {
  tail: TranscriptTail;
  statePoll: NodeJS.Timeout;
  channel: SessionChannel;
};

// Live view of sessions held by a terminal process: its messages come from the transcript it writes,
// its state from its registry record.
export class TerminalMonitor {
  private monitors = new Map<string, Monitor>();

  constructor(private catalog: Catalog) {}

  subscribe(sessionId: string, clientId: string, send: (message: DaemonMessage) => void): void {
    this.monitor(sessionId).channel.subscribe(clientId, send);
  }

  unsubscribe(sessionId: string, clientId: string): void {
    const monitor = this.monitors.get(sessionId);
    // absent when the client watched a session no terminal held, or the daemon took the session meanwhile
    if (monitor === undefined) return;
    monitor.channel.unsubscribe(clientId);
    if (monitor.channel.subscriberCount() === 0) this.stop(sessionId);
  }

  stop(sessionId: string): void {
    const monitor = this.monitors.get(sessionId);
    // absent when the daemon took a session that nobody was watching
    if (monitor === undefined) return;
    monitor.tail.stop();
    clearInterval(monitor.statePoll);
    monitor.channel.clearSubscribers();
    this.monitors.delete(sessionId);
  }

  private monitor(sessionId: string): Monitor {
    const existing = this.monitors.get(sessionId);
    if (existing !== undefined) return existing;
    const channel = new SessionChannel(sessionId);
    let last = this.catalog.holder(sessionId, undefined);
    const statePoll = setInterval(() => {
      const holder = this.catalog.holder(sessionId, undefined);
      if (holder.state === last.state && holder.owner === last.owner) return;
      last = holder;
      channel.notify({ type: 'sessionState', sessionId, state: holder.state, owner: holder.owner });
    }, STATE_POLL_MS);
    const monitor = { tail: new TranscriptTail(this.catalog.transcriptPath(sessionId), channel), statePoll, channel };
    this.monitors.set(sessionId, monitor);
    return monitor;
  }
}
