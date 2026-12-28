//! Opt-in Prometheus exporter for the desktop/Android shell.
//!
//! Off by default. Set `DELTA_METRICS_ADDR` (for example `127.0.0.1:9464`) before
//! launching the app to expose `GET /metrics` in the Prometheus text format.
//!
//! Privacy and safety rules, enforced here rather than by convention:
//! - only a fixed allow-list of metric names exists; callers cannot invent new ones
//! - label keys and values are restricted to short `[A-Za-z0-9_.-]` strings
//! - each metric holds at most `MAX_SERIES` label combinations
//! - only loopback addresses are accepted, as there is no password, and only requests to an address or to `localhost`: a website
//!   can point a name of its own at this machine and read what answers there
//! - nothing about users, channels, guilds, message text or tokens is ever recorded
//!
//! Pure `std`, no extra dependencies.

use std::collections::{BTreeMap, HashMap};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

const MAX_SERIES: usize = 50;

/// (name, help)
const COUNTERS: &[(&str, &str)] = &[
    (
        "delta_messages_total",
        "Messages handled by this client (label direction: sent or received).",
    ),
    (
        "delta_websocket_reconnects_total",
        "Times the realtime connection to the Delta server was re-established.",
    ),
    (
        "delta_auth_requests_total",
        "Sign-in and registration attempts (labels kind and outcome).",
    ),
    (
        "delta_image_scans_total",
        "Images classified by the on-device scanner (label result: clear, flagged or error).",
    ),
];

const GAUGES: &[(&str, &str)] = &[(
    "delta_websocket_connected",
    "1 while the realtime connection to the Delta server is up, otherwise 0.",
)];

/// Observations are exported as `<name>_sum` and `<name>_count` (a Prometheus summary without quantiles).
const SUMMARIES: &[(&str, &str)] = &[(
    "delta_image_scan_duration_seconds",
    "Time the on-device scanner took to classify one image.",
)];

type Labels = Vec<(String, String)>;

#[derive(Default)]
struct Registry {
    counters: BTreeMap<&'static str, BTreeMap<Labels, u64>>,
    gauges: BTreeMap<&'static str, f64>,
    summaries: BTreeMap<&'static str, (f64, u64)>,
}

static ENABLED: AtomicBool = AtomicBool::new(false);
static REGISTRY: OnceLock<Mutex<Registry>> = OnceLock::new();

fn registry() -> &'static Mutex<Registry> {
    REGISTRY.get_or_init(|| Mutex::new(Registry::default()))
}

fn lock() -> std::sync::MutexGuard<'static, Registry> {
    // a poisoned lock only means another thread panicked mid-update; the data is still usable
    registry().lock().unwrap_or_else(|e| e.into_inner())
}

pub fn enabled() -> bool {
    ENABLED.load(Ordering::Relaxed)
}

fn valid_token(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 32
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

fn clean_labels(labels: Option<HashMap<String, String>>) -> Option<Labels> {
    let mut out: Labels = labels.unwrap_or_default().into_iter().collect();
    if out.len() > 4 || out.iter().any(|(k, v)| !valid_token(k) || !valid_token(v)) {
        return None;
    }
    out.sort();
    Some(out)
}

fn escape(v: &str) -> String {
    v.replace('\\', "\\\\").replace('"', "\\\"").replace('\n', "\\n")
}

/// Add `by` to a counter. Unknown names, bad labels and over-limit series are ignored.
pub fn inc(name: &str, labels: Option<HashMap<String, String>>, by: u64) {
    if !enabled() {
        return;
    }
    let Some(&(known, _)) = COUNTERS.iter().find(|(n, _)| *n == name) else {
        return;
    };
    let Some(labels) = clean_labels(labels) else {
        return;
    };
    let mut reg = lock();
    let series = reg.counters.entry(known).or_default();
    if !series.contains_key(&labels) && series.len() >= MAX_SERIES {
        return;
    }
    let slot = series.entry(labels).or_insert(0);
    *slot = slot.saturating_add(by);
}

pub fn set_gauge(name: &str, value: f64) {
    if !enabled() || !value.is_finite() {
        return;
    }
    let Some(&(known, _)) = GAUGES.iter().find(|(n, _)| *n == name) else {
        return;
    };
    lock().gauges.insert(known, value);
}

pub fn observe(name: &str, value: f64) {
    if !enabled() || !value.is_finite() || value < 0.0 {
        return;
    }
    let Some(&(known, _)) = SUMMARIES.iter().find(|(n, _)| *n == name) else {
        return;
    };
    let mut reg = lock();
    let entry = reg.summaries.entry(known).or_insert((0.0, 0));
    entry.0 += value;
    entry.1 += 1;
}

/// Render the registry in the Prometheus text exposition format (version 0.0.4).
pub fn render(app_version: &str) -> String {
    let reg = lock();
    let mut out = String::new();

    out.push_str("# HELP delta_app_info Build information for this Delta client.\n");
    out.push_str("# TYPE delta_app_info gauge\n");
    out.push_str(&format!(
        "delta_app_info{{version=\"{}\"}} 1\n",
        escape(app_version)
    ));

    for (name, help) in COUNTERS {
        out.push_str(&format!("# HELP {name} {help}\n# TYPE {name} counter\n"));
        match reg.counters.get(name) {
            Some(series) if !series.is_empty() => {
                for (labels, value) in series {
                    out.push_str(name);
                    if !labels.is_empty() {
                        let body: Vec<String> = labels
                            .iter()
                            .map(|(k, v)| format!("{k}=\"{}\"", escape(v)))
                            .collect();
                        out.push_str(&format!("{{{}}}", body.join(",")));
                    }
                    out.push_str(&format!(" {value}\n"));
                }
            }
            _ => out.push_str(&format!("{name} 0\n")),
        }
    }

    for (name, help) in GAUGES {
        out.push_str(&format!("# HELP {name} {help}\n# TYPE {name} gauge\n"));
        out.push_str(&format!("{name} {}\n", reg.gauges.get(name).copied().unwrap_or(0.0)));
    }

    for (name, help) in SUMMARIES {
        let (sum, count) = reg.summaries.get(name).copied().unwrap_or((0.0, 0));
        out.push_str(&format!("# HELP {name} {help}\n# TYPE {name} summary\n"));
        out.push_str(&format!("{name}_sum {sum}\n{name}_count {count}\n"));
    }

    out
}

/// Was this machine asked by its address or as `localhost`? `request` can be cut off: a host that isn't in it counts as wrong.
fn asked_locally(request: &str) -> bool {
    let host = request.lines().skip(1).filter_map(|l| l.split_once(':')).find(|(k, _)| k.eq_ignore_ascii_case("host"));
    let host = host.map(|(_, v)| v.trim()).unwrap_or("");
    let name = host.rsplit_once(':').filter(|(_, port)| port.bytes().all(|c| c.is_ascii_digit())).map_or(host, |(name, _)| name);
    name.eq_ignore_ascii_case("localhost") || name.trim_matches(['[', ']']).parse::<std::net::IpAddr>().is_ok()
}

fn respond(mut stream: TcpStream, app_version: &str) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(2)));

    let mut buf = [0u8; 1024];
    let n = stream.read(&mut buf).unwrap_or(0);
    let request = String::from_utf8_lossy(&buf[..n]);
    let first_line = request.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let path = target.split('?').next().unwrap_or("");

    let (status, content_type, body) = match (method, path) {
        _ if !asked_locally(&request) => ("403 Forbidden", "text/plain; charset=utf-8", "wrong host\n".into()),
        ("GET", "/metrics") => (
            "200 OK",
            "text/plain; version=0.0.4; charset=utf-8",
            render(app_version),
        ),
        ("GET", _) | ("HEAD", _) => ("404 Not Found", "text/plain; charset=utf-8", "not found\n".into()),
        _ => (
            "405 Method Not Allowed",
            "text/plain; charset=utf-8",
            "method not allowed\n".into(),
        ),
    };

    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    if method != "HEAD" {
        let _ = stream.write_all(body.as_bytes());
    }
}

/// Read `DELTA_METRICS_ADDR` and, if it is set and acceptable, start the exporter on a
/// background thread. Returns the bound address when the exporter is running.
pub fn init_from_env(app_version: &'static str) -> Option<SocketAddr> {
    let raw = std::env::var("DELTA_METRICS_ADDR").ok()?;
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }

    let addr: SocketAddr = match raw.parse() {
        Ok(a) => a,
        Err(_) => {
            eprintln!("[metrics] DELTA_METRICS_ADDR={raw:?} is not a host:port address; exporter disabled");
            return None;
        }
    };

    if !addr.ip().is_loopback() {
        eprintln!("[metrics] refusing to listen on {addr}: only this machine may read the metrics (127.0.0.1); exporter disabled");
        return None;
    }

    let listener = match TcpListener::bind(addr) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[metrics] could not bind {addr}: {e}; exporter disabled");
            return None;
        }
    };
    let bound = listener.local_addr().unwrap_or(addr);

    ENABLED.store(true, Ordering::Relaxed);
    std::thread::Builder::new()
        .name("delta-metrics".into())
        .spawn(move || {
            for stream in listener.incoming().flatten() {
                // one short-lived thread per scrape keeps a slow client from blocking the next one
                std::thread::spawn(move || respond(stream, app_version));
            }
        })
        .ok()?;

    eprintln!("[metrics] serving http://{bound}/metrics");
    Some(bound)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_and_renders() {
        ENABLED.store(true, Ordering::Relaxed);
        let mut l = HashMap::new();
        l.insert("direction".to_string(), "sent".to_string());
        inc("delta_messages_total", Some(l), 2);
        inc("not_a_metric", None, 1);
        set_gauge("delta_websocket_connected", 1.0);
        observe("delta_image_scan_duration_seconds", 0.25);

        let text = render("9.9.9");
        assert!(text.contains("delta_messages_total{direction=\"sent\"} 2"));
        assert!(text.contains("delta_websocket_connected 1"));
        assert!(text.contains("delta_image_scan_duration_seconds_count 1"));
        assert!(!text.contains("not_a_metric"));
    }

    #[test]
    fn other_machines_never_reach_it() {
        for (addr, served) in [("0.0.0.0:0", false), ("[::]:0", false), ("127.0.0.1:0", true)] {
            std::env::set_var("DELTA_METRICS_ADDR", addr);
            assert_eq!(init_from_env("1").is_some(), served, "{addr}");
        }
    }

    #[test]
    fn a_website_that_points_its_name_at_this_machine_gets_nothing() {
        let long = format!("GET /metrics?{} HTTP/1.1\r\nHost: evil.example\r\n\r\n", "x".repeat(2000));
        for (request, served) in [
            ("GET /metrics HTTP/1.1\r\nHost: 127.0.0.1:9464\r\n\r\n", true),
            ("GET /metrics HTTP/1.1\r\nhost: localhost:9464\r\n\r\n", true),
            ("GET /metrics HTTP/1.1\r\nHost: [::1]:9464\r\n\r\n", true),
            ("GET /metrics HTTP/1.1\r\nHost: evil.example:9464\r\n\r\n", false),
            ("GET /metrics HTTP/1.1\r\nHost: 127.0.0.1.evil.example\r\n\r\n", false),
            ("GET /metrics HTTP/1.1\r\nX: Host: localhost\r\nHost: evil.example\r\n\r\n", false),
            ("GET /metrics HTTP/1.1\r\n\r\n", false),
            (long.as_str(), false),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
            client.write_all(request.as_bytes()).unwrap();
            respond(listener.accept().unwrap().0, "1");
            let mut answer = String::new();
            let _ = client.read_to_string(&mut answer);
            assert_eq!(answer.contains("delta_app_info"), served, "{}", &request[..request.len().min(80)]);
        }
    }

    #[test]
    fn rejects_bad_labels() {
        ENABLED.store(true, Ordering::Relaxed);
        let mut l = HashMap::new();
        l.insert("kind".to_string(), "user=\"x\"\n".to_string());
        inc("delta_auth_requests_total", Some(l), 1);
        assert!(!render("1").contains("user="));
    }
}
