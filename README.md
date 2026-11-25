# ⚠️ Project is now on **Standby** to focus on Delta rewrite ⚠️

# Delta App
silly version @ https://s.ily.cat

# Requirements

- Install Android Studio and the NDK
- Setup an android upload keystore and add it to /src-tauri/gen/android/
- Create an update key pair, change the key in /src-tauri/config/ with your own and create environment variables in your system for the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` if set

then compile and run the app!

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

Guard rails (see `src-tauri/src/metrics.rs`):

- Only these metric names exist; label values are short `[A-Za-z0-9_.-]` strings and each metric keeps at most 50 series.
- Nothing about users, channels, guilds, message text or tokens is recorded.
- Only loopback addresses are accepted. To scrape from another machine, also set `DELTA_METRICS_ALLOW_REMOTE=1` and put the port behind your own network controls.
- This repo has no API server. Server-side metrics (request rates, latency, socket counts) belong in the Delta backend; this exporter covers what only the client can see.
