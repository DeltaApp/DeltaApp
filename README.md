# ⚠️ Project is now on **Standby** to focus on Delta rewrite ⚠️

# Delta App
silly version @ https://s.ily.cat

# Requirements

- Install Android Studio and the NDK
- Setup an android upload keystore and add it to /src-tauri/gen/android/
- Create an update key pair, change the key in /src-tauri/config/ with your own and create environment variables in your system for the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if set

then compile and run the app!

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
