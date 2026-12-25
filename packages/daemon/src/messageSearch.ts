import { createReadStream, statSync } from 'node:fs';
import type { MessageMatch } from '@claudio/protocol';
import type { Catalog } from './catalog.js';
import { type ContentBlock, isMainMessage, type TranscriptRow } from './transcript.js';

const CHUNK_BYTES = 256 * 1024;
// How much of the matching message the snippet shows before and from the first matched word.
const SNIPPET_BEFORE = 30;
const SNIPPET_AFTER = 90;

// The prompts and replies of one transcript, oldest first, and how much of which file they were read from.
export type MessageText = { file: string; offset: number; messages: string[] };

export function emptyMessageText(): MessageText {
  return { file: '', offset: 0, messages: [] };
}

type Row = TranscriptRow & {
  isCompactSummary?: boolean;
  origin?: { kind: string };
  attachment?: { type: string; commandMode?: string; prompt?: string | ContentBlock[]; origin?: { kind: string }; isMeta?: boolean };
};

// What the owner typed in one text block of a prompt: nothing for what Claude Code wrote there itself.
function typed(text: string, origin: Row['origin']): string {
  if (text.startsWith('<command-name>') || text.startsWith('<command-message>')) {
    return [...text.matchAll(/<command-(?:name|args)>([\s\S]*?)<\/command-(?:name|args)>/g)].map((match) => match[1]).join(' ');
  }
  // The interruption marker, and the label an attachment is sent under.
  if (/^(?:\[Request interrupted|\[Image #\d+\]$|\[File #\d+: .+\] \/)/.test(text)) return '';
  // Without an origin, a tag at the start marks command output or a notice.
  if (origin === undefined && text.startsWith('<')) return '';
  return text;
}

const textBlocks = (content: string | ContentBlock[]): string[] =>
  typeof content === 'string' ? [content] : content.filter((block) => block.type === 'text').map((block) => block.text);

// The words of a prompt. Task notifications and messages from other sessions have an origin of their own.
function promptText(content: string | ContentBlock[], origin: Row['origin']): string {
  if (origin !== undefined && origin.kind !== 'human') return '';
  return textBlocks(content)
    .map((text) => typed(text, origin))
    .filter((text) => text.length > 0)
    .join('\n');
}

// The searchable text of one transcript row, empty for every row that is not a prompt or a reply.
function messageText(line: Buffer): string {
  // Looked at before parsing: most of a transcript's bytes are tool results.
  if (line.includes('"type":"tool_result"')) return '';
  if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"') && !line.includes('"type":"queued_command"')) return '';
  const row = JSON.parse(line.toString('utf8')) as Row;
  // A prompt sent while Claude was working is stored as an attachment.
  if (row.type === 'attachment') {
    const queued = row.attachment!;
    if (row.isSidechain === true || queued.isMeta === true || queued.type !== 'queued_command' || queued.commandMode !== 'prompt') return '';
    return promptText(queued.prompt!, queued.origin);
  }
  if (!isMainMessage(row) || row.isCompactSummary === true) return '';
  if (row.type === 'assistant') return textBlocks(row.message.content).join('\n');
  return promptText(row.message.content, row.origin);
}

// Reads the prompts and replies appended to a transcript since the last read. A transcript that was rewritten is a
// new file, or a shorter one, and is read from the start.
export async function readMessages(path: string, entry: MessageText): Promise<void> {
  const { ino, birthtimeMs, size } = statSync(path);
  // The birth time too: a file system can give a new file the inode number of one that was removed.
  const file = `${ino}:${birthtimeMs}`;
  if (file !== entry.file || size < entry.offset) Object.assign(entry, emptyMessageText(), { file });
  if (size === entry.offset) return;
  // Split by hand on the bytes: decoding every line of gigabytes of transcripts takes several times as long.
  let pieces: Buffer[] = [];
  const chunks = createReadStream(path, { start: entry.offset, end: size - 1, highWaterMark: CHUNK_BYTES });
  for await (const chunk of chunks as AsyncIterable<Buffer>) {
    let from = 0;
    for (let end = chunk.indexOf('\n'); end !== -1; end = chunk.indexOf('\n', from)) {
      pieces.push(chunk.subarray(from, end));
      const line = Buffer.concat(pieces);
      pieces = [];
      from = end + 1;
      const text = messageText(line);
      if (text.length > 0) entry.messages.push(text);
      entry.offset += line.length + 1;
    }
    // What follows the last newline is kept for the next chunk. At the end of the file it is a row Claude is still
    // writing, which the offset stays before.
    pieces.push(chunk.subarray(from));
  }
}

// Under each letter, the Latin letters that are it with an accent. Read from Unicode once: per query it is too slow.
const ACCENTED = new Map<string, string>();
for (const code of [...Array(0x250 - 0xc0).keys()].map((i) => 0xc0 + i).concat([...Array(0x100).keys()].map((i) => 0x1e00 + i))) {
  const letter = String.fromCharCode(code).normalize('NFD')[0]!.toLowerCase();
  ACCENTED.set(letter, (ACCENTED.get(letter) ?? '') + String.fromCharCode(code));
}

// A pattern for one character of a query that also takes it with an accent, written as one character or two.
function anyAccent(char: string): string {
  const forms = ACCENTED.get(char.toLowerCase());
  const one = forms === undefined ? char.replace(/[.*+?^${}()|[\]\\]/, '\\$&') : `[${char}${forms}]`;
  return `${one}[\\u0300-\\u036f]*`;
}

// An excerpt of the newest message that holds every word of the query, cut into pieces of which every second one is
// a matched word. Null when no single message holds them all.
export function snippetOf(messages: string[], query: string): string[] | null {
  // Accents on Latin letters do not count. Other scripts are left as typed: their marks make other letters.
  // The longest first, so a word that is part of another does not split it.
  const words = query
    .normalize('NFD')
    .replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
    .normalize('NFC')
    .split(/\s+/)
    .filter((word) => word.length > 0)
    .sort((a, b) => b.length - a.length)
    .map((word) => Array.from(word, anyAccent).join(''));
  const each = words.map((word) => new RegExp(word, 'iu'));
  const message = messages.findLast((text) => each.every((word) => word.test(text)));
  if (message === undefined) return null;
  const any = new RegExp(`(${words.join('|')})`, 'giu');
  const at = message.search(any);
  // Counted in characters, so that a cut never leaves half of an emoji.
  const before = Array.from(message.slice(0, at).slice(-200).replace(/\s+/g, ' '));
  const after = Array.from(message.slice(at, at + 400).replace(/\s+/g, ' '));
  const head = before.length > SNIPPET_BEFORE ? `…${before.slice(-SNIPPET_BEFORE).join('')}` : before.join('');
  const tail = after.length > SNIPPET_AFTER ? `${after.slice(0, SNIPPET_AFTER).join('')}…` : after.join('');
  return `${head}${tail}`.split(any);
}

// Full-text search over every session's prompts and replies. Their text is a small part of the transcripts, so it
// is kept in memory and each search reads only what was appended since the one before.
export class MessageSearch {
  private texts = new Map<string, MessageText>();
  private refreshing: Promise<void> | null = null;

  constructor(private catalog: Catalog) {
    // The first pass reads every transcript; started now so the first search does not wait for all of it.
    this.refresh().catch((error: unknown) => console.error('message index failed:', error));
  }

  // Drops what was read of a session whose transcript starts over.
  forget(sessionId: string): void {
    this.texts.delete(sessionId);
  }

  // One pass at a time: a search that arrives during a pass waits for that pass.
  private refresh(): Promise<void> {
    if (this.refreshing === null) {
      this.refreshing = this.readAppended().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async readAppended(): Promise<void> {
    const paths = this.catalog.transcriptPaths();
    for (const sessionId of this.texts.keys()) {
      if (!paths.has(sessionId)) this.texts.delete(sessionId);
    }
    for (const [sessionId, path] of paths) {
      let entry = this.texts.get(sessionId);
      if (entry === undefined) {
        entry = emptyMessageText();
        this.texts.set(sessionId, entry);
      }
      await readMessages(path, entry);
    }
  }

  // The sessions with a message that holds every word of the query, in no particular order.
  async search(query: string, superseded: AbortSignal): Promise<MessageMatch[]> {
    await this.refresh();
    // The page asked for something else while this waited for the pass, and reads no answer to this one.
    if (superseded.aborted) return [];
    const matches: MessageMatch[] = [];
    for (const [sessionId, entry] of this.texts) {
      const snippet = snippetOf(entry.messages, query);
      if (snippet !== null) matches.push({ sessionId, snippet });
    }
    return matches;
  }
}
