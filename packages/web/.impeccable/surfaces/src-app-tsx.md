---
version: 1
slug: "src-app-tsx"
primary_target: "src/App.tsx"
related_targets: []
---

# claudio web app (all screens)

Scope: the whole web app in `packages/web`: sessions list, session, new session, pairing, crash screen. Visitor mode: Operate.

## Job and audience

The owner of the computer, either on the phone after a push notification or at the desk beside a terminal, with several Claude Code sessions going. They need to see which session needs them, answer it, and follow or steer any other one.

## History

A first rebuild in a dense, ruled, black-white-red direction was deployed and rejected by the owner for its layout (folder modules in a mosaic, three panes, a work-log column), its harsh look, and its session screen (tool work folded into counted lines, a red question card, settings moved out of sight). The owner then chose the category standard from a second round of sketches. Nothing from the rejected layout or look is to come back.

## Outcome

1. Which session needs me is visible in the list without opening anything: an amber dot and the words "needs you".
2. In a session, Claude's answer reads as text and every tool call is its own small row, opened on demand.
3. Model, effort and permission mode show their current value in the composer.
4. Moving between sessions never reloads the page; on a wide screen the list stays visible.

## Structure

- Routes: `/` sessions, `/s/:id` session, `/new` new session, `/settings`, `/pair`. Client-side navigation.
- Phone first and compact: tight spacing, 40px touch targets, a per-device text size from 13px to 18px.
- Home: needs-you cards answerable in place, then Working (live activity and turn clock), Favorites, and folder groups; filter chips and search; relative times on every row; generated session names when naming is on.
- Session: favorite star; handoff actions (Release, Resume, Open in terminal, Take over) inline on a wide screen and in a sheet on a phone; settings chip and sheet on a phone; queued messages; turn summaries; copy on code and answers; images from tools, from Claude's show-image tool and from replies, opened in a full-screen viewer.
- Settings: naming model, text size, notifications.
- Wide: a 300px sidebar (brand, New session, search, sessions by recency under Today, This week and Earlier, notifications at the foot) and one session beside it.
- Phone: the sidebar is the home screen; a session is its own screen with a back control.
- Session: a header with the title, a line that leads with the state, and the one handoff action; a centred conversation column; the composer under it.
- A pending question or permission request is a card at the end of the conversation, brought into view from its first line; while it is off screen a control leads back to it.
- New session is a screen, not a modal.

## Constraints

- React 19, Vite, one stylesheet, no UI library, system fonts.
- Light and dark follow the system setting.
- 44px targets and 16px inputs on touch screens.
- Errors are shown with their reason; no silent fallbacks.

## Direction contract

THESIS: The chat app everyone already knows, played straight: a sidebar of conversations, a centred column, a rounded composer. It refuses nothing of the category; its only job is to disappear behind the sessions.

OWN-WORLD: White ground and a zinc-grey sidebar, near-black text, one blue for the primary action, selection and links. Amber marks what needs the owner, as a dot and as words. Soft rounded surfaces: pill buttons and pickers, 10 to 12px rows, 16px cards, a 24px composer. System sans throughout, system mono for code, commands and paths. No rules heavier than a hairline, one soft shadow under floating layers.

STORY: The owner sees the amber dot, opens that session, reads the question card at the end of the conversation, picks an answer, and is back in the list with one tap or without leaving it.

FIRST VIEWPORT: 1440 wide. Left, 300px: Claudio and New session, the search field, sessions under Today, each a title over a line with its folder and state. Right: a slim header with the title, the state-led line and Release to terminal; a 740px column with the owner's message as a grey bubble on the right, Claude's reply as text, tool calls as hairline-bordered rows, the question as a bordered card; under it the rounded composer with Attach, Commands, the three pickers, Stop and Send.

FORM: The category standard, the standing exit of the direction round, chosen by the owner; it sits alongside Claude.ai and ChatGPT and takes their craft level as the bar. seed:601ff06cbe98b056

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
