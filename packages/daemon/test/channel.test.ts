import { describe, expect, it } from 'vitest';
import type { DaemonMessage } from '@claudio/protocol';
import { SessionChannel } from '../src/channel.js';

function payloads(messages: DaemonMessage[]): unknown[] {
  return messages.map((message) => (message as { message: unknown }).message);
}

describe('SessionChannel', () => {
  it('replays buffered events to a new subscriber, then streams live ones', () => {
    const channel = new SessionChannel('s');
    channel.emit('sdk', 1);
    channel.emit('sdk', 2);
    const received: DaemonMessage[] = [];
    channel.subscribe('client', (message) => received.push(message));
    channel.emit('sdk', 3);
    expect(payloads(received)).toEqual([1, 2, 3]);
  });

  it('delivers each event to every subscriber', () => {
    const channel = new SessionChannel('s');
    const first: DaemonMessage[] = [];
    const second: DaemonMessage[] = [];
    channel.subscribe('a', (message) => first.push(message));
    channel.subscribe('b', (message) => second.push(message));
    channel.emit('terminal', 1);
    expect(payloads(first)).toEqual([1]);
    expect(payloads(second)).toEqual([1]);
  });

  it('does not replay again when the same client subscribes twice', () => {
    const channel = new SessionChannel('s');
    channel.emit('sdk', 1);
    const received: DaemonMessage[] = [];
    expect(channel.subscribe('client', (message) => received.push(message))).toBe(true);
    expect(channel.subscribe('client', (message) => received.push(message))).toBe(false);
    expect(payloads(received)).toEqual([1]);
  });

  it('keeps only the most recent events for replay', () => {
    const channel = new SessionChannel('s');
    for (let index = 0; index < 600; index += 1) channel.emit('sdk', index);
    const received: DaemonMessage[] = [];
    channel.subscribe('client', (message) => received.push(message));
    expect(received).toHaveLength(500);
    expect(payloads(received)[0]).toBe(100);
  });

  it('stops delivering after unsubscribe', () => {
    const channel = new SessionChannel('s');
    const received: DaemonMessage[] = [];
    channel.subscribe('client', (message) => received.push(message));
    channel.unsubscribe('client');
    channel.emit('sdk', 1);
    expect(received).toEqual([]);
  });
});
