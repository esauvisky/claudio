import { readFileSync, rmSync } from 'node:fs';
import { connect, createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { stateDir } from './config.js';
import type { Push } from './push.js';
import type { Sessions } from './sessions.js';

type HookPayload = {
  session_id: string;
  hook_event_name: string;
  message: string;
  cwd: string;
};

function socketPath(): string {
  return join(stateDir(), 'hooks.sock');
}

// Receives Claude Code hook events forwarded by `claudio hook`, so terminal sessions can notify the phone too.
export class Hooks {
  private server: Server;

  constructor(push: Push, sessions: Sessions) {
    rmSync(socketPath(), { force: true });
    this.server = createServer({ allowHalfOpen: true }, (socket) => {
      let data = '';
      socket.on('data', (chunk) => {
        data += chunk.toString();
      });
      socket.on('end', () => {
        socket.end();
        const payload = JSON.parse(data) as HookPayload;
        // The same hooks fire inside daemon-owned sessions, which already notify from the SDK stream.
        if (sessions.has(payload.session_id)) return;
        if (payload.hook_event_name === 'Notification') {
          push.send(payload.session_id, 'Claude needs you', payload.message);
        }
        if (payload.hook_event_name === 'Stop') {
          push.send(payload.session_id, 'Claude finished', `Turn finished in ${payload.cwd}`);
        }
      });
    });
    this.server.listen(socketPath());
  }

  stop(): void {
    this.server.close();
  }
}

export function forwardHook(): void {
  const socket = connect(socketPath(), () => socket.end(readFileSync(0)));
  socket.on('error', (error: NodeJS.ErrnoException) => {
    // The hook runs in every terminal session; with the daemon stopped there is nobody to notify.
    if (error.code === 'ENOENT' || error.code === 'ECONNREFUSED') return;
    throw error;
  });
}
