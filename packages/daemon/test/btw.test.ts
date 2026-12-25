import { describe, expect, it } from 'vitest';
import { btwPrompt, isBtwReadOnlyTool } from '../src/sessions.js';

describe('btwPrompt', () => {
  it('frames the question as an ephemeral read-only side question', () => {
    const prompt = btwPrompt('why did we pick Fastify?');
    expect(prompt).toContain('/btw');
    expect(prompt).toContain('read-only');
    expect(prompt.endsWith('\n\nwhy did we pick Fastify?')).toBe(true);
  });

  it('omits trailing separators when only attachments are sent', () => {
    const prompt = btwPrompt('');
    expect(prompt).toContain('/btw');
    expect(prompt.endsWith('\n\n')).toBe(false);
  });
});

describe('isBtwReadOnlyTool', () => {
  it('allows read-only inspection tools and show_image', () => {
    for (const tool of ['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'ToolSearch', 'mcp__claudio__show_image']) {
      expect(isBtwReadOnlyTool(tool)).toBe(true);
    }
  });

  it('denies mutating, shell, and delegation tools', () => {
    for (const tool of ['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Bash', 'Agent', 'Task', 'Workflow', 'AskUserQuestion', 'SendMessage']) {
      expect(isBtwReadOnlyTool(tool)).toBe(false);
    }
  });
});