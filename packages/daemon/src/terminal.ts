import type { DaemonMessage } from '@claudio/protocol';
import type { Catalog } from './catalog.js';
import { SessionChannel } from './channel.js';
import { TranscriptTail } from './transcript.js';

const STATE_POLL_MS = 1000;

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
