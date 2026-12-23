import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readSessionAgents } from '../src/agents.js';

describe('readSessionAgents', () => {
  const setupSession = () => {
    const dir = mkdtempSync(join(tmpdir(), 'claudio-agents-'));
    const transcript = join(dir, 'session.jsonl');
    const subagents = join(dir, 'session', 'subagents');
    mkdirSync(subagents, { recursive: true });
    writeFileSync(
      transcript,
      `${JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 60_000).toISOString(), message: { content: 'start' } })}\n`,
    );
    return { transcript, subagents };
  };

  const writeAgent = (subagents: string, id: string, meta: Record<string, unknown>, rows: object[]) => {
    writeFileSync(join(subagents, `agent-${id}.meta.json`), JSON.stringify({ description: id, agentType: 'general-purpose', ...meta }));
    writeFileSync(join(subagents, `agent-${id}.jsonl`), rows.map((row) => `${JSON.stringify(row)}\n`).join(''));
  };

  it('marks subagents stopped by meta flags or trailing interrupt row as not running', () => {
    const { transcript, subagents } = setupSession();
    const liveSince = Date.now() - 30_000;

    writeAgent(subagents, 'running1', {}, [{ type: 'api-request', timestamp: new Date().toISOString() }]);
    writeAgent(subagents, 'finished1', { finished: true }, [{ type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } }]);
    writeAgent(subagents, 'stopped1', { stoppedByUser: true }, [{ type: 'api-request' }]);
    writeAgent(subagents, 'swept1', { sweptByStop: true }, [{ type: 'api-request' }]);
    writeAgent(subagents, 'killed1', {}, [
      { type: 'api-request' },
      { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
    ]);
    writeAgent(subagents, 'resumed1', {}, [
      { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } },
      { type: 'api-request' },
    ]);

    const { agents } = readSessionAgents(transcript, liveSince);
    const byId = new Map(agents.map((a) => [a.agentId, a.running]));
    expect(byId.get('running1')).toBe(true);
    expect(byId.get('resumed1')).toBe(true);
    expect(byId.get('finished1')).toBe(false);
    expect(byId.get('stopped1')).toBe(false);
    expect(byId.get('swept1')).toBe(false);
    expect(byId.get('killed1')).toBe(false);
  });

  it('marks subagents ending with any [Request interrupted prefix as not running', () => {
    const { transcript, subagents } = setupSession();
    const liveSince = Date.now() - 30_000;

    writeAgent(subagents, 'killedTool', {}, [
      { type: 'api-request' },
      { type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] } },
    ]);
    writeAgent(subagents, 'killedString', {}, [
      { type: 'api-request' },
      { type: 'user', message: { role: 'user', content: '[Request interrupted by user for tool use]' } },
    ]);

    const { agents } = readSessionAgents(transcript, liveSince);
    const byId = new Map(agents.map((a) => [a.agentId, a.running]));
    expect(byId.get('killedTool')).toBe(false);
    expect(byId.get('killedString')).toBe(false);
  });
});