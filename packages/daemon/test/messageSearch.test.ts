import { appendFileSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emptyMessageText, readMessages, snippetOf } from '../src/messageSearch.js';

const row = (value: object): string => `${JSON.stringify(value)}\n`;
const user = (content: unknown, extra: object = {}) => row({ type: 'user', message: { content }, ...extra });
const reply = (content: object[]) => row({ type: 'assistant', message: { content } });
const queued = (prompt: string, commandMode: string) =>
  row({ type: 'attachment', attachment: { type: 'queued_command', commandMode, prompt, origin: { kind: 'human' } } });
const transcript = (text: string): string => {
  const path = join(mkdtempSync(join(tmpdir(), 'claudio-messages-')), 'session.jsonl');
  writeFileSync(path, text);
  return path;
};

describe('readMessages', () => {
  it('keeps prompts and replies, and leaves out tool traffic and what Claude Code wrote itself', async () => {
    const path = transcript(
      user('fix the routes menu', { origin: { kind: 'human' } }) +
        reply([{ type: 'thinking', thinking: 'hmm' }]) +
        reply([{ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }]) +
        user([{ type: 'tool_result', content: 'secret output' }]) +
        reply([{ type: 'text', text: 'Done — é.' }]) +
        user('<command-name>/goal</command-name>\n<command-message>goal</command-message>\n<command-args>ship it</command-args>') +
        user('<local-command-stdout>Goal set</local-command-stdout>') +
        user('<task-notification>done</task-notification>', { origin: { kind: 'task-notification' } }) +
        user('injected reminder', { isMeta: true }) +
        user('the summary so far', { isCompactSummary: true }) +
        user('subagent task', { isSidechain: true }) +
        user([{ type: 'text', text: '[Request interrupted by user]' }]) +
        user([{ type: 'text', text: '[File #1: notes.md] /home/alex/uploads/notes.md' }, { type: 'text', text: 'read [File #1: notes.md]' }]) +
        queued('and add dragging', 'prompt') +
        queued('<task-notification>x</task-notification>', 'task-notification'),
    );
    const entry = emptyMessageText();
    await readMessages(path, entry);
    expect(entry.messages).toEqual(['fix the routes menu', 'Done — é.', '/goal ship it', 'read [File #1: notes.md]', 'and add dragging']);
  });

  it('reads only what was appended, waits for a half-written row and starts over on a rewritten file', async () => {
    // Longer than a chunk, so a row is put together from more than one.
    const long = 'é'.repeat(200_000);
    const path = transcript(user(long));
    const entry = emptyMessageText();
    await readMessages(path, entry);
    const half = user('make the handle bigger');
    appendFileSync(path, user('and keyboard reordering') + half.slice(0, 30));
    await readMessages(path, entry);
    expect(entry.messages).toEqual([long, 'and keyboard reordering']);
    appendFileSync(path, half.slice(30));
    await readMessages(path, entry);
    expect(entry.messages).toEqual([long, 'and keyboard reordering', 'make the handle bigger']);

    writeFileSync(`${path}.edit`, user('rewritten') + user(long) + user(long));
    renameSync(`${path}.edit`, path);
    await readMessages(path, entry);
    expect(entry.messages).toEqual(['rewritten', long, long]);
  });
});

describe('snippetOf', () => {
  const messages = ['the Redis cache is cold', 'nothing here', 'warm the cache (redis) first'];

  it('takes the newest message with every word, the matched words as every second piece', () => {
    expect(snippetOf(messages, 'redis cache')).toEqual(['warm the ', 'cache', ' (', 'redis', ') first']);
    expect(snippetOf(messages, 'COLD red')).toEqual(['the ', 'Red', 'is cache is ', 'cold', '']);
    expect(snippetOf(messages, '(redis)')).toEqual(['warm the cache ', '(redis)', ' first']);
    expect(snippetOf(messages, 'redis nothing')).toBeNull();
  });

  it('takes Latin letters with or without their accents, and other scripts as typed', () => {
    expect(snippetOf(['regar com água'], 'agua')).toEqual(['regar com ', 'água', '']);
    expect(snippetOf(['SÃO três'], 'sao tres')).toEqual(['', 'SÃO', ' ', 'três', '']);
    expect(snippetOf(['um cafe\u0301 frio'], 'café')).toEqual(['um ', 'cafe\u0301', ' frio']);
    expect(snippetOf(['мой ёж'], 'мой ёж')).toEqual(['', 'мой', ' ', 'ёж', '']);
    expect(snippetOf(['мой ёж'], 'мои')).toBeNull();
    expect(snippetOf(['한글 がく'], '한글 がく')).toEqual(['', '한글', ' ', 'がく', '']);
  });

  it('cuts a long message around the first matched word and marks the cuts', () => {
    const [head, word, tail] = snippetOf([`${'a '.repeat(100)}needle\n\n${'b '.repeat(100)}`], 'needle')!;
    expect(head).toBe(`…${'a '.repeat(15)}`);
    expect(word).toBe('needle');
    expect(tail).toBe(` ${'b '.repeat(41)}b…`);
  });
});
