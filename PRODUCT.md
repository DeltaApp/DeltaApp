# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users

Privacy-minded, technical people who prefer open-source software and want a chat client they can trust and read the source of. They use it for ongoing conversations in guilds (servers) with text channels, on desktop and on Android. (Audience confirmed by the maintainer in this session.)

## Product Purpose

Delta is a cross-platform chat client (SvelteKit + Tauri, desktop and Android) for Delta servers: Delta's own at api.deltaapp.net, or one that somebody else hosts. People sign in, move between guild channels, read and send messages, share GIFs and images, see members, and get mention notifications. Success is a conversation that is fast to read, quick to answer, and never in the way.

The project is on standby while a Delta rewrite proceeds; this redesign is for the current client.

## Positioning

An open-source chat client. Verified in code: it bundles an on-device image classifier (nsfwjs / TensorFlow.js WASM, local model, no third-party call) and exposes it as a standalone scanner page at `/imgscan`. Images in messages are checked only for people who switch that on in Settings. No token is in `localStorage`; the Tauri app keeps its refresh token in the OS keyring, where there is one (`SECURITY.md`). Privacy claims in the UI must stay limited to what the code does.

## Operating Context

- Realtime messaging over a WebSocket; REST for history (paged, with before/around anchors), guild, members and user.
- Layout today: a server rail, a channel list (or the direct messages) that can be hidden and resized, a top bar, message list, message composer with GIF tab, a member list. On phones the lists are swipeable drawers.
- Messages support a custom markdown-like parser: headings, block quotes, code blocks (highlight.js), spoilers, strikethrough, small and sub text, autolinks, @mentions, emoticons.
- Desktop shell has a separate always-on-top mention overlay window and system notifications; deep links via deltaapp://.
- Dark and light themes; user-overridable CSS variables via the appearance setting.
- Context menu on messages; jump-to-message and jump-to-present flows; date separators and author grouping within 10 minutes.
- Unread messages and mentions are marked on servers, channels and conversations, in step across devices; a line shows where the unread ones begin, and a bar leads there.

## Capabilities and Constraints

- Static SvelteKit build (adapter-static, ssr off) inside Tauri 2; SCSS; Svelte 5; lucide icons.
- Must keep: all existing routes and behavior, the appearance CSS-variable contract (`--background-color`, `--other-background`, `--background-hover`, `--higher-color`, `--text-color`, `--link-color`, `--link-hover`), swipe gestures, resizable pinned menu, overlay window, deep links.
- The backend is a separate service; this repo has no API server.
- Undecided: the terms. `/terms` is a placeholder and says so.

## Brand Commitments

- Name: Delta (DeltaApp). Logo asset: `static/delta.svg`.
- The maintainer wants the client to feel crisp and trustworthy. The existing Comic Neue typography and gradient wordmark belong to the "silly version" at s.ily.cat and are not a binding commitment.

## Evidence on Hand

- Real UI code and a delta.svg mark. No testimonials, user counts, benchmarks or store-listing copy exist, and none may be invented.

## Product Principles

- Privacy behavior is shown, not claimed: say what stays on the device only where it is true in code (today: an image that was scanned).
- The conversation is the interface; chrome stays quiet and predictable.
- Works the same with a mouse, a keyboard and a thumb.
- Every state is designed: loading, empty, offline, error, overlong content.

## Accessibility & Inclusion

Keyboard operable, visible focus, readable contrast in both themes, honors reduced motion. No product-specific standard was set beyond this.
