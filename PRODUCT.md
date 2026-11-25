# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users

Privacy-minded, technical people who prefer open-source software and want a chat client they can trust and read the source of. They use it for ongoing conversations in guilds (servers) with text channels, on desktop and on Android. (Audience confirmed by the maintainer in this session.)

## Product Purpose

Delta is a cross-platform chat client (SvelteKit + Tauri, desktop and Android) for the Delta chat service at api.deltaapp.net. People sign in, move between guild channels, read and send messages, share GIFs and images, see members, and get mention notifications. Success is a conversation that is fast to read, quick to answer, and never in the way.

The project is on standby while a Delta rewrite proceeds; this redesign is for the current client.

## Positioning

An open-source chat client. Verified in code: it bundles an on-device image classifier (nsfwjs / TensorFlow.js WASM, local model, no third-party call) and exposes it as a standalone scanner page at `/imgscan`. Not yet true: the scanner is not wired into message images, and the session token currently lives in `localStorage` (a keyring plugin is bundled but unused). Privacy claims in the UI must stay limited to what the code does.

## Operating Context

- Realtime messaging over socket.io; REST for history (paged, with before/around anchors), guild, members and user.
- Layout today: top bar, a left channel menu (pinnable, resizable, swipeable on touch), a right members menu, message list, message composer with GIF (Tenor) tab.
- Messages support a custom markdown-like parser: headings, block quotes, code blocks (highlight.js), spoilers, strikethrough, small and sub text, autolinks, @mentions, emoticons.
- Desktop shell has a separate always-on-top mention overlay window and system notifications; deep links via deltaapp://.
- Dark and light themes; user-overridable CSS variables via the appearance setting.
- Context menu on messages; jump-to-message and jump-to-present flows; date separators and author grouping within 10 minutes.

## Capabilities and Constraints

- Static SvelteKit build (adapter-static, ssr off) inside Tauri 2; UnoCSS + SCSS; Svelte 5; lucide icons.
- Must keep: all existing routes and behavior, the appearance CSS-variable contract (`--background-color`, `--other-background`, `--background-hover`, `--higher-color`, `--text-color`, `--link-color`, `--link-hover`), swipe gestures, resizable pinned menu, overlay window, deep links.
- The backend is a separate service; this repo has no API server.
- Undecided: the `/terms` page content (linked from auth forms, no route exists in this repo); an emoji picker (button exists, no behavior).

## Brand Commitments

- Name: Delta (DeltaApp). Logo asset: `static/delta.svg`.
- The maintainer wants the client to feel crisp and trustworthy. The existing Comic Neue typography and gradient wordmark belong to the "silly version" at s.ily.cat and are not a binding commitment.

## Evidence on Hand

- Real UI code and a delta.svg mark. No testimonials, user counts, benchmarks or store-listing copy exist, and none may be invented.

## Product Principles

- Privacy behavior is shown, not claimed: say what stays on the device only where it is true in code (today: the `/imgscan` result).
- The conversation is the interface; chrome stays quiet and predictable.
- Works the same with a mouse, a keyboard and a thumb.
- Every state is designed: loading, empty, offline, error, overlong content.

## Accessibility & Inclusion

Keyboard operable, visible focus, readable contrast in both themes, honors reduced motion. No product-specific standard was set beyond this.
