# claudio: notes for agents

## Shared UI improvements with Pris

Whenever the user asks for a Claudio interface improvement (for example, `/btw`), implement it in parallel in the Pris repository (`../pris`) without waiting for a separate request. Follow `../pris/AGENTS.md` and adapt the behavior to Pris’s UI.

## Committing small tasks

When you finish a small task (a UI fix, a quality-of-life tweak and the like), commit it on its own without waiting to be asked, as long as you have no open questions for the user and are confident it causes no regressions. Otherwise leave it uncommitted and say why.

- Commit only what the task changed. The working tree often holds other unfinished work, sometimes in the same files: stage just your own hunks, and leave everything else exactly as it was (not staged, stashed, reverted or reformatted).
- This covers the commit only, never a push.

## Deploying

Always deploy after a change: build, then restart the service when the daemon or the protocol changed.

- The running service uses the build output in this checkout. It runs `packages/daemon/dist` (`~/.local/bin/claudio` is a symlink to `packages/daemon/dist/cli.js`) and serves `packages/web/dist/<protocol hash>`, the folder of the protocol it started with. After a change under `packages/web` alone, `pnpm build` therefore changes the live web UI the moment it finishes. After a change to the protocol, the build goes to a new folder and the old page stays live until the restart. Folders of older protocols are left behind.
- A change under `packages/web` only needs `pnpm build`. A change under `packages/daemon` or `packages/protocol` also needs a restart.
- Always build with `pnpm build` from the repo root, never one package alone. The web build names its folder after a hash of `packages/protocol/dist/index.d.ts` as it is at that moment, and the daemon hashes the same file when it starts. After rebuilding only the protocol, a restarted daemon finds no page to serve.
- A page left open over a restart reloads itself once when the daemon's protocol differs from its own. When it says "The daemon and this page still come from different builds after a reload", fix it yourself: run `pnpm build`, then `claudio restart`.
- The service is a transient user unit named `claudio`, started with `systemd-run`, not the repo's `claudio.service`. It has no restart policy. Restart it with `claudio restart`: it waits until no session the daemon holds is mid-turn or waiting on the user (giving up after 30 minutes, or the minutes passed as its argument; `claudio restart 0` does not wait and cuts short the turns in progress), stops the daemon, starts the new build and waits for it to answer. The daemon reopens the sessions it held, so they come back live instead of stored.
- A session opened from the web UI runs inside the daemon. From such a session, just run `claudio restart`: it moves itself out of the daemon's process tree (a transient unit `claudio-restart`) and returns at once. It does not wait for your own session: once the other sessions are idle it restarts the daemon, which ends your turn, and the daemon reopens your session with its settings and queue and, when the turn was cut short, prompts it to continue. Read the outcome after the session comes back:

  ```sh
  journalctl --user -u claudio-restart
  ```

  Terminal sessions are not affected by a restart.

## Testing on an Android phone

For what only a phone shows: the share menu, pasting, the on-screen keyboard, the installed app. It runs against the deployed build and takes over the phone's screen, so ask first.

- Drive the page through Chrome's remote debugging. The installed app and Chrome's tabs are all in the same list; the app is the page where `matchMedia('(display-mode: standalone)').matches` is true.

  ```sh
  adb forward tcp:9333 localabstract:chrome_devtools_remote
  curl -s http://127.0.0.1:9333/json   # then Runtime.evaluate over a page's webSocketDebuggerUrl
  ```

- Pair the phone by setting `location.href` to the link `claudio pair` prints, without printing the link. The installed app shares Chrome's pairing.
- Wait for the element you need, not a fixed time: the page shows "Loading sessions…" first.
- Use real taps (`adb shell input tap`) for anything that reads the clipboard. In the installed app with the keyboard closed, an element's screen position is `x * devicePixelRatio` and `(screen.height - innerHeight + y) * devicePixelRatio`.
- `uiautomator dump` finds Chrome's menus and the share sheet by label, but not the floating Paste menu of a long press; take a screenshot for that one.
- Install from Chrome's menu, then look for a new `org.chromium.webapk.*` package. The install can fail with no error; try again.
- Share a file from the phone's Files app: `am start` from the shell may not pass on access to a file. A shared text or link does work with `am start -a android.intent.action.SEND` on the package's `ShareActivity`. The share sheet also lists contacts, so tap only the exact label "Claudio".
- Gboard's clipboard panel refuses to insert images in any web field, `contenteditable` included. That is not a claudio bug.
- Clean up: leave the session's page, then remove its `claudio.draft.<session>` from `localStorage` (an open composer writes it back). Delete the test uploads in `~/.cache/claudio/uploads/<session>/` (`new` for a new session), the test files on the phone, and the port forward.
