import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type RegistryEntry, isProcessAlive, ownerOf, resolveHolder, stateForStatus } from '../src/catalog.js';

function ownProcStart(): string {
  const line = readFileSync(`/proc/${process.pid}/stat`, 'utf8');
  return line.slice(line.lastIndexOf(')') + 2).split(' ')[19]!;
}

function entry(overrides: Partial<RegistryEntry>): RegistryEntry {
  return { pid: process.pid, procStart: ownProcStart(), sessionId: 's', cwd: '/tmp', status: 'idle', ...overrides };
}

// Any pid that is not an ancestor of this test process makes this process "terminal-owned".
const UNRELATED_DAEMON_PID = 2 ** 22 + 1;

describe('isProcessAlive', () => {
  it('is true when the pid exists and its start time matches the record', () => {
    expect(isProcessAlive(entry({}))).toBe(true);
  });

  it('is false when the pid was reused by a process with another start time', () => {
    expect(isProcessAlive(entry({ procStart: '1' }))).toBe(false);
  });

  it('is false when the pid does not exist', () => {
    expect(isProcessAlive(entry({ pid: UNRELATED_DAEMON_PID }))).toBe(false);
  });
});

describe('ownerOf', () => {
  it('marks a process descended from the daemon as daemon-owned', () => {
    expect(ownerOf(entry({}), process.ppid)).toBe('daemon');
  });

  it('marks a process outside the daemon tree as terminal-owned', () => {
    expect(ownerOf(entry({}), UNRELATED_DAEMON_PID)).toBe('terminal');
  });
});

describe('stateForStatus', () => {
  it('maps registry statuses to session states', () => {
    expect(stateForStatus('busy')).toBe('running');
    expect(stateForStatus('shell')).toBe('running');
    expect(stateForStatus('waiting')).toBe('waiting');
    expect(stateForStatus('idle')).toBe('idle');
  });

  it('throws on a status it does not know', () => {
    expect(() => stateForStatus('paused')).toThrow('unknown registry status');
  });
});

describe('resolveHolder', () => {
  it('reports a session nobody holds as stored', () => {
    expect(resolveHolder([], undefined, UNRELATED_DAEMON_PID)).toEqual({ state: 'stored', owner: 'none' });
  });

  it('reports a terminal holder with the state from its registry status', () => {
    expect(resolveHolder([entry({ status: 'busy', name: 'claudio-28' })], undefined, UNRELATED_DAEMON_PID)).toEqual({
      state: 'running',
      owner: 'terminal',
      name: 'claudio-28',
    });
  });

  it('reports the daemon state when only the daemon holds the session', () => {
    expect(resolveHolder([entry({})], 'waiting', process.ppid)).toEqual({ state: 'waiting', owner: 'daemon' });
  });

  it('reports a conflict when a terminal and the daemon both hold the session', () => {
    expect(resolveHolder([entry({})], 'idle', UNRELATED_DAEMON_PID).state).toBe('conflict');
  });

  it('reports a conflict when two terminals hold the session', () => {
    expect(resolveHolder([entry({}), entry({})], undefined, UNRELATED_DAEMON_PID).state).toBe('conflict');
  });
});
