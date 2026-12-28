# Metrics

Delta's native shell (desktop and Android) can expose **client-side** Prometheus metrics. The exporter is
**off by default**, runs only inside the Tauri app, and records counts, states and durations. This repo has
no API server, so server-side metrics (request rates, latency, socket counts) belong in the Delta backend.
This page lists every metric the client can produce.

Source of truth: `src-tauri/src/metrics.rs` (registry and exporter) and `src/lib/native/metrics.ts`
(frontend helper). If the two disagree with this page, the code wins.

## Turning it on

| Variable             | Effect                                                                                                   |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| `DELTA_METRICS_ADDR` | Address of this machine to listen on, for example `127.0.0.1:9464`. Unset or empty: the exporter is off. |

```sh
DELTA_METRICS_ADDR=127.0.0.1:9464 pnpm tauri dev
curl http://127.0.0.1:9464/metrics
```

- Only `GET /metrics` is served. Other `GET` paths return 404 and other methods return 405.
- The response is the Prometheus text format, version 0.0.4, with `Cache-Control: no-store`.
- A bad address, a refused non-loopback address or a port that cannot be bound is logged to stderr and
  the exporter stays off. The app keeps running.
- With the exporter off, every recording call is a no-op, and the frontend never calls it outside Tauri
  (browser and `pnpm dev` builds record nothing).

```yaml
# prometheus.yml
scrape_configs:
  - job_name: delta-client
    static_configs:
      - targets: ['127.0.0.1:9464']
```

## Metric reference

| Metric                              | Type    | Labels                                                                   | Meaning                                                                          |
| ----------------------------------- | ------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `delta_app_info`                    | gauge   | `version`                                                                | Always `1`. `version` is the app version from `Cargo.toml`.                      |
| `delta_messages_total`              | counter | `direction` = `sent` \| `received`                                       | Messages handled by this client.                                                 |
| `delta_websocket_connected`         | gauge   | none                                                                     | `1` while the realtime connection is up, otherwise `0`.                          |
| `delta_websocket_reconnects_total`  | counter | none                                                                     | Times the realtime connection was re-established after dropping.                 |
| `delta_auth_requests_total`         | counter | `kind` = `login` \| `register` \| `refresh`, `outcome` = `ok` \| `error` | Sign-in and registration attempts, and renewals of the access token.             |
| `delta_image_scans_total`           | counter | `result` = `clear` \| `flagged` \| `error`                               | Images classified by the on-device scanner.                                      |
| `delta_image_scan_duration_seconds` | summary | none                                                                     | Time the scanner took per image. Exported as `_sum` and `_count` (no quantiles). |

### Where each one is recorded

- **`delta_app_info`**: written by the exporter itself on every scrape. It is the only metric that is not
  driven by app activity.
- **`delta_messages_total{direction="sent"}`**: `src/lib/api/message.ts`, after the server accepts a message.
  GIFs sent from the picker count as messages. Failed sends are not counted.
- **`delta_messages_total{direction="received"}`**: `src/routes/(chat)/channels/[guildId]/[channelId]/+page.svelte`,
  for each realtime message event for the open channel. It also counts your own messages when the server echoes
  them back, and it is incremented before duplicates are dropped. Treat it as "events seen", not "distinct
  messages". Messages in channels you are not viewing are ignored by that code and not counted,
  and neither are direct messages, sent or received.
- **`delta_websocket_connected`**: `src/routes/(chat)/+layout.svelte`, set to `1` once the server has accepted the sign-in and
  joined the channels, and to `0` while it connects, or is closed or refused. The gauge reads `0` until the first connection.
- **`delta_websocket_reconnects_total`**: same file, when the connection is up again after it was closed.
- **`delta_auth_requests_total`**: `src-tauri/src/auth.rs`, from the Rust login, register and refresh commands.
  `outcome="ok"` means the page got an access token. Any other result, including an unreachable
  server, is `error`. The username, handle, password and token are never recorded. It only counts attempts made
  through the Tauri commands.
- **`delta_image_scans_total`** and **`delta_image_scan_duration_seconds`**: recorded for images checked on the
  standalone scanner page (`src/routes/imgscan/+page.svelte`) and, when the person turns on "Check images on
  this device" in Settings, for images in messages (`src/lib/nsfw/scanner.ts`). A combined score above `0.7`
  is `flagged`, otherwise `clear`. A scan that fails or times out counts as `error`. Images that cannot be read
  because their server does not allow it are not scanned and are not counted. Duration is measured from sending
  the pixels to the classifier until its answer. With the setting off, message images are never scanned.

### Example output (excerpt)

```text
# HELP delta_app_info Build information for this Delta client.
# TYPE delta_app_info gauge
delta_app_info{version="0.2.3"} 1
# HELP delta_messages_total Messages handled by this client (label direction: sent or received).
# TYPE delta_messages_total counter
delta_messages_total{direction="received"} 12
delta_messages_total{direction="sent"} 3
# HELP delta_websocket_connected 1 while the realtime connection to the Delta server is up, otherwise 0.
# TYPE delta_websocket_connected gauge
delta_websocket_connected 1
# HELP delta_image_scan_duration_seconds Time the on-device scanner took to classify one image.
# TYPE delta_image_scan_duration_seconds summary
delta_image_scan_duration_seconds_sum 0.84
delta_image_scan_duration_seconds_count 4
```

Counters that have never been recorded and have no labels print `0`. Labelled counters only show the label
combinations that have actually occurred.

## Guard rails

These are enforced in `metrics.rs`, not by convention.

- **Fixed allow-list.** Only the names above exist. A call with any other name is ignored, so a bug or a
  rogue caller cannot create new series.
- **Label limits.** At most 4 labels per call. Keys and values must be 1 to 32 characters from
  `[A-Za-z0-9_.-]`. A call that breaks this is dropped whole.
- **Series cap.** Each counter keeps at most 50 label combinations. New combinations beyond that are dropped.
- **Value checks.** Gauges and observations must be finite numbers. Observations must also be non-negative.
- **Loopback only.** The endpoint has no authentication, so the exporter doesn't start on an address that other machines can
  reach. Only requests to an address or to `localhost` are answered (`403` otherwise), as a website can point a name of its
  own at this machine.
- **Nothing identifying.** No user, handle, channel, guild or message content, token, IP address or server name
  is ever recorded.

## Useful queries

```promql
# messages per minute, by direction
sum by (direction) (rate(delta_messages_total[5m])) * 60

# connection is down
delta_websocket_connected == 0

# flapping connection: more than 3 reconnects in 15 minutes
increase(delta_websocket_reconnects_total[15m]) > 3

# share of failed sign-ins
sum(rate(delta_auth_requests_total{outcome="error"}[15m]))
  / sum(rate(delta_auth_requests_total[15m]))

# average scan time
rate(delta_image_scan_duration_seconds_sum[15m]) / rate(delta_image_scan_duration_seconds_count[15m])
```

## Adding a metric

1. Add its name and help text to `COUNTERS`, `GAUGES` or `SUMMARIES` in `src-tauri/src/metrics.rs`.
2. Record it from the frontend with `inc`, `setGauge` or `observe` in `src/lib/native/metrics.ts`, or from Rust
   with `metrics::inc`, `metrics::set_gauge` or `metrics::observe`.
3. Add it to the tables on this page, and say exactly when it is recorded.
4. Keep labels to a small fixed set of values. Never put an ID, a name or free text in a label.
