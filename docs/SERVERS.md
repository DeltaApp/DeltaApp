# Servers

Delta is not one service: anyone can host a server ([DeltaGO](https://github.com/DeltaApp/DeltaGO)), and the sign-in screen has a
"Delta server" choice for it.

| Where                      | Servers                                        | Another one                                                                                          |
| -------------------------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Tauri app                  | those of the build, and those the person added | type its domain or paste an invite link, then say yes in a dialog of the system. No new build needed |
| Web app next to its server | the domain it is on                            | the sign-in screen links to that server's own website                                                |
| Other web builds           | those of the build                             | the same                                                                                             |

People only need the domain, like `example.org`. The app asks `https://example.org/.well-known/delta` where the server is, and tries
the address itself if there is no such answer (servers from before that). Accounts, messages, drafts and unread counts
of different servers are never mixed, and in the app switching needs no signing out. How the app is kept from talking to anyone
else: [SECURITY.md](../SECURITY.md#which-servers-the-app-talks-to).

**`DELTA_SERVERS`** says which servers a build knows from the start. It is read while building, by the web part and by Rust:

| Value                                                | Servers                                                |
| ---------------------------------------------------- | ------------------------------------------------------ |
| not set                                              | Delta's own, `https://api.deltaapp.net`                |
| `"https://chat.example.org https://two.example.org"` | these and Delta's own; people start with the first one |
| `self` (web only)                                    | the domain the app is served from, and nothing else    |

## Hosting the web app

The web app is made of static files. Next to your server it needs no settings: it uses whatever domain it is on.

```sh
docker build -t delta-web .
docker run -d -p 127.0.0.1:8080:8080 --read-only --cap-drop ALL --security-opt no-new-privileges delta-web
```

The container speaks plain HTTP on port 8080. Put a proxy with HTTPS in front of it that sends one domain to both:

| Path                                                                    | Goes to          |
| ----------------------------------------------------------------------- | ---------------- |
| `/v1/*`, `/images/*`, `/healthz`, `/.well-known/delta`, `/federation/*` | the Delta server |
| everything else                                                         | the web app      |

The server's repository has all of this ready to start, with Caddy as the proxy (`docs/SELF_HOSTING.md` there). If the paths are mixed
up, the web app answers them with a line that says so.

**Without Docker:** `DELTA_SERVERS=self pnpm build`, then serve the folder `build/`. Addresses without a file belong to `index.html`
(`/settings` is `settings.html`), `/_app/immutable/` never changes and may be kept forever, everything else should be asked for
again each time. `nginx.conf` does that, and has the security headers to send along. The one that matters most is the policy on
the JavaScript files, because it is the only one that counts for workers.

**On Cloudflare Pages:** Pages doesn't read `nginx.conf`. It takes the same security headers from `static/_headers`, which every build
copies into `build/`; anywhere else the file does nothing. `tests/headers.test.mts` compares the two, so change both. This has not been
tried on Pages yet: publish it as a preview first, look at the headers of a page and of a file in `/_app/`, check a picture on `/imgscan`
(that needs a worker), and open a channel with pictures from other hosts. The long cache for `/_app/immutable/` is left out on purpose:
Pages answers with the start page for a file that isn't there, and a browser would keep that as the script for a year.

**Published image:** `.github/workflows/web-image.yaml` publishes `ghcr.io/deltaapp/delta-web` (x64 and arm64) with every release, once
the repository variable `PUBLISH_IMAGE` is `true`.

## Server info (`GET /v1/info`)

A server can tell the app how to present it. The route is optional and public (no token), requested once
after start-up and again when the server changes, with a 4 s timeout:

```json
{
  "name": "Chat Co",
  "registration": "invite",
  "gif": { "enabled": true, "provider": "Tenor", "endpoint": "/v1/gif" }
}
```

| Field          | Required | Notes                                                                                                                                                                                          |
| -------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`         | no       | Display name in Settings and the sign-in screen (max 40 characters). Defaults to the host name, which is also shown for a name that looks like an address (`chat.example.org`).                |
| `registration` | no       | Who may sign up: `open` (also when it is left out), `invite` (the form asks for a code, or takes it from a link like `https://chat.example.org/#invite=K7QF-2MHT-9XWA`) or `closed` (no form). |
| `gif.enabled`  | no       | `false` hides the GIF button. Anything else counts as available.                                                                                                                               |
| `gif.provider` | no       | Shown as "GIFs by …" only when stated (max 40 characters).                                                                                                                                     |
| `gif.endpoint` | no       | Path of the GIF search route on this server. Relative paths only; other values are ignored. Default `/v1/gif`.                                                                                 |

If the route is missing, errors, times out or returns another shape, the defaults above are used and
nothing else changes. Send the same CORS headers as the other routes.

## Donations

The app has a quiet **Support Delta** page (`/donate`, reachable from the account menu and Settings).
There are no pop-ups or banners. The official link is a fixed, frozen constant in `src/lib/donate.ts`
(`https://deltaapp.net/donate`); it is not read from env, settings or the server.

An API host can show its **own** link above it by serving `GET /v1/donate` on the API origin:

```json
{ "name": "Chat Co", "url": "https://ko-fi.com/chatco" }
```

| Field  | Required | Notes                                                                       |
| ------ | -------- | --------------------------------------------------------------------------- |
| `url`  | yes      | Must be `https://`, no username or password. Anything else is ignored.      |
| `name` | no       | Shown as "Support {name}" (max 60 characters). Defaults to the link's host. |

The link is requested only when the Support page opens (never at app start) and fades in when it arrives; the page doesn't wait for it. The short "Hosting your own?" tip is shown only when the person signed in to a server of their own (the sign-in "Delta server" picker).

If the route is missing, errors, times out (4 s) or returns another shape, no host link is shown and
nothing else changes. The route should send the same CORS headers as `/v1/info`. It is the API server's
link, not a per-guild one; a per-guild link is not supported yet.

## Other Delta servers

The app only ever talks to the server its account is on. That one talks to the others
([FEDERATION.md](https://github.com/DeltaApp/DeltaGO/blob/main/docs/FEDERATION.md) of DeltaGO), and its
`/.well-known/delta` tells the app whether it does (`src/lib/api/federation.ts`). While it doesn't, the app offers nothing of what follows.

- People from elsewhere have a `domain`, and `UserName.svelte` always shows it behind their name. A server from elsewhere has a globe on
  the rail and its domain under its name.
- Such a server is joined by its address (`g123@b.example`) or by a link, `/join/g123@b.example` on any web app of Delta. Both only
  show what it is; joining is a button. A link first says where it leads, and asks that server only after another click.
  `src/lib/address.ts` reads and checks all addresses.
- A link that opens the app is about Delta's own server, or the one it names (`?server=`). When another one is in use, the app says
  so and asks before it goes there (`ForeignLink.svelte`), as the same address would be something else here.
- The owner decides in _Edit server_ whether people from elsewhere may join, and can block a person or everyone from a domain.
- A message whose author has not been proven yet (`unverified`) says so until the server sends it again without that.
- Mentions of people from elsewhere are plain `@noro@b.example` in the text; only names in `mentions` of the message are marked.
- When another server can't be reached or refuses, the answer has a `code` and its `message` is shown as it is.
- Staff see all servers under _Settings_, _Other Delta servers_, and can allow or block them.
