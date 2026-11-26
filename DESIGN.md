---
name: Delta
description: A chat client laid out like a chain-of-custody log, graphite ground and evidence-orange labels, where every message run is a timestamped entry.
colors:
  evidence-orange: "#ff6b1a"
  evidence-ink: "#160b04"
  evidence-text: "#ff8a47"
  link-orange: "#ffa467"
  link-orange-hover: "#ffc9a3"
  graphite-ground: "#14151a"
  graphite-raised: "#1c1e24"
  graphite-hover: "#262932"
  seal-white: "#ecebe6"
  inverse-paper: "#d9d7d0"
  muted-steel: "#a1a3ab"
  rule-steel: "#343741"
  danger-red: "#ff7a7a"
  danger-fill: "#8f1f24"
  clear-green: "#62d394"
  light-ground: "#eceef1"
  light-raised: "#ffffff"
  light-hover: "#dfe2e7"
  light-ink: "#1a1c21"
  light-evidence: "#c23d00"
  light-link: "#a33600"
  light-muted: "#555963"
  light-rule: "#c6c9d0"
typography:
  display:
    fontFamily: "Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "24px"
    fontWeight: 800
    lineHeight: 1.2
  headline:
    fontFamily: "Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "19px"
    fontWeight: 800
    lineHeight: 1.2
  heading-1:
    fontFamily: "Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "22px"
    fontWeight: 800
    lineHeight: 1.2
  heading-3:
    fontFamily: "Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "16px"
    fontWeight: 800
    lineHeight: 1.2
  ui:
    fontFamily: "Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  title:
    fontFamily: "Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 800
    lineHeight: 1.45
    letterSpacing: "0.01em"
  body:
    fontFamily: "Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Public Sans Variable, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "12px"
    fontWeight: 600
    lineHeight: 1.45
    fontFeature: "tnum"
  code:
    fontFamily: "ui-monospace, SF Mono, Cascadia Mono, Menlo, Consolas, monospace"
    fontSize: "0.9em"
    fontWeight: 400
rounded:
  sm: "4px"
  md: "8px"
  lg: "12px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  bar: "44px"
  rail: "220px"
  lane: "48px"
components:
  button-primary:
    backgroundColor: "{colors.evidence-orange}"
    textColor: "{colors.evidence-ink}"
    rounded: "{rounded.md}"
    padding: "0 18px"
    height: "44px"
  button-send:
    backgroundColor: "{colors.evidence-orange}"
    textColor: "{colors.evidence-ink}"
    rounded: "{rounded.md}"
    size: "40px"
  button-icon:
    backgroundColor: "transparent"
    textColor: "{colors.muted-steel}"
    rounded: "{rounded.md}"
    size: "40px"
  button-icon-hover:
    backgroundColor: "{colors.graphite-hover}"
    textColor: "{colors.seal-white}"
  rail-header:
    backgroundColor: "{colors.graphite-raised}"
    textColor: "{colors.seal-white}"
    typography: "{typography.title}"
    height: "44px"
    padding: "0 6px 0 12px"
  top-bar:
    backgroundColor: "{colors.graphite-raised}"
    textColor: "{colors.seal-white}"
    height: "44px"
  channel-item:
    textColor: "{colors.muted-steel}"
    height: "36px"
    padding: "0 12px"
  channel-item-active:
    backgroundColor: "{colors.graphite-hover}"
    textColor: "{colors.seal-white}"
  input-field:
    backgroundColor: "{colors.graphite-ground}"
    textColor: "{colors.seal-white}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
    height: "44px"
  composer:
    backgroundColor: "{colors.graphite-raised}"
    padding: "8px 12px"
  message-entry:
    textColor: "{colors.seal-white}"
    padding: "1px 12px"
  author-tag:
    textColor: "{colors.muted-steel}"
    rounded: "{rounded.sm}"
    padding: "0 5px"
  auth-panel:
    backgroundColor: "{colors.graphite-raised}"
    rounded: "{rounded.md}"
    width: "400px"
  context-menu:
    backgroundColor: "{colors.graphite-raised}"
    textColor: "{colors.seal-white}"
    rounded: "{rounded.md}"
    padding: "4px"
---

# Design System: Delta

## Overview

**Creative North Star: "The Custody Log"**

Delta reads like an evidence label sheet. Every run of messages is a logged entry: a 36px avatar in a 48px lane, the author name with a tabular-figure time beside it, and grouped continuation lines beneath, each revealing its time in the lane on hover or focus. Graphite ground, one committed evidence-orange, seal-white text, 1px steel rules, 8px corners (4px for tags and inline marks). The conversation is the interface; chrome stays flat, quiet and predictable.

Density is label-sheet: one-line 44px bars, 36px channel rows, 15px body text on a 1.45 line height, message lines capped at 75ch. Orange is spent on the 4px rail edge, the auth panel's top rule, primary actions, focus, selection, mentions and the active channel, and nowhere else. Privacy marks appear only where the code really does the thing, which today means the on-device ScanSeal on `/imgscan`.

Avatars are rounded squares, never circles; the world still refuses chat bubbles, per-message cards and decorative gradients. Avatars come from the user's own avatar URL or the bundled mark; no remote default image is ever requested. Dark is the default; a light theme remaps the same roles.

**Key Characteristics:**
- Avatar lane (48px) on every message run, with tabular times kept on the name line and revealed on continuations.
- One committed accent, evidence-orange, as the 4px rail edge and on primary actions.
- Flat tonal layering with 1px rules; shadows only on floating menus.
- Public Sans Variable throughout, tabular figures for time and numbers, system mono for code.
- 44px touch-safe bars and fields, with a coarse-pointer bump for channel rows.

## Colors

A graphite ground lit by a single evidence-orange, with warm seal-white text and steel neutrals; state colours are reserved for offline, error and the scan result.

### Primary
- **Evidence Orange** (#ff6b1a dark, #c23d00 light): 4px rail edge, auth panel top rule, primary and send buttons, focus outline, selection, caret, accent-color. Text on it is **Evidence Ink** (#160b04 dark, #ffffff light).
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
- **Clear Green** (#62d394 dark, #17703d light): the scan "clear" result only.

### Named Rules
**The Legacy Contract Rule.** Seven variables are a public contract that users override through the `appearance.css` setting: `--background-color`, `--higher-color`, `--background-hover`, `--other-background`, `--text-color`, `--link-color`, `--link-hover`. They must keep their names and roles. New tokens (`--accent`, `--accent-ink`, `--accent-soft`, `--accent-text`, `--muted`, `--rule`, `--danger`, `--danger-fill`, `--ok`) derive from or sit beside them; never rename or repurpose a legacy variable.

**The One Orange Rule.** Orange marks where to act or where you are: rail edge, primary action, focus, mention, active channel. Nothing decorative takes it.

**The Both Themes Rule.** Every colour is a variable defined for dark and for `.light`; components never hard-code a hex.

## Typography

**Display / Body Font:** Public Sans Variable (self-hosted via `@fontsource-variable/public-sans`, with system-ui fallbacks)
**Mono Font:** system mono (`ui-monospace`, SF Mono, Cascadia Mono, Menlo, Consolas) for code, pre and kbd

**Character:** One grotesque, carried by weight (400, 600, 700, 800) rather than by a second family. Time and counts use tabular figures so the gutter lines up.

### Hierarchy
- **Display** (800, 24px, 1.2): the landing and `/imgscan` titles.
- **Headline** (800, 19px, 1.2): message `h2` and empty-state titles. Message `h1` is 22px and `h3` is 16px (Heading 1 and Heading 3).
- **Title** (800, 15px, 0.01em tracking): rail header and auth panel header, on raised graphite.
- **Body** (400, 15px, 1.45): message text, capped at 75ch; channel and member names at 600-700.
- **Label** (600, 12px, tabular figures): message times, date separators, ScanSeal. Form labels use the 14px UI step at 600.
- **UI** (400, 14px, 1.45): form fields, helper text, notices and secondary lines.
- **Code** (mono, 0.9em): inline code in a raised 2px-cornered box.

### Named Rules
**The Seven-Step Rule.** Type sizes come from the ramp tokens `--fs-label` 12, `--fs-ui` 14, `--fs-body` 15, `--fs-h3` 16, `--fs-h2` 19, `--fs-h1` 22 and `--fs-display` 24, never from literal pixel values. Add a step here before adding one in code.
**The Tabular Time Rule.** Time and aligned numbers use tabular figures (`time`, `.tnum`).

**The No Tiny Type Rule.** The working floor is 12px. Smaller sizes in the build (10px tag, 11px small text) are carried defects, not tokens.

## Layout

A rail, a bar, a log, a composer. At 800x600: 220px channel rail (resizable and pinnable on desktop, full width below 440px, swipeable on touch) | 44px one-line top bar (menu, guild / channel, members) | message log | composer docked at the bottom with a GIF tag, the input and send at the right. The channel rail is pinned by default at 760px and wider. Members are a drawer.

Message entries are a two-column grid: a 64px time gutter (stamp at 12px, right-aligned, with a 1px rule at its edge) and the content column with a 12px inset. A lead line adds 8px top padding; continuation lines keep their stamp in dimmed Muted Steel (full on hover or focus), on every pointer type. Date separators are 1px rules with a gutter-aligned lead-in. Spacing is a 4/6/8/12/16px rhythm. Bars and fields are 44px (icon buttons 40px, rail buttons 36px, channel rows 36px, 44px on coarse pointers). Breakpoint: 440px for full-width menus; `pointer: coarse` for touch sizing.

## Elevation & Depth

Flat tonal layering. Depth is the ground, the raised graphite and 1px rules; nothing at rest casts a shadow. Only floating surfaces (context menu, GIF panel) take a soft black shadow, and the keyboard focus ring is a 2px orange outline.

### Shadow Vocabulary
- **Float** (`box-shadow: 0 8px 24px rgb(0 0 0 / 0.3)`): context menu and the GIF panel, which sit over the log.

### Named Rules
**The Flat-By-Default Rule.** Surfaces separate by tone and rule. A shadow means "floating above the log" and nothing else.

## Shapes

Square-cornered and label-like. Controls, panels, menus and images use a 4px radius; tags, inline code, mentions, menu items and the ScanSeal use 2px; scrollbar thumbs are square. Every container edge is a 1px Rule Steel border. The ScanSeal is a two-cell stamp (state | "on device") with a 1.5 degree tilt as its only flourish.

## Components

### Buttons
- **Shape:** 4px corners (4px).
- **Primary:** Evidence Orange fill, Evidence Ink text, 700 weight, 44px tall, 18px side padding. Hover brightens by 10%, active dims 5%, disabled 60% opacity.
- **Send:** a 40px square orange button at the composer's right edge; the one primary action in the chat view.
- **Icon / tool:** 40px, transparent with a transparent 1px border, Muted Steel icon; hover fills Graphite Hover and lifts the icon to seal white; disabled 45%. The GIF tool is a bordered 12px "GIF" text tag.
- **Link button:** no box, Link Orange, underlined.

### Inputs / Fields
- **Style:** Graphite Ground fill, 1px Rule Steel border, 4px corners, 44px min height, 10px 12px padding.
- **Focus:** border and a 2px outline in orange. Hover darkens the border to Muted Steel.
- **Error:** Danger Red border on invalid input; form errors are a bordered 1px Danger Red block with red text.
- The composer input is the same field, growing up to 300px, with a placeholder in Muted Steel.

### Navigation
- **Rail:** 220px raised graphite, 1px right rule. A 4px solid orange edge runs the full height on the left. The header is a 44px raised strip with a bottom rule and a 15px 800 title. Channel rows are 36px, muted until hover; the active row takes the accent-soft fill, bold seal-white text and an orange icon. An account strip at the bottom (52px, ground colour, top rule). A 10px resize grip tints orange on hover.
- **Top bar:** 44px raised, bottom rule, `guild / #channel` with the channel in 700 seal white and the guild in muted steel, separated by a rule-coloured slash.

### Message entry (signature)
The custody gutter. A 64px stamp column in Muted Steel 12px tabular figures, then the author line (name at 700 on a square 1px-ruled tag, BOT as a second tag in Muted Steel, no avatar), then message content. Hover or focus-within shades the entry in Graphite Hover. Embedded images get a 1px rule and 4px corners. Quotes use a 2px left rule; spoilers blur until hover or focus.

### ScanSeal (signature)
A two-cell stamp with a 1px current-colour border: state in 800 uppercase 12px with 0.06em tracking, then "on device". Muted while scanning, Clear Green when clear, Danger Red when flagged. It appears only where the on-device scan really ran (`/imgscan`), never on chat images.

### Auth panel
A 400px raised panel with a 1px rule, square corners, a 4px orange top rule, a neutral 700 header row and a 16px-gap form.

### Context menu
Raised graphite, 1px rule, 4px corners, Float shadow, 34px items with 2px corners, danger items in Danger Red. Opens with a 120ms scale-and-fade.

### Motion
Ease-out `cubic-bezier(0.22, 1, 0.36, 1)`. Hover transitions run 0.1-0.15s, the rail slides in 0.28s, the jump-to-message pulse is two orange pulses over 2s, spinners are 0.9s linear. `prefers-reduced-motion` collapses all of it.

## Do's and Don'ts

### Do:
- **Do** keep orange to the rail edge, primary and send actions, focus, selection, mentions and the active channel.
- **Do** put time in the 64px tabular gutter and keep authors on a name-and-tag line.
- **Do** use only the variables in `app.scss`, including both themes, and keep the seven legacy variables intact.
- **Do** keep 1px Rule Steel borders and 4px corners (2px for tags and inline marks).
- **Do** keep tap targets at 40-44px and focus visible as a 2px orange outline.
- **Do** show a privacy mark only where the code does it: the ScanSeal on `/imgscan`.
- **Do** name component classes with words that are not utility-like. The UnoCSS svelte-scoped plugin hashes bare class names that match utilities (`me`, `ring`, `grid`, `start`), which breaks the selector. Use `entry`, `stamp`, `rail`, `grip`, `tool`, and the like.

### Don't:
- **Don't** use circular avatars, per-message cards or chat bubbles.
- **Don't** put the ScanSeal, or any "on device" claim, on chat images.
- **Don't** rename, remove or repurpose `--background-color`, `--higher-color`, `--background-hover`, `--other-background`, `--text-color`, `--link-color`, `--link-hover`.
- **Don't** hard-code hex values in components.
- **Don't** add shadows to resting surfaces.
- **Don't** introduce a second typeface or a system display face.
- **Don't** use type below 12px for new work.
