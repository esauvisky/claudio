# claudio

A web and phone UI for the Claude Code sessions on this computer. Sessions started from the web run the installed `claude` binary through the Agent SDK with the same settings, skills, agents, plugins, hooks and MCP servers as a terminal session. Sessions open in a terminal can be watched live and taken over.

Design: `docs/superpowers/specs/2026-12-18-claudio-design.md`.

## Setup

```sh
pnpm install
pnpm build
node packages/daemon/dist/cli.js init     # config, pairing token, push keys, TLS certificates
node packages/daemon/dist/cli.js daemon   # run the server
```

`init` writes `~/.config/claudio/config.json` and binds to the first LAN IPv4 address it finds. The certificate it creates covers that address and the hostname, so binding to another address needs a new certificate. Running `init` again replaces the pairing token, and every device has to pair again.

On each device, once:

1. Open `https://<lan-address>:8443/ca.pem` and install it as a trusted CA. The browser warns on this first visit because it does not trust the CA yet. Notifications need a trusted certificate.
2. Run `node packages/daemon/dist/cli.js pair` on the computer and open the link or scan the QR code.
3. On a phone, install the page to the home screen and tap "Enable notifications".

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

The daemon runs Claude Code with the user's permissions, so whoever holds the pairing token has a shell as that user. It binds to one LAN address only and refuses `0.0.0.0`. Do not forward its port.

## Development

```sh
pnpm test    # daemon unit tests
```
