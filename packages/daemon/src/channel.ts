import type { DaemonMessage } from '@claudio/protocol';

type Send = (message: DaemonMessage) => void;

const BUFFER_SIZE = 500;

type StreamPayload = { type?: string; subtype?: string; task_id?: string; parent_tool_use_id?: string | null; event?: { type: string } };

// Fans a session's events out to its subscribers and replays recent ones to a client that joins late.
// The replay is always made of whole messages, plus the streaming events of the reply being written
// from that reply's first event: a replay that starts in the middle of a stream cannot be folded.
export class SessionChannel {
  private buffer: DaemonMessage[] = [];
  private streaming = new Set<DaemonMessage>();
  private wholeCount = 0;
  private subscribers = new Map<string, Send>();

  constructor(private sessionId: string) {}

  emit(source: 'sdk' | 'terminal', message: unknown): void {
    const event: DaemonMessage = { type: 'event', sessionId: this.sessionId, source, message };
    this.notify(event);
    const payload = message as StreamPayload;
    if (payload.type !== 'stream_event') {
      // A task reports progress after every tool it uses, and each report holds the whole of it, so a late client
      // needs only the last one. Kept, they would push the conversation out of the buffer.
      if (payload.type === 'system' && payload.subtype === 'task_progress') {
        // The buffer holds only events.
        const earlier = this.buffer.findIndex((buffered) => {
          const old = (buffered as Extract<DaemonMessage, { type: 'event' }>).message as StreamPayload;
          return old.subtype === 'task_progress' && old.task_id === payload.task_id;
        });
        if (earlier !== -1) {
          this.buffer.splice(earlier, 1);
          this.wholeCount -= 1;
        }
      }
      this.buffer.push(event);
      this.wholeCount += 1;
      if (this.wholeCount > BUFFER_SIZE) {
        this.buffer.splice(this.buffer.findIndex((buffered) => !this.streaming.has(buffered)), 1);
        this.wholeCount -= 1;
      }
      return;
    }
    // A subagent's stream belongs to no reply in this conversation, so a late client has no use for it.
    if (payload.parent_tool_use_id !== null) return;
    // A finished reply is in the buffer as whole messages, so its streaming events go.
    if (payload.event!.type === 'message_start' || payload.event!.type === 'message_stop') {
      this.buffer = this.buffer.filter((buffered) => !this.streaming.has(buffered));
      this.streaming.clear();
    }
    this.buffer.push(event);
    this.streaming.add(event);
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
