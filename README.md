# claudio

A web and phone UI for the Claude Code sessions on your computer. claudio runs a small daemon next to Claude Code and serves a chat interface you can open from any browser on your network or install on your phone. Sessions started from the web run the installed `claude` binary through the Agent SDK, with the same settings, skills, agents, plugins, hooks and MCP servers as a terminal session. Sessions already open in a terminal show up too: you can watch them live and take them over when you walk away from the desk.

![A session on the desktop, with the sessions that need you on top of the list](.github/screenshots/desktop-session.png)

<p align="center">
  <img src=".github/screenshots/mobile-list.png" alt="The session list on a phone, with a permission request to answer" width="260">
  <img src=".github/screenshots/mobile-session.png" alt="A session on a phone" width="260">
  <img src=".github/screenshots/mobile-share.png" alt="Sharing a screenshot from another app to a session" width="260">
</p>

## Features

### Every session in one list

- **Status view.** Sessions are listed by what they are doing: the ones that need you, the ones working, new replies, favorites and recents. A working session shows what Claude is doing and how long the turn has been running.
- **Folders view.** The same sessions grouped by folder, with a `+` on each open folder to start a new session there.
- **Answer from the list.** A permission request, or a question with one answer to pick, has its buttons right in the list.
- **Filters and favorites.** Narrow the list to favorites, new replies, or the sessions Claudio or a terminal holds. The view, filters, favorites and folded sections are the same on every device.
- **New replies.** A session that answered since you last read it, on any device, is marked. It counts as read once the end of the conversation has been on screen for 3 seconds. On a phone you can also swipe it to mark it as read.
- **Session names.** Optionally, a model you pick names each session after what you are asking for, and renames it when the topic moves.
- **Search.** Title and folder matches show as you type, followed by the sessions whose prompts or replies hold the words, with the words in bold in a snippet.
- **Deep search.** Describe a session in your own words ("the one where I fixed the timezone bug") and a model you pick finds it among your newest sessions.
- **Keyboard and layout.** `Alt+Up` and `Alt+Down` step through the list. The sidebar can be resized, the text size changed and a light or dark theme picked, on each device.

### Terminal and web, one session at a time

- **Live view.** A session open in a terminal streams into the web view as Claude writes it.
- **Takeover.** Moves a terminal session to the web. claudio waits for the terminal's current turn to end, then closes the terminal and resumes the session in the daemon. A forced takeover cuts the turn short instead of waiting. When the terminal was waiting on a question or permission, Claude is asked to repeat it.
- **Back to the terminal.** "Open in terminal" resumes a session in a new terminal window, and "Release to terminal" closes it in claudio so you can resume it yourself.

### Conversation

- **Readable replies.** Each turn is a card: your message, the work under it, then the answer. Markdown with tables, highlighted code and copy buttons. While Claude works, everything it thinks and says stays in view; once the answer comes, the thinking, messages, tool calls and questions that led to it fold into one line that opens to all of them, in order. Images Claude read stay in view there as thumbnails, unless the answer shows them itself. Each turn shows when it ended and how long it took.
- **Folding turns.** A finished turn folds to its prompt line, one at a time or all at once from the session's header. The turn in progress stays open.
- **Images and files.** Images Claude shows or links appear inline and open full screen. A link to a file on the computer opens it there in its default application, or in the browser when you tap it on a phone.
- **Audio and video.** Media files a reply links or shows get a player under the text, with seeking. Nothing plays on its own, and a file the browser cannot play stays a link.
- **Questions and permissions.** Permission requests (allow once, always allow, deny) and Claude's questions appear as cards you can answer from any device. When Claude attaches a preview to its options, the card shows it. An answered question stays where it was asked, with your answer, and folds with the rest once Claude has answered. Answers you have not sent yet are kept when you leave the session.
- **What happens behind the answer.** A failed request that is being retried shows on the working line, a plan limit you are close to or have reached shows above the composer, and a small line in the conversation says when it was compacted, a tool call was denied automatically or another model took over after a refusal. These lines last while claudio holds the session.
- **Suggested prompts.** After a turn, the empty composer shows the prompt Claude Code expects next. Tab or "Use" writes it in the field, and nothing is sent until you send it.
- **Queue or send now.** While Claude works, a message can be queued for when the turn ends, or sent now so Claude reads it at its next step. A queued message can be taken back and edited.
- **Edit and fork.** Editing one of your messages cuts the session there and sends the new text in its place. One of Claude's replies can be rewritten too, and Claude reads the new text from then on. `/retry [new text]` runs your last prompt again, or the new text with the same attachments. `/fork [prompt]` copies the session into a new one, opens it and sends it the prompt, while the original goes on. The two link to each other.
- **Attachments.** Attach or paste files and images. They appear in the prompt as `[Image #n]` and `[File #n]` tokens, with a thumbnail for each image.
- **Session controls.** Model, effort and permission mode (ask each time, accept edits, plan only, bypass, auto, deny unlisted) can be changed at any time, and picked before a new session starts. The composer offers Claude Code's slash commands.
- **New sessions from the prompt.** Write the first prompt right away. The folder is optional: without one, the session starts in your home folder. A folder picker offers recent folders and a browser for the computer's folders.

![A question from Claude, with a preview of the option picked](.github/screenshots/desktop-question.png)

### Subagents and workflows

- **In the list.** Subagents and workflow runs show under the session that started them, with the ones still running marked.
- **Workflow card.** A workflow shows its phases and every agent in them: what it is doing now, what it returned, how many tools it used and how long it took.
- **Their own page.** Any agent opens to its full conversation, live while it runs.
- **Always in view.** What is running stays pinned above the composer: the current step, subagents, workflows and background commands. Each can be stopped on its own, stopping Claude leaves the background ones running, and a command or subagent Claude is waiting on can be sent to the background.

![A workflow and a subagent running in a session](.github/screenshots/desktop-agents.png)

### On the phone

- **Installable.** An app icon and a home screen launch, without an app store.
- **Push notifications** when a session needs you or finishes, titled with the session's name. Terminal sessions notify through Claude Code hooks.
- **Share to Claudio.** Installed from Chrome on Android, it is in the share menu: share files, text or a link from any app, then pick a new session or a recent one. It goes into that session's draft, and nothing is sent until you send it.
- **Touch gestures.** Drag a message to the left for its time and its copy and edit buttons. A button in the composer pastes the image on the clipboard, which Gboard refuses to do in web pages.

<p align="center">
  <img src=".github/screenshots/desktop-image.png" alt="An image Claude showed, inline in the conversation" width="49%">
  <img src=".github/screenshots/desktop-new.png" alt="Starting a new session with the folder picker open, next to the Folders view" width="49%">
</p>

![Settings: session names, deep search, text size and notifications](.github/screenshots/desktop-settings.png)

## Requirements

- Linux. The daemon reads `/proc` to tell which sessions a terminal holds, "Open in terminal" uses `gnome-terminal`, and file links open with `xdg-open`.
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
2. On a phone, install the page to the home screen and tap "Enable notifications" in Settings.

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

The unit expects the checkout in `~/Coding/claudio`; change the path in `ExecStart` when yours is elsewhere. It starts the daemon through the login shell so `PATH` and exported variables match a terminal.

When the daemon stops, it records the sessions it holds, and it reopens them the next time it starts, with their model, effort, permission mode and queued messages. A turn that was cut short is told to continue.

## Security

The daemon runs Claude Code with the user's permissions, so whoever holds the pairing token has a shell as that user, and can read every file the user can. It binds to one LAN address only and refuses `0.0.0.0`. Keep the proxy's hostname reachable from the LAN only.

## Development

```sh
pnpm test                      # daemon unit tests
pnpm build                     # builds every package; the daemon serves the web build of its own protocol
scripts/screenshots/run.sh     # retakes the pictures above from the build, with invented sessions
```

- `packages/daemon`: the server. Fastify with a WebSocket, the Agent SDK for daemon sessions, transcript tailing and takeover for terminal sessions, subagents and workflow runs, naming, deep search and push.
- `packages/web`: the React app built with Vite, served by the daemon.
- `packages/protocol`: the message types shared by the daemon and the web app.
