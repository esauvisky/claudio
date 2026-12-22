import { execSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { listSessions, query, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { DaemonSettings } from '@claudio/protocol';
import type { Catalog } from './catalog.js';
import { stateDir } from './config.js';
import { type ContentBlock, isMainMessage, isPrompt, type TranscriptRow } from './transcript.js';

const RECENT_PROMPTS = 6;
const PROMPT_CHARS = 200;
const REPLY_CHARS = 300;
const SYSTEM_PROMPT =
  'You name a coding-agent session for a session list. You get its folder, the last prompts of the user, the ' +
  'start of the last reply, and its current name if it has one. Answer with only a title of 3 to 7 words in ' +
  'sentence case, without quotes and without a trailing period, that names the concrete task. If the current ' +
  'name still fits, return it unchanged.';

type StoredSettings = Pick<DaemonSettings, 'namingModel'>;

// prompts is the session's prompt count when it was named.
type Names = Record<string, { title: string; prompts: number }>;

// A session about to be named. `current` is its name so far; absent for one that was never named.
type Due = { sessionId: string; cwd: string; prompts: number; recent: string[]; reply: string; current: string | undefined };

// What naming needs from a transcript, kept up to date by reading only what was appended since the last sweep.
export type TranscriptScan = {
  offset: number;
  prompts: number;
  recent: string[];
  lastReply: string;
};

export function emptyScan(): TranscriptScan {
  return { offset: 0, prompts: 0, recent: [], lastReply: '' };
}

// A session is named at its 1st, 3rd, 9th, 27th... prompt, so long sessions cost few calls.
export function nextThreshold(prompts: number): number {
  let threshold = 1;
  while (threshold <= prompts) threshold *= 3;
  return threshold;
}

export function scanTranscript(path: string, scan: TranscriptScan): void {
  const buffer = Buffer.alloc(statSync(path).size - scan.offset);
  const fd = openSync(path, 'r');
  readSync(fd, buffer, 0, buffer.length, scan.offset);
  closeSync(fd);
  // A row Claude is still writing is read again, whole, on the next sweep.
  const end = buffer.lastIndexOf(0x0a) + 1;
  scan.offset += end;
  const rows = buffer
    .subarray(0, end)
    .toString('utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line) as TranscriptRow)
    .filter(isMainMessage);
  for (const row of rows) {
    if (row.type === 'assistant') {
      const text = (row.message.content as ContentBlock[]).find((block) => block.type === 'text');
      if (text !== undefined) scan.lastReply = text.text.slice(0, REPLY_CHARS);
      continue;
    }
    if (!isPrompt(row)) continue;
    const content = row.message.content;
    const text =
      typeof content === 'string'
        ? content
        : content
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join('\n');
    // Slash commands, their output and injected reminders arrive as prompts wrapped in tags; they are not the user's words.
    if (text.startsWith('<')) continue;
    scan.prompts += 1;
    scan.recent = [...scan.recent, text.slice(0, PROMPT_CHARS)].slice(-RECENT_PROMPTS);
  }
}

// Names a session with a model the user picked: as claudio sends its 1st, 3rd, 9th, 27th... prompt, and when
// claudio takes it over from a terminal.
export class Naming {
  private settingsPath = join(stateDir(), 'settings.json');
  private namesPath = join(stateDir(), 'names.json');
  private stored: StoredSettings;
  private names: Names;
  private scans = new Map<string, TranscriptScan>();
  private lastRun: number | null = null;
  private lastError: string | null = null;
  private claudePath = execSync('which claude').toString().trim();

  constructor(private catalog: Catalog) {
    // Missing files mean naming was never configured.
    this.stored = existsSync(this.settingsPath)
      ? (JSON.parse(readFileSync(this.settingsPath, 'utf8')) as StoredSettings)
      : { namingModel: null };
    this.names = existsSync(this.namesPath) ? (JSON.parse(readFileSync(this.namesPath, 'utf8')) as Names) : {};
  }

  settings(): Omit<DaemonSettings, 'searchModel'> {
    return { namingModel: this.stored.namingModel, lastNamingRun: this.lastRun, lastNamingError: this.lastError };
  }

  // The caller has checked the model against the list Claude Code offers.
  setModel(model: string | null): void {
    this.stored = { namingModel: model };
    writeFileSync(this.settingsPath, JSON.stringify(this.stored, null, 2));
  }

  title(sessionId: string): string | undefined {
    // absent for a session that was never named
    return this.names[sessionId]?.title;
  }

  // The first prompt of a session claudio just created, which has no transcript yet.
  async created(sessionId: string, cwd: string, text: string): Promise<void> {
    await this.prompt(sessionId, cwd, emptyScan(), text);
  }

  // A prompt claudio is sending, before Claude writes it to the transcript.
  async prompted(sessionId: string, cwd: string, text: string): Promise<void> {
    await this.prompt(sessionId, cwd, this.scanOf(sessionId), text);
  }

  private async prompt(sessionId: string, cwd: string, scan: TranscriptScan, text: string): Promise<void> {
    const { namingModel } = this.stored;
    if (namingModel === null) return;
    // A slash command or a prompt that is only attachments is not counted, as in the transcript scan.
    if (text.length === 0 || text.startsWith('/')) return;
    const named = this.names[sessionId];
    const prompts = scan.prompts + 1;
    // A session that was never named is due at its first prompt.
    if (prompts < nextThreshold(named === undefined ? 0 : named.prompts)) return;
    const recent = [...scan.recent, text.slice(0, PROMPT_CHARS)].slice(-RECENT_PROMPTS);
    try {
      await this.name(namingModel, { sessionId, cwd, prompts, recent, reply: scan.lastReply, current: named?.title });
    } catch (error) {
      this.failed(error);
    }
  }

  // Names one session now, whatever its prompt count. Asked for when a session is taken over from a terminal:
  // its prompts there never passed through claudio.
  async nameNow(sessionId: string): Promise<void> {
    const { namingModel } = this.stored;
    if (namingModel === null) return;
    try {
      const session = (await listSessions()).find((listed) => listed.sessionId === sessionId);
      if (session === undefined) throw new Error(`session not found: ${sessionId}`);
      const scan = this.scanOf(sessionId);
      // Nothing the user wrote yet, so nothing to name it after.
      if (scan.prompts === 0) return;
      await this.name(namingModel, {
        sessionId,
        cwd: session.cwd!,
        prompts: scan.prompts,
        recent: scan.recent,
        reply: scan.lastReply,
        current: this.names[sessionId]?.title,
      });
    } catch (error) {
      this.failed(error);
    }
  }

  // Kept until a later call succeeds, so the settings screen shows why names stopped coming.
  private failed(error: unknown): void {
    this.lastError = error instanceof Error ? error.message : String(error);
    console.error('session naming failed:', error);
  }

  // The session's scan, brought up to date with what was appended to its transcript.
  private scanOf(sessionId: string): TranscriptScan {
    let scan = this.scans.get(sessionId);
    if (scan === undefined) {
      scan = emptyScan();
      this.scans.set(sessionId, scan);
    }
    scanTranscript(this.catalog.transcriptPath(sessionId), scan);
    return scan;
  }

  private async name(namingModel: string, due: Due): Promise<void> {
    // current is left out of the JSON for a session that was never named.
    const input = { folder: basename(due.cwd), current: due.current, prompts: due.recent, reply: due.reply };
    let result: SDKResultMessage | undefined;
    for await (const message of query({
      prompt: JSON.stringify(input),
      options: {
        model: namingModel,
        pathToClaudeCodeExecutable: this.claudePath,
        systemPrompt: SYSTEM_PROMPT,
        tools: [],
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: {},
        persistSession: false,
        maxTurns: 1,
        thinking: { type: 'disabled' },
        cwd: stateDir(),
      },
    })) {
      if (message.type === 'result') result = message;
    }
    if (result === undefined) throw new Error('the naming call ended without a result');
    if (result.subtype !== 'success') throw new Error(`the naming call failed (${result.subtype}): ${result.errors.join('; ')}`);
    if (result.is_error) throw new Error(`the naming call failed: ${result.result}`);
    this.names[due.sessionId] = { title: result.result.trim(), prompts: due.prompts };
    writeFileSync(this.namesPath, JSON.stringify(this.names, null, 2));
    this.lastRun = Date.now();
    this.lastError = null;
  }
}
