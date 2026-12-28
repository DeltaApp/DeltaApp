---
name: Delta
description: A chat client laid out like a chain-of-custody log, graphite ground and evidence-orange labels, where every message run is a timestamped entry.
colors:
  evidence-orange: '#ff6b1a'
  evidence-ink: '#160b04'
  evidence-text: '#ff8a47'
  link-orange: '#ffa467'
  link-orange-hover: '#ffc9a3'
  graphite-ground: '#14151a'
  graphite-raised: '#1c1e24'
  graphite-hover: '#262932'
  seal-white: '#ecebe6'
  inverse-paper: '#d9d7d0'
  muted-steel: '#a1a3ab'
  rule-steel: '#343741'
  danger-red: '#ff7a7a'
  danger-fill: '#8f1f24'
  clear-green: '#62d394'
  light-ground: '#eceef1'
  light-raised: '#ffffff'
  light-hover: '#dfe2e7'
  light-ink: '#1a1c21'
  light-evidence: '#c23d00'
  light-link: '#a33600'
  light-muted: '#555963'
  light-rule: '#c6c9d0'
  pink-ground: '#4a0529'
  pink-raised: '#840a4a'
  pink-hover: '#640739'
  pink-text: '#fff0f7'
  pink-muted: '#eeb2cf'
  pink-rule: '#e06aa6'
  pink-accent: '#f472b6'
  pink-ink: '#3a0621'
  pink-light-ground: '#fdf0f7'
  pink-light-raised: '#f9a8d4'
  pink-light-hover: '#fbcfe8'
  pink-light-servers: '#f472b6'
  pink-light-text: '#33061d'
  pink-light-muted: '#74284f'
  pink-light-rule: '#b2357a'
  pink-light-accent: '#840a4a'
typography:
  display:
    fontFamily: 'Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '24px'
    fontWeight: 800
    lineHeight: 1.2
  headline:
    fontFamily: 'Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '19px'
    fontWeight: 800
    lineHeight: 1.2
  heading-1:
    fontFamily: 'Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '22px'
    fontWeight: 800
    lineHeight: 1.2
  heading-3:
    fontFamily: 'Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '16px'
    fontWeight: 800
    lineHeight: 1.2
  ui:
    fontFamily: 'Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '14px'
    fontWeight: 400
    lineHeight: 1.45
  title:
    fontFamily: 'Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '15px'
    fontWeight: 800
    lineHeight: 1.45
    letterSpacing: '0.01em'
  body:
    fontFamily: 'Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '15px'
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: 'Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    fontSize: '12px'
    fontWeight: 600
    lineHeight: 1.45
    fontFeature: 'tnum'
  code:
    fontFamily: 'ui-monospace, SF Mono, Cascadia Mono, Menlo, Consolas, monospace'
    fontSize: '0.9em'
    fontWeight: 400
rounded:
  sm: '4px'
  md: '8px'
  lg: '12px'
spacing:
  xs: '4px'
  sm: '8px'
  md: '12px'
  lg: '16px'
  bar: '48px'
  servers: '72px'
  rail: '240px'
  lane: '48px'
components:
  button-primary:
    backgroundColor: '{colors.evidence-orange}'
    textColor: '{colors.evidence-ink}'
    rounded: '{rounded.md}'
    padding: '0 18px'
    height: '44px'
  button-send:
    backgroundColor: '{colors.evidence-orange}'
    textColor: '{colors.evidence-ink}'
    rounded: '{rounded.md}'
    size: '40px'
  button-icon:
    backgroundColor: 'transparent'
    textColor: '{colors.muted-steel}'
    rounded: '{rounded.md}'
    size: '40px'
  button-icon-hover:
    backgroundColor: '{colors.graphite-hover}'
    textColor: '{colors.seal-white}'
  rail-header:
    backgroundColor: '{colors.graphite-raised}'
    textColor: '{colors.seal-white}'
    typography: '{typography.title}'
    height: '48px'
    padding: '0 12px 0 16px'
  server-tile:
    backgroundColor: '{colors.graphite-raised}'
    textColor: '{colors.seal-white}'
    rounded: '{rounded.lg}'
    size: '44px'
  top-bar:
    backgroundColor: '{colors.graphite-raised}'
    textColor: '{colors.seal-white}'
    height: '48px'
  channel-item:
    textColor: '{colors.muted-steel}'
    height: '36px'
    padding: '0 12px'
  channel-item-active:
    backgroundColor: '{colors.graphite-hover}'
    textColor: '{colors.seal-white}'
  input-field:
    backgroundColor: '{colors.graphite-ground}'
    textColor: '{colors.seal-white}'
    rounded: '{rounded.md}'
    padding: '10px 12px'
    height: '44px'
  composer:
    backgroundColor: '{colors.graphite-raised}'
    padding: '8px 12px'
  message-entry:
    textColor: '{colors.seal-white}'
    padding: '1px 12px'
  author-tag:
    textColor: '{colors.muted-steel}'
    rounded: '{rounded.sm}'
    padding: '0 5px'
  auth-panel:
    backgroundColor: '{colors.graphite-raised}'
    rounded: '{rounded.md}'
    width: '400px'
  context-menu:
    backgroundColor: '{colors.graphite-raised}'
    textColor: '{colors.seal-white}'
    rounded: '{rounded.md}'
    padding: '4px'
---

# Design System: Delta

## Overview

**Creative North Star: "The Custody Log"**

Delta reads like an evidence label sheet. Every run of messages is a logged entry: a 36px avatar in a 48px lane, the author name with a tabular-figure time beside it, and grouped continuation lines beneath, each revealing its time in the lane on hover or focus. Graphite ground, one committed evidence-orange, seal-white text, 1px steel rules, 8px corners (4px for tags and inline marks). The conversation is the interface; chrome stays flat, quiet and predictable.

The frame around it is the one people know from Discord, on the maintainers' request: servers on a rail at the far left, the channels of the open one (or the direct messages) beside it, the chat, and the members at the right. Channels and direct messages are the same screen with other content: same bar, same message rows, same composer.

Density is label-sheet: one-line 48px bars, 36px channel rows, 15px body text on a 1.45 line height, message lines capped at 75ch. Orange is spent on the mark of the open server, the auth panel's top rule, primary actions, focus, selection, mentions and the active channel, and nowhere else. Privacy marks appear only where the code really does the thing, which today means the on-device ScanSeal: on `/imgscan`, and on chat images for people who switched scanning on.

Avatars are rounded squares, never circles; the world still refuses chat bubbles, per-message cards and decorative gradients. Avatars come from the user's own avatar URL or the bundled mark; no remote default image is ever requested. Dark is the default; a light theme remaps the same roles.

**Key Characteristics:**

- Avatar lane (48px) on every message run, with tabular times kept on the name line and revealed on continuations.
- One committed accent, evidence-orange, for where you are (server, channel, conversation) and on primary actions.
- Flat tonal layering with 1px rules; shadows only on what floats.
- Public Sans Variable throughout, tabular figures for time and numbers, system mono for code.
- 44px touch-safe bars and fields, with a coarse-pointer bump for channel rows.

## Colors

A graphite ground lit by a single evidence-orange, with warm seal-white text and steel neutrals; state colours are reserved for offline, error and the scan result.

### Primary

- **Evidence Orange** (#ff6b1a dark, #c23d00 light): the mark of the open server, auth panel top rule, primary and send buttons, focus outline, selection, caret, accent-color. Text on it is **Evidence Ink** (#160b04 dark, #ffffff light).
- **Evidence Text Orange** (#ff8a47 dark, #b03600 light): orange used as text or icon on the ground, namely mentions, the active channel icon and the `#` marker in the top bar. Mention and active-row fills are a 16% (dark) / 12% (light) mix of the accent into the ground.
- **Link Orange** (#ffa467, hover #ffc9a3 dark; #a33600, hover #7a2800 light): underlined links.

### Neutral

- **Graphite Ground** (#14151a dark, #eceef1 light): page ground, input fields, account strip.
- **Graphite Raised** (#1c1e24 dark, #ffffff light): rail, top bar, composer, auth panel, menus, inline code.
- **Graphite Hover** (#262932 dark, #dfe2e7 light): hover and focus-within rows, icon-button hover.
- **Seal White** (#ecebe6 dark, #1a1c21 light): body text.
- **Inverse Paper** (#d9d7d0 dark, #1a1c21 light): the inverse surface variable.
- **Muted Steel** (#a1a3ab dark, #555963 light): timestamps, placeholders, inactive channels, tag text, sub text.
- **Rule Steel** (#343741 dark, #c6c9d0 light): every 1px border and divider.

### State

- **Danger Red** (#ff7a7a dark, #b3191f light): errors, invalid fields, destructive menu items; **Danger Fill** (#8f1f24) for solid error fills.
- **Clear Green** (#62d394 dark, #17703d light): the scan "clear" result, and a safety number that was compared.

### Pink, on s.ily.cat

The "silly version" keeps the pink of its old site: `#840a4a`, `#640739`, `#f472b6` and `#f9a8d4` were that palette, the other shades are made to go with them. Same roles, same layout, other values, in both themes. Everywhere else (deltaapp.net, the desktop and mobile apps, a self-hosted copy) nothing changes.

- **Who gets it:** `static/theme-init.js` compares the host name, in the `<head>` before anything is painted, and sets the class `pink` on `<html>`. The palette is `.pink body` and `.pink body.light` in `app.scss`, and `PINK` in `appearance.ts` for the colour editor. People's own colours win as they do in the other palette.
- **The frame is the old ground.** Lists, bars, cards and menus are #840a4a (dark) and #f9a8d4 (light); the log and fields are a much darker or much lighter shade, so long text stays calm. The light server rail is #f472b6.
- **A selected row opens onto the page:** `--accent-soft` is the ground itself. Mentions therefore take the raised colour.
- **Three tokens only pink sets,** each with the usual colour as the fallback where it is used: `--servers-ground` (server rail), `--code-ground` (code, as its colours can't be read on the raised pink) and `--spoiler-ground`.
- **Contrast:** `tests/pink.test.mts` works out every pair of text and ground, 4.5:1 for text and code, 3:1 for marks, focus rings and the edges of fields and buttons. A new pair belongs into that list.

### Games

`/games` and everything in `src/lib/games` has a palette of its own, set on `.games` in `games.scss`: ink and cold stone with a pale light (`--g-bg` #0c0f17, `--g-panel`, `--g-raised`, `--g-line`, `--g-text`, `--g-muted`, `--g-accent` #a9cbe0, `--g-good`, `--g-bad`, `--g-gold` for records only). It is the same in light and dark mode and ignores the person's own colours. Type, spacing, corners, buttons and focus rings are the app's. Models are pixel art drawn in code, and a game sizes itself by the container `game`, never by the viewport.

### Named Rules

**The Legacy Contract Rule.** Seven variables are a public contract that users override through the `appearance.css` setting: `--background-color`, `--higher-color`, `--background-hover`, `--other-background`, `--text-color`, `--link-color`, `--link-hover`. They must keep their names and roles. New tokens (`--accent`, `--accent-ink`, `--accent-soft`, `--accent-text`, `--muted`, `--rule`, `--danger`, `--danger-fill`, `--ok`) derive from or sit beside them; never rename or repurpose a legacy variable.

**The One Orange Rule.** Orange marks where to act or where you are: open server, primary action, focus, mention, active channel, and the line where you left off reading. Nothing decorative takes it. On s.ily.cat pink takes its place, by the same rule.

**The Both Themes Rule.** Every colour is a variable defined for dark and for `.light`, and for both again in the pink palette; components never hard-code a hex. The games are the one exception.

## Typography

**Display / Body Font:** Public Sans Variable (self-hosted via `@fontsource-variable/public-sans`, with system-ui fallbacks)
**Mono Font:** system mono (`ui-monospace`, SF Mono, Cascadia Mono, Menlo, Consolas) for code, pre and kbd

**Character:** One grotesque, carried by weight (400, 600, 700, 800) rather than by a second family. Time and counts use tabular figures so the times in the lane line up.

### Hierarchy

- **Display** (800, 24px, 1.2): the landing and `/imgscan` titles.
- **Headline** (800, 19px, 1.2): message `h2` and empty-state titles. Message `h1` is 22px and `h3` is 16px (Heading 1 and Heading 3).
- **Title** (800, 15px, 0.01em tracking): rail header and auth panel header, on raised graphite.
- **Body** (400, 15px, 1.45): message text, capped at 75ch; channel and member names at 600-700.
- **Label** (600, 12px, tabular figures): message times, date separators, ScanSeal. Form labels use the 14px UI step at 600.
- **UI** (400, 14px, 1.45): form fields, helper text, notices and secondary lines.
- **Code** (mono, 0.9em): inline code in a raised box with 4px corners.

### Named Rules

**The Seven-Step Rule.** Type sizes come from the ramp tokens `--fs-label` 12, `--fs-ui` 14, `--fs-body` 15, `--fs-h3` 16, `--fs-h2` 19, `--fs-h1` 22 and `--fs-display` 24, never from literal pixel values. Add a step here before adding one in code.
**The Tabular Time Rule.** Time and aligned numbers use tabular figures (`time`, `.tnum`).

**The No Tiny Type Rule.** The working floor is 12px.

## Layout

Servers, channels, chat, members. 72px server rail | 240px channel list (resizable; the button in the top bar hides it, and it is shown by default from 760px) | 48px top bar over the log and the composer | 240px member list from 1100px, a drawer below that. Up to 700px wide the servers and channels slide over the chat together, by button or swipe, with a dimmed chat behind; the list of direct messages with none open takes the whole screen. Everything is in the flow of one flex row, nothing is measured in script.

Message entries are a two-column grid: a 48px lane (`--lane-w`) and the content. The first message of a run has the 36px avatar in the lane; the ones after it have their time there (12px, Muted Steel, right-aligned) on hover and focus, and always where there is no hover. A run stands 8px below the one before it. Date separators are 1px rules whose lead-in is as wide as the lane; they say Today, Yesterday or the date, in channels and direct messages alike, and a new day starts a new run. Spacing is a 4/6/8/12/16px rhythm. Bars are 48px and fields 44px (icon buttons 40px, channel rows 36px, 44px on coarse pointers). Breakpoints: 700px and 1100px, both in `src/lib/drawers.svelte.ts`; `pointer: coarse` for touch sizing.

## Elevation & Depth

Flat tonal layering. Depth is the ground, the raised graphite and 1px rules; nothing at rest casts a shadow. Only floating surfaces take a soft black shadow, and the keyboard focus ring is a 2px orange outline.

### Shadow Vocabulary

- **Float** (`0 8px 24px rgb(0 0 0 / 0.3)`): menus.
- **Panel** (`0 12px 32px rgb(0 0 0 / 0.32)`): dialogs, and the emoji and GIF panels.
- **Note** (`0 6px 18px rgb(0 0 0 / 0.25)`): notices and the connection banner.

### Named Rules

**The Flat-By-Default Rule.** Surfaces separate by tone and rule. A shadow means "floating above the rest" and nothing else.

## Shapes

Label-like, with small corners from three tokens: 4px (`--radius-sm`) for tags, inline code, mentions, menu items and the ScanSeal; 8px (`--radius`) for buttons, fields, menus, code blocks and message rows; 12px (`--radius-lg`) for dialogs, notices, floating panels, message images and server tiles. The auth panel and scrollbar thumbs are square. Every container edge is a 1px Rule Steel border. The ScanSeal is a two-cell stamp (state | "on device") with a 1.5 degree tilt as its only flourish.

## Components

### Buttons

- **Shape:** 8px corners.
- **Primary:** Evidence Orange fill, Evidence Ink text, 700 weight, 44px tall, 18px side padding. Hover brightens by 10%, active dims 5%, disabled 60% opacity.
- **Send:** a 40px square orange button at the composer's right edge; the one primary action in the chat view.
- **Icon / tool:** 40px, transparent with a transparent 1px border, Muted Steel icon; hover fills Graphite Hover and lifts the icon to seal white; disabled 45%. The GIF tool is a bordered 12px "GIF" text tag.
- **Link button:** no box, Link Orange, underlined.

### Inputs / Fields

- **Style:** Graphite Ground fill, 1px Rule Steel border, 8px corners, 44px min height, 10px 12px padding.
- **Focus:** border and a 2px outline in orange. Hover darkens the border to Muted Steel.
- **Error:** Danger Red border on invalid input; form errors are a bordered 1px Danger Red block with red text.
- The composer input is the same field, growing up to 300px, with a placeholder in Muted Steel. From 3600 characters on a 12px count stands in it (`3642/4000`); over the limit it says in Danger Red how many are too many, and Send is off.

### Navigation

- **Server rail:** 72px, darker than the ground (`--servers-shade`). 44px rounded-square tiles with the server's icon or up to three initials; direct messages first, a dashed "Add a server" tile last. A 4px mark at the edge of the rail says more than a tooltip can: a dot for something new, taller on hover, full and orange for the open one. Mentions are counted on the tile.
- **Channel list:** 240px raised graphite, 1px right rule. The header is a 48px strip with the server's name (15px, 800) that opens the server menu. Rows are inset, 36px, 8px corners, muted until hover; the active row takes the accent-soft fill, bold seal-white text and an orange icon. A row with unread messages is bold seal white with their number at the right; when some of them mention you, the badge is orange and counts those, as `@2`. Numbers end at 99+. An account strip at the bottom (52px, ground colour, top rule). An 8px resize grip tints orange on hover.
- **Direct messages:** the same list with a 32px avatar, the name and one line of the last message.
- **Top bar:** 48px raised, bottom rule: the button for the channel list, `# channel` in 700 seal white (or avatar, name and handle), then what belongs to this chat.
- **Members:** 240px raised graphite, 1px left rule, 44px rows with a 32px avatar; a crown for the owner, a BOT tag. A row opens the user menu.
- **Not sent:** a 16px warning triangle in Danger Red after the name of a channel or conversation that holds a message that was not sent.
- **Drawers and the keyboard:** a list that slides over the chat takes the focus when it opens and gives it back to its button when it closes. Opening something from a list leaves the focus there.
- **From another server:** people have their domain behind the name in Muted Steel at normal weight (`noro` **@b.example**), everywhere, and a server has a 20px globe at the top corner of its tile and `b.example` in 12px under its name. When there is no room the name gives way first, then the beginning of the domain, never its end.
- **Invite:** the tile, name, number of members and domain of a server in a bordered row, with _Join_ at its right.

### Message entry (signature)

The custody lane. The 48px lane with the avatar or the time (see Layout), then the author line (name at 700, BOT as a 1px-ruled tag in Muted Steel, then the time in 12px tabular figures), then the message. Hover or focus-within shades the entry in Graphite Hover. Embedded images get a 1px rule and 12px corners. Quotes use a 2px left rule; spoilers blur until hover or focus. A 28px "⋯" button at the right edge (40px wide on touch) opens the same menu as a right-click: it is there on hover, after a tap and with keyboard focus. Of all these buttons Tab stops only at the one of the newest message; the arrow keys lead to the others. Names open the user menu.

A message whose author the server could not prove yet has a 12px Muted Steel line with a shield under it: "Not confirmed: …".

### Unread messages in a log

The line "New messages" is the day separator in orange, above the first unread message, which starts a run of its own. It stays where it is until the chat is left. While it is out of sight further up, a raised 40px bar with an orange bottom rule lies over the top of the log: how many messages are new, _Jump to the first_, and a button that sends it away. It mirrors the bar at the other end that leads back to the present. Both are the same in channels and direct messages.

### ScanSeal (signature)

A two-cell stamp with a 1px current-colour border: state in 800 uppercase 12px with 0.06em tracking, then "on device". Muted while scanning, Clear Green when clear, Danger Red when flagged. It appears only where the on-device scan really ran: on `/imgscan`, and on chat images for people who switched scanning on in Settings.

### Auth panel

A 400px raised panel with a 1px rule, square corners, a 4px orange top rule, a neutral 700 header row and a 16px-gap form.

### Context menu

Raised graphite, 1px rule, 8px corners, Float shadow, 34px items with 4px corners, danger items in Danger Red. Opens with a 120ms scale-and-fade.

### Dialogs

Raised graphite, 1px rule, 12px corners, 440px at most, over a 50% black backdrop. The title says what is about to happen to whom ("Remove mira from Delta HQ?"), then one or two muted sentences on what that means, then the actions at the right: a bordered button to go back, and the one that does it, in Danger Fill when something is taken away and in orange otherwise. What cannot be undone asks for the name to be typed. An error stands above the actions, in the dialog. `Dialog.svelte` is the frame. The browser's own `confirm()` and `alert()` are not used.

### Notices

What happened by itself (the connection was lost, the open server is gone) floats centred under the top bar and moves nothing: raised graphite, 1px rule (Danger Red for the connection), 12px corners. It stays until it is over, dismissed, or the reader goes on.

### Motion

Ease-out `cubic-bezier(0.22, 1, 0.36, 1)`. Hover transitions run 0.1-0.15s, the rail slides in 0.28s, the jump-to-message pulse is two orange pulses over 2s, spinners are 0.9s linear. `prefers-reduced-motion` collapses all of it.

## Do's and Don'ts

### Do:

- **Do** keep orange to the open server, primary and send actions, focus, selection, mentions, the active channel and the line above the first unread message.
- **Do** keep the avatar in the 48px lane, and the time in tabular figures beside the name.
- **Do** use only the variables in `app.scss`, including both themes, and keep the seven legacy variables intact.
- **Do** keep 1px Rule Steel borders and 8px corners (4px for tags and inline marks, 12px for dialogs and notices).
- **Do** keep tap targets at 40-44px and focus visible as a 2px orange outline.
- **Do** show a privacy mark only where the code does it: the ScanSeal on an image that was scanned.

### Don't:

- **Don't** use circular avatars, per-message cards or chat bubbles.
- **Don't** put the ScanSeal, or any "on device" claim, on chat images that were not scanned.
- **Don't** rename, remove or repurpose `--background-color`, `--higher-color`, `--background-hover`, `--other-background`, `--text-color`, `--link-color`, `--link-hover`.
- **Don't** hard-code hex values in components.
- **Don't** add shadows to resting surfaces.
- **Don't** introduce a second typeface or a system display face.
- **Don't** use type below 12px for new work.
