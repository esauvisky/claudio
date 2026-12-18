import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import {
  getSessionInfo,
  query,
  type CanUseTool,
  type EffortLevel,
  type Options,
  type PermissionMode,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKUserMessage,
  type SlashCommand as SdkSlashCommand,
} from '@anthropic-ai/claude-agent-sdk';
import type { AnswerPayload, Attachment, DaemonMessage, SessionState, SlashCommand } from '@claudio/protocol';
import { SessionChannel } from './channel.js';
import type { Config } from './config.js';
import type { Push } from './push.js';

type PendingRequest = {
  message: DaemonMessage & { type: 'request' };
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
  state: SessionState;
  pending: Map<string, PendingRequest>;
  commands: (DaemonMessage & { type: 'commands' }) | null;
  idleTimer: NodeJS.Timeout | null;
  released: boolean;
  lastReply: string;
};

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

// Files are handed over as paths Claude can read with its own tools; only images travel inside the message.
function promptText(text: string, attachments: Attachment[]): string {
  const fileLines = attachments
    .filter((attachment) => attachment.kind === 'file')
    .map((attachment) => `Attached file "${attachment.name}": ${attachment.path}`);
  return [text, ...fileLines].filter((line) => line.length > 0).join('\n');
}

function imageBlocks(attachments: Attachment[]): Array<Record<string, unknown>> {
  return attachments
    .filter((attachment) => attachment.kind === 'image')
    .map((image) => ({
      type: 'image',
      source: { type: 'base64', media_type: image.mediaType, data: readFileSync(image.path).toString('base64') },
    }));
}

export class Sessions {
  private live = new Map<string, LiveSession>();
  private claudePath = execSync('which claude').toString().trim();

  constructor(
    private config: Config,
    private push: Push,
  ) {
    // Inherited by every Claude process the SDK spawns: makes it report running/idle/requires_action transitions.
    process.env.CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS = '1';
  }

  has(sessionId: string): boolean {
    return this.live.has(sessionId);
  }

  state(sessionId: string): SessionState | undefined {
    return this.live.get(sessionId)?.state;
  }

  states(): Map<string, SessionState> {
    return new Map([...this.live].map(([sessionId, session]) => [sessionId, session.state]));
  }

  create(cwd: string): string {
    const sessionId = randomUUID();
    this.start(sessionId, cwd, { sessionId });
    return sessionId;
  }

  async open(sessionId: string): Promise<void> {
    const info = await getSessionInfo(sessionId);
    if (info === undefined) throw new Error(`session not found: ${sessionId}`);
    if (info.cwd === undefined) throw new Error(`session ${sessionId} has no recorded folder`);
    this.start(sessionId, info.cwd, { resume: sessionId });
  }

  send(sessionId: string, text: string, attachments: Attachment[]): void {
    const session = this.get(sessionId);
    const prompt = promptText(text, attachments);
    const images = imageBlocks(attachments);
    // The API rejects an empty text block, so a prompt that is only images carries none.
    const textBlocks = prompt.length > 0 ? [{ type: 'text', text: prompt }] : [];
    const message = {
      type: 'user',
      message: { role: 'user', content: [...textBlocks, ...images] },
      parent_tool_use_id: null,
      origin: { kind: 'human' },
      uuid: randomUUID(),
    } as SDKUserMessage;
    session.input.push(message);
    // The SDK does not echo prompts back, and every client has to see what another one sent.
    // The echo names the images instead of carrying their bytes to every client.
    const imageNotes = images.map((_image, index) => ({ type: 'text', text: `[image ${index + 1}]` }));
    session.channel.emit('sdk', { ...message, message: { role: 'user', content: [...textBlocks, ...imageNotes] } });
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
    await this.get(sessionId).query.interrupt();
  }

  async setModel(sessionId: string, model: string): Promise<void> {
    await this.get(sessionId).query.setModel(model);
  }

  async setEffort(sessionId: string, effort: string): Promise<void> {
    await this.get(sessionId).query.applyFlagSettings({ effortLevel: effort as EffortLevel });
  }

  async setPermissionMode(sessionId: string, mode: string): Promise<void> {
    await this.get(sessionId).query.setPermissionMode(mode as PermissionMode);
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
    send({ type: 'sessionState', sessionId, state: session.state, owner: 'daemon' });
    if (session.commands !== null) send(session.commands);
    for (const pending of session.pending.values()) send(pending.message);
  }

  unsubscribe(sessionId: string, clientId: string): void {
    // absent once the session was released while the client was still watching it
    this.live.get(sessionId)?.channel.unsubscribe(clientId);
  }

  private get(sessionId: string): LiveSession {
    const session = this.live.get(sessionId);
    if (session === undefined) throw new Error(`session is not owned by the daemon: ${sessionId}`);
    return session;
  }

  private start(sessionId: string, cwd: string, identity: Pick<Options, 'resume' | 'sessionId'>): void {
    if (this.live.has(sessionId)) throw new Error(`session is already owned by the daemon: ${sessionId}`);
    const input = new InputQueue();
    const session: LiveSession = {
      sessionId,
      cwd,
      input,
      channel: new SessionChannel(sessionId),
      state: 'idle',
      pending: new Map(),
      commands: null,
      idleTimer: null,
      released: false,
      lastReply: '',
      // Settings, permission mode, MCP servers, plugins, agents, hooks and env are left out on purpose:
      // the CLI then loads them exactly as it does in a terminal.
      query: query({
        prompt: input,
        options: {
          cwd,
          pathToClaudeCodeExecutable: this.claudePath,
          systemPrompt: { type: 'preset', preset: 'claude_code' },
          allowDangerouslySkipPermissions: true,
          includePartialMessages: true,
          canUseTool: this.canUseTool(sessionId),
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
      const session = this.get(sessionId);
      const requestId = randomUUID();
      const isQuestion = toolName === 'AskUserQuestion';
      const message: PendingRequest['message'] = {
        type: 'request',
        sessionId,
        requestId,
        kind: isQuestion ? 'question' : 'permission',
        payload: isQuestion ? input : { toolName, input, canAlwaysAllow: options.suggestions !== undefined },
      };
      return new Promise<PermissionResult>((resolve) => {
        // suggestions are absent when Claude Code has no "always allow" rule to offer for this call
        session.pending.set(requestId, { message, input, suggestions: options.suggestions ?? [], resolve });
        options.signal.addEventListener('abort', () => {
          if (session.pending.has(requestId)) {
            this.resolve(session, requestId, 'interrupted', { behavior: 'deny', message: 'Interrupted.' });
          }
        });
        session.channel.notify(message);
        const body = isQuestion ? (input.questions as Array<{ question: string }>)[0]!.question : `Permission needed: ${toolName}`;
        this.push.send(sessionId, `Claude needs you in ${basename(session.cwd)}`, body);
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
    this.push.send(session.sessionId, 'Claude session failed', failure);
    this.drop(session);
  }

  private async pump(session: LiveSession): Promise<void> {
    for await (const message of session.query) {
      session.channel.emit('sdk', message);
      await this.handleMessage(session, message);
    }
  }

  private async handleMessage(session: LiveSession, message: SDKMessage): Promise<void> {
    if (message.type === 'system' && message.subtype === 'session_state_changed') {
      this.setState(session, message.state === 'requires_action' ? 'waiting' : message.state);
      return;
    }
    if (message.type === 'system' && message.subtype === 'commands_changed') {
      await this.loadCommands(session);
      return;
    }
    if (message.type === 'assistant' && message.parent_tool_use_id === null) {
      const text = message.message.content.find((block) => block.type === 'text');
      if (text !== undefined) session.lastReply = text.text;
      return;
    }
    if (message.type === 'result' && message.subtype !== 'success') {
      this.push.send(session.sessionId, 'Claude turn failed', message.errors.join('; '));
    }
  }

  private setState(session: LiveSession, state: SessionState): void {
    const finishedTurn = state === 'idle' && session.state !== 'idle';
    session.state = state;
    session.channel.notify({ type: 'sessionState', sessionId: session.sessionId, state, owner: 'daemon' });
    if (state === 'idle') this.scheduleIdleRelease(session);
    else this.clearIdleTimer(session);
    if (finishedTurn) {
      this.push.send(session.sessionId, `Claude finished in ${basename(session.cwd)}`, session.lastReply.trim().split('\n')[0]!);
    }
  }

  private async loadCommands(session: LiveSession): Promise<void> {
    const [commands, models] = await Promise.all([session.query.supportedCommands(), session.query.supportedModels()]);
    session.commands = {
      type: 'commands',
      sessionId: session.sessionId,
      commands: mapCommands(commands),
      models: models.map((model) => ({ value: model.value, displayName: model.displayName })),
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
    session.idleTimer = setTimeout(() => {
      // Someone still has the session on screen, so the process stays; look again after another interval.
      if (session.channel.subscriberCount() > 0) this.scheduleIdleRelease(session);
      else this.release(session.sessionId);
    }, this.config.idleReleaseMinutes * 60_000);
  }
}
