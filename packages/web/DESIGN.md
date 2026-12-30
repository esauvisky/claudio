---
name: Claudio
description: The familiar chat app for the Claude Code sessions on your own computer.
colors:
  bg: "#ffffff"
  side: "#f4f4f5"
  hover: "#ececef"
  active: "#e4e4e7"
  line: "#e4e4e7"
  ink: "#18181b"
  soft: "#63636b"
  accent: "#2563eb"
  on-accent: "#ffffff"
  accent-text: "#1d4ed8"
  amber: "#d97706"
  amber-text: "#a14a00"
  red-text: "#b91c1c"
  red-line: "#fca5a5"
  chosen: "#e8effd"
  bg-dark: "#18181b"
  side-dark: "#111113"
  hover-dark: "#232327"
  active-dark: "#2e2e33"
  line-dark: "#2e2e33"
  ink-dark: "#f4f4f5"
  soft-dark: "#a1a1aa"
  accent-text-dark: "#93c5fd"
  amber-dark: "#f59e0b"
  amber-text-dark: "#fbbf24"
  red-text-dark: "#fca5a5"
  red-line-dark: "#7f1d1d"
  chosen-dark: "#1b2740"
typography:
  headline:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 650
    lineHeight: 1.5
  title:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.5
  body-read:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.6
  body:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 550
    lineHeight: 1.5
  small:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
  caption:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
  mono:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  row: "10px"
  block: "12px"
  card: "16px"
  composer: "20px"
  pill: "999px"
spacing:
  tool-gap: "4px"
  control-gap: "6px"
  stack: "8px"
  row-inset: "10px"
  card-gap: "12px"
  turn-gap: "10px"
  card-pad: "16px"
  gutter: "20px"
  gutter-phone: "10px"
components:
  button:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 14px"
    height: "34px"
  button-hover:
    backgroundColor: "{colors.hover}"
  button-accent:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 14px"
    height: "34px"
  button-accent-hover:
    backgroundColor: "color-mix(in srgb, #2563eb 88%, #000000)"
  button-dark:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.bg}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 14px"
    height: "34px"
  button-dark-hover:
    backgroundColor: "color-mix(in srgb, #18181b 85%, #ffffff)"
  button-disabled:
    backgroundColor: "{colors.side}"
    textColor: "{colors.soft}"
  field:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.row}"
    padding: "6px 12px"
    height: "36px"
  picker:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    typography: "{typography.small}"
    rounded: "{rounded.pill}"
    padding: "5px 10px"
    height: "34px"
  picker-hover:
    backgroundColor: "{colors.hover}"
  session-row:
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.row}"
    padding: "5px 8px"
  session-row-hover:
    backgroundColor: "{colors.hover}"
  session-row-current:
    backgroundColor: "{colors.active}"
  said-header:
    backgroundColor: "{colors.side}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    padding: "9px 14px"
  tool-row:
    textColor: "{colors.ink}"
    typography: "{typography.small}"
    rounded: "{rounded.row}"
    padding: "4px 10px"
  tool-row-hover:
    backgroundColor: "{colors.hover}"
  request-card:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "12px"
  option-list:
    rounded: "{rounded.block}"
  option:
    textColor: "{colors.ink}"
    padding: "8px 12px"
  option-hover:
    backgroundColor: "{colors.hover}"
  option-chosen:
    backgroundColor: "{colors.chosen}"
  composer:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.ink}"
    typography: "{typography.body-read}"
    rounded: "{rounded.composer}"
    padding: "6px 8px"
  notice:
    backgroundColor: "{colors.side}"
    textColor: "{colors.soft}"
    typography: "{typography.small}"
    rounded: "{rounded.block}"
    padding: "7px 12px"
  notice-error:
    textColor: "{colors.red-text}"
    typography: "{typography.small}"
    rounded: "{rounded.block}"
    padding: "7px 12px"
  panel:
    backgroundColor: "{colors.bg}"
    rounded: "{rounded.card}"
    padding: "8px"
  slash-menu:
    backgroundColor: "{colors.bg}"
    rounded: "{rounded.card}"
    padding: "6px"
---

# Design System: Claudio

## Overview

**Creative North Star: "The App You Already Know"**

Claudio is the category-standard chat app, played straight: a grey sidebar of conversations, a centred reading column, a rounded composer at the bottom. It sits alongside Claude.ai and ChatGPT and takes their craft level as its bar. Nothing in the look asks to be noticed; its job is to disappear behind the sessions, so that the only things that stand out on a screen are the ones the owner has to act on.

The surface is quiet and soft. A white ground, one step of zinc grey for the sidebar and for anything the owner said or that is merely informational, near-black text, and a single blue for the primary action, selection, links and running work. Amber is reserved for one meaning: this needs you. Structure is drawn with 1px hairlines and rounded corners, never with weight. Density is compact: small controls (34px on a pointer, 40px under a thumb), tight padding, a 15px interface size and a 16px reading size for Claude's replies, all of it scaled by a per-device text size.

This system replaced a dense, ruled, black-white-red direction that the owner rejected for its layout and its harsh look. None of that comes back: no ruled modules, no heavy lines, no red as an attention colour.

**Key Characteristics:**
- Sidebar plus one centred column of 46.25rem (740px); one layout breakpoint at 760px.
- One blue, one amber, one red, each with a fixed meaning; everything else is zinc grey.
- Pills for controls, soft rectangles for rows and cards, a 20px composer.
- Hairlines only; two soft shadows, both under layers that float.
- System fonts, sentence case, hierarchy by weight in a 12px to 18px range.
- Light and dark follow the system setting; the same tokens carry both.
- Touch is detected by pointer type, not width: 40px targets and text fields never under 16px.
- Text size is a per-device choice from 13px to 18px at the root; every type size is in rem and follows it.

## Colors

A neutral zinc scale with three signal hues, each tied to one meaning. Every colour is a custom property on `:root`; the `-dark` entries in the frontmatter are the values the same property takes under `prefers-color-scheme: dark`. `accent` and `on-accent` do not change between modes.

### Primary
- **Action Blue** (`accent`, #2563eb): the fill of the primary button, the text selection, the focus ring, the native accent of radios and checkboxes, and the dot of a running session. White (`on-accent`) is the only text that sits on it.
- **Chosen Tint** (`chosen`, #e8effd; dark #1b2740): the fill of a chosen option on a request card, always with its checked radio or checkbox. Used for nothing else.
- **Link Blue** (`accent-text`, #1d4ed8; dark #93c5fd): blue as text on a neutral ground: links in replies, text buttons, the word "working" in a session header and "running" on a tool row.

### Secondary
- **Needs-You Amber** (`amber`, #d97706; dark #f59e0b): the dot of a session that is waiting for the owner or is open in more than one place. Used for nothing else.
- **Amber Ink** (`amber-text`, #a14a00; dark #fbbf24): the words that go with that dot, "needs you" and "open in more than one place", at weight 600, in the list and in the session header.

### Tertiary
- **Failure Red** (`red-text`, #b91c1c; dark #fca5a5): the text of an error notice, a failed tool row, a failed notification opt-in.
- **Failure Hairline** (`red-line`, #fca5a5; dark #7f1d1d): the 1px border of an error notice. Errors have no fill.

### Neutral
- **Paper** (`bg`, #ffffff; dark #18181b): the ground of the session, of cards, fields, buttons and the slash menu.
- **Sidebar Zinc** (`side`, #f4f4f5; dark #111113): the sidebar, the owner's message, notices, code blocks and inline code, attachment chips, table headers, and the fill of every disabled control. In dark mode it is darker than the ground, not lighter.
- **Hover Zinc** (`hover`, #ececef; dark #232327): pointer hover on rows, default buttons, pickers, options, tool rows.
- **Selected Zinc** (`active`, #e4e4e7; dark #2e2e33): the current session row, the pressed folder, the highlighted slash command, skeleton bars, the scrollbar thumb.
- **Hairline** (`line`, #e4e4e7; dark #2e2e33): every border and divider. Same value as `active` in both modes.
- **Ink** (`ink`, #18181b; dark #f4f4f5): all primary text, and the fill of the one dark button.
- **Soft Ink** (`soft`, #63636b; dark #a1a1aa): secondary text, placeholders, group labels, the idle dot, chevrons, and the text of disabled controls. It holds at least 4.5:1 on every neutral fill it lands on.

### Named Rules
**The Amber Means You Rule.** Amber appears only where the owner has to act, and always as a dot together with words. The dot alone never carries the state.

**The Fill And Ink Rule.** A hue used as a fill and the same hue used as text are two tokens. Coloured text takes `accent-text`, `amber-text` or `red-text`; `accent` and `amber` are for fills, dots, rings and borders.

**The Grey Disabled Rule.** A disabled control is a `side` fill, a `line` border and `soft` text. It is never a faded version of its colour and never uses opacity.

## Typography

**Display Font:** none. The largest text in the app is the 18px brand word.
**Body Font:** the system sans (`system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`)
**Label/Mono Font:** the system mono (`ui-monospace, 'SF Mono', Menlo, Consolas, monospace`)

**Character:** Whatever the device already uses, at ordinary sizes. Nothing is loaded. The ramp is narrow on purpose (12px to 18px), so hierarchy comes from weight and from soft ink, not from size.

### Hierarchy
- **Headline** (650, 1.125rem / 18px, 1.5): the word "Claudio" in the sidebar, on the pairing screen and on the crash screen. One per screen.
- **Title** (600, 1rem / 16px, 1.5): the session title in the header and the short title of a question on a request card.
- **Body, reading** (400, 1rem / 16px, 1.6): Claude's replies, the text of a question in a session and the composer's text. Replies are capped by the 46.25rem column. Headings inside a reply are 650 at 1.3em, 1.15em and 1em.
- **Body** (400, 0.9375rem / 15px, 1.5): the interface default: the owner's messages, field text, empty states. Row titles are this size at 500; option labels and panel titles at 600; folder names at 550.
- **Label** (550, 0.8125rem / 13px): button text.
- **Small** (400, 0.8125rem / 13px): the meta line under a session title, tool rows, notices, picker values, option descriptions, hints. A state word or a tool name inside it is 600.
- **Caption** (400, 0.75rem / 12px): the second line of a session row and folder paths. The group labels "Today", "This week", "Earlier" and the "Result" label on an opened tool row are this size at 600 in soft ink.
- **Mono** (400, 0.8125rem / 13px, 1.5): code blocks, slash command names (600) and the typed folder path. Tool arguments, tool output and the crash stack are mono at 12px; inline code is 0.9em of its surroundings.

### Named Rules
**The Sentence Case Rule.** No uppercase, no letter-spacing, anywhere. A label is quieter because it is smaller and soft, not because it is tracked out.

**The Machine Text Rule.** Mono is for text a machine reads or wrote: code, command names, tool arguments and output, the path being typed, a stack trace. Paths that are only displayed (session header, list rows, folder lists, tool previews) stay in the sans.

## Layout

A full-height grid (`100dvh`): a 300px sidebar and one session beside it. The sidebar holds the brand and New session, the search field, the sessions grouped by recency, and the notifications state at its foot. The session is three rows: a slim header (10px 20px padding, a hairline under it), a scrolling conversation, and the composer. The conversation and the composer share one centred column of `--column` (46.25rem, 740px) with a 20px gutter. Standalone screens (pairing, loading, crash) centre one 26rem panel in the viewport.

Spacing is written as literal pixel values, not custom properties, and the same few recur: 4px between tool rows, 6px between controls in a cluster, 8px inside small groups, 10px as the inset of rows, 12px between the parts of a card, 14px between turns of the conversation, 16px as card padding, 20px as the page gutter.

There is one layout breakpoint, and the stylesheet is written phone first: the base rules are the phone, and `width >= 760px` adds the sidebar grid. On a phone the sidebar is the home screen and a session is its own screen with a round back control. The gutter is 10px, the session's details and handoff actions move into a sheet behind a round "more" control, the composer's three pickers become one settings chip that opens them in a sheet, a session's composer folds to one line while it is empty and out of use, the Commands button is dropped (typing `/` opens the same menu), and the Start button on the new-session screen takes the full width.

Spacing is tight on purpose: 10px between turns, 5px 8px inside a session row, 4px 10px inside a tool row, 9px 14px inside the owner's message, a 6px 8px composer.

The home screen has two views, switched at the right end of the sidebar's foot and remembered per device. **Status** is ordered by what needs the owner: needs-you cards first (oldest waiting first), then Working, New replies, Favorites, and Held by Claudio (idle sessions Claudio holds); each session shows once, in the first section it belongs to, and a session in none of them is left to Folders unless a search or a filter is narrowing the list, when it follows under Other matches. **Folders** is every session under its folder in a collapsible group, nothing above them. One filter button inside the search field opens the filters (Favorites, New replies, Held by anyone, Claudio or a terminal); the filters that are on show as chips under the field.

Touch is a separate axis, keyed to `pointer: coarse` and not to width. On a touch screen buttons, fields, pickers, folder rows, tool rows, options and slash commands are at least 40px tall, filter chips 34px and text buttons 32px, round icon controls are 40px squares, and every text field, picker and the composer is `max(16px, 1rem)` so iOS does not zoom into it at any text size. The composer pads its bottom by `env(safe-area-inset-bottom)`.

Long values give way in a set order instead of wrapping: titles end in an ellipsis; a path outside a tool row is cut at its head, one whole folder at a time, so the last folder or file name survives; in the session header the title of the fork gives way first, then the parent folders, then the folder's own name and the branch, and the model and the effort always show.

### Named Rules
**The One Column Rule.** Whatever is said, asked or typed in a session sits in the same 46.25rem column: messages, tool rows, request cards, notices and the composer share its edges.

## Elevation & Depth

Flat. Depth is one tonal step (the sidebar against the ground) and hairlines. Cards, rows, the composer and panels have a 1px border and no shadow. Two things float over content and are the only things with a shadow; both also keep their hairline, which is what separates them in dark mode, where a black shadow barely shows.

### Shadow Vocabulary
- **Floating control** (`box-shadow: 0 4px 14px rgb(0 0 0 / 0.16)`): the pill that hovers over the bottom of the conversation, "Jump to latest" or "Claude is waiting for you. Show the request".
- **Floating menu** (`box-shadow: 0 8px 28px rgb(0 0 0 / 0.14)`): the slash-command menu that opens above the composer, and the sheets.
- **Scrim** (`rgb(0 0 0 / 0.36)`): the backdrop behind a sheet or the image viewer.

### Named Rules
**The Floating Only Rule.** A shadow means the layer is over other content and will go away. Nothing that is part of the page has one.

## Shapes

Soft, with the radius growing with the size of the thing. Controls are pills (999px): buttons, pickers, attachment chips. Rows are 10px: session rows, tool rows, fields, folder rows, slash commands. Blocks inside a card or the column are 12px: the list of options, notices, code blocks, the argument table of a permission request. Cards are 16px: turns, request cards, panels, the slash menu. The composer is 20px. Dots, the back control and the attachment remove control are circles.

Borders are 1px in `line`. The one place a line is heavier is the focus ring, in blue (2px, offset 2px; inside the edge on an option). Icons are three inline SVG strokes at 1.5px in the current text colour: a chevron on tool rows, a back chevron, a cross to remove an attachment.

## Components

### Buttons
Small, quiet pills; one of them per group is blue.
- **Shape:** pill (999px), at least 34px tall (40px on touch), 5px 14px padding, 13px text at weight 550, never wrapping.
- **Default:** paper fill, hairline border, ink text. Used for everything that is not the primary action: Attach, Commands, Stop, Release to terminal, Deny, Dismiss.
- **Primary:** Action Blue fill and border, white text. One per group: Send, Send answer, Allow once, Take over, Start session, Pair this device.
- **Dark:** ink fill with paper text. Used once, for New session in the sidebar.
- **Hover:** default goes to Hover Zinc; primary darkens (12% black mixed in); dark lightens (15% ground mixed in). There is no transition; the change is immediate.
- **Focus:** the global ring, 2px Action Blue at 2px offset.
- **Disabled:** Sidebar Zinc fill, hairline border, soft text, `not-allowed` cursor.
- **Text button:** an underlined Link Blue phrase inside a sentence ("Clear the search"), with no fill or border.

### Pickers
- **Style:** a native `select` shaped as a pill: paper fill, hairline border, 13px text, 5px 10px padding, 34px tall. It is as wide as its chosen value (`field-sizing: content`), capped at 11rem with an ellipsis.
- **State:** Hover Zinc on hover. Three sit in the composer (model, effort, permissions); a value not yet reported reads as "Model: default".

### Chips
- **Style:** an attachment is a Sidebar Zinc pill with 13px text, the name cut at 16rem, and a round remove control (32px by 30px, 40px on touch) that turns Selected Zinc on hover.

### Cards / Containers
- **Request card:** a question where Claude asked it, or a permission request under the call that needs it. In a turn's card it is a block with a 12px radius; a request whose call the conversation does not show, such as a subagent's, stands at the end with 16px. Paper ground, hairline border, 16px radius, 16px padding, 12px between parts, no shadow and no colour. A question is its short title as a Title, then its text in markdown at the reading size and regular weight; a second question is separated by a hairline and 14px. In a question a line break is kept, and a `<name>` or `__NAME__` shows as typed. Actions sit in a row at the bottom, primary first, with a soft hint beside a disabled primary saying what is missing.
- **Answered question:** stays in its place, in the same card, and folds into the line above the answer with the rest once the answer has come: the short title, the text, then the answer in ink at 600 behind a Link Blue check. The options that were not picked open under a soft "2 other options" line. One nobody answered says "Not answered." What came after stands below it. In the opened tool summary it has no border of its own.
- **Options:** one list per question: a hairline border, 12px radius, a hairline between two rows. Each row is a full-width label wrapping a native radio or checkbox, 8px 12px padding, a 600 label over a soft 13px description, both with bold, italics and inline code only. Hover Zinc on hover; chosen, the row is filled with Chosen Tint. The last row is the owner's own answer: the same mark beside a field with no border, its text in line with the labels.
- **Option previews:** one Sidebar Zinc block, 12px radius, 8px 12px padding, under the options of a question that has them: the option's label as a 600 caption over its sketch in 12px mono, which scrolls sideways and never wraps. It shows the chosen option's, or the first one's until one is chosen, and is always as tall as the tallest.
- **Panel:** the grouping on the new-session and standalone screens: hairline border, 16px radius, 8px padding, a 600 title, rows inside.
- **Notice:** a line of state at the top of the column: Sidebar Zinc fill, 12px radius, 10px 14px padding, soft 13px text, an optional default button at its right. As an error it has no fill, a Failure Hairline border and Failure Red text, and it shows the reason as given.

### Inputs / Fields
- **Style:** paper fill, hairline border, 10px radius, 6px 12px padding, 36px tall (40px and at least 16px text on touch), soft placeholder.
- **Focus:** the border turns Action Blue and the 2px ring sits on it (offset -1px).
- **Composer:** the message field has no border of its own; it sits inside a 20px-radius hairline container with 6px 8px padding, above one row of controls (Attach, Commands, the pickers, a spacer, Stop, Send or Queue while a turn runs). It grows with its content up to 40dvh. On a phone it has a 25px radius around 4px of padding, so its corner follows the round 40px controls inside it; in a session it rests as one line (attach, the field, send, or Stop while a turn runs) and opens to the text over the row of controls when the field has focus or holds a draft. It folds again 200ms after losing focus, so a tap elsewhere lands before anything moves. When the field has focus the container's border darkens to Soft Ink; this is the one focus state that does not use the blue ring.
- **Suggested prompt:** stands in the empty field in the placeholder's place and colour, with a plain "Use" button by Send, also on the folded phone composer. It goes as soon as something is typed or attached.
- **Slash menu:** opens above the composer at its full width: paper, hairline, 16px radius, 6px padding, the floating-menu shadow. Each command is a 10px-radius row with a mono name over a soft description clamped to two lines; the highlighted one is Selected Zinc.

### Sheets
- **Sheet:** a native modal `dialog`. On a phone it rises from the bottom edge (240ms, exponential ease-out, none under reduced motion) with a 16px top radius; on a wide screen it is a centred 26rem panel. A title and a round close control head it; a tap on the scrim, Escape or the close control dismiss it. Used for the session's settings, and for its details: the whole title, then state, folder, branch, model id and forks as a soft-labelled list, then the handoff actions.
- **Image viewer:** a full-screen dialog on a fixed black ground with white controls in either theme, the image contained in the screen, browser pinch zoom, and one Save button.

### Home screen
- **Needs-you card:** a 16px card per waiting session: the dot, title and meta line at its head, then the request. A permission shows the tool, its first argument in a 3-line mono block, and Allow once, Always allow and (pushed to the far end) Deny. A single question with one answer shows its short title and its text as on the request card, at the interface size, and its options as separate full-width buttons, since a tap on one sends it. Anything longer, a question with previews, and a request in a terminal link into the session.
- **Filter button:** a round icon control at the right end of the search field; with filters on it turns ink and carries an Action Blue count badge. It opens a floating menu (paper, hairline, 16px radius, the floating-menu shadow) of checkbox rows, a "Held by" radio group under a hairline, and Clear filters.
- **Filter chip:** a 26px Selected Zinc pill (32px on touch) per filter that is on, with a cross; a tap turns that filter off.
- **View switch:** a Selected Zinc pill track holding Status and Folders; the chosen one is a paper pill with a hairline and ink text, the other soft.
- **Folder group:** a `details` with the folder name, its count, an amber dot with "needs you" when a session inside waits, and a chevron. Rows inside it do not repeat the folder.
- **Row meta:** the folder, then the state or the activity, then the time. While a session works it is one line whatever Claude is doing, and the activity gives way first, so the rows under it do not move. Times are "just now", "3 min ago", "2 h ago", "yesterday", then a date; a running turn shows a ticking clock in tabular figures, a waiting one "waiting 6 min". The current activity ("Editing bridge.py") is Link Blue.
- **Order:** a session that starts working goes to the top of Working and keeps that place until its turn ends, through any question it asks; its running subagents and workflows keep theirs. Needs you is oldest first, everything else newest first.
- **Swipe to read:** on touch, a row with a new reply drags to either side off "Mark as read" on Selected Zinc. Past 88px the ground turns Action Blue, and letting go there marks it read; short of that the row slides back.
- **Favorite:** a star toggle at the end of the line under the session's title; a starred row carries a small filled star before its title.

### Navigation
- **Session row:** a 10px-radius link with 7px 10px padding: an 8px dot column, a 500 title on one line, and a 12px soft line with the folder name and the state in words. Hover Zinc on hover, Selected Zinc when current. The focus ring is inset (offset -2px) so it is not clipped by the list.
- **State dot:** soft for idle, Action Blue for running, Needs-You Amber for waiting and for a conflict. A stored session has no dot: nothing is running it.
- **Groups:** "Today", "This week", "Earlier" as 12px 600 soft labels with 12px above.
- **Session header:** two lines, always. The title, cut with an ellipsis; then one 13px soft line: the project (the folder's own name), the model by its short name ("Opus 5.6"), the effort, the fork as a Link Blue link behind a branch icon ("4 forks" opens the details sheet), and the favorite star, separated by middle dots. A wide screen adds the state (amber or blue at 600 when it is waiting or running), the time, the parent folders and the branch, and has the handoff actions at the right. A phone leads the line with the state when the session works or needs the owner, wherever the conversation is scrolled.
- **Phone:** the list is the home screen; a session shows a 34px (40px on touch) round back control at the left of its header.

### Conversation
- **Turn:** one card per turn, 10px apart: hairline border, 16px radius, Paper. Its header is the owner's message; under a hairline comes what followed, in the order it came, inset 14px. Text, thinking, tool rows and the working line share that left edge, and times and statuses end on the right one. A chevron at the end of the header folds the card to the first line of the message and a soft line saying what it holds.
- **Owner's message:** the header of its turn's card, on Sidebar Zinc at weight 500 with 9px 14px padding, over the width of the card. Its markdown is drawn as in a reply, with line breaks kept, `<name>` as typed and code on Paper. Its time stands at the right, and with a pointer edit and copy show beside it on hover.
- **Claude's reply:** plain text in the turn's card at the reading size, no bubble and no avatar. Code blocks are Sidebar Zinc with a 12px radius; inline code is a Sidebar Zinc chip; tables are hairline-ruled and scroll sideways; a blockquote is soft text behind a 1px soft line. What Claude said on the way, before more thinking or another tool call, is the same text in Soft Ink, so the answer that ends the turn is the one in ink. Once it has come, everything on the way to it folds into the tool summary: a card inside the turn's card that recedes behind the owner's message and the answer (Sidebar Zinc at 40%, a hairline at 60%, 10px radius), with one soft `--t-xs` line ("3 steps · Read 2 · Bash · 2 messages · 1 question") that opens to the thinking, the messages, the tool rows and the question cards in order. Nothing folds before that. A turn that was stopped keeps all of it until a later answer. Folding never moves what is being read: the view holds its place, or the line it folded into.
- **Thinking:** small (`--t-sm`), italic, Soft Ink text, on the edge of the replies. It is always there in full, while Claude works and in the opened line: never a row of its own to open.
- **Tool row:** one row per tool call, 4px apart, in Soft Ink with no ground, so it weighs less than what Claude thinks and says around it: a chevron that turns 90 degrees in 150ms when the row is opened, the tool name at 600, what the call does in up to two lines (a path is whole, broken between folders), and its status at the right ("done" and "no result" in soft, "running" in Link Blue, "failed" in Failure Red). A running task has Link Blue text buttons after its status: "Background" while the turn waits on it, and "Stop". Opened, it takes a hairline border with a 10px radius and shows its arguments as a key and value list and its result in 12px mono, each scrolling inside a fixed height.
- **Turn summary:** after each finished turn, one soft 13px line ("2 files changed · 3 commands", failures in Failure Red) that opens to the files and the commands.
- **Images:** images a tool returned show as 72px thumbnails under its row; those Claude read also show in the closed tool summary's card, under its line, unless the response shows the same image; an image Claude shows with its show-image tool sits in the column at its own size (up to 60% of the screen height) with a soft caption; images the owner sent sit under their message. Any of them opens the viewer.
- **Copy:** a control in the top corner of each code block, and one with the edit control on every message. Framed 28px squares on hover; on touch, bare icons with a 36px by 40px target.
- **Drag for the time:** on touch a message shows no time and no actions, and gives them no room. Dragged to the left, it brings the time, edit and copy in from the right edge at the height of the finger; a third of the way is enough, and they stay until a tap elsewhere or a drag back. A tap on the owner's message does the same.
- **Queued message:** a card's header with no fill and a dashed Soft Ink outline, under it "Sends when this turn ends" (or "Held because the turn was stopped") and Send now, Edit, Cancel.
- **Working line:** the last thing in the card of the turn in progress: an Action Blue dot, "Working" at 600 with a slow opacity pulse (1.4s, down to 0.7), and the turn's clock at the right. The work since the last message or question stands under the word, behind a hairline that runs down from the dot, and goes above it when the next message comes. The loading skeleton and a running tool status use the same pulse. All three stop under `prefers-reduced-motion`, and the chevron turns instantly.
- **Running tray:** one row per running task, just above the composer. It is status, not history: no border, no ground, soft 13px text aligned with the composer's content; a task row turns ink on hover and opens to its tool row. The task's "Background" and "Stop" buttons stand at its right.

## Do's and Don'ts

### Do:
- **Do** keep every colour on its meaning: Action Blue for the primary action, selection, focus, links and running work; amber for "needs you"; red for a failure and its reason.
- **Do** pair the amber dot with the words "needs you" (or "open in more than one place") at weight 600 in Amber Ink, in the list and in the session header.
- **Do** give each group of actions exactly one blue button and make the rest default pills.
- **Do** draw structure with 1px `line` borders and the radius that matches the size: 999px controls, 10px rows, 12px blocks, 16px cards, 20px composer.
- **Do** disable with a `side` fill, a `line` border and `soft` text, and say beside the control what is missing.
- **Do** key touch sizes to `pointer: coarse`: 40px targets, never under 16px text in a field or picker.
- **Do** size type in rem, so the per-device text size reaches it.
- **Do** put anything new in a session inside the 46.25rem column, and let long titles and paths shorten with an ellipsis instead of wrapping.
- **Do** show an error as a red-bordered notice carrying the reason as it was given.
- **Do** define a dark value for any new colour token; dark mode follows the system and has no switch.

### Don't:
- **Don't** bring back the rejected direction: dense ruled modules, heavy rules, high contrast, black-white-red.
- **Don't** use red, or any fill colour, to call attention to a question or a permission request; a request card is a plain bordered card and amber in the list is what points to it.
- **Don't** use amber for decoration, warnings or anything other than a session that needs the owner.
- **Don't** draw a line heavier than 1px, except the 2px blue of a focus ring.
- **Don't** add a shadow to anything that is part of the page; only layers that float over content have one.
- **Don't** fade a control with opacity to disable it.
- **Don't** set text in uppercase or add letter-spacing.
- **Don't** load a webfont or set anything larger than the 18px brand word.
- **Don't** add a second layout breakpoint; the layout changes once, at 760px, written phone first.
- **Don't** add padding back for comfort; density is a choice the owner made.
- **Don't** let the dot be the only sign of a state.
