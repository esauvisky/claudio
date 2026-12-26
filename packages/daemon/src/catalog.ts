import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { getSessionMessages, listSessions, type SessionMessage } from '@anthropic-ai/claude-agent-sdk';
import type { SessionOwner, SessionState, SessionSummary } from '@claudio/protocol';
import { answersOf, effortsOf, isContinuation } from './transcript.js';

const EXIT_TIMEOUT_MS = 10_000;
const EXIT_POLL_MS = 50;

export type RegistryEntry = {
  pid: number;
  procStart: string;
  sessionId: string;
  cwd: string;
  status: string;
  name?: string;
};

type ProcInfo = {
  ppid: number;
  starttime: string;
};

function procInfo(pid: number): ProcInfo | null {
  const path = `/proc/${pid}/stat`;
  if (!existsSync(path)) return null;
  const line = readFileSync(path, 'utf8');
  const fields = line.slice(line.lastIndexOf(')') + 2).split(' ');
  return { ppid: Number(fields[1]), starttime: fields[19]! };
}

// A registry record outlives its process and pids get reused, so the pid must also match the recorded start time.
export function isProcessAlive(entry: RegistryEntry): boolean {
  const info = procInfo(entry.pid);
  return info !== null && info.starttime === entry.procStart;
}

// Waits for processes that were told to end. Until one is gone it may still write to its session's transcript.
export async function untilExited(entries: RegistryEntry[]): Promise<void> {
  const deadline = Date.now() + EXIT_TIMEOUT_MS;
  while (entries.some(isProcessAlive)) {
    if (Date.now() > deadline) throw new Error(`the session's Claude process did not exit within ${EXIT_TIMEOUT_MS / 1000} seconds`);
    await delay(EXIT_POLL_MS);
  }
}

export function isDescendantOf(pid: number, ancestor: number): boolean {
  let current = pid;
  while (current > 1) {
    if (current === ancestor) return true;
    const info = procInfo(current);
    if (info === null) return false;
    current = info.ppid;
  }
  return false;
}

// When the system booted, in ms, and how many clock ticks a second /proc counts in: a process's start time in
// /proc is in ticks since boot. Linux reports 100 ticks a second on every architecture.
const BOOTED_AT = Number(/^btime (\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'))![1]) * 1000;
const TICKS_PER_SECOND = 100;

// When a registered process started, in ms since the epoch.
export function startedAt(entry: RegistryEntry): number {
  return BOOTED_AT + (Number(entry.procStart) / TICKS_PER_SECOND) * 1000;
}

export function ownerOf(entry: RegistryEntry, daemonPid: number): 'daemon' | 'terminal' {
  return isDescendantOf(entry.pid, daemonPid) ? 'daemon' : 'terminal';
}

export function stateForStatus(status: string): SessionState {
  switch (status) {
    case 'busy':
    case 'shell':
      return 'running';
    case 'waiting':
      return 'waiting';
    case 'idle':
      return 'idle';
    default:
      throw new Error(`unknown registry status: ${status}`);
  }
}

export function registryEntries(): RegistryEntry[] {
  const dir = join(homedir(), '.claude', 'sessions');
  const entries: RegistryEntry[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.json')) continue;
    const raw = JSON.parse(readFileSync(join(dir, file), 'utf8')) as RegistryEntry;
    entries.push({
      pid: raw.pid,
      procStart: raw.procStart,
      sessionId: raw.sessionId,
      cwd: raw.cwd,
      status: raw.status,
      name: raw.name,
    });
  }
  return entries;
}

export type Holder = { state: SessionState; owner: SessionOwner; name?: string };

// daemonState is the state of the daemon's own query for this session, when it has one.
export function resolveHolder(holders: RegistryEntry[], daemonState: SessionState | undefined, daemonPid: number): Holder {
  const terminals = holders.filter((holder) => ownerOf(holder, daemonPid) === 'terminal');
  if (terminals.length > 1 || (terminals.length === 1 && daemonState !== undefined)) {
    return { state: 'conflict', owner: 'terminal', name: terminals[0]!.name };
  }
  if (terminals.length === 1) {
    const terminal = terminals[0]!;
    return { state: stateForStatus(terminal.status), owner: 'terminal', name: terminal.name };
  }
  if (daemonState !== undefined) return { state: daemonState, owner: 'daemon' };
  return { state: 'stored', owner: 'none' };
}

function asksOwner({ message }: SessionMessage): boolean {
  const { content } = message as { content: string | Array<{ type: string; name?: string }> };
  return typeof content !== 'string' && content.some((block) => block.type === 'tool_use' && block.name === 'AskUserQuestion');
}

export class Catalog {
  constructor(private daemonPid = process.pid) {}

  liveEntries(sessionId: string): RegistryEntry[] {
    return registryEntries().filter((entry) => entry.sessionId === sessionId && isProcessAlive(entry));
  }

  holder(sessionId: string, daemonState: SessionState | undefined): Holder {
    return resolveHolder(this.liveEntries(sessionId), daemonState, this.daemonPid);
  }

  // The registry record of a process as it is now, or undefined once that process has exited.
  current(entry: RegistryEntry): RegistryEntry | undefined {
    return registryEntries().find((candidate) => candidate.pid === entry.pid && isProcessAlive(candidate));
  }

  terminalEntry(sessionId: string): RegistryEntry {
    const terminals = this.liveEntries(sessionId).filter((entry) => ownerOf(entry, this.daemonPid) === 'terminal');
    if (terminals.length !== 1) {
      throw new Error(`session ${sessionId} has ${terminals.length} terminal holders, expected 1`);
    }
    return terminals[0]!;
  }

  async list(daemonStates: Map<string, SessionState>): Promise<SessionSummary[]> {
    const sessions = await listSessions();
    const live = registryEntries().filter(isProcessAlive);
    const summaries: SessionSummary[] = sessions.map((session) => {
      const holders = live.filter((entry) => entry.sessionId === session.sessionId);
      const holder = resolveHolder(holders, daemonStates.get(session.sessionId), this.daemonPid);
      return {
        sessionId: session.sessionId,
        title: session.summary,
        // cwd is absent on transcripts written before Claude Code recorded it
        cwd: session.cwd ?? '',
        lastModified: session.lastModified,
        state: holder.state,
        owner: holder.owner,
        name: holder.name,
        gitBranch: session.gitBranch,
      };
    });
    summaries.sort((a, b) => b.lastModified - a.lastModified);
    return summaries;
  }

  // The SDK leaves out the effort a reply was written with and the owner's answers to a question, so they are read from
  // the transcript.
  async history(sessionId: string): Promise<Array<SessionMessage & { effort?: string; toolUseResult?: unknown }>> {
    const messages = (await getSessionMessages(sessionId)).filter((message) => !isContinuation(message));
    // A session created a moment ago has no transcript yet.
    if (messages.length === 0) return messages;
    const path = this.transcriptPath(sessionId);
    const efforts = effortsOf(path);
    const answers = messages.some(asksOwner) ? answersOf(path) : new Map<string, unknown>();
    return messages.map((message) => ({ ...message, effort: efforts.get(message.uuid), toolUseResult: answers.get(message.uuid) }));
  }

  // When the process that holds each live session started, by session id; the earliest when two hold one.
  processesStartedAt(): Map<string, number> {
    const started = new Map<string, number>();
    for (const entry of registryEntries().filter(isProcessAlive)) {
      const at = startedAt(entry);
      const earlier = started.get(entry.sessionId);
      if (earlier === undefined || at < earlier) started.set(entry.sessionId, at);
    }
    return started;
  }

  // Every session's transcript, by session id, found with one pass over the projects folder.
  transcriptPaths(): Map<string, string> {
    const projectsDir = join(homedir(), '.claude', 'projects');
    const paths = new Map<string, string>();
    for (const project of readdirSync(projectsDir)) {
      for (const name of readdirSync(join(projectsDir, project))) {
        if (name.endsWith('.jsonl')) paths.set(name.slice(0, -'.jsonl'.length), join(projectsDir, project, name));
      }
    }
    return paths;
  }

  transcriptPath(sessionId: string): string {
    const projectsDir = join(homedir(), '.claude', 'projects');
    const matches = readdirSync(projectsDir)
      .map((project) => join(projectsDir, project, `${sessionId}.jsonl`))
      .filter((candidate) => existsSync(candidate));
    if (matches.length !== 1) {
      throw new Error(`session ${sessionId} has ${matches.length} transcripts, expected 1`);
    }
    return matches[0]!;
  }
}
