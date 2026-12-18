import type { DaemonMessage } from '@claudio/protocol';

type Send = (message: DaemonMessage) => void;

const BUFFER_SIZE = 500;

export class SessionChannel {
  private buffer: DaemonMessage[] = [];
  private subscribers = new Map<string, Send>();

  constructor(private sessionId: string) {}

  emit(source: 'sdk' | 'terminal', message: unknown): void {
    const event: DaemonMessage = { type: 'event', sessionId: this.sessionId, source, message };
    this.buffer.push(event);
    if (this.buffer.length > BUFFER_SIZE) this.buffer.shift();
    this.notify(event);
  }

  notify(message: DaemonMessage): void {
    for (const send of this.subscribers.values()) send(message);
  }

  // Returns false when the client was already subscribed, so callers can skip their own replay.
  subscribe(clientId: string, send: Send): boolean {
    if (this.subscribers.has(clientId)) return false;
    this.subscribers.set(clientId, send);
    for (const event of this.buffer) send(event);
    return true;
  }

  unsubscribe(clientId: string): void {
    this.subscribers.delete(clientId);
  }

  subscriberCount(): number {
    return this.subscribers.size;
  }

  clearSubscribers(): void {
    this.subscribers.clear();
  }
}
