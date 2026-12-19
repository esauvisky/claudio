# claudio

A web and phone UI for the Claude Code sessions on this computer. Sessions started from the web run the installed `claude` binary through the Agent SDK with the same settings, skills, agents, plugins, hooks and MCP servers as a terminal session. Sessions open in a terminal can be watched live and taken over.

Design: `docs/superpowers/specs/2026-12-18-claudio-design.md`.

## Setup

```sh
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
```
