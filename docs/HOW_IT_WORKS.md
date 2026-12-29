# How the app works

Direct messages have a page of their own, [DIRECT_MESSAGES.md](DIRECT_MESSAGES.md), and so do [servers](SERVERS.md) and [games](GAMES.md).

## Sessions

Sign-in uses the server's session API ([AUTH_CLIENTS.md](AUTH_CLIENTS.md)): a short-lived access token kept in memory, and a refresh
token that is never written to `localStorage`, `sessionStorage`, IndexedDB or a URL.

- **Tauri app:** the refresh token is in the operating system keyring, handled by Rust (`auth_login`, `auth_refresh`, `auth_logout`), and
  the page never gets it. If there is no keyring, the session lasts until the app quits.
- **Web build, server on the same site:** an `HttpOnly` cookie. The server must list the page's origin in `AUTH_ALLOWED_ORIGINS`.
- **Web build, server on another site:** both tokens stay in memory, so a reload signs you out. The sign-in screen says so.

All rules, and what they don't stop: [SECURITY.md](../SECURITY.md#sign-in-and-tokens).

## Unread messages

The server keeps one read position per person and channel. The app shows what comes after it (`src/lib/api/unread.ts`):

- **Marks.** A dot and the number of mentions on a server, a number on a channel (`@2` for mentions), the sum of it all in the
  window title and on the app icon. After a start or a reconnect the numbers come from the server (`HELLO`), so what was missed
  is marked at once, and what arrives from then on counts on top. Reading in another tab or on another device clears them here
  too (`READ`). Numbers end at 99+.
- **When a channel counts as read.** Once its newest message was on screen: the window visible and in front, the log at its end,
  and nothing missing in it. After a reconnect the app first loads what was missed; when that fails it says so and tries again,
  and until then the channel keeps its mark.
  The app reports that one to three seconds later, and at once when you leave the channel or the window goes away. A report that fails
  goes out again with the next one. *Mark as read* is in the menu of a channel (right-click, long press or the menu key) and of
  a server (click its name). Escape marks nothing.
- **"New messages".** The line stands above the first message you had not read when you opened the channel, or when it went on
  without you, and stays there until you leave. When it is further up, a bar at the top leads there, also past what is loaded;
  scrolling down from there loads what comes after it.
- **Direct messages** work the same. The server can't read them, so it only keeps how far you have read, and each device counts
  the messages it can decrypt itself. The other person is not told how far you have read.
- **A server from before read positions** has none of it. The app then counts what arrives while it is open, clears a channel
  when you read it, and shows no line.

## Sending messages

A message that gets no answer within 30 seconds stays above the message box as not sent, with *Retry*, and its channel is
marked in the list. It is kept in memory only, so reloading or closing the app drops it. Nothing is ever sent again by
itself. Every message carries a random `nonce`, its id in the outbox (`src/lib/api/outbox.ts`): for ten minutes the server
answers a retry with the message it already has instead of storing a second one (see *Sending again* in [openapi.yaml](openapi.yaml)).
As servers forget the nonce after that, and older ones don't know it, a retry first looks whether the message is in the
channel.

A message can have 4000 characters, counted as people see them: `<@name>` is sent for `@name` and counts as that.

## Servers and their members

Everything about servers and people is loaded once and then follows what the server pushes (WebSocket ops 9 to 14 in
[openapi.yaml](openapi.yaml)): who joined or left, new names, avatars and pictures, and servers that were made, joined, left or deleted,
also in another tab or on another device. Read it from the stores, not from the data of a page: `$currentUser` (who you are and
your servers) and `members` in `src/lib/api/live.ts`. `src/lib/changes.ts` holds the rules for applying a change, without any
Svelte, and `tests/changes.test.mts` tests them. After every connect both are asked for again, as nothing is pushed while there is
no connection. When the open server is gone, the layout leads away from it and says why.

The owner can rename a server, give it a picture, delete it (after typing its name), and remove, block and unblock people. The
picture is a web address that the app of every member loads directly, so that host sees their IP addresses, as it is with avatars
and images in messages. With a server from before these routes the app says that it needs a newer version.

## API reference

[openapi.yaml](openapi.yaml) (OpenAPI 3.1) describes every route and WebSocket event of the server. It is a
verbatim copy of `openapi.yaml` in [DeltaGO](https://github.com/DeltaApp/DeltaGO), whose tests hold the server to it: change
it there, then copy it. `npx tsx tests/openapi.test.mts` fails when the client calls a route the file doesn't describe.

The app shows it at `/docs`. `src/routes/docs/reference.ts` turns the file into that page while the app is built, so the page
loads no viewer, no parser and nothing from another host, and its content comes only with the page itself.
