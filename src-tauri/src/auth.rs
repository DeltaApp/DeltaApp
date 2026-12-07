//! Sign-in for the app (docs/AUTH_CLIENTS.md, section 4): the refresh token lives in the OS keyring and is handled here,
//! in Rust, only. The webview calls these commands and gets back `{ accessToken, expiresIn, sessionId }`; it can use the
//! session for as long as the access token lives but can never read the long-lived secret out.
//!
//! One keyring entry per (server origin, user id), so signing in to another server or as another user never reuses
//! or overwrites a token, plus a small pointer entry per origin saying which user is signed in there. One lock per
//! server serialises refreshes (the server rotates the refresh token on every use).

use crate::metrics;
use crate::secrets::{OsKeyring, Vault, WithMemoryFallback};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex as StdMutex},
    time::Duration,
};
use tauri::{async_runtime::Mutex, State};
use tauri_plugin_http::reqwest;

const SERVICE: &str = "net.deltaapp.session";
/// Where builds before the session API kept their one-year token.
const OLD_SERVICE: &str = "net.deltaapp";
const OLD_ACCOUNT: &str = "session";
/// The "user" of an entry holding a one-year token from a server that has no sessions yet.
const LEGACY: &str = "legacy";

#[derive(Deserialize)]
pub struct Credentials {
    username: Option<String>,
    handle: Option<String>,
    password: String,
}

/// What JavaScript gets. Never the refresh token.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AuthOk {
    access_token: String,
    expires_in: u64,
    session_id: String,
    /// a one-year token from a server without sessions: it cannot be refreshed
    legacy: bool,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AuthFail {
    /// the server said no (wrong password, name taken, rate limit...): show the message
    Rejected { message: String },
    /// 401, or nothing stored: the session is over
    Ended,
    /// 403
    Forbidden,
    /// offline, 5xx, a keyring that could not be read: keep the session and try later
    Transient,
}

pub struct AuthState {
    vault: Box<dyn Vault>,
    http: reqwest::Client,
    locks: StdMutex<HashMap<String, Arc<Mutex<()>>>>,
}

impl AuthState {
    pub fn new(vault: Box<dyn Vault>) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            // an auth endpoint that redirects is not one we should follow with credentials
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("http client");
        Self { vault, http, locks: StdMutex::new(HashMap::new()) }
    }

    fn lock_for(&self, origin: &str) -> Arc<Mutex<()>> {
        let mut m = self.locks.lock().unwrap_or_else(|p| p.into_inner());
        m.entry(origin.to_string()).or_default().clone()
    }
}

impl Default for AuthState {
    fn default() -> Self {
        Self::new(Box::new(WithMemoryFallback::new(OsKeyring)))
    }
}

/// An http(s) origin and nothing else. Plain http is only for this machine: a refresh token must not cross a network
/// in the clear.
pub fn origin_of(server: &str) -> Result<String, AuthFail> {
    let bad = || AuthFail::Rejected { message: "That server address cannot be used.".into() };
    let url: tauri::Url = server.trim().parse().map_err(|_| bad())?;
    let host = url.host_str().unwrap_or("");
    let ok = match url.scheme() {
        "https" => !host.is_empty(),
        "http" => matches!(host, "localhost" | "127.0.0.1" | "[::1]"),
        _ => false,
    };
    if !ok || !url.username().is_empty() || url.password().is_some() {
        return Err(bad());
    }
    Ok(url.origin().ascii_serialization())
}

fn account(origin: &str, user: &str) -> String {
    format!("{origin}|{user}")
}

/// A user id or session id safe to use in a keyring account name.
fn clean(s: &str) -> Option<String> {
    let ok = !s.is_empty() && s.len() <= 64 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_');
    ok.then(|| s.to_string())
}

/// The `userId` claim of an access token. Not verified: it only names the keyring entry, it grants nothing.
fn jwt_user(token: &str) -> Option<String> {
    let payload = token.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(payload).ok()?;
    let v: Value = serde_json::from_slice(&bytes).ok()?;
    clean(v.get("userId")?.as_str()?)
}

fn unreadable(_: String) -> AuthFail {
    AuthFail::Transient
}

/// Drop whatever is stored for this server.
fn forget(vault: &dyn Vault, origin: &str) {
    if let Ok(Some(user)) = vault.get(SERVICE, origin) {
        let _ = vault.delete(SERVICE, &account(origin, &user));
    }
    let _ = vault.delete(SERVICE, origin);
}

/// The stored (user, secret) for a server. A one-year token left by an older build is moved here the first time.
fn read(vault: &dyn Vault, origin: &str) -> Result<Option<(String, String)>, AuthFail> {
    if let Some(user) = vault.get(SERVICE, origin).map_err(unreadable)? {
        return Ok(vault
            .get(SERVICE, &account(origin, &user))
            .map_err(unreadable)?
            .map(|secret| (user, secret)));
    }
    if let Some(old) = vault.get(OLD_SERVICE, OLD_ACCOUNT).map_err(unreadable)? {
        vault.set(SERVICE, &account(origin, LEGACY), &old).map_err(unreadable)?;
        vault.set(SERVICE, origin, LEGACY).map_err(unreadable)?;
        let _ = vault.delete(OLD_SERVICE, OLD_ACCOUNT);
        return Ok(Some((LEGACY.to_string(), old)));
    }
    Ok(None)
}

/// A sign-in or registration answer. The refresh token is written to the keyring before the access token is returned.
fn store_login(vault: &dyn Vault, origin: &str, body: &Value) -> Result<AuthOk, AuthFail> {
    let reject = |m: &str| AuthFail::Rejected { message: m.to_string() };
    forget(vault, origin);

    if let Some(access) = body["accessToken"].as_str().filter(|s| !s.is_empty()) {
        let refresh = body["refreshToken"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or_else(|| reject("The server did not start a session."))?;
        let session_id = body["sessionId"].as_str().unwrap_or("").to_string();
        let user = jwt_user(access)
            .or_else(|| clean(&session_id))
            .ok_or_else(|| reject("The server sent an unexpected answer."))?;
        vault.set(SERVICE, &account(origin, &user), refresh).map_err(unreadable)?;
        vault.set(SERVICE, origin, &user).map_err(unreadable)?;
        return Ok(AuthOk {
            access_token: access.to_string(),
            expires_in: body["expiresIn"].as_u64().filter(|n| *n > 0).unwrap_or(600),
            session_id,
            legacy: false,
        });
    }

    // rollout: a server without sessions ignores `session` and answers with the one-year token
    if let Some(token) = body["token"].as_str().filter(|s| !s.is_empty()) {
        vault.set(SERVICE, &account(origin, LEGACY), token).map_err(unreadable)?;
        vault.set(SERVICE, origin, LEGACY).map_err(unreadable)?;
        return Ok(AuthOk { access_token: token.to_string(), expires_in: 0, session_id: String::new(), legacy: true });
    }

    Err(AuthFail::Rejected {
        message: body["message"]
            .as_str()
            .filter(|m| !m.is_empty())
            .unwrap_or("Sign-in failed. Check your details and try again.")
            .to_string(),
    })
}

/// A refresh answer: store the rotated refresh token (a retried answer may not carry one: keep the stored one) and
/// return the new access token.
fn store_refresh(vault: &dyn Vault, origin: &str, user: &str, body: &Value) -> Result<AuthOk, AuthFail> {
    let access = body["accessToken"].as_str().filter(|s| !s.is_empty()).ok_or(AuthFail::Transient)?;
    if let Some(next) = body["refreshToken"].as_str().filter(|s| !s.is_empty()) {
        vault.set(SERVICE, &account(origin, user), next).map_err(unreadable)?;
    }
    Ok(AuthOk {
        access_token: access.to_string(),
        expires_in: body["expiresIn"].as_u64().filter(|n| *n > 0).unwrap_or(600),
        session_id: body["sessionId"].as_str().unwrap_or("").to_string(),
        legacy: false,
    })
}

async fn post(http: &reqwest::Client, url: String, body: Value) -> Option<(u16, Value)> {
    let res = http.post(url).json(&body).send().await.ok()?;
    let status = res.status().as_u16();
    Some((status, res.json::<Value>().await.unwrap_or(Value::Null)))
}

async fn sign_in(state: &AuthState, kind: &str, server: &str, c: Credentials) -> Result<AuthOk, AuthFail> {
    let origin = origin_of(server)?;
    let lock = state.lock_for(&origin);
    let _guard = lock.lock().await;

    let mut body = json!({ "password": c.password, "session": "token" });
    for (k, v) in [("username", c.username), ("handle", c.handle)] {
        if let Some(v) = v.filter(|v| !v.is_empty()) {
            body[k] = json!(v);
        }
    }
    let Some((status, answer)) = post(&state.http, format!("{origin}/v1/auth/{kind}"), body).await else {
        return Err(AuthFail::Transient);
    };
    if status == 200 || status == 201 {
        return store_login(&*state.vault, &origin, &answer);
    }
    let message = match status {
        429 => "Too many attempts. Wait a minute and try again.".to_string(),
        s if s >= 500 => "The server had a problem. Try again in a moment.".to_string(),
        _ => answer["message"]
            .as_str()
            .filter(|m| !m.is_empty())
            .unwrap_or("Sign-in failed. Check your details and try again.")
            .to_string(),
    };
    Err(AuthFail::Rejected { message })
}

async fn refresh(state: &AuthState, server: &str) -> Result<AuthOk, AuthFail> {
    let origin = origin_of(server)?;
    let lock = state.lock_for(&origin);
    let _guard = lock.lock().await;

    let Some((user, secret)) = read(&*state.vault, &origin)? else {
        return Err(AuthFail::Ended);
    };
    if user == LEGACY {
        return Ok(AuthOk { access_token: secret, expires_in: 0, session_id: String::new(), legacy: true });
    }
    let Some((status, answer)) =
        post(&state.http, format!("{origin}/v1/auth/refresh"), json!({ "refreshToken": secret })).await
    else {
        return Err(AuthFail::Transient);
    };
    match status {
        200 => store_refresh(&*state.vault, &origin, &user, &answer),
        401 | 400 => {
            forget(&*state.vault, &origin);
            Err(AuthFail::Ended)
        }
        403 => Err(AuthFail::Forbidden),
        _ => Err(AuthFail::Transient), // 429, 5xx
    }
}

/// Always ends with nothing stored for this server, whether or not the server could be told.
async fn sign_out(state: &AuthState, server: &str) {
    let Ok(origin) = origin_of(server) else { return };
    let lock = state.lock_for(&origin);
    let _guard = lock.lock().await;
    if let Ok(Some((user, secret))) = read(&*state.vault, &origin) {
        if user != LEGACY {
            let _ = post(&state.http, format!("{origin}/v1/auth/logout"), json!({ "refreshToken": secret })).await;
        }
    }
    forget(&*state.vault, &origin);
}

/// Counts the outcome only: never the username, handle, password or a token.
fn record(kind: &str, ok: bool) {
    metrics::inc(
        "delta_auth_requests_total",
        Some(HashMap::from([
            ("kind".to_string(), kind.to_string()),
            ("outcome".to_string(), if ok { "ok" } else { "error" }.to_string()),
        ])),
        1,
    );
}

#[tauri::command]
pub async fn auth_login(state: State<'_, AuthState>, server: String, credentials: Credentials) -> Result<AuthOk, AuthFail> {
    let r = sign_in(&state, "login", &server, credentials).await;
    record("login", r.is_ok());
    r
}

#[tauri::command]
pub async fn auth_register(state: State<'_, AuthState>, server: String, credentials: Credentials) -> Result<AuthOk, AuthFail> {
    let r = sign_in(&state, "register", &server, credentials).await;
    record("register", r.is_ok());
    r
}

#[tauri::command]
pub async fn auth_refresh(state: State<'_, AuthState>, server: String) -> Result<AuthOk, AuthFail> {
    let r = refresh(&state, &server).await;
    record("refresh", r.is_ok());
    r
}

#[tauri::command]
/// Always succeeds from the webview's point of view: signing out never depends on the server.
pub async fn auth_logout(state: State<'_, AuthState>, server: String) -> Result<(), AuthFail> {
    sign_out(&state, &server).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::Memory;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn jwt(user: &str) -> String {
        let enc = |v: Value| URL_SAFE_NO_PAD.encode(v.to_string());
        format!("{}.{}.sig", enc(json!({"alg":"HS256"})), enc(json!({"userId": user, "sid": "s1"})))
    }

    fn session(user: &str, refresh: Option<&str>) -> Value {
        let mut v = json!({ "accessToken": jwt(user), "tokenType": "Bearer", "expiresIn": 600, "sessionId": "s1" });
        if let Some(r) = refresh {
            v["refreshToken"] = json!(r);
        }
        v
    }

    /// A one-connection-per-answer HTTP server on this machine. Returns its origin and the requests it saw.
    fn serve(answers: Vec<(u16, Value)>) -> (String, Arc<StdMutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let seen = Arc::new(StdMutex::new(Vec::new()));
        let log = seen.clone();
        std::thread::spawn(move || {
            for (status, body) in answers {
                let Ok((mut s, _)) = listener.accept() else { return };
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                loop {
                    let n = s.read(&mut chunk).unwrap_or(0);
                    buf.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&buf).to_string();
                    if let Some(i) = text.find("\r\n\r\n") {
                        let len = text[..i]
                            .lines()
                            .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                            .unwrap_or(0);
                        if buf.len() >= i + 4 + len || n == 0 {
                            break;
                        }
                    } else if n == 0 {
                        break;
                    }
                }
                log.lock().unwrap().push(String::from_utf8_lossy(&buf).to_string());
                let b = if body.is_null() { String::new() } else { body.to_string() };
                let _ = write!(
                    s,
                    "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}",
                    b.len()
                );
            }
        });
        (origin, seen)
    }

    fn state() -> AuthState {
        std::env::set_var("NO_PROXY", "127.0.0.1,localhost");
        AuthState::new(Box::new(Memory::default()))
    }

    fn creds() -> Credentials {
        Credentials { username: Some("ann".into()), handle: None, password: "hunter22".into() }
    }

    fn run<T>(f: impl std::future::Future<Output = T>) -> T {
        tauri::async_runtime::block_on(f)
    }

    fn stored(s: &AuthState, origin: &str) -> Option<(String, String)> {
        read(&*s.vault, origin).unwrap()
    }

    #[test]
    fn only_https_or_this_machine_is_a_server() {
        assert_eq!(origin_of("https://api.deltaapp.net/").unwrap(), "https://api.deltaapp.net");
        assert_eq!(origin_of("http://localhost:7831/v1").unwrap(), "http://localhost:7831");
        assert_eq!(origin_of("http://127.0.0.1:7831").unwrap(), "http://127.0.0.1:7831");
        for bad in ["http://chat.example.org", "ftp://x.org", "file:///etc/passwd", "https://u:p@x.org", "nonsense", "javascript:alert(1)", ""] {
            assert!(origin_of(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_user_id_comes_from_the_token() {
        assert_eq!(jwt_user(&jwt("u123")).as_deref(), Some("u123"));
        assert_eq!(jwt_user("not.a.jwt"), None);
        assert_eq!(jwt_user(&jwt("../../etc")), None, "a hostile id cannot shape the entry name");
    }

    #[test]
    fn login_stores_the_refresh_token_and_returns_only_the_access_grant() {
        let s = state();
        let ok = store_login(&*s.vault, "https://a.test", &session("u1", Some("rt_secret"))).unwrap();
        assert_eq!(stored(&s, "https://a.test"), Some(("u1".into(), "rt_secret".into())));
        let out = serde_json::to_string(&ok).unwrap();
        assert!(!out.contains("rt_secret") && !out.contains("refreshToken"), "{out}");
        assert_eq!(serde_json::to_value(&ok).unwrap().as_object().unwrap().len(), 4);
    }

    #[test]
    fn each_server_and_user_has_its_own_entry() {
        let s = state();
        store_login(&*s.vault, "https://a.test", &session("u1", Some("rtA"))).unwrap();
        store_login(&*s.vault, "https://b.test", &session("u1", Some("rtB"))).unwrap();
        assert_eq!(stored(&s, "https://a.test").unwrap().1, "rtA");
        assert_eq!(stored(&s, "https://b.test").unwrap().1, "rtB");
        // signing in as someone else on the same server replaces that server's entry, and removes the old one
        store_login(&*s.vault, "https://a.test", &session("u2", Some("rtC"))).unwrap();
        assert_eq!(stored(&s, "https://a.test"), Some(("u2".into(), "rtC".into())));
        assert_eq!(s.vault.get(SERVICE, "https://a.test|u1").unwrap(), None);
    }

    #[test]
    fn a_session_answer_without_a_refresh_token_is_refused() {
        let s = state();
        assert!(matches!(store_login(&*s.vault, "https://a.test", &session("u1", None)), Err(AuthFail::Rejected { .. })));
        assert_eq!(stored(&s, "https://a.test"), None);
    }

    #[test]
    fn a_legacy_answer_is_kept_and_marked() {
        let s = state();
        let ok = store_login(&*s.vault, "https://a.test", &json!({ "token": "year-token", "message": "ok" })).unwrap();
        assert!(ok.legacy && ok.expires_in == 0 && ok.access_token == "year-token");
        assert_eq!(stored(&s, "https://a.test"), Some((LEGACY.into(), "year-token".into())));
    }

    #[test]
    fn a_refused_login_shows_the_servers_words() {
        let s = state();
        let e = store_login(&*s.vault, "https://a.test", &json!({ "message": "Invalid credentials" })).unwrap_err();
        assert_eq!(e, AuthFail::Rejected { message: "Invalid credentials".into() });
    }

    #[test]
    fn a_retried_refresh_keeps_the_stored_token() {
        let s = state();
        store_login(&*s.vault, "https://a.test", &session("u1", Some("rt1"))).unwrap();
        store_refresh(&*s.vault, "https://a.test", "u1", &session("u1", None)).unwrap();
        assert_eq!(stored(&s, "https://a.test").unwrap().1, "rt1");
        store_refresh(&*s.vault, "https://a.test", "u1", &session("u1", Some("rt2"))).unwrap();
        assert_eq!(stored(&s, "https://a.test").unwrap().1, "rt2");
    }

    #[test]
    fn a_token_from_an_older_build_moves_into_the_new_layout() {
        let s = state();
        s.vault.set(OLD_SERVICE, OLD_ACCOUNT, "old-year-token").unwrap();
        assert_eq!(stored(&s, "https://a.test"), Some((LEGACY.into(), "old-year-token".into())));
        assert_eq!(s.vault.get(OLD_SERVICE, OLD_ACCOUNT).unwrap(), None, "the old entry is gone");
        assert_eq!(stored(&s, "https://a.test").unwrap().1, "old-year-token", "and it stays for the next launch");
    }

    #[test]
    fn the_whole_flow_over_http() {
        let (origin, seen) = serve(vec![
            (200, session("u1", Some("rt1"))),
            (200, session("u1", Some("rt2"))),
            (204, Value::Null),
        ]);
        let s = state();
        run(async {
            let ok = sign_in(&s, "login", &origin, creds()).await.unwrap();
            assert_eq!(ok.session_id, "s1");
            assert_eq!(stored(&s, &origin).unwrap().1, "rt1");

            let ok = refresh(&s, &origin).await.unwrap();
            assert!(!ok.legacy);
            assert_eq!(stored(&s, &origin).unwrap().1, "rt2", "the rotated token is stored");

            sign_out(&s, &origin).await;
            assert_eq!(stored(&s, &origin), None);
            assert!(matches!(refresh(&s, &origin).await, Err(AuthFail::Ended)));
        });
        let seen = seen.lock().unwrap();
        assert!(seen[0].starts_with("POST /v1/auth/login"), "{}", seen[0]);
        assert!(seen[0].contains("\"session\":\"token\"") && seen[0].contains("\"username\":\"ann\""));
        assert!(!seen[0].contains("\"handle\""), "empty fields are left out");
        assert!(seen[1].starts_with("POST /v1/auth/refresh") && seen[1].contains("\"refreshToken\":\"rt1\""));
        assert!(seen[2].starts_with("POST /v1/auth/logout") && seen[2].contains("\"refreshToken\":\"rt2\""));
    }

    #[test]
    fn refresh_results_map_to_what_the_app_should_do() {
        let cases: [(u16, AuthFail, bool); 5] = [
            (401, AuthFail::Ended, false),
            (403, AuthFail::Forbidden, true),
            (429, AuthFail::Transient, true),
            (500, AuthFail::Transient, true),
            (503, AuthFail::Transient, true),
        ];
        for (status, want, kept) in cases {
            let (origin, _) = serve(vec![(status, json!({ "message": "x" }))]);
            let s = state();
            store_login(&*s.vault, &origin, &session("u1", Some("rt1"))).unwrap();
            let got = run(refresh(&s, &origin));
            assert_eq!(got.unwrap_err(), want, "{status}");
            assert_eq!(stored(&s, &origin).is_some(), kept, "{status}: only a refused session is forgotten");
        }
    }

    #[test]
    fn an_unreachable_server_is_transient_and_keeps_the_session() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        drop(l); // nothing listens here any more
        let s = state();
        store_login(&*s.vault, &origin, &session("u1", Some("rt1"))).unwrap();
        assert_eq!(run(refresh(&s, &origin)).unwrap_err(), AuthFail::Transient);
        assert!(stored(&s, &origin).is_some());
        // signing out still wipes the secret when the server cannot be told
        run(sign_out(&s, &origin));
        assert_eq!(stored(&s, &origin), None);
    }

    #[test]
    fn a_legacy_session_refreshes_locally_without_the_network() {
        let s = state();
        store_login(&*s.vault, "https://a.test", &json!({ "token": "year" })).unwrap();
        let ok = run(refresh(&s, "https://a.test")).unwrap();
        assert!(ok.legacy && ok.access_token == "year");
    }

    #[test]
    fn rate_limits_and_outages_on_sign_in_are_messages_not_sessions() {
        for (status, needle) in [(429, "Too many"), (503, "problem"), (401, "Invalid credentials")] {
            let (origin, _) = serve(vec![(status, json!({ "message": "Invalid credentials" }))]);
            let s = state();
            match run(sign_in(&s, "login", &origin, creds())) {
                Err(AuthFail::Rejected { message }) => assert!(message.contains(needle), "{status}: {message}"),
                other => panic!("{status}: {other:?}"),
            }
            assert_eq!(stored(&s, &origin), None);
        }
    }

    #[test]
    fn a_server_that_is_not_allowed_is_never_contacted() {
        let s = state();
        assert!(matches!(run(sign_in(&s, "login", "http://chat.example.org", creds())), Err(AuthFail::Rejected { .. })));
        assert!(matches!(run(refresh(&s, "ftp://x")), Err(AuthFail::Rejected { .. })));
    }
}
