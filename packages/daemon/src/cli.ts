#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import type { SessionSummary } from '@claudio/protocol';
import qrcode from 'qrcode-terminal';
import { defaultConfigPath, initConfig, loadConfig, loadToken } from './config.js';
import { forwardHook } from './hooks.js';
import { startServer } from './server.js';

const USAGE = `usage: claudio <command>

  init <public-url>   write the config, pairing token and push keys; the URL is the one the reverse proxy serves
  daemon              run the server
  pair                print the pairing link and QR code for a new device
  hook                forward a Claude Code hook event from stdin to the daemon
  restart [minutes]   restart the daemon once none of its sessions is mid-turn; gives up after the minutes (30).
                      Run in a session the daemon holds, it does not wait for that session. The daemon reopens its
                      sessions with their model, effort, permission mode and queue, and tells one whose turn was cut
                      short to continue. 0 minutes restarts at once, cutting short the turns in progress`;

const POLL_MS = 5000;
const START_TIMEOUT_MS = 60_000;

function unitLoaded(): boolean {
  return execFileSync('systemctl', ['--user', 'show', 'claudio', '-p', 'LoadState', '--value']).toString().trim() !== 'not-found';
}

async function sessionsResponse(url: string): Promise<Response> {
  return fetch(url, { headers: { cookie: `claudio_token=${loadToken()}` } });
}

// Restarting kills every Claude process the daemon runs, so it waits until none is in a turn or waiting on the user.
// The daemon reopens the sessions it held when it comes back.
async function restart(timeoutMinutes: number): Promise<void> {
  // Run by a session the daemon holds: the restart moves out of the daemon it is about to stop, and does not wait
  // for that session.
  if (readFileSync('/proc/self/cgroup', 'utf8').includes('/claudio.service')) {
    const own = process.env.CLAUDIO_SESSION_ID;
    if (own === undefined) throw new Error('runs inside the daemon but not in one of its sessions: CLAUDIO_SESSION_ID is not set');
    execFileSync('systemd-run', [
      '--user', '--unit', 'claudio-restart', '--collect', `--setenv=CLAUDIO_SESSION_ID=${own}`,
      'claudio', 'restart', String(timeoutMinutes),
    ], { stdio: 'inherit' });
    console.log('restart scheduled; it restarts and resumes this session. Outcome: journalctl --user -u claudio-restart');
    return;
  }
  // Set only when a session scheduled this restart from inside the daemon, as above.
  const own = process.env.CLAUDIO_SESSION_ID;
  const config = loadConfig();
  const base = `http://${config.bind}:${config.port}/api/sessions`;
  const deadline = Date.now() + timeoutMinutes * 60_000;
  let reported = '';
  for (;;) {
    const response = await sessionsResponse(base);
    if (!response.ok) throw new Error(`GET /api/sessions answered ${response.status}`);
    const summaries = (await response.json()) as SessionSummary[];
    const busy = summaries
      .filter((session) => session.sessionId !== own && session.owner === 'daemon' && (session.state === 'running' || session.state === 'waiting'))
      .map((session) => `${session.autoTitle ?? session.title} (${session.state})`)
      .join(', ');
    if (busy === '') break;
    if (timeoutMinutes === 0) {
      console.log(`restarting without waiting on: ${busy}`);
      break;
    }
    if (Date.now() > deadline) throw new Error(`not restarting, still busy after ${timeoutMinutes} minutes: ${busy}`);
    if (busy !== reported) console.log(`waiting on: ${busy}`);
    reported = busy;
    await delay(POLL_MS);
  }
  // Right after the poll that found the others idle, so none starts a turn in between. Only the main process gets the signal, so the daemon records its open sessions before systemd stops their processes.
  execFileSync('systemctl', ['--user', 'kill', '--kill-whom=main', '--signal=SIGTERM', 'claudio']);
  const stopDeadline = Date.now() + START_TIMEOUT_MS;
  while (unitLoaded()) {
    if (Date.now() > stopDeadline) throw new Error('the old daemon unit is still loaded');
    await delay(200);
  }
  execFileSync('systemd-run', [
    '--user', '--unit', 'claudio', '--collect', '--description', 'claudio daemon (transient)',
    '/bin/sh', '-c', 'exec "$SHELL" -lic "exec claudio daemon"',
  ]);
  const startDeadline = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    if (Date.now() > startDeadline) throw new Error(`the new daemon did not answer within ${START_TIMEOUT_MS / 1000}s`);
    await delay(500);
    try {
      const response = await sessionsResponse(base);
      if (!response.ok) throw new Error(`GET /api/sessions answered ${response.status}`);
      // An unread body keeps its connection open, and with it this process.
      await response.body!.cancel();
      break;
    } catch (error) {
      // Refused until the new daemon listens.
      if ((error as { cause?: { code?: string } }).cause?.code !== 'ECONNREFUSED') throw error;
    }
  }
  console.log('restarted');
}

function pair(): void {
  const url = `${loadConfig().publicUrl}/pair#${loadToken()}`;
  console.log(url);
  qrcode.generate(url, { small: true });
}

async function daemon(): Promise<void> {
  const config = loadConfig();
  const stop = await startServer(config);
  console.log(`claudio listening on http://${config.bind}:${config.port}, served as ${config.publicUrl}`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => void stop().then(() => process.exit(0)));
  }
}

const command = process.argv[2];
switch (command) {
  case 'init': {
    const config = initConfig(process.argv[3]!);
    console.log(`config written to ${defaultConfigPath()}`);
    console.log(`point the reverse proxy for ${config.publicUrl} at http://${config.bind}:${config.port}, with WebSocket upgrade`);
    break;
  }
  case 'daemon':
    await daemon();
    break;
  case 'pair':
    pair();
    break;
  case 'hook':
    forwardHook();
    break;
  case 'restart': {
    const minutes = process.argv[3] === undefined ? 30 : Number(process.argv[3]);
    if (!(Number.isFinite(minutes) && minutes >= 0)) throw new Error(`restart takes a number of minutes, got "${process.argv[3]}"`);
    await restart(minutes);
    break;
  }
  default:
    console.error(USAGE);
    process.exitCode = 1;
}
