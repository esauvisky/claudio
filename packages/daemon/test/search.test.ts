import { appendFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyIndex, indexTranscript, parseRanking } from '../src/search.js';

const row = (value: object): string => `${JSON.stringify(value)}\n`;
const prompt = (text: string) => row({ type: 'user', timestamp: '2026-12-19T09:00:00.000Z', message: { content: text } });

describe('indexTranscript', () => {
  it('keeps the first prompt and the last three across reads, skips what the user did not write, and rereads a half-written row', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'claudio-search-')), 'session.jsonl');
    writeFileSync(
      path,
      prompt('fix the routes menu') +
        row({ type: 'assistant', timestamp: '2026-12-19T09:00:30.000Z', message: { content: [{ type: 'text', text: 'On it — é.' }] } }) +
        row({ type: 'user', timestamp: '2026-12-19T09:01:00.000Z', message: { content: [{ type: 'tool_result', content: 'ok' }] } }) +
        prompt('<command-name>/model</command-name>') +
        row({ type: 'user', timestamp: '2026-12-19T09:03:00.000Z', isSidechain: true, message: { content: 'subagent task' } }) +
        prompt('add dragging support'),
    );
    const index = emptyIndex();
    await indexTranscript(path, index);
    expect(index).toMatchObject({ first: 'fix the routes menu', recent: ['fix the routes menu', 'add dragging support'] });

    const half = prompt('make the handle bigger');
    appendFileSync(path, prompt('and keyboard reordering') + half.slice(0, 30));
    await indexTranscript(path, index);
    expect(index.recent).toEqual(['fix the routes menu', 'add dragging support', 'and keyboard reordering']);

    appendFileSync(path, half.slice(30));
    await indexTranscript(path, index);
    expect(index).toMatchObject({
      first: 'fix the routes menu',
      recent: ['add dragging support', 'and keyboard reordering', 'make the handle bigger'],
    });
  });
});

describe('parseRanking', () => {
  it('reads the positions in the order the model gave them, with or without a code fence', () => {
    expect(parseRanking('[2, 0]', 3)).toEqual([2, 0]);
    expect(parseRanking('```json\n[1, 1, 0]\n```', 2)).toEqual([1, 0]);
    expect(parseRanking('[]', 3)).toEqual([]);
  });

  it('refuses an answer that is not a list of listed positions', () => {
    expect(() => parseRanking('{"0": 1}', 3)).toThrow('not a list');
    expect(() => parseRanking('[3]', 3)).toThrow('not in the list');
  });
});
