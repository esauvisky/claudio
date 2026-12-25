import { appendFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { DaemonMessage } from '@claudio/protocol';
import { SessionChannel } from '../src/channel.js';
import { answersOf, effortsOf, lastRowAt, rewriteReply, rowBefore, TranscriptTail, turnActivity } from '../src/transcript.js';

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

describe('turnActivity', () => {
  const prompt = (timestamp: string, extra: object = {}) => ({
    type: 'user',
    timestamp,
    message: { content: [{ type: 'text', text: 'do it' }] },
    ...extra,
  });
  const toolUse = (name: string, input: object, extra: object = {}) => ({
    type: 'assistant',
    timestamp: '2026-12-19T10:00:05.000Z',
    message: { content: [{ type: 'text', text: 'on it' }, { type: 'tool_use', name, input }] },
    ...extra,
  });
  const toolResult = {
    type: 'user',
    timestamp: '2026-12-19T10:00:06.000Z',
    message: { content: [{ type: 'tool_result', content: 'ok' }] },
  };
  const transcript = (rows: object[]): string => {
    const path = join(mkdtempSync(join(tmpdir(), 'claudio-activity-')), 'session.jsonl');
    writeFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    return path;
  };

  it('reports the start of the last prompt and the last tool call after it', () => {
    const path = transcript([
      { type: 'user', timestamp: '2026-12-19T09:00:00.000Z', message: { content: 'earlier prompt' } },
      toolUse('Grep', { pattern: 'old' }),
      prompt('2026-12-19T10:00:00.000Z'),
      toolUse('Read', { file_path: '/a.ts', limit: 10 }),
      toolResult,
      toolUse('Bash', { timeout: 5, command: 'pnpm test' }),
    ]);
    expect(turnActivity(path)).toEqual({
      turnStartedAt: Date.parse('2026-12-19T10:00:00.000Z'),
      activity: { tool: 'Bash', target: 'pnpm test' },
    });
  });

  it('prefers Bash description over command when present', () => {
    const path = transcript([
      prompt('2026-12-19T10:00:00.000Z'),
      toolUse('Bash', { command: 'git status -s && git diff --stat', description: 'Check repository status' }),
    ]);
    expect(turnActivity(path)).toEqual({
      turnStartedAt: Date.parse('2026-12-19T10:00:00.000Z'),
      activity: { tool: 'Bash', target: 'Check repository status' },
    });
  });

  it('does not start a turn at a tool result, and has no activity before the first tool call', () => {
    const path = transcript([prompt('2026-12-19T10:00:00.000Z'), toolUse('TodoWrite', { todos: [] }), toolResult]);
    expect(turnActivity(path)).toEqual({
      turnStartedAt: Date.parse('2026-12-19T10:00:00.000Z'),
      activity: { tool: 'TodoWrite', target: '' },
    });
    expect(turnActivity(transcript([prompt('2026-12-19T10:00:00.000Z')]))).toEqual({
      turnStartedAt: Date.parse('2026-12-19T10:00:00.000Z'),
    });
  });

  it('ignores subagent and meta rows', () => {
    const path = transcript([
      prompt('2026-12-19T10:00:00.000Z'),
      toolUse('Task', { description: 'look around' }),
      prompt('2026-12-19T10:00:01.000Z', { isSidechain: true }),
      toolUse('Glob', { pattern: '*.ts' }, { isSidechain: true }),
      prompt('2026-12-19T10:00:02.000Z', { isMeta: true }),
    ]);
    expect(turnActivity(path)).toEqual({
      turnStartedAt: Date.parse('2026-12-19T10:00:00.000Z'),
      activity: { tool: 'Task', target: 'look around' },
    });
  });

  it('reports nothing when the prompt is further back than the part it reads', () => {
    const filler = toolUse('Read', { file_path: 'x'.repeat(1024) });
    const path = transcript([prompt('2026-12-19T10:00:00.000Z'), ...Array<object>(600).fill(filler)]);
    expect(turnActivity(path)).toEqual({});
  });
});

describe('lastRowAt', () => {
  it('skips trailing rows without a timestamp, even ones longer than the first window', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'claudio-last-row-')), 'session.jsonl');
    const rows = [
      { type: 'user', timestamp: '2026-12-19T10:00:00.000Z' },
      { type: 'system', timestamp: '2026-12-19T11:08:21.099Z' },
      { type: 'api-request-blob', message: 'x'.repeat(200 * 1024) },
      { type: 'mode', mode: 'normal' },
    ];
    writeFileSync(path, rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
    expect(lastRowAt(path)).toBe(Date.parse('2026-12-19T11:08:21.099Z'));
  });
});

describe('effortsOf', () => {
  it('reads the effort of each reply that has one, and holds back a half-written row', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'claudio-efforts-')), 'session.jsonl');
    const rows = [
      { type: 'user', uuid: 'u1', message: { content: 'hi' } },
      { type: 'assistant', uuid: 'a1', effort: 'medium', message: { content: [] } },
      { type: 'assistant', uuid: 'a2', message: { content: [] } },
      { type: 'assistant', uuid: 'a3', effort: 'high', message: { content: [] } },
    ];
    writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n{"type":"assistant","uuid":"a4","eff`);
    expect([...effortsOf(path)]).toEqual([
      ['a1', 'medium'],
      ['a3', 'high'],
    ]);
  });
});

describe('answersOf', () => {
  it('reads the answers to questions, timeouts included, and no other result', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'claudio-answers-')), 'session.jsonl');
    const answered = { questions: [{ question: 'Which?' }], answers: { 'Which?': 'A' }, annotations: { 'Which?': { notes: 'soon' } } };
    const late = { questions: [{ question: 'When?' }], answers: {}, afkTimeoutMs: 300000 };
    const rows = [
      { type: 'user', uuid: 'u1', toolUseResult: answered },
      { type: 'user', uuid: 'u2', toolUseResult: { stdout: '"answers":' } },
      { type: 'user', uuid: 'u3', toolUseResult: 'Error: denied' },
      { type: 'user', uuid: 'u4', toolUseResult: late },
    ];
    writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n{"type":"user","uuid":"u5","toolUseResult":{"answers":`);
    expect([...answersOf(path)]).toEqual([
      ['u1', answered],
      ['u4', late],
    ]);
  });
});

describe('rewriteReply', () => {
  const path = (): string => join(mkdtempSync(join(tmpdir(), 'claudio-rewrite-')), 'session.jsonl');
  const reply = { type: 'assistant', uuid: 'a1', parentUuid: 'u1', message: { content: [{ type: 'thinking', thinking: '' }, { type: 'text', text: 'old' }] } };
  const rows = ['{"type":"user","uuid":"u1","message":{"content":"hi"}}', JSON.stringify(reply), '{"type":"user","uuid":"u2","parentUuid":"a1","message":{"content":"next"}}', ''];

  it('replaces the text of one block and leaves every other row byte for byte', () => {
    const file = path();
    writeFileSync(file, rows.join('\n'));
    rewriteReply(file, 'a1', 1, 'new');
    const lines = readFileSync(file, 'utf8').split('\n');
    expect(JSON.parse(lines[1]!).message.content).toEqual([{ type: 'thinking', thinking: '' }, { type: 'text', text: 'new' }]);
    expect([lines[0], lines[2], lines[3]]).toEqual([rows[0], rows[2], rows[3]]);
  });

  it('refuses a block that is not text and a message that is not Claude\'s', () => {
    const file = path();
    writeFileSync(file, rows.join('\n'));
    expect(() => rewriteReply(file, 'a1', 0, 'new')).toThrow('not text');
    expect(() => rewriteReply(file, 'u1', 0, 'new')).toThrow('not one of Claude');
  });
});

describe('rowBefore', () => {
  const rows = [
    { type: 'user', uuid: 'first', parentUuid: null },
    { type: 'assistant', uuid: 'reply', parentUuid: 'first' },
    { type: 'system', uuid: 'duration', parentUuid: 'reply' },
    { type: 'last-prompt', leafUuid: 'second' },
    { type: 'user', uuid: 'second', parentUuid: 'duration' },
    { type: 'attachment', uuid: 'row-of-queued', parentUuid: 'second', attachment: { type: 'queued_command', source_uuid: 'queued' } },
  ];
  const path = join(mkdtempSync(join(tmpdir(), 'claudio-before-')), 'session.jsonl');
  writeFileSync(path, `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`);

  it('finds the row a prompt follows, not the message', () => {
    expect(rowBefore(path, 'second')).toBe('duration');
  });

  it('finds a prompt sent during a turn by its own id, which its row only names as the source', () => {
    expect(rowBefore(path, 'queued')).toBe('second');
  });

  it('refuses the first prompt and a prompt that is not there', () => {
    expect(() => rowBefore(path, 'first')).toThrow('nothing comes before');
    expect(() => rowBefore(path, 'missing')).toThrow('is not in');
  });
});
