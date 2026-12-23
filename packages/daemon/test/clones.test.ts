import { describe, expect, it } from 'vitest';
import { forkPrompt, forkTitle, withoutForkNotice } from '../src/clones.js';

describe('forkTitle', () => {
  it('names the session it came from, and the prompt when there is one', () => {
    expect(forkTitle('Fix the timezone bug', '')).toBe('Fix the timezone bug');
    expect(forkTitle('Fix the timezone bug', 'write\n  the docs')).toBe('Fix the timezone bug [write the docs]');
  });

  it('cuts a long origin', () => {
    expect(forkTitle('x'.repeat(65), '')).toBe(`${'x'.repeat(64)}...`);
  });
});

describe('forkPrompt', () => {
  it('tells the fork which session it came from', () => {
    const prompt = forkPrompt('abc', 'write the docs');
    expect(prompt.startsWith('You are a fork of session abc.')).toBe(true);
    expect(prompt).toContain('\n\nwrite the docs\n\n');
  });

  it('leaves a slash command as it is', () => {
    expect(forkPrompt('abc', '/retro')).toBe('/retro');
  });
});

describe('withoutForkNotice', () => {
  it('gives back the prompt a fork was made for', () => {
    expect(withoutForkNotice(forkPrompt('abc', 'write\n\nthe docs'))).toBe('write\n\nthe docs');
  });

  it('leaves any other prompt as it is', () => {
    expect(withoutForkNotice('write the docs')).toBe('write the docs');
  });
});
