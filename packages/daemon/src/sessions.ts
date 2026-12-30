import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { extname, resolve } from 'node:path';
import {
  createSdkMcpServer,
  getSessionInfo,
  query,
  tool,
  type CanUseTool,
  type EffortLevel,
  type Options,
  type PermissionMode,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type SessionMessage,
  type SlashCommand as SdkSlashCommand,
} from '@anthropic-ai/claude-agent-sdk';
import type { AnswerPayload, Attachment, ClientMessage, DaemonMessage, QueuedPrompt, SessionState, SlashCommand } from '@claudio/protocol';
import { z } from 'zod';
import { SessionChannel } from './channel.js';
import type { Config } from './config.js';
import type { Naming } from './naming.js';
import { ASK_AGAIN } from './takeover.js';
import { CONTINUE, isContinuation } from './transcript.js';
import { type Push, cut, oneLine } from './push.js';

type PendingRequest = {
  message: DaemonMessage & { type: 'request' };
  summary: string;
  input: Record<string, unknown>;
  suggestions: PermissionUpdate[];
  resolve: (result: PermissionResult) => void;
};

type LiveSession = {
  sessionId: string;
  cwd: string;
  query: Query;
  input: InputQueue;
  channel: SessionChannel;
  // The turn's own state; clients get shownState, which adds the background tasks.
  state: 'running' | 'waiting' | 'idle';
  hasBackgroundTasks: boolean;
  pending: Map<string, PendingRequest>;
  commands: (DaemonMessage & { type: 'commands' }) | null;
  settings: DaemonMessage & { type: 'settings' };
  idleTimer: NodeJS.Timeout | null;
  released: boolean;
  lastReply: string;
  queue: QueuedPrompt[];
  // An interrupted turn leaves the queue alone: the user stopped Claude, so the next prompt is theirs to send.
  interrupted: boolean;
  // Set by a prompt sent into a turn, cleared by one that starts a turn.
  midTurnPrompt: QueuedPrompt | null;
  // A resumed process absorbs the end of a task the previous one left running as a turn with no model call.
  // It is no answer, so it notifies no one.
  lastTurnEmpty: boolean;
  // The model and effort the user picked; null keeps the one Claude Code loads from its settings.
  chosen: { model: string | null; effort: string | null };
  // A session claudio created has no transcript until its first prompt is sent.
  created: boolean;
};

// What a restart has to carry over for a session the daemon holds, since only the old Claude process knew it.
export type SessionSnapshot = {
  sessionId: string;
  cut: boolean;
  model: string | null;
  effort: string | null;
  permissionMode: string | null;
  queue: QueuedPrompt[];
  interrupted: boolean;
  // Only a session whose last prompt went into a running turn has an undo candidate.
  steered?: QueuedPrompt;
};

// A content block of a prompt, as the API takes it.
export type Block = Exclude<SDKUserMessage['message']['content'], string>[number];

const CUT_SHORT = 'claudio restarted while this turn was running, which cut it short. Continue where you left off.';

const SHOW_IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

const BTW_READ_ONLY_TOOLS = new Set([
  'Read',
  'Grep',
  'Glob',
  'LS',
  'WebFetch',
  'WebSearch',
  'ToolSearch',
  'ListMcpResourcesTool',
  'ReadMcpResourceTool',
  'mcp__claudio__show_image',
]);

const BTW_TOOL_DENIED =
  'This is an ephemeral read-only /btw side question. Only read-only tools (Read, Grep, Glob, WebFetch, WebSearch) are permitted; answer without editing files or running commands.';

export function isBtwReadOnlyTool(toolName: string): boolean {
  return BTW_READ_ONLY_TOOLS.has(toolName);
}

export function btwPrompt(text: string): string {
  const preamble =
    'This is an ephemeral /btw side question on top of the current session. The main session continues untouched and this exchange will not be saved to the conversation. Answer directly and concisely. Only read-only tools (Read, Grep, Glob, WebFetch, WebSearch) are permitted; do not edit files, run commands, or modify state.';
  return text.length === 0 ? preamble : `${preamble}\n\n${text}`;
}

export type BtwHandlers = {
  onEvent: (message: unknown) => void;
  onDone: () => void;
  onError: (message: string) => void;
};

function createImageServer(cwd: string) {
  return createSdkMcpServer({
    name: 'claudio',
    version: '1.0.0',
    tools: [
      tool(
        'show_image',
        'Shows an image file (png, jpg, gif or webp) to the user inline in the claudio web and phone app: screenshots, ' +
          'charts, generated images. Use it whenever the user should see an image rather than read a description of it.',
        {
          path: z.string().describe('Path of the image file, absolute or relative to the session folder'),
          caption: z.string().optional().describe('Short caption shown under the image'),
        },
        async ({ path }) => {
          const extension = extname(path).slice(1).toLowerCase();
          const mimeType = SHOW_IMAGE_TYPES[extension];
          if (mimeType === undefined) throw new Error(`not a png, jpg, gif or webp image: ${path}`);
          const data = readFileSync(resolve(cwd, path)).toString('base64');
          return {
            content: [
              { type: 'image', data, mimeType },
              { type: 'text', text: `Shown to the user: ${path}` },
            ],
          };
        },
        { alwaysLoad: true },
      ),
    ],
  });
}

export class InputQueue implements AsyncIterableIterator<SDKUserMessage> {
  private queue: SDKUserMessage[] = [];
  private waiter: ((result: IteratorResult<SDKUserMessage>) => void) | null = null;
  private closed = false;

  push(message: SDKUserMessage): void {
    if (this.closed) throw new Error('input queue is closed');
    if (this.waiter === null) {
      this.queue.push(message);
      return;
    }
    const waiter = this.waiter;
    this.waiter = null;
    waiter({ value: message, done: false });
  }

  close(): void {
    this.closed = true;
    if (this.waiter !== null) this.waiter({ value: undefined, done: true });
  }

  [Symbol.asyncIterator](): this {
    return this;
  }

  next(): Promise<IteratorResult<SDKUserMessage>> {
    const queued = this.queue.shift();
    if (queued !== undefined) return Promise.resolve({ value: queued, done: false });
    if (this.closed) return Promise.resolve({ value: undefined, done: true });
    return new Promise((resolve) => {
      this.waiter = resolve;
    });
  }
}

function mapCommands(commands: SdkSlashCommand[]): SlashCommand[] {
  return commands.map((command) => ({
    name: command.name,
    description: command.description,
    argumentHint: command.argumentHint,
    aliases: command.aliases,
  }));
}

// Each attachment follows the user's text under the token the composer wrote for it, so the text can point at it.
// Files are handed over as paths Claude can read with its own tools; only images travel inside the message.
function attachmentBlocks(attachments: Attachment[]): Block[] {
  return attachments.flatMap((attachment): Block[] => {
    if (attachment.kind === 'file') return [{ type: 'text', text: `[File #${attachment.number}: ${attachment.name}] ${attachment.path}` }];
    return [
      { type: 'text', text: `[Image #${attachment.number}]` },
      { type: 'image', source: { type: 'base64', media_type: attachment.mediaType as 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp', data: readFileSync(attachment.path).toString('base64') } },
    ];
  });
}

// A prompt as Claude gets it, and as the clients see it echoed.
function promptBlocks(text: string, attachments: Attachment[]): { content: Block[]; echo: Block[] } {
  // The API rejects an empty text block, so a prompt that is only attachments carries none.
  const textBlocks: Block[] = text.length > 0 ? [{ type: 'text', text }] : [];
  // The echo points at the uploaded images instead of carrying their bytes to every client.
  const echoed = attachments.flatMap((attachment): Block[] => {
    if (attachment.kind === 'file') return [{ type: 'text', text: `[File #${attachment.number}: ${attachment.name}] ${attachment.path}` }];
    return [
      { type: 'text', text: `[Image #${attachment.number}]` },
      { type: 'image', source: { type: 'url', url: `/api/uploads?path=${encodeURIComponent(attachment.path)}` } },
    ];
  });
  return { content: [...textBlocks, ...attachmentBlocks(attachments)], echo: [...textBlocks, ...echoed] };
}

// The labels attachmentBlocks writes: the text blocks of a prompt that are not the user's words.
const ATTACHMENT_LABEL = /^(?:\[Image #\d+\]$|\[File #\d+: .+\] \/)/;

// User rows Claude Code writes itself: the mark of a stopped turn, and what commands and `!` shell lines print.
const NOT_ASKED = /^(?:\[Request interrupted by user|<local-command-|<bash-)/;

// Whether a row of the history is something the owner asked for, as opposed to a tool's result, a notification,
// or one of claudio's own notes to Claude.
function isAsked(message: SessionMessage): boolean {
  if (message.type !== 'user' || message.parent_tool_use_id !== null || isContinuation(message)) return false;
  // The SDK's type leaves these fields out. Only some rows carry an origin.
  const { isCompactSummary, origin } = message as SessionMessage & { isCompactSummary?: boolean; origin?: { kind: string } };
  if (isCompactSummary === true || (origin !== undefined && origin.kind !== 'human')) return false;
  const { content } = message.message as { content: string | Block[] };
  if (typeof content !== 'string' && content.some((block) => block.type === 'tool_result')) return false;
  const first = typeof content === 'string' ? content : content.find((block) => block.type === 'text')?.text;
  // undefined: a row with no text at all.
  return first !== undefined && !NOT_ASKED.test(first) && first !== CUT_SHORT && first !== ASK_AGAIN;
}

export function undoIndex(messages: SessionMessage[], messageId: string): number {
  const index = messages.findLastIndex(isAsked);
  if (index < 0 || messages[index]!.uuid !== messageId) {
    throw new Error('The interruption is not the latest saved message. If Claude has not read it yet, wait for the next step.');
  }
  if (!messages.slice(0, index).some(isAsked)) throw new Error('There is no earlier task to continue.');
  return index;
}

// What /retry sends and where: the last prompt of a history as it was, or with `newText` as its text and the same
// attachments. Undefined when the history has no prompt.
export function retryOf(messages: SessionMessage[], newText: string): { index: number; text: string; content: Block[] } | undefined {
  const index = messages.findLastIndex(isAsked);
  if (index === -1) return undefined;
  const original = (messages[index]!.message as { content: string | Block[] }).content;
  let content: Block[] = typeof original === 'string' ? [{ type: 'text', text: original }] : original;
  // A slash command is stored in tags, and only runs again when it is sent the way it was typed.
  const first = content[0]!;
  if (first.type === 'text' && /^<command-(name|message)>/.test(first.text)) {
    const name = /<command-name>(.*?)<\/command-name>/.exec(first.text)![1]!;
    const args = /<command-args>([\s\S]*?)<\/command-args>/.exec(first.text);
    // Not every command row has the args tag.
    content = [{ type: 'text', text: args === null ? name : `${name} ${args[1]}`.trim() }];
  }
  // The last such block: an editor puts its own context blocks before the user's words. -1 for only attachments.
  const own = content.findLastIndex((block) => block.type === 'text' && !ATTACHMENT_LABEL.test(block.text));
  if (newText.length === 0) return { index, text: own === -1 ? '' : (content[own] as { text: string }).text, content };
  const block: Block = { type: 'text', text: newText };
  return { index, text: newText, content: own === -1 ? [block, ...content] : content.with(own, block) };
}

// A notification line for a question: its chip and the first sentence of the first question.
function questionLine(questions: Array<{ header: string; question: string }>): string {
  const more = questions.length > 1 ? ` (+${questions.length - 1} more)` : '';
  return `Question (${questions[0]!.header}): ${oneLine(questions[0]!.question)}${more}`;
}

// A notification line for a permission request: the tool and, for the tools that have one, what it acts on.
function permissionLine(toolName: string, input: Record<string, unknown>): string {
  switch (toolName) {
    case 'Bash':
      return `Allow Bash? ${cut((input.command as string).replace(/\s+/g, ' ').trim())}`;
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'Read':
      return `Allow ${toolName}? ${input.file_path as string}`;
    case 'NotebookEdit':
      return `Allow ${toolName}? ${input.notebook_path as string}`;
    case 'WebFetch':
      return `Allow WebFetch? ${input.url as string}`;
    default:
      return `Allow ${toolName}?`;
  }
}

function shownState(session: LiveSession): SessionState {
  return session.state === 'idle' && session.hasBackgroundTasks ? 'background' : session.state;
}

export class Sessions {
  private live = new Map<string, LiveSession>();
  private claudePath = execSync('which claude').toString().trim();

  constructor(
    private config: Config,
    private push: Push,
    private naming: Naming,
  ) {
    // Inherited by every Claude process the SDK spawns: makes it report running/idle/requires_action transitions.
    process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS = '1';
  }

  has(sessionId: string): boolean {
    return this.live.has(sessionId);
  }

  state(sessionId: string): SessionState | undefined {
    const session = this.live.get(sessionId);
    return session === undefined ? undefined : shownState(session);
  }

  // The id of the last prompt sent into the turn in progress, which reaches the transcript only once Claude reads it.
  // Null when no prompt was.
  midTurnPrompt(sessionId: string): string | null {
    const session = this.live.get(sessionId);
    // A session the daemon does not hold has no turn of its own.
    if (session === undefined || session.state === 'idle') return null;
    return session.midTurnPrompt === null ? null : session.midTurnPrompt.id;
  }

  waitingFor(sessionId: string): string | undefined {
    // absent for a session the daemon does not hold, and for one that has nothing pending
    return this.live.get(sessionId)?.pending.values().next().value?.summary;
  }

  request(sessionId: string): PendingRequest['message'] | undefined {
    // absent for a session the daemon does not hold, and for one that has nothing pending
    return this.live.get(sessionId)?.pending.values().next().value?.message;
  }

  states(): Map<string, SessionState> {
    return new Map([...this.live].map(([sessionId, session]) => [sessionId, shownState(session)]));
  }

  async create(message: Extract<ClientMessage, { type: 'create' }>): Promise<string> {
    const sessionId = randomUUID();
    this.start(sessionId, message.cwd === null ? homedir() : message.cwd, { sessionId }, message.permissionMode);
    const { text, attachments, model, effort } = message;
    const session = this.preparePrompt(sessionId, text);
    if (model !== null) await this.setModel(sessionId, model);
    if (effort !== null) await this.setEffort(sessionId, effort);
    const { content, echo } = promptBlocks(text, attachments);
    this.deliver(session, content, echo, { text, attachments });
    return sessionId;
  }

  async open(sessionId: string): Promise<void> {
    const info = await getSessionInfo(sessionId);
    if (info === undefined) throw new Error(`session not found: ${sessionId}`);
    if (info.cwd === undefined) throw new Error(`session ${sessionId} has no recorded folder`);
    this.start(sessionId, info.cwd, { resume: sessionId }, null);
  }

  // Opens a stored session with everything after one row of its transcript left out. Those rows stay in the file, on a
  // branch nothing follows once the next prompt is written.
  openAt(sessionId: string, cwd: string, rowId: string): void {
    this.start(sessionId, cwd, { resume: sessionId, resumeSessionAt: rowId }, null);
  }

  // Starts a session from nothing under the id it already has. Claude Code refuses while its transcript exists.
  startOver(sessionId: string, cwd: string): void {
    this.start(sessionId, cwd, { sessionId }, null);
  }

  snapshot(): SessionSnapshot[] {
    return [...this.live.keys()].map((sessionId) => this.snapshotOf(sessionId));
  }

  snapshotOf(sessionId: string): SessionSnapshot {
    const session = this.get(sessionId);
    return {
      sessionId,
      cut: session.state === 'running' || session.state === 'waiting',
      model: session.chosen.model,
      effort: session.chosen.effort,
      permissionMode: session.settings.permissionMode,
      queue: session.queue,
      interrupted: session.interrupted,
      ...(session.midTurnPrompt !== null && { steered: session.midTurnPrompt }),
    };
  }

  async restore(snapshot: SessionSnapshot): Promise<void> {
    await this.open(snapshot.sessionId);
    await this.adopt(snapshot);
    if (snapshot.steered !== undefined) this.get(snapshot.sessionId).midTurnPrompt = snapshot.steered;
    if (snapshot.cut) this.deliver(this.get(snapshot.sessionId), [{ type: 'text', text: CUT_SHORT }], [{ type: 'text', text: CUT_SHORT }]);
  }

  // Gives a session that was just opened the settings and queue of a snapshot.
  async adopt(snapshot: SessionSnapshot): Promise<void> {
    // null: the user never picked one, or the process had not reported its mode yet.
    if (snapshot.model !== null) await this.setModel(snapshot.sessionId, snapshot.model);
    if (snapshot.effort !== null) await this.setEffort(snapshot.sessionId, snapshot.effort);
    if (snapshot.permissionMode !== null) await this.setPermissionMode(snapshot.sessionId, snapshot.permissionMode);
    const session = this.get(snapshot.sessionId);
    session.queue = snapshot.queue;
    session.interrupted = snapshot.interrupted;
    this.notifyQueue(session);
  }

  send(sessionId: string, text: string, attachments: Attachment[]): void {
    const { content, echo } = promptBlocks(text, attachments);
    this.deliver(this.preparePrompt(sessionId, text), content, echo, { text, attachments });
  }

  // Sends a prompt whose content is already built: an edited one, which keeps the images of the original.
  sendContent(sessionId: string, text: string, content: Block[]): void {
    this.deliver(this.preparePrompt(sessionId, text), content, content, { text, attachments: [] });
  }

  continueTask(sessionId: string): void {
    const session = this.get(sessionId);
    if (session.state !== 'idle') throw new Error('This session is already working.');
    session.interrupted = false;
    session.midTurnPrompt = null;
    session.input.push({
      type: 'user', uuid: randomUUID(), parent_tool_use_id: null, isSynthetic: true,
      message: { role: 'user', content: CONTINUE },
    });
    session.channel.notify(this.recovery(session));
  }

  private recovery(session: LiveSession): DaemonMessage {
    return {
      type: 'recovery', sessionId: session.sessionId, stopped: session.interrupted,
      undoId: session.midTurnPrompt === null ? null : session.midTurnPrompt.id,
    };
  }

  private preparePrompt(sessionId: string, text: string): LiveSession {
    const session = this.get(sessionId);
    // Naming can run in parallel with the initial model and effort changes.
    if (session.created) void this.naming.created(sessionId, session.cwd, text);
    else void this.naming.prompted(sessionId, session.cwd, text);
    session.created = false;
    return session;
  }

  private deliver(session: LiveSession, content: Block[], echo: Block[], draft?: Omit<QueuedPrompt, 'id'>): void {
    session.interrupted = false;
    const uuid = randomUUID();
    // Restart notices have no draft to restore.
    session.midTurnPrompt = session.state !== 'idle' && draft !== undefined ? { id: uuid, ...draft } : null;
    session.channel.notify(this.recovery(session));
    const message = {
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      origin: { kind: 'human' },
      uuid,
    } as SDKUserMessage;
    session.input.push(message);
    // The SDK does not echo prompts back, and every client has to see what another one sent.
    session.channel.emit('sdk', {
      ...message,
      // Match the SDK's history marker for prompts delivered inside a running turn.
      isQueuedCommand: session.midTurnPrompt !== null,
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: echo },
    });
  }

  enqueue(sessionId: string, text: string, attachments: Attachment[]): void {
    const session = this.get(sessionId);
    if (session.state === 'idle') {
      this.send(sessionId, text, attachments);
      return;
    }
    session.queue.push({ id: randomUUID(), text, attachments });
    this.notifyQueue(session);
  }

  dequeue(sessionId: string, queueId: string): void {
    const session = this.get(sessionId);
    const index = session.queue.findIndex((prompt) => prompt.id === queueId);
    if (index === -1) throw new Error(`no queued prompt ${queueId}`);
    session.queue.splice(index, 1);
    this.notifyQueue(session);
  }

  answer(sessionId: string, requestId: string, result: AnswerPayload): void {
    const session = this.get(sessionId);
    const pending = session.pending.get(requestId);
    if (pending === undefined) throw new Error(`no pending request ${requestId}`);
    if (pending.message.kind !== result.kind) {
      throw new Error(`request ${requestId} is a ${pending.message.kind}, got a ${result.kind} answer`);
    }
    if (result.kind === 'question') {
      this.resolve(session, requestId, 'answered', {
        behavior: 'allow',
        updatedInput: { ...pending.input, answers: result.answers },
      });
      return;
    }
    if (result.behavior === 'deny') {
      this.resolve(session, requestId, 'denied', { behavior: 'deny', message: 'Denied by the user.' });
      return;
    }
    this.resolve(session, requestId, 'allowed', {
      behavior: 'allow',
      updatedPermissions: result.alwaysAllow ? pending.suggestions : [],
    });
  }

  async interrupt(sessionId: string): Promise<void> {
    const session = this.get(sessionId);
    session.interrupted = true;
    await session.query.interrupt();
    session.channel.notify(this.recovery(session));
  }

  async stopTask(sessionId: string, taskId: string): Promise<void> {
    await this.get(sessionId).query.stopTask(taskId);
  }

  async backgroundTask(sessionId: string, toolUseId: string): Promise<void> {
    const moved = await this.get(sessionId).query.backgroundTasks(toolUseId);
    if (!moved) throw new Error('Claude is no longer waiting on this task: it has ended or is already in the background.');
  }

  async setModel(sessionId: string, model: string): Promise<void> {
    const session = this.get(sessionId);
    // Not query.setModel: Claude Code confirms a model outside its aliases with a 1-token request, and the
    // configured gateway refuses that request as an empty response, so every listed gateway model failed to apply.
    // The model only ever comes from supportedModels(), so there is nothing left to confirm.
    await session.query.applyFlagSettings({ model });
    session.chosen.model = model;
    this.setSettings(session, { model, modelPending: true });
  }

  async setEffort(sessionId: string, effort: string): Promise<void> {
    const session = this.get(sessionId);
    await session.query.applyFlagSettings({ effortLevel: effort as EffortLevel });
    session.chosen.effort = effort;
    this.setSettings(session, { effort });
  }

  async setPermissionMode(sessionId: string, mode: string): Promise<void> {
    const session = this.get(sessionId);
    await session.query.setPermissionMode(mode as PermissionMode);
    this.setSettings(session, { permissionMode: mode });
  }

  release(sessionId: string): void {
    const session = this.get(sessionId);
    session.released = true;
    session.input.close();
    session.query.close();
    this.drop(session);
  }

  subscribe(sessionId: string, clientId: string, send: (message: DaemonMessage) => void): void {
    const session = this.get(sessionId);
    if (!session.channel.subscribe(clientId, send)) return;
    send({ type: 'sessionState', sessionId, state: shownState(session), owner: 'daemon' });
    if (session.commands !== null) send(session.commands);
    send(session.settings);
    send(this.recovery(session));
    send({ type: 'queued', sessionId, prompts: session.queue });
    for (const pending of session.pending.values()) send(pending.message);
  }

  unsubscribe(sessionId: string, clientId: string): void {
    // absent once the session was released while the client was still watching it
    this.live.get(sessionId)?.channel.unsubscribe(clientId);
  }

  // Runs an ephemeral, read-only forked query against the session's conversation without touching its transcript.
  // Returns a cancel function that closes the background process.
  async btw(sessionId: string, text: string, attachments: Attachment[], handlers: BtwHandlers): Promise<() => void> {
    const live = this.live.get(sessionId);
    let cwd: string;
    let model: string | null = null;
    let effort: string | null = null;
    if (live !== undefined) {
      cwd = live.cwd;
      model = live.chosen.model ?? live.settings.model;
      effort = live.chosen.effort;
    } else {
      const info = await getSessionInfo(sessionId);
      if (info === undefined) throw new Error(`session not found: ${sessionId}`);
      if (info.cwd === undefined) throw new Error(`session ${sessionId} has no recorded folder`);
      cwd = info.cwd;
    }

    const input = new InputQueue();
    const { content } = promptBlocks(btwPrompt(text), attachments);
    const btwQuery = query({
      prompt: input,
      options: {
        cwd,
        pathToClaudeCodeExecutable: this.claudePath,
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        includePartialMessages: true,
        resume: sessionId,
        forkSession: true,
        persistSession: false,
        permissionMode: 'default',
        canUseTool: (toolName, toolInput) =>
          Promise.resolve(
            isBtwReadOnlyTool(toolName)
              ? { behavior: 'allow', updatedInput: toolInput }
              : { behavior: 'deny', message: BTW_TOOL_DENIED },
          ),
        // Enforces read-only tools even when settings.json pre-approves a mutating tool, while leaving the tool
        // schema intact so the forked request hits the session's prompt cache.
        hooks: {
          PreToolUse: [
            {
              hooks: [
                async (hookInput) => {
                  if (hookInput.hook_event_name !== 'PreToolUse') return {};
                  if (isBtwReadOnlyTool(hookInput.tool_name)) {
                    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } };
                  }
                  return {
                    hookSpecificOutput: {
                      hookEventName: 'PreToolUse',
                      permissionDecision: 'deny',
                      permissionDecisionReason: BTW_TOOL_DENIED,
                    },
                  };
                },
              ],
            },
          ],
        },
        mcpServers: { claudio: createImageServer(cwd) },
        env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'claudio', CLAUDIO_EPHEMERAL: '1' },
        ...(model !== null && { model }),
        ...(effort !== null && { effort: effort as EffortLevel }),
      },
    });

    input.push({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
      origin: { kind: 'human' },
      uuid: randomUUID(),
    } as SDKUserMessage);

    let cancelled = false;
    const cancel = (): void => {
      if (cancelled) return;
      cancelled = true;
      input.close();
      btwQuery.close();
    };

    void (async () => {
      try {
        let finished = false;
        for await (const message of btwQuery) {
          if (cancelled) return;
          if (message.type === 'result') {
            if (message.subtype !== 'success') throw new Error(message.errors.join('; '));
            if (message.is_error) throw new Error(message.result);
            finished = true;
            break;
          }
          if (message.type === 'stream_event' || message.type === 'assistant' || message.type === 'user') {
            const stamped =
              message.type === 'user' || message.type === 'assistant'
                ? { timestamp: new Date().toISOString(), ...message }
                : message;
            handlers.onEvent(stamped);
          }
        }
        if (cancelled) return;
        if (!finished) throw new Error('The /btw query ended without a result.');
        handlers.onDone();
      } catch (error) {
        if (cancelled) return;
        handlers.onError(error instanceof Error ? error.message : String(error));
      } finally {
        input.close();
        btwQuery.close();
      }
    })();

    return cancel;
  }

  private get(sessionId: string): LiveSession {
    const session = this.live.get(sessionId);
    if (session === undefined) throw new Error(`session is not owned by the daemon: ${sessionId}`);
    return session;
  }

  private start(
    sessionId: string,
    cwd: string,
    identity: Pick<Options, 'resume' | 'resumeSessionAt' | 'sessionId'>,
    permissionMode: string | null,
  ): void {
    if (this.live.has(sessionId)) throw new Error(`session is already owned by the daemon: ${sessionId}`);
    const input = new InputQueue();
    const imageServer = createImageServer(cwd);
    const session: LiveSession = {
      sessionId,
      cwd,
      input,
      channel: new SessionChannel(sessionId),
      state: 'idle',
      hasBackgroundTasks: false,
      pending: new Map(),
      commands: null,
      settings: { type: 'settings', sessionId, model: null, effort: null, permissionMode: null, modelPending: false },
      idleTimer: null,
      released: false,
      lastReply: '',
      queue: [],
      interrupted: false,
      midTurnPrompt: null,
      lastTurnEmpty: false,
      chosen: { model: null, effort: null },
      created: identity.sessionId !== undefined,
      // Permission mode, plugins, agents, hooks and all settings but one are left out on purpose: the CLI then loads
      // them exactly as it does in a terminal. The user's own MCP servers still load; claudio adds one of its own.
      // The env is the daemon's own plus the session's id, which `claudio restart` run in the session reads.
      query: query({
        prompt: input,
        options: {
          cwd,
          pathToClaudeCodeExecutable: this.claudePath,
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          allowDangerouslySkipPermissions: true,
          includePartialMessages: true,
          agentProgressSummaries: true,
          // Stopping a turn leaves its background agents and workflows running: each has its own Stop.
          perTaskStopAffordance: true,
          promptSuggestions: true,
          // The user's settings can turn suggestions off for the terminal, and there the variable wins over the setting.
          settings: { env: { CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'true' } },
          settingsDelivery: 'initialize',
          canUseTool: this.canUseTool(sessionId),
          mcpServers: { claudio: imageServer },
          env: { ...process.env, CLAUDIO_SESSION_ID: sessionId, CLAUDE_CODE_ENTRYPOINT: 'claudio' },
          // null: the CLI loads the mode from the user's settings, as in a terminal.
          ...(permissionMode !== null && { permissionMode: permissionMode as PermissionMode }),
          ...identity,
        },
      }),
    };
    this.live.set(sessionId, session);
    this.scheduleIdleRelease(session);
    void this.consume(session);
  }

  private canUseTool(sessionId: string): CanUseTool {
    return (toolName, input, options) => {
      // claudio's own tool only reads a file to show it, so it needs no permission card.
      if (toolName === 'mcp__claudio__show_image') return Promise.resolve({ behavior: 'allow', updatedInput: input });
      const session = this.get(sessionId);
      const requestId = randomUUID();
      const isQuestion = toolName === 'AskUserQuestion';
      const message: PendingRequest['message'] = {
        type: 'request',
        sessionId,
        requestId,
        toolUseId: options.toolUseID,
        kind: isQuestion ? 'question' : 'permission',
        payload: isQuestion ? input : { toolName, input, canAlwaysAllow: options.suggestions !== undefined },
      };
      const summary = isQuestion ? questionLine(input.questions as Array<{ header: string; question: string }>) : permissionLine(toolName, input);
      return new Promise<PermissionResult>((resolve) => {
        // suggestions are absent when Claude Code has no "always allow" rule to offer for this call
        session.pending.set(requestId, { message, summary, input, suggestions: options.suggestions ?? [], resolve });
        options.signal.addEventListener('abort', () => {
          if (session.pending.has(requestId)) {
            this.resolve(session, requestId, 'interrupted', { behavior: 'deny', message: 'Interrupted.' });
          }
        });
        session.channel.notify(message);
        this.push.send(sessionId, session.cwd, summary);
      });
    };
  }

  private resolve(session: LiveSession, requestId: string, status: string, result: PermissionResult): void {
    const pending = session.pending.get(requestId)!;
    session.pending.delete(requestId);
    pending.resolve(result);
    session.channel.notify({ type: 'requestResolved', sessionId: session.sessionId, requestId, status });
  }

  private async consume(session: LiveSession): Promise<void> {
    let failure = 'Claude process ended unexpectedly';
    try {
      await Promise.all([this.loadCommands(session), this.pump(session)]);
    } catch (error) {
      failure = `Claude process failed: ${String(error)}`;
    }
    if (session.released) return;
    console.error(`${session.sessionId}: ${failure}`);
    session.channel.notify({ type: 'error', message: failure });
    this.push.send(session.sessionId, session.cwd, `Session failed: ${oneLine(failure)}`);
    this.drop(session);
  }

  private async pump(session: LiveSession): Promise<void> {
    for await (const message of session.query) {
      // Live SDK user/assistant messages carry no timestamp, unlike stored transcript rows; stamp them for live and buffered clients.
      const stamped =
        message.type === 'user' || message.type === 'assistant'
          ? { timestamp: new Date().toISOString(), ...message }
          : message;
      session.channel.emit('sdk', stamped);
      await this.handleMessage(session, message);
    }
  }

  private async handleMessage(session: LiveSession, message: SDKMessage): Promise<void> {
    if (message.type === 'system' && message.subtype === 'session_state_changed') {
      this.setState(session, message.state === 'requires_action' ? 'waiting' : message.state);
      return;
    }
    if (message.type === 'system' && message.subtype === 'background_tasks_changed') {
      const before = shownState(session);
      // Ambient tasks, such as live-update watchers, are not work.
      session.hasBackgroundTasks = message.tasks.some((task) => task.ambient !== true);
      if (shownState(session) === before) return;
      this.notifyState(session);
      this.scheduleIdleRelease(session);
      return;
    }
    if (message.type === 'system' && message.subtype === 'init') {
      const changed = message.model !== session.settings.model;
      this.setSettings(session, {
        model: message.model,
        permissionMode: message.permissionMode,
        ...(changed && { modelPending: true }),
      });
      return;
    }
    // A status message names the permission mode only when the mode changed.
    if (message.type === 'system' && message.subtype === 'status' && message.permissionMode !== undefined) {
      this.setSettings(session, { permissionMode: message.permissionMode });
      return;
    }
    if (message.type === 'system' && message.subtype === 'commands_changed') {
      await this.loadCommands(session);
      return;
    }
    if (message.type === 'assistant' && message.parent_tool_use_id === null) {
      if (session.settings.modelPending && message.message.model !== '<synthetic>') {
        this.setSettings(session, { modelPending: false });
      }
      const text = message.message.content.find((block) => block.type === 'text');
      if (text !== undefined) session.lastReply = text.text;
      return;
    }
    if (message.type === 'result') session.lastTurnEmpty = message.num_turns === 0;
    if (message.type === 'result' && message.subtype !== 'success') {
      this.push.send(session.sessionId, session.cwd, `Turn failed: ${oneLine(message.errors.join('; '))}`);
    }
    // Claude Code calls the session running until its background agents end, and a stopped turn leaves them running.
    if (message.type === 'result' && session.interrupted) this.setState(session, 'idle');
  }

  private notifyState(session: LiveSession): void {
    session.channel.notify({ type: 'sessionState', sessionId: session.sessionId, state: shownState(session), owner: 'daemon' });
  }

  private setState(session: LiveSession, state: LiveSession['state']): void {
    const finishedTurn = state === 'idle' && session.state !== 'idle';
    session.state = state;
    this.notifyState(session);
    if (state === 'idle') this.scheduleIdleRelease(session);
    else this.clearIdleTimer(session);
    if (!finishedTurn) return;
    if (!session.lastTurnEmpty) this.push.send(session.sessionId, session.cwd, `Done: ${oneLine(session.lastReply)}`);
    if (session.interrupted) return;
    const next = session.queue.shift();
    if (next === undefined) return;
    this.notifyQueue(session);
    this.send(session.sessionId, next.text, next.attachments);
  }

  private notifyQueue(session: LiveSession): void {
    session.channel.notify({ type: 'queued', sessionId: session.sessionId, prompts: session.queue });
  }

  private setSettings(
    session: LiveSession,
    change: Partial<Pick<LiveSession['settings'], 'model' | 'effort' | 'permissionMode' | 'modelPending'>>,
  ): void {
    session.settings = { ...session.settings, ...change };
    session.channel.notify(session.settings);
  }

  private async loadCommands(session: LiveSession): Promise<void> {
    const [commands, models] = await Promise.all([session.query.supportedCommands(), session.query.supportedModels()]);
    session.commands = {
      type: 'commands',
      sessionId: session.sessionId,
      commands: mapCommands(commands),
      models: models.map((model) => ({ value: model.value, displayName: model.displayName, resolvedModel: model.resolvedModel })),
    };
    session.channel.notify(session.commands);
  }

  private drop(session: LiveSession): void {
    this.clearIdleTimer(session);
    this.live.delete(session.sessionId);
    session.channel.notify({ type: 'sessionState', sessionId: session.sessionId, state: 'stored', owner: 'none' });
    session.channel.clearSubscribers();
  }

  private clearIdleTimer(session: LiveSession): void {
    if (session.idleTimer !== null) clearTimeout(session.idleTimer);
    session.idleTimer = null;
  }

  private scheduleIdleRelease(session: LiveSession): void {
    this.clearIdleTimer(session);
    // Releasing ends the process and its tasks with it. The time counts from when the last one ends.
    if (session.hasBackgroundTasks) return;
    session.idleTimer = setTimeout(() => {
      // Someone still has the session on screen, so the process stays; look again after another interval.
      if (session.channel.subscriberCount() > 0) this.scheduleIdleRelease(session);
      else this.release(session.sessionId);
    }, this.config.idleReleaseMinutes * 60_000);
  }
}
