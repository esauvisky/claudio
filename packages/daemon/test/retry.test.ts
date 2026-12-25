import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { retryOf } from '../src/sessions.js';
import { ASK_AGAIN } from '../src/takeover.js';

const row = (type: 'user' | 'assistant', content: unknown, extra: object = {}): SessionMessage =>
  ({ type, uuid: 'id', session_id: 's', parent_tool_use_id: null, parent_agent_id: null, message: { role: type, content }, ...extra }) as SessionMessage;
const text = (value: string) => ({ type: 'text', text: value });
const image = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AA==' } };
const reply = row('assistant', [text('done')]);

describe('retryOf', () => {
  it('takes the last prompt of the owner as it was', () => {
    const content = [text('look at [Image #1]'), text('[Image #1]'), image];
    expect(retryOf([row('user', 'earlier'), reply, row('user', content), reply], '')).toEqual({ index: 2, text: 'look at [Image #1]', content });
  });

  it('puts new text in place of the old and keeps the attachments', () => {
    const attachments = [text('[Image #1]'), image, text('[File #2: log.txt] /tmp/log.txt')];
    expect(retryOf([row('user', [text('old'), ...attachments])], 'new')!.content).toEqual([text('new'), ...attachments]);
    expect(retryOf([row('user', 'old')], 'new')!.content).toEqual([text('new')]);
  });

  it('gives a prompt of only attachments its first text', () => {
    const attachments = [text('[Image #1]'), image];
    expect(retryOf([row('user', attachments)], '')).toEqual({ index: 0, text: '', content: attachments });
    expect(retryOf([row('user', attachments)], 'new')!.content).toEqual([text('new'), ...attachments]);
  });

  it('passes over the rows that are not prompts of the owner', () => {
    const history = [
      row('user', 'the prompt', { origin: { kind: 'human' } }),
      reply,
      row('user', [{ type: 'tool_result', tool_use_id: 't', content: 'ok' }]),
      row('user', '<task-notification>x</task-notification>', { origin: { kind: 'task-notification' } }),
      row('user', 'hello', { origin: { kind: 'peer' } }),
      row('user', '<local-command-stdout>out</local-command-stdout>'),
      row('user', '<bash-stdout>out</bash-stdout>'),
      row('user', [text('[Request interrupted by user]')]),
      row('user', 'summary', { isCompactSummary: true }),
      row('user', [text('claudio restarted while this turn was running, which cut it short. Continue where you left off.')]),
      row('user', [text(ASK_AGAIN)]),
    ];
    expect(retryOf(history, '')!.index).toBe(0);
    expect(retryOf(history.slice(1), '')).toBeUndefined();
  });

  it('sends a slash command the way it was typed', () => {
    const stored = '<command-message>commit</command-message>\n<command-name>/commit</command-name>\n<command-args>all of it</command-args>';
    expect(retryOf([row('user', stored)], '')).toEqual({ index: 0, text: '/commit all of it', content: [text('/commit all of it')] });
    expect(retryOf([row('user', '<command-name>/cost</command-name>')], '')!.text).toBe('/cost');
  });
});
