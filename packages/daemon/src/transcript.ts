import { closeSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { SessionActivity } from '@claudio/protocol';
import type { SessionChannel } from './channel.js';

const POLL_MS = 500;
// The session list reads this much of every running transcript on each load; a long session's file is far bigger.
const ACTIVITY_WINDOW_BYTES = 512 * 1024;
// The rest of a transcript is bookkeeping, including rows that repeat the whole API request on every call.
const MESSAGE_TYPES = ['user', 'assistant'];

// Streams the message rows a Claude process appends to its transcript file from now on.
export class TranscriptTail {
  private offset: number;
  private partialLine = '';
  private timer: NodeJS.Timeout;

  constructor(
    private path: string,
    private channel: SessionChannel,
  ) {
    this.offset = statSync(path).size;
    this.timer = setInterval(() => this.poll(), POLL_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private poll(): void {
    const size = statSync(this.path).size;
    if (size === this.offset) return;
    const buffer = Buffer.alloc(size - this.offset);
    const fd = openSync(this.path, 'r');
    readSync(fd, buffer, 0, buffer.length, this.offset);
    closeSync(fd);
    this.offset = size;
    const lines = (this.partialLine + buffer.toString('utf8')).split('\n');
    this.partialLine = lines.pop()!;
    for (const line of lines) {
      if (line.length === 0) continue;
      const row = JSON.parse(line) as { type: string };
      if (MESSAGE_TYPES.includes(row.type)) this.channel.emit('terminal', row);
    }
  }
}

export type ContentBlock = { type: string; text: string; name: string; input: Record<string, unknown> };

export type TranscriptRow = {
  type: string;
  timestamp: string;
  isSidechain?: boolean;
  isMeta?: boolean;
  message: { content: string | ContentBlock[] };
};

export const CONTINUE = '<claudio-continue>Continue the interrupted task where you left off. Check what already ran before repeating any actions.</claudio-continue>';

// Stored SDK messages omit the live isSynthetic flag.
export function isContinuation(row: { type: string; message: unknown }): boolean {
  if (row.type !== 'user') return false;
  const { content } = row.message as TranscriptRow['message'];
  if (typeof content === 'string') return content === CONTINUE;
  return content.length === 1 && content[0]!.type === 'text' && content[0]!.text === CONTINUE;
}

// A message of the main conversation, not of a subagent and not context Claude Code injected.
export function isMainMessage(row: TranscriptRow): boolean {
  return MESSAGE_TYPES.includes(row.type) && row.isSidechain !== true && row.isMeta !== true && !isContinuation(row);
}

// Tool results come back as user rows too; only a row with text in it is a prompt.
export function isPrompt(row: TranscriptRow): boolean {
  return (
    row.type === 'user' &&
    (typeof row.message.content === 'string' || row.message.content.some((block) => block.type === 'text'))
  );
}

// When the last row with a timestamp was written, undefined when none has one. Bookkeeping rows without one can be megabytes long, so the
// window read from the end grows until it holds a whole timestamped row.
export function lastRowAt(path: string): number | undefined {
  const size = statSync(path).size;
  const fd = openSync(path, 'r');
  try {
    for (let window = 64 * 1024; ; window *= 2) {
      const start = Math.max(0, size - window);
      const buffer = Buffer.alloc(size - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.toString('utf8').split('\n');
      lines.pop();
      if (start > 0) lines.shift();
      const row = lines
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as { timestamp?: string })
        .findLast((candidate) => candidate.timestamp !== undefined);
      if (row !== undefined) return Date.parse(row.timestamp!);
      if (start === 0) return undefined;
    }
  } finally {
    closeSync(fd);
  }
}

// When the owner last prompted the session, undefined when they never did. Tool results, task notifications,
// messages from other sessions and slash command output come back as user rows too. The window read from the end
// grows until it holds a prompt.
export function lastPromptAt(path: string): number | undefined {
  const size = statSync(path).size;
  const fd = openSync(path, 'r');
  try {
    for (let window = 256 * 1024; ; window *= 4) {
      const start = Math.max(0, size - window);
      const buffer = Buffer.alloc(size - start);
      readSync(fd, buffer, 0, buffer.length, start);
      const lines = buffer.toString('utf8').split('\n');
      lines.pop();
      if (start > 0) lines.shift();
      const prompt = lines
        .filter((line) => line.length > 0)
        .map((line) => JSON.parse(line) as TranscriptRow & { origin?: { kind: string } })
        .findLast(
          (row) =>
            isMainMessage(row) &&
            isPrompt(row) &&
            (row.origin === undefined || row.origin.kind === 'human') &&
            !(typeof row.message.content === 'string' ? row.message.content : row.message.content.find((block) => block.type === 'text')!.text).startsWith('<'),
        );
      if (prompt !== undefined) return Date.parse(prompt.timestamp);
      if (start === 0) return undefined;
    }
  } finally {
    closeSync(fd);
  }
}

// When the current turn started, and the tool call it made last, read from the end of the transcript.
export function turnActivity(path: string): { activity?: SessionActivity; turnStartedAt?: number } {
  const size = statSync(path).size;
  const start = Math.max(0, size - ACTIVITY_WINDOW_BYTES);
  const buffer = Buffer.alloc(size - start);
  const fd = openSync(path, 'r');
  readSync(fd, buffer, 0, buffer.length, start);
  closeSync(fd);
  const lines = buffer.toString('utf8').split('\n');
  // After the last newline comes nothing, or a row Claude is still writing.
  lines.pop();
  // A window that starts inside the file starts inside a row.
  if (start > 0) lines.shift();
  const rows = lines
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as TranscriptRow)
    .filter(isMainMessage);
  const promptIndex = rows.findLastIndex(isPrompt);
  if (promptIndex === -1) return {};
  const turnStartedAt = Date.parse(rows[promptIndex]!.timestamp);
  const toolUse = rows
    .slice(promptIndex + 1)
    .filter((row) => row.type === 'assistant')
    .flatMap((row) => row.message.content as ContentBlock[])
    .findLast((block) => block.type === 'tool_use');
  if (toolUse === undefined) return { turnStartedAt };
  // Bash prefers its human description when supplied; some tools take no string argument, such as TodoWrite with its list.
  const bashDesc = toolUse.name === 'Bash' && typeof toolUse.input.description === 'string' ? toolUse.input.description.trim() : '';
  const target =
    bashDesc.length > 0
      ? bashDesc
      : (Object.values(toolUse.input).find((value): value is string => typeof value === 'string') ?? '');
  return { turnStartedAt, activity: { tool: toolUse.name, target } };
}

// The id of the row right before a prompt: where Claude Code resumes a session to leave the prompt and all after it
// out. A prompt sent during a turn is stored under a row id of its own, with the prompt's id as its source.
export function rowBefore(path: string, promptId: string): string {
  const row = readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.includes(promptId))
    .map((line) => JSON.parse(line) as { uuid?: string; parentUuid?: string | null; attachment?: { source_uuid?: string } })
    .find((candidate) => candidate.uuid === promptId || (candidate.attachment !== undefined && candidate.attachment.source_uuid === promptId));
  if (row === undefined) throw new Error(`message ${promptId} is not in ${path}`);
  if (typeof row.parentUuid !== 'string') throw new Error(`nothing comes before message ${promptId} in ${path}`);
  return row.parentUuid;
}

// The effort each of Claude's messages was written with, by message id. A model that takes no effort leaves it out.
export function effortsOf(path: string): Map<string, string> {
  const lines = readFileSync(path, 'utf8').split('\n');
  // After the last newline comes nothing, or a row Claude is still writing.
  lines.pop();
  const rows = lines
    .filter((line) => line.includes('"type":"assistant"'))
    .map((line) => JSON.parse(line) as { type: string; uuid: string; effort?: string })
    .filter((row) => row.type === 'assistant' && row.effort !== undefined);
  return new Map(rows.map((row) => [row.uuid, row.effort!]));
}

// What the owner answered to each AskUserQuestion call, by the uuid of the row that carries its result: the result as
// Claude Code keeps it, with the questions, the answers and the notes apart.
export function answersOf(path: string): Map<string, unknown> {
  const lines = readFileSync(path, 'utf8').split('\n');
  // After the last newline comes nothing, or a row Claude is still writing.
  lines.pop();
  const rows = lines
    .filter((line) => line.includes('"toolUseResult":{') && line.includes('"answers":'))
    .map((line) => JSON.parse(line) as { type: string; uuid: string; toolUseResult: { questions?: unknown; answers?: unknown } })
    .filter((row) => row.type === 'user' && row.toolUseResult.questions !== undefined && row.toolUseResult.answers !== undefined);
  return new Map(rows.map((row) => [row.uuid, row.toolUseResult]));
}

// Replaces the text of one block of one of Claude's messages, leaving every other row as it was. The file is
// replaced whole, so a process that still has the old one open cannot write into the middle of the new one.
export function rewriteReply(path: string, messageId: string, block: number, text: string): void {
  const lines = readFileSync(path, 'utf8').split('\n');
  const index = lines.findIndex((line) => line.includes(messageId) && (JSON.parse(line) as { uuid?: string }).uuid === messageId);
  if (index === -1) throw new Error(`message ${messageId} is not in ${path}`);
  const row = JSON.parse(lines[index]!) as TranscriptRow;
  if (row.type !== 'assistant') throw new Error(`message ${messageId} is a ${row.type} message, not one of Claude's`);
  const content = row.message.content as ContentBlock[];
  if (content[block]?.type !== 'text') throw new Error(`block ${block} of message ${messageId} is not text`);
  content[block] = { ...content[block]!, text };
  lines[index] = JSON.stringify(row);
  writeFileSync(`${path}.edit`, lines.join('\n'));
  renameSync(`${path}.edit`, path);
}
