import { execSync } from 'node:child_process';
import { closeSync, existsSync, type FSWatcher, openSync, readdirSync, readFileSync, readSync, statSync, watch, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { getSessionInfo, listSessions, query, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { DaemonSettings } from '@claudio/protocol';
import type { Catalog } from './catalog.js';
import { withoutForkNotice } from './clones.js';
import { stateDir } from './config.js';
import { type ContentBlock, isMainMessage, isPrompt, type TranscriptRow } from './transcript.js';

const RECENT_PROMPTS = 6;
const PROMPT_CHARS = 200;
const REPLY_START_CHARS = 600;
const REPLY_END_CHARS = 900;
const SYSTEM_PROMPT =
  'You name a coding-agent session for a session list, after what the user wants done now. You get its folder, its ' +
  'current name if it has one, the earlier prompts of the user, the last reply of the agent (a long one with its ' +
  'middle left out) and the latest prompt. Name the task of the latest prompt. A short one such as "yes, drop it" ' +
  'answers the reply: find there what the user agreed to, and name that thing with its own words. The earlier ' +
  'prompts are only background. Return the current name unchanged when the latest prompt continues the task it ' +
  'names. Answer with only a title of 3 to 7 words in sentence case, without quotes and without a trailing period.';

type StoredSettings = Pick<DaemonSettings, 'namingModel'>;

type Names = Record<string, { title: string }>;

// A session about to be named. `current` is its name so far; absent for one that was never named.
type Due = { sessionId: string; cwd: string; recent: string[]; reply: string; current: string | undefined };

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

// A fenced block in a prompt is usually pasted output, often from another session, and says little about the task.
function withoutCode(text: string): string {
  return text.replace(/```[\s\S]*?(```|$)/g, '').trim();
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
      if (text === undefined) continue;
      // A reply says what it is about at its start and asks the user at its end.
      scan.lastReply =
        text.text.length > REPLY_START_CHARS + REPLY_END_CHARS
          ? `${text.text.slice(0, REPLY_START_CHARS)}\n[...]\n${text.text.slice(-REPLY_END_CHARS)}`
          : text.text;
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
    const words = withoutCode(withoutForkNotice(text));
    if (words.length > 0) scan.recent = [...scan.recent, words.slice(0, PROMPT_CHARS)].slice(-RECENT_PROMPTS);
  }
}

// The model keeps the current name while it still fits.
export class Naming {
  private settingsPath = join(stateDir(), 'settings.json');
  private namesPath = join(stateDir(), 'names.json');
  private stored: StoredSettings;
  private names: Names;
  private scans = new Map<string, TranscriptScan>();
  private pending = new Map<string, Due>();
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

  awaitingTitle(sessionId: string): boolean {
    return this.pending.has(sessionId) && this.title(sessionId) === undefined;
  }

  // External sessions need not run Claudio's hooks. Watch just the two directory levels containing main transcripts,
  // not every subagent, tool result and working file beneath them.
  watchNewSessions(owned: (sessionId: string) => boolean): () => void {
    const root = join(homedir(), '.claude', 'projects');
    const known = new Set(this.catalog.transcriptPaths().keys());
    const projects = new Map<string, FSWatcher>();
    const changed = (file: string): void => {
      if (!file.endsWith('.jsonl')) return;
      const id = basename(file, '.jsonl');
      if (known.has(id)) return;
      if (owned(id)) {
        known.add(id);
        return;
      }
      // Creation and appends can overlap. A metadata-only transcript has no first prompt yet.
      void getSessionInfo(id).then((session) => {
        if (session === undefined || session.firstPrompt === undefined || known.has(id)) return;
        known.add(id);
        if (session.customTitle !== undefined || owned(id)) return;
        return this.created(id, session.cwd!, session.firstPrompt);
      }).catch((error: unknown) => this.failed(error));
    };
    const syncProjects = (): void => {
      const dirs = new Set(readdirSync(root));
      for (const [dir, watcher] of projects) {
        if (dirs.has(dir)) continue;
        watcher.close();
        projects.delete(dir);
      }
      for (const dir of dirs) {
        if (projects.has(dir)) continue;
        const path = join(root, dir);
        projects.set(dir, watch(path, (_, file) => {
          // Some filesystems report a directory change without a filename.
          if (file === null) readdirSync(path).forEach(changed);
          else changed(file);
        }));
        // The first prompt may already be on disk by the time the directory watch starts.
        readdirSync(path).forEach(changed);
      }
    };
    const rootWatcher = watch(root, syncProjects);
    syncProjects();
    return () => {
      rootWatcher.close();
      for (const watcher of projects.values()) watcher.close();
    };
  }

  // The first prompt of a session claudio just created or started over, which has no transcript yet.
  async created(sessionId: string, cwd: string, text: string): Promise<void> {
    // The scan of a session that starts over is of the transcript it had.
    this.scans.delete(sessionId);
    await this.prompt(sessionId, cwd, emptyScan(), text);
  }

  // A prompt claudio is sending, before Claude writes it to the transcript.
  async prompted(sessionId: string, cwd: string, text: string): Promise<void> {
    await this.prompt(sessionId, cwd, this.scanOf(sessionId), text);
  }

  private async prompt(sessionId: string, cwd: string, scan: TranscriptScan, text: string): Promise<void> {
    const { namingModel } = this.stored;
    if (namingModel === null) return;
    // A slash command, and a prompt with nothing but attachments or code, says nothing new about the task.
    if (text.startsWith('/')) return;
    const words = withoutCode(withoutForkNotice(text));
    if (words.length === 0) return;
    const recent = [...scan.recent, words.slice(0, PROMPT_CHARS)].slice(-RECENT_PROMPTS);
    await this.name(namingModel, { sessionId, cwd, recent, reply: scan.lastReply, current: this.title(sessionId) });
  }

  // Names one session now. Asked for when a session is taken over from a terminal:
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
    const { sessionId } = due;
    this.pending.set(sessionId, due);
    try {
      const title = await this.generate(namingModel, due);
      // A newer prompt may already have requested a different title.
      if (this.pending.get(sessionId) !== due) return;
      this.names[sessionId] = { title };
      writeFileSync(this.namesPath, JSON.stringify(this.names, null, 2));
      this.lastRun = Date.now();
      this.lastError = null;
    } catch (error) {
      this.failed(error);
    } finally {
      if (this.pending.get(sessionId) === due) this.pending.delete(sessionId);
    }
  }

  private async generate(namingModel: string, due: Due): Promise<string> {
    // current is left out of the JSON for a session that was never named.
    const input = {
      folder: basename(due.cwd),
      current: due.current,
      earlierPrompts: due.recent.slice(0, -1),
      reply: due.reply,
      latestPrompt: due.recent.at(-1),
    };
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
    return result.result.trim();
  }
}
