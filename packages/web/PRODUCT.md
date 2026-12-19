# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One person: the owner of the computer the daemon runs on, a developer who runs several Claude Code sessions at once. They reach claudio in two situations:

- Away from the desk, phone in one hand, checking whether a session finished or needs an answer, usually after a push notification.
- At the desk, in a desktop browser next to the terminal, following and steering several sessions.

There are no other users, roles or accounts.

## Product Purpose

claudio is a web and phone UI for the Claude Code sessions on the owner's computer. It lists every session, starts new ones in any folder, streams a session's conversation and tool activity, lets the owner answer Claude's questions and permission requests, and notifies the phone when a session needs them or finishes.

Success: the owner can leave the desk and nothing stalls. A session that needs them is noticed and answered from the phone in seconds, and any session can be continued from either side.

## Positioning

The sessions are the same ones the terminal `claude` uses, with the same settings, skills, agents, plugins, hooks and MCP servers. A session can be handed back and forth between a terminal and the web: watched live while a terminal holds it, taken over when its turn ends, and released back with `claude --resume <id>`. It is self-hosted and LAN-only.

## Operating Context

- Installed as a PWA on the phone; opened from a push notification that links to one session.
- Sessions live in folders (their working directory) and carry a git branch when there is one.
- A session is in one state (`stored`, `running`, `waiting`, `idle`, `conflict`) and has one owner (`none`, `daemon`, `terminal`).
- The phone's connection drops whenever the browser is backgrounded; the UI reconnects and resubscribes.
- Pairing a device happens once, from a link or QR code printed by `claudio pair`.

## Capabilities and Constraints

- Sessions list: waiting sessions first as cards answerable in place (permissions and single-choice questions), then working sessions with their current activity and turn clock, favorites, and the rest grouped by folder; filter chips, search, and when each session last moved.
- New session in a recent folder, a browsed subfolder or a typed path.
- Session view: streamed markdown replies with copy, thinking, tool calls and results, a one-line summary of each finished turn (files changed, commands, failures), images from tool results, images Claude shows with its `show_image` tool and local images referenced in replies, question cards (single and multi select plus free text), permission cards (allow once, always allow, deny), interrupt.
- Composer: text, attachments (up to 5 images and 10 files per message), slash-command picker, drafts kept per session on the device, and a queue for messages written while a turn runs.
- Per-session controls: model, effort, permission mode; favorite; release to terminal; resume; open in a terminal window on the computer; take over (immediate or when the turn ends, cancellable).
- Notifications: one per-device opt-in; iOS requires the installed PWA.
- Stack: React 19, Vite, TypeScript, one hand-written stylesheet, no UI library. `marked` and `dompurify` render markdown.
- Out of scope for the product: diff viewers and file viewers other than images, multiple users, session rename, archive or delete, subagent transcript views, editing Claude settings.
- Errors are shown as they are; the UI does not hide or work around a failure.

## Brand Commitments

Name: Claudio. Icon at `public/icon.svg`. No other identity is binding.

The owner prefers the familiar chat-app form, alongside Claude.ai and ChatGPT, over a distinctive visual world. A dense, ruled, high-contrast direction was built and rejected; do not propose it again.

## Evidence on Hand

Design spec: `docs/superpowers/specs/2026-12-18-claudio-design.md`. Protocol types: `packages/protocol`. There are no screenshots, testimonials or marketing claims, and none should be invented.

## Product Principles

1. The phone is the primary surface; the desktop gets more room, not different features.
2. What needs the owner comes first: a waiting session outranks everything else on any screen.
3. Claude's answer is the content; the work it did to get there is available but quiet.
4. State is always stated: who holds a session and what it is doing is never ambiguous.
5. Failures are shown with their reason.
