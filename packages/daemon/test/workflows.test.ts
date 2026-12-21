import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isValidAgentId, isValidRunId, readWorkflow, readWorkflowAgent } from '../src/workflows.js';

describe('workflows', () => {
  it('validates run and agent ids', () => {
    expect(isValidRunId('wf_0fef813d-62c')).toBe(true);
    expect(isValidRunId('../escape')).toBe(false);
    expect(isValidAgentId('a934c732e485bccb1')).toBe(true);
    expect(isValidAgentId('a/b')).toBe(false);
  });

  it('reads completed workflow json with phases, agents, and transcript availability', () => {
    const dir = mkdtempSync(join(tmpdir(), 'claudio-wf-'));
    mkdirSync(join(dir, 'workflows'), { recursive: true });
    mkdirSync(join(dir, 'subagents', 'workflows', 'wf_abc123'), { recursive: true });
    writeFileSync(
      join(dir, 'workflows', 'wf_abc123.json'),
      JSON.stringify({
        runId: 'wf_abc123',
        workflowName: 'audit',
        summary: 'Audit files',
        status: 'completed',
        durationMs: 4200,
        startTime: 1000,
        totalTokens: 5000,
        totalToolCalls: 3,
        workflowProgress: [
          { type: 'workflow_phase', index: 1, title: 'Review', detail: 'check bugs' },
          {
            type: 'workflow_agent',
            index: 1,
            label: 'review:api',
            phaseIndex: 1,
            phaseTitle: 'Review',
            agentId: 'a1',
            model: 'claude-haiku',
            state: 'done',
            durationMs: 2100,
            toolCalls: 2,
            resultPreview: 'ok',
          },
          {
            type: 'workflow_agent',
            index: 2,
            label: 'review:ui',
            phaseIndex: 1,
            phaseTitle: 'Review',
            agentId: 'a2',
            state: 'error',
            error: 'timed out',
          },
        ],
      }),
    );
    writeFileSync(
      join(dir, 'subagents', 'workflows', 'wf_abc123', 'agent-a1.jsonl'),
      `${JSON.stringify({ type: 'user', uuid: 'u1', isSidechain: true, timestamp: '2026-12-21T00:00:00Z', message: { role: 'user', content: 'check api' } })}\n` +
        `${JSON.stringify({ type: 'assistant', uuid: 'm1', isSidechain: true, timestamp: '2026-12-21T00:00:02Z', message: { role: 'assistant', content: [{ type: 'text', text: 'looks good' }] } })}\n`,
    );
    writeFileSync(
      join(dir, 'subagents', 'workflows', 'wf_abc123', 'journal.jsonl'),
      `${JSON.stringify({ type: 'result', agentId: 'a1', result: { clean: true } })}\n`,
    );

    const wf = readWorkflow(dir, 'wf_abc123');
    expect(wf).not.toBeNull();
    expect(wf!.workflowName).toBe('audit');
    expect(wf!.phases).toEqual([{ index: 1, title: 'Review', detail: 'check bugs' }]);
    expect(wf!.agents).toHaveLength(2);
    expect(wf!.agents[0]).toMatchObject({ label: 'review:api', state: 'done', hasTranscript: true });
    expect(wf!.agents[1]).toMatchObject({ label: 'review:ui', state: 'failed', error: 'timed out', hasTranscript: false });

    const transcript = readWorkflowAgent(dir, 'wf_abc123', 'a1');
    expect(transcript).not.toBeNull();
    expect(transcript!.messages).toHaveLength(2);
    expect((transcript!.messages[0] as Record<string, unknown>).isSidechain).toBeUndefined();
    expect(transcript!.result).toEqual({ clean: true });
  });

  it('synthesizes a live workflow from journal.jsonl before the summary json exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'claudio-wf-live-'));
    const sub = join(dir, 'subagents', 'workflows', 'wf_live1');
    mkdirSync(sub, { recursive: true });
    writeFileSync(
      join(sub, 'journal.jsonl'),
      `${JSON.stringify({ type: 'launched' })}\n` +
        `${JSON.stringify({ type: 'started', agentId: 'ag1', label: 'scan:a', phase: 'Scan' })}\n`,
    );
    writeFileSync(join(sub, 'agent-ag1.meta.json'), JSON.stringify({ model: 'claude-sonnet' }));
    writeFileSync(join(sub, 'agent-ag1.jsonl'), '');

    const wf = readWorkflow(dir, 'wf_live1');
    expect(wf).not.toBeNull();
    expect(wf!.status).toBe('running');
    expect(wf!.phases).toEqual([{ index: 1, title: 'Scan' }]);
    expect(wf!.agents[0]).toMatchObject({ label: 'scan:a', state: 'running', model: 'claude-sonnet', hasTranscript: true });
  });
});