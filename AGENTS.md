# claudio: notes for agents

## Deploying

Always deploy after a change: build, then restart the service when the daemon or the protocol changed.

- The running service uses the build output in this checkout. It serves `packages/web/dist` and runs `packages/daemon/dist` (`~/.local/bin/claudio` is a symlink to `packages/daemon/dist/cli.js`). `pnpm build` therefore changes the live web UI the moment it finishes.
- A change under `packages/web` only needs `pnpm build`. A change under `packages/daemon` or `packages/protocol` also needs a restart.
- Always build with `pnpm build` from the repo root, never one package alone. The web build bakes in a hash of `packages/protocol/dist/index.d.ts` as it is at that moment, and the daemon hashes the same file when it starts. Rebuilding only the protocol (or the protocol after the web) leaves the page on the old hash.
- When the web UI says "The daemon and this page come from different builds (protocol X, page Y)", fix it yourself: run `pnpm build`, then `claudio restart`. Compare `sha256sum packages/protocol/dist/index.d.ts | cut -c1-12` with X (the daemon's) and Y (the page's): equal to Y means only the daemon is stale, equal to X means only the page is, and then `pnpm build` alone is enough.
- The service is a transient user unit named `claudio`, started with `systemd-run`, not the repo's `claudio.service`. It has no restart policy. Restart it with `claudio restart`: it waits until no session the daemon holds is mid-turn or waiting on the user (giving up after 30 minutes, or the minutes passed as its argument; `claudio restart 0` does not wait and cuts short the turns in progress), stops the daemon, starts the new build and waits for it to answer. The daemon reopens the sessions it held, so they come back live instead of stored.
- A session opened from the web UI runs inside the daemon. From such a session, just run `claudio restart`: it moves itself out of the daemon's process tree (a transient unit `claudio-restart`) and returns at once. It does not wait for your own session: once the other sessions are idle it restarts the daemon, which ends your turn, and the daemon reopens your session with its settings and queue and, when the turn was cut short, prompts it to continue. Read the outcome after the session comes back:

  ```sh
  journalctl --user -u claudio-restart
  ```

  Terminal sessions are not affected by a restart.
