import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CloneOf } from '@claudio/protocol';
import { stateDir } from './config.js';

const TITLE_CHARS = 64;

// What forkPrompt, or the terminal's `%` hook, makes of the prompt it captures.
const FORK_PROMPT =
  /^You are a fork of session \S+\. .* respond to this prompt instead:\n\n([\s\S]*)\n\nThe original session may still be running in the same working directory\./;

// The name of a fork until the naming model gives it one: the session it came from and the prompt it was given.
export function forkTitle(title: string, text: string): string {
  const origin = title.length > TITLE_CHARS ? `${title.slice(0, TITLE_CHARS)}...` : title;
  return text.length === 0 ? origin : `${origin} [${text.replace(/\s+/g, ' ')}]`;
}

// What a fork is sent for the prompt it was given, in the words of the terminal's `%` hook. A slash command goes as
// it is, since Claude Code only runs one that starts the message.
export function forkPrompt(sessionId: string, text: string): string {
  if (text.startsWith('/')) return text;
  return `You are a fork of session ${sessionId}. Ignore the task that session was working on unless the prompt below says otherwise, and respond to this prompt instead:

${text}

The original session may still be running in the same working directory. Do not collide with it: leave files it is editing alone, and do not revert, stash, or commit its changes. When you finish, if your work touches anything it could notice, message that session that you completed parallel work and what changed, so it does not get confused.`;
}

// The user's own words in a prompt.
export function withoutForkNotice(prompt: string): string {
  const match = FORK_PROMPT.exec(prompt);
  // null for a prompt that was not written for a fork.
  return match === null ? prompt : match[1]!;
}

// Which session claudio forked from which, by the fork's id.
export class Clones {
  private path = join(stateDir(), 'clones.json');
  private clones: Record<string, CloneOf>;

  constructor() {
    // A missing file means nothing was cloned yet.
    this.clones = existsSync(this.path) ? (JSON.parse(readFileSync(this.path, 'utf8')) as Record<string, CloneOf>) : {};
  }

  // Undefined for a session that is not a fork.
  of(sessionId: string): CloneOf | undefined {
    return this.clones[sessionId];
  }

  add(cloneId: string, clone: CloneOf): void {
    this.clones[cloneId] = clone;
    writeFileSync(this.path, JSON.stringify(this.clones, null, 2));
  }
}
