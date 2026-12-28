---
version: 1
slug: "src-routes-channels"
primary_target: "src/routes/(chat)/channels"
related_targets: []
---

# Surface: channel chat (src/routes/(chat)/channels/**) and shell

Mode: Operate. Whole client is redesigned (auth, shell, chat, menus); this brief anchors the world.

## Audience / task
Privacy-minded technical users reading and answering messages in guild channels, desktop (800x600 default window) and Android.

## Direction contract
THESIS: Every run of messages is a logged entry, and privacy marks appear only where the code really does the thing. The frame around it follows Discord on the maintainers' request (servers | channels or direct messages | chat | members); colours, type and shapes stay Delta's.
OWN-WORLD: Graphite ground (light theme kept), evidence-orange committed as the shell rail edge, unread, mention and focus colour, seal-white labels, state colours for offline/error. One self-hosted grotesque with tabular figures, system mono for code. Square-cornered tags, 1px rules, label-sheet density.
STORY: The user knows where channels, log and composer are within a second, reads who said what and when without hover, and sees an honest "on device" seal only where the local NSFW scan really ran (the /imgscan result, and chat images for people who switched scanning on).
FIRST VIEWPORT: 800x600: 72px server rail | 240px channel list | 48px bar (list button, #channel, members) over the message log and the docked composer (emoji, GIF, send). Members are a drawer here and a 240px column from 1100px. Primary action (send) bottom right.
FORM: Custody Log, assigned by the roll (position 5 of my grounded list), seed:f8b0da81e14e25f3. Signature move: the custody lane on message runs (avatar, then the times), plus a ScanSeal component for the scan result.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved
/terms is a placeholder. Roll ran degraded (no challengers, no quality-bar boards).
