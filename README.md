# Delta App
silly version @ https://s.ily.cat

# Requirements

- Install Android Studio and the NDK
- Setup an android upload keystore and add it to /src-tauri/gen/android/
- Create an update key pair, change the key in /src-tauri/config/ with your own and create environment variables in your system for the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if set

then compile and run the app!

# Session storage

Sign-in uses the server's session API (see `docs/AUTH_CLIENTS.md` and `SECURITY.md`): a short-lived access token kept in memory, and a refresh token that is never visible to page script.

- **Tauri app:** the refresh token is in the operating system keyring, handled by Rust (`auth_login`, `auth_refresh`, `auth_logout`). If there is no keyring, the session lasts until the app quits.
- **Web build, server on the same site:** an `HttpOnly` cookie. The server must list the page's origin in `AUTH_ALLOWED_ORIGINS`. For local development: `DELTA_SERVERS="http://localhost:7831" pnpm dev`, open `http://localhost:1420` (not `127.0.0.1`), and run the server with `AUTH_ALLOWED_ORIGINS=http://localhost:1420 AUTH_COOKIE_SECURE=false AUTH_COOKIE_SAMESITE=lax`.
- **Web build, server on another site:** both tokens stay in memory, so a reload signs you out. The sign-in screen says so.

Run the session tests with `npx tsx --test tests/session.test.mts tests/transports.test.mts`.

# Content security policy and allowed servers

Production builds ship a Content-Security-Policy `<meta>` tag, defined in `svelte.config.js`. It applies to the web build and the Tauri app alike, so one policy covers both. In short:

- Scripts only from the app itself (`'self'` plus WebAssembly for the on-device image classifier). No inline or remote scripts, no `eval`.
- Requests only to the app itself, the Tauri command channel and the allowed servers (below).
- Images from any `https:` host (avatars and shared images), nothing else cross-origin.
- No plugins, frames or `<base>` changes.
- It is off in `pnpm dev`, which needs inline scripts and a hot-reload socket.

By default the only allowed server is `https://api.deltaapp.net`. To build for another server, list its origin when building. This extends both the CSP and the sign-in screen's "Login server" choice:

```sh
DELTA_SERVERS="https://chat.example.org https://chat2.example.org" pnpm build
```

If you build the Tauri app for a custom server, also add the same origin to the HTTP permission list in `src-tauri/capabilities/default.json` (see "Network permissions" above). Typing an address that is not in the list shows an error that names the allowed hosts.

# Network permissions (Tauri)

The desktop and Android shell only lets the webview use the Tauri HTTP plugin for hosts listed in `src-tauri/capabilities/default.json`. Keep that list to the hosts the app really talks to:

```json
"identifier": "http:default",
"allow": [
  { "url": "https://api.deltaapp.net/*" }
]
```

What goes where:

- **REST, GIF search and `/info`** use the HTTP plugin and are covered by this scope.
- **The realtime socket** is opened by the webview, not the plugin, so it is not covered by this scope.
- **Login and register** are sent from Rust (`src-tauri/src/commands.rs`), which is outside the plugin scope.
- **Images and avatars** load as plain `<img>` tags.
- **Opening links** is limited separately by `opener:allow-open-url`, which only allows `deltaapp://open/*`.

Using a different server (self-hosting): the sign-in screen has a "Login server" option. In the Tauri app, also add that server's exact origin to the list above, for example `{ "url": "https://chat.example.org/*" }`, and rebuild. Do not use wildcard hosts such as `https://*/*`: they let any page the webview loads send requests anywhere.

# Prometheus metrics (optional)

The native shell (desktop and Android) can expose client-side metrics for Prometheus. It is **off by default**.

```sh
DELTA_METRICS_ADDR=127.0.0.1:9464 pnpm tauri dev
curl http://127.0.0.1:9464/metrics
```

```yaml
# prometheus.yml
scrape_configs:
  - job_name: delta-client
    static_configs:
      - targets: ['127.0.0.1:9464']
```

| Metric | Type | Labels |
| --- | --- | --- |
| `delta_app_info` | gauge | `version` |
| `delta_messages_total` | counter | `direction` = `sent` \| `received` |
| `delta_websocket_connected` | gauge | |
| `delta_websocket_reconnects_total` | counter | |
| `delta_auth_requests_total` | counter | `kind` = `login` \| `register`, `outcome` = `ok` \| `error` |
| `delta_image_scans_total` | counter | `result` = `clear` \| `flagged` \| `error` |
| `delta_image_scan_duration_seconds` | summary (`_sum`, `_count`) | |

Full metric reference, semantics and example queries: [METRICS.md](METRICS.md).

Guard rails (see `src-tauri/src/metrics.rs`):

- Only these metric names exist; label values are short `[A-Za-z0-9_.-]` strings and each metric keeps at most 50 series.
- Nothing about users, channels, guilds, message text or tokens is recorded.
- Only loopback addresses are accepted. To scrape from another machine, also set `DELTA_METRICS_ALLOW_REMOTE=1` and put the port behind your own network controls.
- This repo has no API server. Server-side metrics (request rates, latency, socket counts) belong in the Delta backend; this exporter covers what only the client can see.
## Server info (`GET /info`)

A server can tell the app how to present it. The route is optional and public (no token), requested once
after start-up and again when the server changes, with a 4 s timeout:

```json
{ "name": "Chat Co", "gif": { "enabled": true, "provider": "Tenor", "endpoint": "/tenor" } }
```

| Field          | Required | Notes |
| -------------- | -------- | ----- |
| `name`         | no       | Display name in Settings and the sign-in screen (max 40 characters). Defaults to the host name. |
| `gif.enabled`  | no       | `false` hides the GIF button. Anything else counts as available. |
| `gif.provider` | no       | Shown as "GIFs by …" only when stated (max 40 characters). |
| `gif.endpoint` | no       | Path of the GIF search route on this server. Relative paths only (`/tenor`); other values are ignored. Default `/tenor`. |

If the route is missing, errors, times out or returns another shape, the defaults above are used and
nothing else changes. Send the same CORS headers as the other routes.

## API reference

[`docs/openapi.yaml`](docs/openapi.yaml) (OpenAPI 3.1) documents every route and WebSocket event the client uses,
which ones are optional (`/info`, `/donate`, the GIF endpoint) and which are only proposed. It is written
from the client code, so servers are free to add fields. `npx tsx tests/openapi.test.mts` fails when the
client starts calling a route the file doesn't describe, so keep both in step.

## Donations

The app has a quiet **Support Delta** page (`/donate`, reachable from the account menu and Settings).
There are no pop-ups or banners. The official link is a fixed, frozen constant in `src/lib/donate.ts`
(`https://deltaapp.net/donate`); it is not read from env, settings or the server.

An API host can show its **own** link above it by serving `GET /donate` on the API origin:

```json
{ "name": "Chat Co", "url": "https://ko-fi.com/chatco" }
```

| Field  | Required | Notes |
| ------ | -------- | ----- |
| `url`  | yes      | Must be `https://`, no username or password. Anything else is ignored. |
| `name` | no       | Shown as "Support {name}" (max 60 characters). Defaults to the link's host. |

The link is requested only when the Support page opens (never at app start) and fades in when it arrives; the page doesn't wait for it. The short "Hosting your own?" tip is shown only when the person signed in to a server of their own (the sign-in "Login server" picker).

If the route is missing, errors, times out (4 s) or returns another shape, no host link is shown and
nothing else changes. The route should send the same CORS headers as `/info`. It is the API server's
link, not a per-guild one; a per-guild link is not supported yet.

## Encrypted direct messages

1:1 direct messages are end-to-end encrypted with the Signal protocol (X3DH with a Kyber prekey, Double
Ratchet). The server stores public keys and one ciphertext per receiving device; it never sees text or keys.
Server channels are unchanged and stay plaintext.

**Where it runs.** Only in the Tauri app. The cryptography is the libsignal Rust core
(`plugins/delta-signal`), called through Tauri commands. libsignal has no browser build, so on the web the
DM screens show "Encrypted messages need the Delta app", the *Message* menu item and the device list are
hidden, and nothing is registered with the server. Everything else works the same in both.

**Layout.** `/dm` is a two-pane screen: the conversation list (avatar, last message, time, unread count) on the left and
the open chat on the right; below 800px only one pane shows at a time. The page itself does not scroll while you are
in `/dm`: the layout puts a `dm-lock` class on `<html>` (see `src/app.scss`) and removes it when you leave, and the
list and the message log scroll inside their panes. The guild channel screen (`/channels/<guild>/<channel>`) does the
same with a `chat-lock` class; both go through `src/lib/scrollLock.ts`. Other pages scroll as before. Messages show at once as
*Sending…*; if the send fails the text is kept with *Retry* and *Discard*. List previews are built only from messages
this device already decrypted and live in memory.

**What is stored.** One sealed file per account holds keys, sessions and pinned identities, and a *vault* holds
the decrypted history (a ratchet can read each message once, so the app keeps its own copy). Both are encrypted
with ChaCha20-Poly1305 under a random 32-byte key kept in the OS keyring. If no keyring is available the feature
refuses to start rather than keep the key beside the data.

**Flow.** First use registers the device (`POST /devices`); the app tops up one-time prekeys below 25 and rotates
the signed prekey weekly. Sending builds one envelope for every device of the peer and every other device of yours
(`409 missing/extra` triggers a refetch and resend, up to 3 times), with a padded payload and an HMAC franking
commitment. A changed identity key blocks sending until the user accepts it. Not yet built: disappearing-message
timer UI, reporting, key backup, safety-number screen, attachments.

**Message format (version 1).** Payload = UTF-8 JSON `{v, text, replyTo?, frankingKey}` padded to a multiple of
160 bytes (0x80 then zeros). Envelope body = base64(`0x01 | len | senderDeviceId | signalMessage`): the server tells a
receiver which of its own devices an envelope is for, but not which device sent it, so the sender id travels inside.
Details and routes: `docs/openapi.yaml` (tags *Direct messages*, *Encryption*); `src/lib/dm/payload.ts`.

**Licence.** libsignal is AGPL-3.0, so a build that includes it is AGPL-3.0. It is an optional Cargo feature (`e2ee`): build
without it for an MIT app with no direct messages. See `LICENSING.md`.

**Testing.** `cargo test` in `plugins/delta-signal` runs real two-party conversations (needs `protoc`);
`tests/dm.test.mts` tests the service against a fake server whose every request and answer is checked against
`docs/openapi.yaml`, a verbatim copy of the reference server's spec (`tests/spec.mts`); `tests/e2e/dm.e2e.mts` drives the screens with a fake
provider that exists only in the test build (`DELTA_E2E=1`; the production bundle contains no such hook).

## Tests and CI

```sh
pnpm test:unit      # session, donate, realtime and OpenAPI tests (tsx, no browser)
pnpm test:e2e       # browser tests against a mocked server (Playwright; first run: npx playwright install chromium;
                    # another Chromium: DELTA_CHROMIUM=/path/to/chrome, or PLAYWRIGHT_BROWSERS_PATH with any chromium-* build)
```

The e2e tests build the app, serve it with `vite preview` and answer every API and WebSocket call from
mocks, so no server is needed. `.github/workflows/ci.yml` runs `pnpm check`, `pnpm build`, the unit tests
and the browser tests on every push and pull request.
