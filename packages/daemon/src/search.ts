import { execSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { createInterface } from 'node:readline';
import { listSessions, query, type SDKResultMessage } from '@anthropic-ai/claude-agent-sdk';
import type { ModelInfo } from '@claudio/protocol';
import type { Catalog } from './catalog.js';
import { stateDir } from './config.js';
import { MessageSearch } from './messageSearch.js';
import type { Naming } from './naming.js';
import { InputQueue } from './sessions.js';
import { isMainMessage, isPrompt, type TranscriptRow } from './transcript.js';

const FIRST_PROMPT_CHARS = 200;
const RECENT_PROMPT_CHARS = 160;
const RECENT_PROMPTS = 3;
// The newest sessions the model is shown: more would not fit the context window of the smaller models.
const MAX_SESSIONS = 400;
const MAX_RESULTS = 15;
const SYSTEM_PROMPT =
  'You find a coding-agent session from a description of it. You get a list of sessions, each with an index i, ' +
  'its name, its folder, the first prompt of the user and the last prompts of the user, and then a description. ' +
  `Answer with JSON only: an array of the i of the sessions that could be the one described, the most likely ` +
  `first, ${MAX_RESULTS} at most. Answer with an empty array when no session fits.`;

// What the search needs from one transcript, kept up to date by reading only what was appended since it was last read.
export type TranscriptIndex = { offset: number; first: string; recent: string[] };

export function emptyIndex(): TranscriptIndex {
  return { offset: 0, first: '', recent: [] };
}

// Reads the prompts appended to a transcript since `index.offset`. Transcripts reach hundreds of megabytes,
// so the file is streamed and only its user rows are parsed.
export async function indexTranscript(path: string, index: TranscriptIndex): Promise<void> {
  const available = statSync(path).size - index.offset;
  if (available === 0) return;
  let consumed = 0;
  const lines = createInterface({ input: createReadStream(path, { start: index.offset, encoding: 'utf8' }), crlfDelay: Infinity });
  for await (const line of lines) {
    const bytes = Buffer.byteLength(line, 'utf8') + 1;
    // A last line without its newline is a row Claude is still writing; it is read again, whole, next time.
    if (consumed + bytes > available) break;
    consumed += bytes;
    if (!line.includes('"type":"user"')) continue;
    const row = JSON.parse(line) as TranscriptRow;
    if (!isMainMessage(row) || !isPrompt(row)) continue;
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
    if (index.first.length === 0) index.first = text.slice(0, FIRST_PROMPT_CHARS);
    index.recent = [...index.recent, text.slice(0, RECENT_PROMPT_CHARS)].slice(-RECENT_PROMPTS);
  }
  index.offset += consumed;
}

// The positions the model answered with, in its order.
export function parseRanking(answer: string, count: number): number[] {
  const ranking = JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) as unknown;
  if (!Array.isArray(ranking)) throw new Error(`the search answer is not a list: ${answer}`);
  for (const position of ranking) {
    if (!Number.isInteger(position) || position < 0 || position >= count) {
      throw new Error(`the search answer names a session that was not in the list: ${answer}`);
    }
  }
  return [...new Set(ranking as number[])];
}

// Finds sessions from a description, with a model the user picked.
export class DeepSearch {
  private settingsPath = join(stateDir(), 'search.json');
  private indexPath = join(stateDir(), 'search-index.json');
  private model: string | null;
  private index: Record<string, TranscriptIndex>;
  private refreshing: Promise<void> | null = null;
  private modelList: Promise<ModelInfo[]> | null = null;
  private claudePath = execSync('which claude').toString().trim();
  // Plain search over message text, which needs no model.
  readonly messages: MessageSearch;

  constructor(
    private catalog: Catalog,
    private naming: Naming,
  ) {
    this.messages = new MessageSearch(catalog);
    // Missing files mean the search was never configured and nothing was indexed yet.
    this.model = existsSync(this.settingsPath) ? (JSON.parse(readFileSync(this.settingsPath, 'utf8')) as { model: string | null }).model : null;
    this.index = existsSync(this.indexPath) ? (JSON.parse(readFileSync(this.indexPath, 'utf8')) as Record<string, TranscriptIndex>) : {};
    // The first pass reads every transcript; started now so the first search does not wait for all of it.
    if (this.model !== null) this.refresh().catch((error: unknown) => console.error('search index failed:', error));
  }

  searchModel(): string | null {
    return this.model;
  }

  async setModel(model: string | null): Promise<void> {
    if (model !== null && !(await this.models()).some((listed) => listed.value === model)) throw new Error(`unknown search model: ${model}`);
    this.model = model;
    writeFileSync(this.settingsPath, JSON.stringify({ model }, null, 2));
  }

  // The models Claude Code offers, as a session shows them. Asked once from a Claude process that is given no prompt.
  models(): Promise<ModelInfo[]> {
    if (this.modelList === null) {
      this.modelList = this.loadModels();
      // A failed load is tried again on the next request instead of being kept.
      this.modelList.catch(() => {
        this.modelList = null;
      });
    }
    return this.modelList;
  }

  private async loadModels(): Promise<ModelInfo[]> {
    const input = new InputQueue();
    const probe = query({
      prompt: input,
      options: { pathToClaudeCodeExecutable: this.claudePath, cwd: stateDir(), persistSession: false },
    });
    try {
      const models = await probe.supportedModels();
      return models.map((model) => ({ value: model.value, displayName: model.displayName, resolvedModel: model.resolvedModel }));
    } finally {
      input.close();
      probe.close();
    }
  }

  // Drops what was read of a session whose transcript starts over: the offset into the old one means nothing in the new.
  forget(sessionId: string): void {
    this.messages.forget(sessionId);
    delete this.index[sessionId];
    writeFileSync(this.indexPath, JSON.stringify(this.index));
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
    for (const session of await listSessions()) {
      let entry = this.index[session.sessionId];
      if (entry === undefined) {
        entry = emptyIndex();
        this.index[session.sessionId] = entry;
      }
      await indexTranscript(this.catalog.transcriptPath(session.sessionId), entry);
    }
    writeFileSync(this.indexPath, JSON.stringify(this.index));
  }

  // The ids of the sessions that fit the description, the most likely first.
  async search(description: string): Promise<string[]> {
    if (this.model === null) throw new Error('Deep search is off. Pick a model for it in Settings.');
    await this.refresh();
    const sessions = (await listSessions()).sort((a, b) => b.lastModified - a.lastModified).slice(0, MAX_SESSIONS);
    const input = sessions.map((session, i) => {
      const entry = this.index[session.sessionId]!;
      return {
        i,
        // The name the naming model gave it, when it has one.
        name: this.naming.title(session.sessionId) ?? session.summary,
        // cwd is absent on transcripts written before Claude Code recorded it
        folder: session.cwd === undefined ? '' : basename(session.cwd),
        first: entry.first,
        last: entry.recent,
      };
    });
    let result: SDKResultMessage | undefined;
    for await (const message of query({
      prompt: `Sessions:\n${JSON.stringify(input)}\n\nDescription: ${description}`,
      options: {
        model: this.model,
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
    if (result === undefined) throw new Error('the search call ended without a result');
    if (result.subtype !== 'success') throw new Error(`the search call failed (${result.subtype}): ${result.errors.join('; ')}`);
    if (result.is_error) throw new Error(`the search call failed: ${result.result}`);
    return parseRanking(result.result, sessions.length).map((position) => sessions[position]!.sessionId);
  }
}
