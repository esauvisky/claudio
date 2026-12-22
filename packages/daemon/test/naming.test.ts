import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyScan, scanTranscript } from '../src/naming.js';

const row = (value: object): string => `${JSON.stringify(value)}\n`;
const prompt = (text: string, timestamp: string) =>
  row({ type: 'user', timestamp, message: { content: [{ type: 'text', text }] } });
const reply = (text: string) =>
  row({
    type: 'assistant',
    timestamp: '2026-12-19T10:00:00.000Z',
    message: { content: [{ type: 'text', text }, { type: 'tool_use', name: 'Read', input: {} }] },
  });

describe('scanTranscript', () => {
  it('counts real prompts across sweeps, keeps the last ones and the last reply, and rereads a half-written row', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'claudio-naming-')), 'session.jsonl');
    writeFileSync(
      path,
      row({ type: 'user', timestamp: '2026-12-19T09:00:00.000Z', message: { content: 'fix the login bug' } }) +
        reply('Looking at the login form.') +
        row({ type: 'user', timestamp: '2026-12-19T09:01:00.000Z', message: { content: [{ type: 'tool_result', content: 'ok' }] } }) +
        row({ type: 'user', timestamp: '2026-12-19T09:02:00.000Z', message: { content: '<command-name>/model</command-name>' } }) +
        row({ type: 'user', timestamp: '2026-12-19T09:03:00.000Z', isMeta: true, message: { content: 'caveat' } }) +
        row({ type: 'user', timestamp: '2026-12-19T09:04:00.000Z', isSidechain: true, message: { content: 'subagent task' } }) +
        row({ type: 'assistant', timestamp: '2026-12-19T09:05:00.000Z', isSidechain: true, message: { content: [{ type: 'text', text: 'subagent reply' }] } }),
    );
    const scan = emptyScan();
    scanTranscript(path, scan);
    expect(scan).toMatchObject({ prompts: 1, recent: ['fix the login bug'], lastReply: 'Looking at the login form.' });

    const half = prompt('and the signup one', '2026-12-19T09:07:00.000Z');
    appendFileSync(path, prompt('x'.repeat(250), '2026-12-19T09:06:00.000Z') + half.slice(0, 20));
    scanTranscript(path, scan);
    expect(scan.prompts).toBe(2);
    expect(scan.recent[1]).toBe('x'.repeat(200));

    appendFileSync(path, half.slice(20) + reply('Done.'));
    for (let n = 0; n < 5; n += 1) appendFileSync(path, prompt(`prompt ${n}`, '2026-12-19T09:08:00.000Z'));
    scanTranscript(path, scan);
    expect(scan).toMatchObject({
      prompts: 8,
      recent: ['and the signup one', 'prompt 0', 'prompt 1', 'prompt 2', 'prompt 3', 'prompt 4'],
      lastReply: 'Done.',
    });
  });

  it('keeps the start and the end of a long reply, where its question is', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'claudio-naming-')), 'session.jsonl');
    const start = 'The credits patch adds GOOGLE_ONE_AI to every request.';
    const end = 'Do you want me to drop the credits commit?';
    writeFileSync(path, reply(`${start}${'x'.repeat(3000)}${end}`));
    const scan = emptyScan();
    scanTranscript(path, scan);
    expect(scan.lastReply.startsWith(start)).toBe(true);
    expect(scan.lastReply.endsWith(end)).toBe(true);
    expect(scan.lastReply).toHaveLength(600 + '\n[...]\n'.length + 900);
  });
});
