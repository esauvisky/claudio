import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { forkSession, getSessionInfo, type SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import type { WebSocket } from 'ws';
import type { Attachment, ClientMessage, DaemonMessage } from '@claudio/protocol';
import { type Catalog, untilExited } from './catalog.js';
import { type Clones, forkPrompt, forkTitle } from './clones.js';
import type { ListPrefsStore } from './listPrefs.js';
import type { Naming } from './naming.js';
import type { Push } from './push.js';
import type { DeepSearch } from './search.js';
import type { Seen } from './seen.js';
import { type Block, retryOf, type Sessions, undoIndex } from './sessions.js';
import type { Takeover } from './takeover.js';
import { openTerminalWindow, type TerminalMonitor } from './terminal.js';
import { agentTranscriptPath } from './agents.js';
import { SessionChannel } from './channel.js';
import { rewriteReply, rowBefore, TranscriptTail } from './transcript.js';

const KEEP_ALIVE_MS = 30_000;
const TERMINAL_POLL_MS = 250;
const TERMINAL_REGISTER_MS = 20_000;

type Client = {
  id: string;
  socket: WebSocket;
  watching: Set<string>;
  visible: Set<string>;
  reading: Set<string>;
  // The subagent transcripts the client follows, by agentKey.
  agents: Map<string, TranscriptTail>;
  // In-flight /btw queries opened by this client, keyed by btwId.
  btw: Map<string, () => void>;
};

function agentKey(sessionId: string, agentId: string, runId: string | null): string {
  return `${sessionId}/${runId}/${agentId}`;
}

export class ProtocolServer {
  private clients = new Set<Client>();

  constructor(
    private catalog: Catalog,
    private sessions: Sessions,
    private monitor: TerminalMonitor,
    private takeover: Takeover,
    private push: Push,
    private seen: Seen,
    private naming: Naming,
    private listPrefs: ListPrefsStore,
    private clones: Clones,
    private search: DeepSearch,
  ) {
    listPrefs.onChange((prefs) => {
      for (const client of this.clients) this.send(client, { type: 'listPrefs', prefs });
    });
  }

  accept(socket: WebSocket): void {
    const client: Client = { id: randomUUID(), socket, watching: new Set(), visible: new Set(), reading: new Set(), agents: new Map(), btw: new Map() };
    this.clients.add(client);
    this.send(client, { type: 'listPrefs', prefs: this.listPrefs.get() });
    socket.on('message', (data) => {
      // A failed action is reported to the client that asked for it, where the user can read it.
      this.handle(client, JSON.parse(data.toString()) as ClientMessage).catch((error: unknown) => {
        console.error(error);
        this.send(client, { type: 'error', message: error instanceof Error ? error.message : String(error) });
      });
    });
    // The reverse proxy drops a socket that stays silent for 90 seconds, and a session can be quiet for longer.
    const keepAlive = setInterval(() => socket.ping(), KEEP_ALIVE_MS);
    socket.on('close', () => {
      clearInterval(keepAlive);
      this.disconnect(client);
    });
  }

  private async handle(client: Client, message: ClientMessage): Promise<void> {
    switch (message.type) {
      case 'watch':
        client.watching.add(message.sessionId);
        this.attach(client, message.sessionId);
        return;
      case 'open':
        await this.open(message.sessionId);
        return;
      case 'create': {
        const sessionId = this.sessions.create(message.cwd === null ? homedir() : message.cwd, message.permissionMode);
        if (message.model !== null) await this.sessions.setModel(sessionId, message.model);
        if (message.effort !== null) await this.sessions.setEffort(sessionId, message.effort);
        // Sent before the client hears of the session: the channel replays the prompt once the client watches it.
        this.sessions.send(sessionId, message.text, message.attachments);
        this.send(client, { type: 'sessionCreated', sessionId });
        return;
      }
      case 'prompt':
        if (!this.sessions.has(message.sessionId)) await this.open(message.sessionId);
        this.sessions.send(message.sessionId, message.text, message.attachments);
        return;
      case 'enqueue':
        this.sessions.enqueue(message.sessionId, message.text, message.attachments);
        return;
      case 'dequeue':
        this.sessions.dequeue(message.sessionId, message.queueId);
        return;
      case 'openInTerminal':
        await this.openInTerminal(message.sessionId);
        return;
      case 'answer':
        this.sessions.answer(message.sessionId, message.requestId, message.result);
        return;
      case 'interrupt':
        await this.sessions.interrupt(message.sessionId);
        return;
      case 'continue':
        if (!this.sessions.snapshotOf(message.sessionId).interrupted) throw new Error('This turn is no longer stopped.');
        this.sessions.continueTask(message.sessionId);
        return;
      case 'undoAndContinue': {
        const messages = await this.catalog.history(message.sessionId);
        const index = undoIndex(messages, message.messageId);
        await this.replacePrompt(message.sessionId, messages, index, { kind: 'continue', client });
        return;
      }
      case 'setModel':
        await this.sessions.setModel(message.sessionId, message.model);
        return;
      case 'setEffort':
        await this.sessions.setEffort(message.sessionId, message.effort);
        return;
      case 'setPermissionMode':
        await this.sessions.setPermissionMode(message.sessionId, message.permissionMode);
        return;
      case 'release':
        this.sessions.release(message.sessionId);
        return;
      case 'takeOver': {
        // Forcing a takeover that is already waiting ends that wait; the request that started it finishes the job.
        if (message.force && this.takeover.isPending(message.sessionId)) {
          this.takeover.force(message.sessionId);
          return;
        }
        let taken = false;
        try {
          const outcome = await this.takeover.request(message.sessionId, message.force, () => {
            this.broadcast(message.sessionId, { type: 'takeOverPending', sessionId: message.sessionId });
          });
          taken = outcome === 'taken';
        } finally {
          // Cancelled or failed: every watcher drops its pending notice. A finished takeover reports the new owner.
          if (!taken) this.broadcast(message.sessionId, { type: 'takeOverCancelled', sessionId: message.sessionId });
        }
        if (!taken) return;
        this.attachWatchers(message.sessionId);
        // Not awaited: the session is usable at once, and a failed naming call is reported on the settings screen.
        void this.naming.nameNow(message.sessionId);
        return;
      }
      case 'takeOverCancel':
        this.takeover.cancel(message.sessionId);
        return;
      case 'editPrompt':
        await this.editPrompt(message.sessionId, message.messageId, message.block, message.text);
        return;
      case 'retry':
        await this.retry(message.sessionId, message.text);
        return;
      case 'fork': {
        const forkId = await this.fork(message.sessionId, message.text, message.attachments);
        this.send(client, { type: 'sessionCreated', sessionId: forkId });
        return;
      }
      case 'btw':
        this.startBtw(client, message.sessionId, message.btwId, message.text, message.attachments);
        return;
      case 'btwCancel': {
        const cancel = client.btw.get(message.btwId);
        // Absent once the query finished before the cancel arrived over the socket.
        if (cancel === undefined) return;
        client.btw.delete(message.btwId);
        cancel();
        return;
      }
      case 'editReply':
        await this.editReply(message.sessionId, message.messageId, message.block, message.text);
        return;
      case 'watchAgent': {
        const key = agentKey(message.sessionId, message.agentId, message.runId);
        if (client.agents.has(key)) return;
        const channel = new SessionChannel(message.sessionId);
        channel.subscribe(client.id, (event) => this.send(client, event));
        const path = agentTranscriptPath(this.catalog.transcriptPath(message.sessionId), message.agentId, message.runId);
        client.agents.set(key, new TranscriptTail(path, channel));
        return;
      }
      case 'unwatchAgent': {
        const key = agentKey(message.sessionId, message.agentId, message.runId);
        client.agents.get(key)!.stop();
        client.agents.delete(key);
        return;
      }
      case 'visibility':
        if (client.visible.has(message.sessionId) === message.visible) return;
        if (message.visible) client.visible.add(message.sessionId);
        else client.visible.delete(message.sessionId);
        this.push.setVisible(message.sessionId, message.visible);
        return;
      case 'reading':
        if (client.reading.has(message.sessionId) === message.reading) return;
        if (message.reading) client.reading.add(message.sessionId);
        else client.reading.delete(message.sessionId);
        this.seen.setReading(message.sessionId, message.reading);
        return;
    }
  }

  private async open(sessionId: string): Promise<void> {
    // Two processes resuming one session write diverging transcripts.
    if (this.catalog.holder(sessionId, undefined).owner === 'terminal') {
      throw new Error('This session is open in a terminal. Take it over first.');
    }
    await this.sessions.open(sessionId);
    this.monitor.stop(sessionId);
    this.attachWatchers(sessionId);
  }

  // Sends an edited prompt in place of the original. The prompt's other blocks, such as its images, go with it.
  private async editPrompt(sessionId: string, messageId: string, block: number, text: string): Promise<void> {
    const messages = await this.catalog.history(sessionId);
    const index = messages.findIndex((message) => message.uuid === messageId);
    if (index === -1) throw new Error('This message is not in the transcript: Claude has not read it yet, or an earlier edit cut it.');
    // The SDK's type leaves this field out. A summary stands for everything before it, so cutting there loses it all.
    if ((messages[index] as { isCompactSummary?: boolean }).isCompactSummary === true) {
      throw new Error('This is the summary Claude Code wrote when it compacted the conversation, not a prompt, so it cannot be edited.');
    }
    const original = (messages[index]!.message as { content: string | Block[] }).content;
    if (typeof original === 'string' && block !== 0) throw new Error(`message ${messageId} has a single text block, not ${block}`);
    if (typeof original !== 'string' && original[block]!.type !== 'text') throw new Error(`block ${block} of message ${messageId} is not text`);
    const content: Block[] = typeof original === 'string' ? [{ type: 'text', text }] : original.with(block, { type: 'text', text });
    await this.replacePrompt(sessionId, messages, index, { kind: 'prompt', text, content });
  }

  // Runs the last prompt again, or `text` in its place, the way editing that prompt does.
  private async retry(sessionId: string, text: string): Promise<void> {
    const messages = await this.catalog.history(sessionId);
    const unread = this.sessions.midTurnPrompt(sessionId);
    // Going back to the prompt before it would drop the one Claude has not read yet.
    if (unread !== null && !messages.some((message) => message.uuid === unread)) {
      throw new Error('Claude has not read your last message yet. Retry once it has.');
    }
    const retried = retryOf(messages, text);
    if (retried === undefined) throw new Error('There is no prompt to retry.');
    await this.replacePrompt(sessionId, messages, retried.index, { kind: 'prompt', text: retried.text, content: retried.content });
  }

  // A turn in progress ends with the process that runs it; the queue is kept.
  private async replacePrompt(
    sessionId: string, messages: SessionMessage[], index: number,
    next: { kind: 'prompt'; text: string; content: Block[] } | { kind: 'continue'; client: Client },
  ): Promise<void> {
    if (this.catalog.holder(sessionId, this.sessions.state(sessionId)).owner === 'terminal') {
      throw new Error('A terminal holds this session. Take it over to edit or retry its prompts.');
    }
    const info = await getSessionInfo(sessionId);
    if (info === undefined) throw new Error(`session not found: ${sessionId}`);
    if (info.cwd === undefined) throw new Error(`session ${sessionId} has no recorded folder`);
    const path = this.catalog.transcriptPath(sessionId);
    const resumeAt = index === 0 ? null : rowBefore(path, messages[index]!.uuid);
    const snapshot = this.sessions.has(sessionId) ? this.sessions.snapshotOf(sessionId) : null;
    if (next.kind === 'continue') {
      // A newer prompt may already be in the SDK input queue but not in the transcript yet.
      if (snapshot === null || snapshot.steered === undefined || snapshot.steered.id !== messages[index]!.uuid) {
        throw new Error('That message is no longer the latest interruption.');
      }
      this.send(next.client, { type: 'restoredDraft', sessionId, prompt: snapshot.steered });
    }
    if (snapshot !== null) {
      const processes = this.catalog.liveEntries(sessionId);
      this.sessions.release(sessionId);
      await untilExited(processes);
    }
    if (resumeAt === null) {
      // Nothing comes before the first prompt, and Claude Code cannot resume a session at nothing.
      rmSync(path);
      this.search.forget(sessionId);
      this.sessions.startOver(sessionId, info.cwd);
    } else {
      this.sessions.openAt(sessionId, info.cwd, resumeAt);
    }
    if (snapshot !== null) await this.sessions.adopt(snapshot);
    this.monitor.stop(sessionId);
    this.attachWatchers(sessionId);
    this.broadcast(sessionId, { type: 'cut', sessionId, messages: messages.slice(0, index) });
    if (next.kind === 'continue') this.sessions.continueTask(sessionId);
    else this.sessions.sendContent(sessionId, next.text, next.content);
  }

  // Copies the session as it is now into a new one, which works with the same settings, and sends it the prompt.
  // Returns the fork's id.
  private async fork(sessionId: string, text: string, attachments: Attachment[]): Promise<string> {
    const info = await getSessionInfo(sessionId);
    if (info === undefined) throw new Error(`session not found: ${sessionId}`);
    // The name the naming model gave it, when it has one.
    const title = forkTitle(this.naming.title(sessionId) ?? info.summary, text);
    const { sessionId: forkId } = await forkSession(sessionId, { title });
    this.clones.add(forkId, { sessionId, at: Date.now() });
    await this.sessions.open(forkId);
    if (this.sessions.has(sessionId)) {
      await this.sessions.adopt({ ...this.sessions.snapshotOf(sessionId), sessionId: forkId, queue: [], interrupted: false });
    }
    if (text.length > 0 || attachments.length > 0) this.sessions.send(forkId, forkPrompt(sessionId, text), attachments);
    return forkId;
  }

  // Rewrites a reply in the transcript between turns. A process the daemon holds has the conversation loaded, so
  // it is closed first and resumed after with the settings and queue it had.
  private async editReply(sessionId: string, messageId: string, block: number, text: string): Promise<void> {
    const holder = this.catalog.holder(sessionId, this.sessions.state(sessionId));
    if (holder.owner === 'terminal') throw new Error('A terminal holds this session. Take it over to edit its replies.');
    if (holder.state === 'running' || holder.state === 'waiting') throw new Error('Wait for this turn to end before editing a reply.');
    if (holder.owner === 'none') {
      rewriteReply(this.catalog.transcriptPath(sessionId), messageId, block, text);
      this.broadcast(sessionId, { type: 'rewritten', sessionId });
      return;
    }
    const snapshot = this.sessions.snapshotOf(sessionId);
    this.sessions.release(sessionId);
    rewriteReply(this.catalog.transcriptPath(sessionId), messageId, block, text);
    await this.sessions.restore(snapshot);
    this.attachWatchers(sessionId);
    this.broadcast(sessionId, { type: 'rewritten', sessionId });
  }

  private async openInTerminal(sessionId: string): Promise<void> {
    const holder = this.catalog.holder(sessionId, this.sessions.state(sessionId));
    if (holder.owner === 'daemon') throw new Error('The web holds this session. Release it first.');
    if (holder.owner === 'terminal') throw new Error('A terminal already holds this session.');
    const info = await getSessionInfo(sessionId);
    if (info === undefined) throw new Error(`session not found: ${sessionId}`);
    if (info.cwd === undefined) throw new Error(`session ${sessionId} has no recorded folder`);
    await openTerminalWindow(info.cwd, sessionId);
    // The window is open once gnome-terminal exits, but Claude registers the session only after it started.
    const deadline = Date.now() + TERMINAL_REGISTER_MS;
    while (this.catalog.holder(sessionId, this.sessions.state(sessionId)).owner !== 'terminal') {
      if (Date.now() > deadline) {
        throw new Error('claude --resume did not register within 20 seconds in the new terminal window');
      }
      await delay(TERMINAL_POLL_MS);
    }
    this.attachWatchers(sessionId);
  }

  // Connects a watching client to whatever currently produces the session's stream.
  private attach(client: Client, sessionId: string): void {
    const send = (message: DaemonMessage): void => this.send(client, message);
    const holder = this.catalog.holder(sessionId, this.sessions.state(sessionId));
    if (holder.owner === 'daemon') {
      this.sessions.subscribe(sessionId, client.id, send);
      return;
    }
    send({ type: 'sessionState', sessionId, state: holder.state, owner: holder.owner });
    if (holder.owner === 'terminal' && holder.state !== 'conflict') {
      this.monitor.subscribe(sessionId, client.id, send);
      if (this.takeover.isPending(sessionId)) send({ type: 'takeOverPending', sessionId });
    }
  }

  private attachWatchers(sessionId: string): void {
    for (const client of this.clients) {
      if (client.watching.has(sessionId)) this.attach(client, sessionId);
    }
  }

  private broadcast(sessionId: string, message: DaemonMessage): void {
    for (const client of this.clients) {
      if (client.watching.has(sessionId)) this.send(client, message);
    }
  }

  private send(client: Client, message: DaemonMessage): void {
    client.socket.send(JSON.stringify(message));
  }

  private startBtw(client: Client, sessionId: string, btwId: string, text: string, attachments: Attachment[]): void {
    if (client.btw.has(btwId)) throw new Error(`btw already running: ${btwId}`);
    let cancelled = false;
    client.btw.set(btwId, () => {
      cancelled = true;
    });
    void this.sessions
      .btw(sessionId, text, attachments, {
        onEvent: (message) => {
          if (client.btw.has(btwId)) this.send(client, { type: 'btwEvent', sessionId, btwId, message });
        },
        onDone: () => {
          if (!client.btw.delete(btwId)) return;
          this.send(client, { type: 'btwDone', sessionId, btwId });
        },
        onError: (message) => {
          if (!client.btw.delete(btwId)) return;
          this.send(client, { type: 'btwError', sessionId, btwId, message });
        },
      })
      .then(
        (stop) => {
          if (cancelled || !client.btw.has(btwId)) {
            stop();
            return;
          }
          client.btw.set(btwId, stop);
        },
        (error: unknown) => {
          if (!client.btw.delete(btwId)) return;
          this.send(client, { type: 'btwError', sessionId, btwId, message: error instanceof Error ? error.message : String(error) });
        },
      );
  }

  private disconnect(client: Client): void {
    this.clients.delete(client);
    for (const sessionId of client.watching) {
      this.sessions.unsubscribe(sessionId, client.id);
      this.monitor.unsubscribe(sessionId, client.id);
    }
    for (const sessionId of client.visible) {
      this.push.setVisible(sessionId, false);
    }
    for (const sessionId of client.reading) this.seen.setReading(sessionId, false);
    for (const tail of client.agents.values()) tail.stop();
    const pendingBtw = [...client.btw.values()];
    client.btw.clear();
    for (const cancel of pendingBtw) cancel();
  }
}
