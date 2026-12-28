# Security notes

## Sign-in and tokens

The server issues a short-lived **access token** (a JWT, 10 minutes by default) and a rotating, single-use **refresh
token** (`docs/AUTH_CLIENTS.md` is the contract). The client never writes either to `localStorage`, `sessionStorage`,
IndexedDB or a URL.

| Build                                       | Session mode | Refresh token                                             | Access token |
| ------------------------------------------- | ------------ | --------------------------------------------------------- | ------------ |
| Tauri app, any server                       | `token`      | OS keyring, read and written **only by Rust** (`auth.rs`) | memory       |
| Web, server on the same site as the page    | `cookie`     | `HttpOnly` cookie; scripts cannot read it                 | memory       |
| Web, server on another site (server picker) | `token`      | memory only: signing in lasts until the page is reloaded  | memory       |

- One refresh at a time, 30 s before expiry (measured from `expiresIn`, not from the clock inside the token). A `401`
  refreshes once and replays once. A refresh the server refuses (`401`) ends the session; `403` is a configuration error and is
  not retried; `429`, `5xx` and network errors keep the session and back off 1 s to 30 s.
- Tauri: the webview only ever receives `{ accessToken, expiresIn, sessionId }`. There is no command that reads a keyring entry
  (the generic keyring plugin was removed). Entries are keyed by server origin and user id, so servers and accounts never
  share a token, and named after the app's identifier, so two builds of it on one computer don't share them either. Refresh
  tokens are only sent over `https`, or `http` to this machine, and only to a server on the list (below); one that is
  taken off it gets its token once more, to end the session. If the OS has no
  keyring the session is kept in process memory until the app quits.
- Web cookie mode: `credentials: 'include'` and `X-Delta-CSRF: 1` on login, refresh and logout; the page origin must be in the
  server's `AUTH_ALLOWED_ORIGINS`. All navigation after sign-in is client-side, so memory-only tokens survive it.
- Signing out calls `/auth/logout`, wipes the tokens, closes the socket and loads the sign-in page (dropping every per-user
  store), even if the server cannot be reached. In cookie mode only the server can delete the cookie: until it was told, the
  sign-in page says so and every load of the app tells it again first, but somebody else at the same browser could go on with
  that session until then. It also deletes what the browser kept about the account: last channels, unread counts and recent
  emoji. No page of the app signs out by being opened, so neither a link nor another website can do it.
  Settings lists the account's sessions and ends any of them.
- All tabs share the cookie. A tab whose refresh comes back with another session than its own (someone else signed in in another
  tab) starts over instead of going on with it.
- The WebSocket gets a fresh access token for every connect (in the IDENTIFY frame, never in the URL); close code `4001`
  renews once and reconnects once, then signs out.
- Servers that have no sessions yet answer with a one-year `{ token }`. The client accepts it (memory only on the web; Rust-kept in
  the app) so it keeps working during the rollout. When the server refuses it, the app deletes it and closes the direct messages.
  Tokens older builds left in `localStorage` or IndexedDB are deleted on load. The one an older app left in the keyring is only
  ever used for Delta's own server, the only one those builds knew.

What this does **not** stop: script running inside the page (XSS) can call the API for as long as it runs, and with the access
token for up to its lifetime after that. In the Tauri app it can also read direct messages, as the page has to show them: those of
every account that is signed in at that time, one per server. Rust opens no others, and closes them when the session ends. (After a
`403` it closes them too, but the token is kept, so a script could open them again.) It can no
longer carry away a long-lived credential. The defence is to make XSS hard:

- a strict CSP (`sveltekit.config.js`): `script-src 'self'` (no inline script, no eval except WebAssembly), `object-src 'none'`,
  `frame-src 'none'`, `connect-src` limited to the servers on the list ("Which servers the app talks to");
- message links are limited to http, https and mailto (`src/lib/links.ts`) and open with `noopener noreferrer`;
- user content is not rendered as HTML. The one exception is code: highlight.js returns its colours as HTML, and that is only shown
  if it holds nothing but `<span class="…">` (`src/lib/highlight.ts`).

## What other people send

- One message can't freeze or blank a channel, nor can a page full of them. A message of more than 300 pieces (formatting, emoji
  pictures), with over 1000 signs that can format, or nested deeper than 50 is shown as it was written, only its spoilers stay
  hidden, and what comes after 8000 characters is cut off. Code is coloured in a worker that is stopped after half a second, and
  stays plain above 1000 colours. A message can't draw outside its own row.
- A link reads like the address it opens: a host with letters that aren't what they look like is shown as the browser reads it
  (`xn--…`), invisible characters are written out, text can't be turned around (U+202E), and an
  address with a user name in front (`https://google.com@evil.example`) is no link.
- Pictures and avatars load from any https host, which sees the reader's IP address and when they read. It is not told which site
  they are on (`no-referrer`).
- "Check images on this device" covers what it can't check as well: an image whose host forbids reading it stays covered.
- Names from other servers can't pass for something else: the domain always stands behind a person and under a server, from the part
  that says who owns it (a long one is cut off at its beginning), and characters that can't be seen or turn text around are left out.
  Which server somebody is from is what our own server says (`domain`), never read from the name.
- An invite link joins nothing by itself, and neither the other server nor the host of its picture hears of anybody who only opened
  the link: any website can open one, and would learn which server they are on. Once somebody asks to see the server, its picture
  comes from the host that it names, like any other picture.
- The app doesn't run in a frame of another page (`static/theme-init.js`). Whoever hosts it should also send
  `Content-Security-Policy: frame-ancestors 'none'`, which a `<meta>` tag can't say.

Known limits (server side): when a session is ended, its access token stops working and its WebSockets are closed at once. Only a
socket whose session ran out, or whose account was disabled, can stay open for up to a minute. On a server from before this, an
access token goes on until it expires (`AUTH_ACCESS_TTL`, 10 minutes by default), and a socket for up to a minute.
The site test for cookie mode is an approximation (no public suffix list); a server on a
registrable domain the client thinks is the same site but is not answers `403` to the cookie login.

## Content security policy

Production builds ship a Content-Security-Policy `<meta>` tag, defined in `sveltekit.config.js`. It applies to the web build and
the Tauri app alike, so one policy covers both. A build with `NODE_ENV` set to anything but `production` stops, as its pages would
have no policy. In short:

- Scripts only from the app itself (`'self'` plus WebAssembly for the on-device image classifier). No inline or remote scripts, no `eval`.
- Requests only to the app itself and the servers of the build. In the Tauri app Rust writes this part from its own list, in every
  page it serves (`src-tauri/src/servers.rs`), and shows no page without a policy.
- Images from any `https:` host (avatars and shared images), nothing else cross-origin.
- No plugins, frames or `<base>` changes.
- It is off in `pnpm dev`, which needs inline scripts and a hot-reload socket. There the sign-in screen takes any server that Rust
  has on its list.

What goes where in the Tauri app:

- **Requests, GIF search and the realtime socket** are made by the page and held to the list by the policy. The server has to allow
  them for other websites (CORS), as DeltaGO always did: the page's origin is `tauri://localhost`, or `http://tauri.localhost` on Windows and Android.
- **Sign-in, sign-up, refresh and sign-out** are sent from Rust (`src-tauri/src/auth.rs`), to servers on the list only.
- **Updates** are looked for and installed by Rust, without options from the page.
- **Pictures** load as plain `<img>` tags, from any `https` host.
- **Opening links** is limited by the `opener` permissions: web, mail and phone links, and `deltaapp://open/*`.

Don't give the page a plugin that makes requests (HTTP, updater, WebSocket, upload): they take a proxy or follow redirects past any list.

## Which servers the app talks to

A build used to know its servers from the start. Now people can use any Delta server, and still neither the page nor a script
that got into it can pick one.

**On the web** nothing can be added: the policy in every page names the servers of the build, or only the page's own domain
(`DELTA_SERVERS=self`). For another server the sign-in screen links to that server's own website.

**In the Tauri app** the list is kept by Rust (`src-tauri/src/servers.rs`, stored in `servers.json` in the app's config folder).

- _Only the person can add one._ Rust asks in a dialog of the system, which the page can't press, and nothing is sent to an address
  before the answer: a host name that a script made up could already carry something out. When a domain says that its API is on
  a host of another domain, that is a second question, and a redirect to one isn't followed. Enter, space and Escape mean no
  there, as a script can open it while somebody types a message, and a yes within the first second is asked again. There is one
  question at a time, and each no makes the pause before the next one longer (2 s up to 5 minutes).
- _A server can't hold on to the app._ When it is gone, fails, never answers or sends something that can't be shown, the error page
  has the choice of servers too. Its name can't turn or hide the host that stands next to it, and one that looks like an address
  isn't used at all.
- _What a server sends is not believed._ `src/lib/api/shape.ts` checks everything that the chat draws: an entry without an id, a date or
  the right types is left out or gets a plain stand-in, and answers end after 16 MiB. A page that still breaks shows an error with a way on.
- _One gate for all the page does._ Rust writes the list into the `connect-src` of every page it serves, at the moment it serves it:
  the start page, the page for unknown addresses and the message overlay. That covers requests, sockets, beacons and the workers a
  page makes, and redirects too, as a browser checks each step. A page without a policy to write into isn't shown, only a line of text.
- _A policy on every other file._ A worker doesn't get the policy of its page but that of the file it was made from. Without one, a
  worker from a file of the app could reach any host. So all files carry one as a header, which doesn't even allow the servers.
- _An open page keeps its policy._ After adding a server the app opens a new page. After removing one, Rust opens every window
  again itself.
- _Commands take the list, not the page's word._ Sign-in, sign-up, refresh and sign-out refuse a server that isn't on it. No plugin
  that makes requests is open to the page. The app looks for updates and installs them with two commands that take no options.
- _No command takes a path._ On Windows a path can name another computer (`\\host\share`). Windows then connects to it and offers it the
  person's login, without a question. `opener:default` has such a command ("show this file in its folder"), and so does
  `core:default` as soon as Tauri can read image files. So the page gets neither set, only the parts it uses.
- _WebRTC is taken out_ of every frame before the page starts: it reaches any host, and there is no policy for it.
- _Addresses are `https`_, or `http` to this machine, with a plain host name. A URL can hold characters that mean something
  in a policy (`*`, `;`). A name on the list that suddenly leads to another machine gets nothing, as the certificate doesn't fit.

Why not the ways that Tauri offers:

|                                                |                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| HTTP plugin and a capability added at run time | Doesn't hold the list. The plugin's `fetch` takes a `proxy` from the page that nobody checks, and follows redirects without looking at the scope. The updater plugin's `check` takes a `proxy` and headers as well. A capability can't be taken back while the app runs, and before Tauri 2.12 one that was added leaked its scope into others. |
| All requests through a command of our own      | Would hold the list, but the sockets, workers and images of the page still need the policy, so there would be two gates instead of one.                                                                                                                                                                                                         |
| `connect-src https:` and no list               | Any script in the page could send anything anywhere.                                                                                                                                                                                                                                                                                            |

**What this does not stop.** A server that floods the socket with messages can keep the app busy while it is the chosen one.

Pictures may come from any `https` host, because Delta has no uploads: every avatar, server icon and GIF is an address somewhere
else. So a script that got into the page could still send something out as part of the address of a
picture. It could also open a link in the system browser, which the person sees, or simply write a message on a server that is on
the list. Whoever is signed in on two servers has both accounts within its reach, as the commands work for every server on the
list. A browser also fetches a page early for a hint (`prefetch`) wherever pictures may come from, and looks up a name or opens a
connection for `preconnect`, which no policy covers. What counts is that no script gets in: see the list above ("The defence
is to make XSS hard").

The hosts of pictures get no cookies: `Cross-Origin-Embedder-Policy: credentialless` is on everything the app serves. WebKit (macOS,
Linux) doesn't know that header, but keeps such cookies out by itself.

**Several servers in one app.** Two servers can give the same id to different people, channels and guilds, so nothing is shared
between them:

| What                                                                                           | Kept apart by                                                                              |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Refresh tokens (keyring)                                                                       | server origin and user id                                                                  |
| Encrypted messages (`signal/` in the app's data folder) and the key that seals them (keyring)  | server origin and user id. Stores from before belong to Delta's own server                 |
| Unread counts, last channel, device id, the hint that a cookie session exists (`localStorage`) | server origin in the key                                                                   |
| Everything in memory: drafts, messages, unsent messages, previews, access tokens               | a page belongs to one server from start to end; changing it opens a new page               |
| Theme, colours, recent emoji, the image classifier                                             | not kept apart, on purpose: they are about this device, and no server gets to see them     |
| Saves and best scores of the games                                                             | not kept apart either. Best scores go to a server whose leaderboard the person switched on |

## The Tauri app

- Each window has its own capability file (`src-tauri/capabilities/`). The main window gets opener, notification and Signal
  access and the app's own commands; the message overlay gets events and its own show/hide only.
- Every app command needs an explicit `allow-<command>` permission (`src-tauri/build.rs` lists them), so a new
  command is unreachable from any window until a capability grants it.
- Navigation is limited to the app's own origin (`navigation_guard` in `src-tauri/src/lib.rs`); a stray link can't load
  a remote page into a window that can call the app's commands. Pages that a script makes (`data:`, `blob:`) are refused as
  well, and so is the same name with a port: that would be a server on this machine, whose pages Tauri would take for the app's.
- An update is installed only when it is signed with our key and its signature names the version that was announced
  (`requireSignedVersion` in `src-tauri/tauri.conf.json`), so an old release can't be passed off as a new one. Whoever controls the
  release page can still hold updates back.
- Any website and any other app can open a `deltaapp://open/…` link, and on Android a link to `https://deltaapp.net` that the
  app takes over (`AndroidManifest.xml`). `deepLinkPath` in `src/lib/links.ts` only lets through these two origins, and of
  their addresses only pages that show something: channels, direct messages, Settings, the support page and the terms, never
  `/auth/logout`.
  Invites are such a page too. A link about another server than the one in use opens nothing: the app says so and asks first.
  The page that signing in leads on to (`/?to=…`) goes through the same check, so it is always one of ours.
- The dialog plugin is only there for the question above. It would also replace the page's `confirm()` with one that answers later, and
  "later" counts as yes. The app asks in dialogs of its own, and the page's `confirm()` is pinned before that all the same.
- The key that seals the on-disk Signal store is generated once per account and kept in the OS keyring (it
  is read and created in Rust when the store opens; the page never receives it). Identity and ratchet keys exist only in
  Rust; page script never sees them.
- The two people of a direct message can compare its **safety number** (`src/lib/dm/safety.ts`): 60 digits made of the identity
  keys of all devices of both. It is the same for both only if the server gave each of them the same keys. A device that it added to one of the accounts and
  shows to both is in both numbers, so the dialog also says how many devices each of them has: that is theirs to check. Once
  someone has marked it as compared, nothing goes to a device that wasn't part of it until they say so, and a message from
  such a device is a warning that stays.
- Until it is compared, the devices an account has at the first contact (the first device list, or the first message received) are
  taken as they are. A later one gets messages without a prompt, but not without a sign: the conversation shows a line about it,
  stored before anything is sent to the device or read from it. The line stands above the first message of the device, or at the
  end of the log when the server dates that message back.
- What a server can still do to direct messages: keep them back, change their order and time, name people as it likes (the
  mark of a compared number remembers the name), and delete them here, which leaves "This message was deleted.",
  or have them expire, which leaves a line as well. It can also say that this device was removed: its keys and messages are
  deleted then, and conversations with a compared number show that it changed.
  It can't change a word, show one message twice, or show it in another conversation. Writing in someone's name takes a device
  that it added to their account, for which the points above hold.
- The sealed key file also holds the text of the last message this device read, so a crash before it is saved does not lose
  it. That copy goes when the next message is read, or together with the message: when the app hears that it was deleted, or finds that
  its time has run out.
- A message deleted while the app was closed or offline loses its text here when its conversation is next loaded, as the server then
  names those of the last 90 days, at most 1000 per conversation. An older server names none, and their text stays on this device.
- A message is shown once. The server hands out the keys for a new session and can make the app give up an old one, so an old
  session is only put away, and the key file remembers which first messages were read for as long as this device's keys for
  them exist.
- If the key is gone from the keyring, or the file is damaged, nothing is replaced silently: the app says so, and Settings >
  "Remove this device" deletes the unreadable files and starts over.
- The server learns how far you have read each conversation: the app sends the id of the last message that was on screen, so
  that your other devices know. It learns nothing of the text, and does not tell the other person.
- A direct message whose author is not one of the two people of the conversation is dropped before anything is decrypted or
  stored. The device remembers the other person the first time the server's list names them; after that neither the server
  nor a link can put someone else in their place, and a send to anyone else in that conversation is refused.

Not done, deliberately: `freezePrototype` and a CSP in `tauri.conf.json` (the page already carries a CSP `<meta>`
generated by SvelteKit, which Rust completes); they change how every script runs and need a manual pass on each OS before shipping.

## Games

Saves never leave the device. Scores go to the server only after the person has switched the leaderboard on for the account, and the
client asks the server about that switch before it sends one. Best scores from before that, which somebody else may have reached on the
same device, are sent only with a button that says so. The saves are plain
`localStorage` entries that anybody at the device can read and edit, so each one is checked when it is read, never shown as
HTML, and limited to 200,000 characters. Best scores can be edited the same way, so a leaderboard proves nothing, and the page says so.

## The web app's container

`Dockerfile` and `nginx.conf` make a container that only serves files: no shell script at the start, not root, nothing writable but
`/dev/shm`, no log of who asked for what. It adds what a page can't say about itself: nobody may put it into a frame, files that
aren't pages have a policy of their own (workers, see above), and picture hosts get no cookies and aren't told which server they are
shown on. If you serve the files with something else, send the same headers. For Cloudflare Pages they are in `static/_headers`
([SERVERS.md](docs/SERVERS.md#hosting-the-web-app)).
