---
version: 1
slug: "src-routes-channels"
primary_target: "src/routes/channels"
related_targets: []
---

# Surface: channel chat (src/routes/channels/**) and shell

Mode: Operate. Whole client is redesigned (auth, shell, chat, menus); this brief anchors the world.

## Audience / task
Privacy-minded technical users reading and answering messages in guild channels, desktop (800x600 default window) and Android.

## Direction contract
THESIS: Every run of messages is a logged entry. A fixed tabular-figure gutter holds time, the author sits on a tag, and privacy marks appear only where the code really does the thing. Refuses the avatar-bubble Discord clone.
OWN-WORLD: Graphite ground (light theme kept), evidence-orange committed as the shell rail edge, unread, mention and focus colour, seal-white labels, state colours for offline/error. One self-hosted grotesque with tabular figures, system mono for code. Square-cornered tags, 1px rules, label-sheet density.
STORY: The user knows where channels, log and composer are within a second, reads who said what and when without hover, and sees an honest "on device" seal only where the local NSFW scan really ran (today the /imgscan result; chat images are not scanned).
FIRST VIEWPORT: 800x600: 220px channel rail with 4px orange edge | 40px one-line channel header (menu, guild/#channel, members) | message log with 64px time gutter, tag-style author line, grouped continuation lines | composer docked bottom with attach, emoji, send. Members stay a drawer. Primary action (send) bottom right.
FORM: Custody Log, assigned by the roll (position 5 of my grounded list), seed:f8b0da81e14e25f3. Signature move: the numbered-time custody gutter on message runs, plus a ScanSeal component for the scan result (not shown on chat images).
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved
Emoji picker has no behavior; /terms page absent from repo. Roll ran degraded (no challengers, no quality-bar boards).
