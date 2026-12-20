import { execSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { listSessions, query, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { DaemonSettings } from '@claudio/protocol';
import type { Catalog } from './catalog.js';
import { stateDir } from './config.js';
import { type ContentBlock, isMainMessage, isPrompt, type TranscriptRow } from './transcript.js';

const FIRST_SWEEP_MS = 60_000;
const SWEEP_MS = 10 * 60_000;
const BATCH_SIZE = 20;
const RECENT_PROMPTS = 6;
const PROMPT_CHARS = 200;
const REPLY_CHARS = 300;
const SYSTEM_PROMPT =
  'You name coding-agent sessions for a session list. For each session you get its folder, the last prompts of ' +
  'the user, the start of the last reply, and its current name if it has one. Give each session a title of 3 to 7 ' +
  'words in sentence case, without quotes and without a trailing period, that names the concrete task. If the ' +
  'current name still fits, return it unchanged.';

type StoredSettings = Pick<DaemonSettings, 'namingModel' | 'namingSince'>;

// prompts is the session's prompt count when it was named.
type Names = Record<string, { title: string; prompts: number }>;

// A session about to be named. `current` is its name so far; absent for one that was never named.
type Due = { sessionId: string; cwd: string; prompts: number; scan: TranscriptScan; current: string | undefined };

// What naming needs from a transcript, kept up to date by reading only what was appended since the last sweep.
export type TranscriptScan = {
  offset: number;
  prompts: number;
  lastPromptAt: number;
  recent: string[];
  lastReply: string;
};

export function emptyScan(): TranscriptScan {
  return { offset: 0, prompts: 0, lastPromptAt: 0, recent: [], lastReply: '' };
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
    scan.lastPromptAt = Date.parse(row.timestamp);
    scan.recent = [...scan.recent, text.slice(0, PROMPT_CHARS)].slice(-RECENT_PROMPTS);
  }
}

// Names sessions with a model the user picked, in one batched call per sweep.
export class Naming {
  private settingsPath = join(stateDir(), 'settings.json');
  private namesPath = join(stateDir(), 'names.json');
  private stored: StoredSettings;
  private names: Names;
  private scans = new Map<string, TranscriptScan>();
  private lastRun: number | null = null;
  private lastError: string | null = null;
  private timer: NodeJS.Timeout;
  private stopped = false;
  private claudePath = execSync('which claude').toString().trim();

  constructor(private catalog: Catalog) {
    // Missing files mean naming was never configured.
    this.stored = existsSync(this.settingsPath)
      ? (JSON.parse(readFileSync(this.settingsPath, 'utf8')) as StoredSettings)
      : { namingModel: null, namingSince: null };
    this.names = existsSync(this.namesPath) ? (JSON.parse(readFileSync(this.namesPath, 'utf8')) as Names) : {};
    this.timer = setTimeout(() => void this.sweep(), FIRST_SWEEP_MS);
  }

  settings(): Omit<DaemonSettings, 'searchModel'> {
    return { ...this.stored, lastNamingRun: this.lastRun, lastNamingError: this.lastError };
  }

  // The caller has checked the model against the list Claude Code offers.
  setModel(model: string | null): void {
    const switchedOn = this.stored.namingModel === null && model !== null;
    this.stored = { namingModel: model, namingSince: switchedOn ? Date.now() : this.stored.namingSince };
    writeFileSync(this.settingsPath, JSON.stringify(this.stored, null, 2));
  }

  title(sessionId: string): string | undefined {
    // absent for a session that was never named
    return this.names[sessionId]?.title;
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private async sweep(): Promise<void> {
    try {
      await this.nameDue();
    } catch (error) {
      this.failed(error);
    }
    if (!this.stopped) this.timer = setTimeout(() => void this.sweep(), SWEEP_MS);
  }

  // Names one session now, whatever its prompt count. Asked for when a session is taken over from a terminal:
  // such a session may never have been named, since naming only follows sessions prompted after it was switched on.
  async nameNow(sessionId: string): Promise<void> {
    const { namingModel } = this.stored;
    if (namingModel === null) return;
    try {
      const session = (await listSessions()).find((listed) => listed.sessionId === sessionId);
      if (session === undefined) throw new Error(`session not found: ${sessionId}`);
      const scan = this.scanOf(sessionId);
      // Nothing the user wrote yet, so nothing to name it after.
      if (scan.prompts === 0) return;
      await this.nameBatch(namingModel, [{ sessionId, cwd: session.cwd!, prompts: scan.prompts, scan, current: this.names[sessionId]?.title }]);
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

  private async nameDue(): Promise<void> {
    const { namingModel, namingSince } = this.stored;
    if (namingModel === null) return;
    // set whenever naming is on
    const since = namingSince!;
    const sessions = (await listSessions())
      .filter((session) => session.lastModified > since)
      .sort((a, b) => a.lastModified - b.lastModified);
    const due: Due[] = [];
    for (const session of sessions) {
      const scan = this.scanOf(session.sessionId);
      const named = this.names[session.sessionId];
      // A session that was never named is due at its first prompt.
      const namedAt = named === undefined ? 0 : named.prompts;
      if (scan.lastPromptAt > since && scan.prompts >= nextThreshold(namedAt)) {
        due.push({ sessionId: session.sessionId, cwd: session.cwd!, prompts: scan.prompts, scan, current: named?.title });
      }
    }
    if (due.length > 0) await this.nameBatch(namingModel, due.slice(0, BATCH_SIZE));
  }

  private async nameBatch(namingModel: string, batch: Due[]): Promise<void> {
    // current is left out of the JSON for a session that was never named.
    const input = batch.map((entry, i) => ({
      i,
      folder: basename(entry.cwd),
      current: entry.current,
      prompts: entry.scan.recent,
      reply: entry.scan.lastReply,
    }));
    let result: SDKResultMessage | undefined;
    for await (const message of query({
      prompt: `Answer with JSON only: an object mapping each i to its title.\n${JSON.stringify(input)}`,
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
    const titles = JSON.parse(result.result.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) as Record<string, unknown>;
    const named = batch.map((entry, i) => {
      const title = titles[String(i)];
      if (typeof title !== 'string') throw new Error(`the naming answer has no title for session ${i}: ${result.result}`);
      return { ...entry, title };
    });
    for (const entry of named) this.names[entry.sessionId] = { title: entry.title, prompts: entry.prompts };
    writeFileSync(this.namesPath, JSON.stringify(this.names, null, 2));
    this.lastRun = Date.now();
    this.lastError = null;
  }
}
