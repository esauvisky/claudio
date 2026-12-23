# claudio

A web and phone UI for the Claude Code sessions on your computer. claudio runs a small daemon next to Claude Code and serves a chat interface you can open from any browser on your network or install on your phone. Sessions started from the web run the installed `claude` binary through the Agent SDK, with the same settings, skills, agents, plugins, hooks and MCP servers as a terminal session. Sessions already open in a terminal show up too: you can watch them live and take them over when you walk away from the desk.

![A session on the desktop, with the session list grouped by folder](.github/screenshots/desktop-session.png)

<p align="center">
  <img src=".github/screenshots/mobile-list.png" alt="The session list on a phone" width="260">
  <img src=".github/screenshots/mobile-session.png" alt="A session on a phone" width="260">
</p>

## Features

- **Every session in one list.** Sessions are grouped by folder, with sections for what needs you, what is working and what is unread. Each folder group has a `+` to start a new session there. A session running in a terminal shows its current tool and how long its turn has been running. Sessions can be starred as favorites.
- **Live view of terminal sessions.** A session open in a terminal streams into the web view as Claude writes it.
- **Takeover.** Moves a terminal session to the web. claudio waits for the terminal's current turn to end, then closes the terminal and resumes the session in the daemon. A forced takeover cuts the turn short instead of waiting. When the terminal was waiting on a question or permission, Claude is asked to repeat it. "Open in terminal" goes the other way and resumes the session in a new terminal window.
- **Chat UI.** Replies render as markdown with code blocks, tables and copy buttons. Tool calls fold into a single line per run of work and open to show each step with its arguments and result. Images Claude shows or links, from the session folder or `/tmp`, appear inline and open full screen.
- **Attachments.** Files and images are uploaded with the message and appear in the prompt as `[Image #n]` and `[File #n]` tokens.
- **New sessions from the prompt.** Write the first prompt right away. The folder is optional: without one, the session starts in your home folder. A folder picker offers recent folders and a browser for the computer's folders.
- **Session controls.** Model, effort and permission mode (ask each time, accept edits, plan only, bypass, auto, deny unlisted) can be changed per session. The composer offers Claude Code's slash commands.
- **Edit and fork.** Editing one of your messages cuts the session there and sends the new text in its place. `/fork [prompt]` copies the session into a new one, opens it and sends it the prompt, while the original goes on.
- **Queue or send now.** While Claude works, a message can be queued for when the turn ends, or sent now so Claude reads it at its next step. A queued message can be taken back and edited.
- **Questions and permissions.** Permission requests (allow once, always allow, deny) and Claude's questions appear as cards in the conversation and can be answered from any device.
- **Session naming.** Optionally, a model you pick gives each session a short name from its prompts. Names are refreshed after the 3rd, 9th and 27th prompt.
- **Deep search.** Describe a session in your own words ("the one where I fixed the timezone bug") and a model you pick finds it among your newest sessions. Plain search filters by title and folder without a model.
- **Unread tracking.** A session that answered since you last had it on screen, on any device, is marked unread.
- **Push notifications** when a session needs you or finishes, including terminal sessions through Claude Code hooks.
- **Installable PWA** with an app icon and a home screen launch on phones. Installed from Chrome on Android, Claudio is in the share menu: share files, text or a link from any app, then pick a new session or a recent one. It goes into that session's draft and is sent when you send it.
- **Resizable sidebar** on the desktop and an adjustable text size, kept per device.

<p align="center">
  <img src=".github/screenshots/desktop-image.png" alt="An image Claude showed, inline in the conversation" width="49%">
  <img src=".github/screenshots/desktop-new.png" alt="Starting a new session with the folder picker open" width="49%">
</p>

![Settings: session naming, deep search, text size and notifications](.github/screenshots/desktop-settings.png)

## Requirements

- Linux. The daemon reads `/proc` to tell which sessions a terminal holds, and "Open in terminal" uses `gnome-terminal`.
- Node.js 22 or newer and pnpm.
- Claude Code installed and logged in, with `claude` on the `PATH`.
- A reverse proxy that terminates TLS, such as Caddy or nginx. Push notifications and installing to the home screen need HTTPS.

## Setup

```sh
git clone https://github.com/esauvisky/claudio.git /path/to/claudio
cd /path/to/claudio
pnpm install
pnpm build
node packages/daemon/dist/cli.js init https://claudio.example.com   # config, pairing token, push keys
node packages/daemon/dist/cli.js daemon                             # run the server
```

The daemon speaks plain HTTP and expects a reverse proxy in front of it that terminates TLS. `init` takes the URL the proxy serves, writes `~/.config/claudio/config.json`, binds to the first LAN IPv4 address it finds on port 8787, and prints the upstream address for the proxy. The proxy has to pass WebSocket upgrades on `/ws`. Running `init` again replaces the pairing token, and every device has to pair again.

On each device, once:

1. Run `node packages/daemon/dist/cli.js pair` on the computer and open the link or scan the QR code.
2. On a phone, install the page to the home screen and tap "Enable notifications".

## Notifications from terminal sessions

Sessions owned by the daemon notify on their own. For sessions running in a terminal, add these hooks to `~/.claude/settings.json`:

```json
{
  "hooks": {
    "Notification": [{ "hooks": [{ "type": "command", "command": "node /path/to/claudio/packages/daemon/dist/cli.js hook" }] }],
    "Stop": [{ "hooks": [{ "type": "command", "command": "node /path/to/claudio/packages/daemon/dist/cli.js hook" }] }]
  }
}
```

## Run at login

```sh
cp claudio.service ~/.config/systemd/user/
systemctl --user enable --now claudio
```

The unit starts the daemon through the login shell so `PATH` and exported variables match a terminal.

## Security

The daemon runs Claude Code with the user's permissions, so whoever holds the pairing token has a shell as that user. It binds to one LAN address only and refuses `0.0.0.0`. Keep the proxy's hostname reachable from the LAN only.

## Development

```sh
pnpm test    # daemon unit tests
pnpm build   # builds every package; the daemon serves packages/web/dist
```

- `packages/daemon`: the server. Fastify with a WebSocket, the Agent SDK for daemon sessions, transcript tailing and takeover for terminal sessions, naming, deep search and push.
- `packages/web`: the React app built with Vite, served by the daemon.
- `packages/protocol`: the message types shared by the daemon and the web app.
