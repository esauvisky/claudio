import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { DaemonMessage } from '@claudio/protocol';
import { SessionChannel } from '../src/channel.js';
import { TranscriptTail } from '../src/transcript.js';

describe('TranscriptTail', () => {
  it('emits only message rows appended after it started, and holds back a half-written row', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'claudio-tail-')), 'session.jsonl');
    writeFileSync(path, '{"type":"user","n":0}\n');
    const channel = new SessionChannel('s');
    const received: DaemonMessage[] = [];
    channel.subscribe('client', (message) => received.push(message));
    const tail = new TranscriptTail(path, channel);

    appendFileSync(path, '{"type":"assistant","n":1}\n{"type":"api-request-blob"}\n{"type":"user","n":');
    await delay(700);
    expect(received).toHaveLength(1);

    appendFileSync(path, '2}\n');
    await delay(700);
    tail.stop();

    expect(received.map((message) => (message as { message: { type: string; n: number } }).message.n)).toEqual([1, 2]);
  });
});
