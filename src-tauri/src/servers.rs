//! Which servers this app may talk to.
//!
//! The list is kept here, in Rust. The page can ask for a server, but only the person can allow one, in a dialog of the
//! system that a script in the page can't answer. Two things hold the app to the list:
//!
//! - commands that talk to a server themselves (`auth.rs`) get its address from `Servers::allowed`;
//! - what the page does by itself (requests, sockets, workers) is up to its Content-Security-Policy. `guard` writes that
//!   into everything the app serves, from the list as it is at that moment. A page that can't be given one isn't shown.
//!
//! No plugin that makes requests is open to the page. The HTTP plugin with a capability added at run time would not hold the
//! list: its `fetch` takes a proxy from the page and follows redirects, neither of which its scope looks at. Capabilities
//! can't be taken back while the app runs either, and before Tauri 2.12 one added at run time leaked into others.

use crate::auth::{self, AuthState};
use reqwest::{redirect::Policy, Client};
use serde::Serialize;
use serde_json::Value;
use std::{
    borrow::Cow,
    future::Future,
    path::PathBuf,
    sync::{Mutex as StdMutex, MutexGuard},
    time::{Duration, Instant},
};
use tauri::{
    async_runtime::Mutex,
    http::{
        header::{HeaderValue, CONTENT_SECURITY_POLICY, CONTENT_TYPE},
        Response, StatusCode,
    },
    AppHandle, Manager, State, Url, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

/// Delta's own server, the only one that apps from before this list could use.
pub const OFFICIAL: &str = "https://api.deltaapp.net";
const WELL_KNOWN: &str = "/.well-known/delta";

/// Why a server can't be added. The words for it are in src/lib/api/serverRefusals.ts.
#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Refused {
    /// not an address
    Invalid,
    /// http:// to another machine
    Insecure,
    /// the person said no
    Declined,
    /// the person said no a moment ago, or a question is still open
    Wait,
    NotFound,
    Unreachable,
    Certificate,
    NotDelta,
    TooOld,
    TooNew,
    /// the list could not be written
    Storage,
}

/// The origin of a server: https, or http on this machine, as sign-ins and messages must not cross a network in the clear.
/// The result ends up in a policy and in a page. A URL may hold characters that mean something there (`*`, `;`), so only
/// plain host names pass.
pub fn origin_of(address: &str) -> Result<String, Refused> {
    let address = address.trim();
    let url: Url = if address.contains("://") { address.parse() } else { format!("https://{address}").parse() }
        .map_err(|_| Refused::Invalid)?;
    // `example.org.` is `example.org`, and one server must not have two names here
    let host = url.host_str().unwrap_or("");
    let host = host.strip_suffix('.').unwrap_or(host);
    let plain = |label: &str| !label.is_empty() && label.bytes().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-');
    // longer than any name can be, it would only push the end of it out of the question
    if host.len() > 253 || !host.split('.').all(plain) || !url.username().is_empty() || url.password().is_some() {
        return Err(Refused::Invalid);
    }
    match url.scheme() {
        "https" => {}
        "http" if host == "localhost" || host == "127.0.0.1" => {}
        "http" => return Err(Refused::Insecure),
        _ => return Err(Refused::Invalid),
    }
    let port = url.port().map(|p| format!(":{p}")).unwrap_or_default();
    Ok(format!("{}://{host}{port}", url.scheme()))
}

/// `chat.example.org:8443` of `https://chat.example.org:8443`
fn host_of(origin: &str) -> &str {
    origin.split_once("://").map_or(origin, |(_, host)| host)
}

/// the same without the port
fn name_of(origin: &str) -> &str {
    host_of(origin).split(':').next().unwrap_or("")
}

/// Is `name` the domain that the person agreed to, one below it, or the one that it is the `www.` of?
fn within(name: &str, domain: &str) -> bool {
    name == domain || name.ends_with(&format!(".{domain}")) || domain.strip_prefix("www.") == Some(name)
}

/// The servers of this build, the first one is where people start. The web part reads the same variable (src/lib/api/host.ts).
fn built_in() -> Vec<String> {
    servers_in(option_env!("DELTA_SERVERS").unwrap_or(""))
}

fn servers_in(listed: &str) -> Vec<String> {
    // `self` is for a web app next to its server, and no name of one
    let listed = listed.split_whitespace().filter(|s| *s != "self").filter_map(|s| origin_of(s).ok());
    unique(listed.chain([OFFICIAL.to_string()]))
}

fn unique(origins: impl Iterator<Item = String>) -> Vec<String> {
    let mut all = Vec::new();
    for origin in origins {
        if !all.contains(&origin) {
            all.push(origin);
        }
    }
    all
}

/// How often the person said no in a row, and until when they are not asked again.
#[derive(Default)]
struct Asked {
    noes: u32,
    quiet_until: Option<Instant>,
}

pub struct Servers {
    file: PathBuf,
    /// what the person allowed, without the built-in ones
    added: StdMutex<Vec<String>>,
    /// held while a question is open: there is never more than one
    asked: Mutex<Asked>,
    http: Client,
}

impl Servers {
    pub fn load(file: PathBuf) -> Self {
        let saved: Vec<String> = std::fs::read(&file).ok().and_then(|json| serde_json::from_slice(&json).ok()).unwrap_or_default();
        let http = Client::builder()
            .user_agent(auth::device_name())
            .timeout(Duration::from_secs(5))
            // a domain may send us on to where it keeps its answer, but only within itself: the person was asked about no other.
            // A server that sends its API elsewhere is of no use to the page
            .redirect(Policy::custom(|next| {
                let asked = next.previous();
                let ours = within(next.url().host_str().unwrap_or(""), asked[0].host_str().unwrap_or(""));
                if ours && asked[0].path() == WELL_KNOWN && asked.len() <= 2 && next.url().scheme() == "https" {
                    next.follow()
                } else {
                    next.stop()
                }
            }))
            .build()
            .expect("http client");
        Self {
            file,
            added: StdMutex::new(unique(saved.iter().filter_map(|s| origin_of(s).ok()))),
            asked: Mutex::default(),
            http,
        }
    }

    fn added(&self) -> MutexGuard<'_, Vec<String>> {
        self.added.lock().unwrap_or_else(|p| p.into_inner())
    }

    pub fn list(&self) -> Vec<String> {
        unique(built_in().into_iter().chain(self.added().iter().cloned()))
    }

    /// The origin of `server` when the app may talk to it.
    pub fn allowed(&self, server: &str) -> Option<String> {
        origin_of(server).ok().filter(|origin| self.list().contains(origin))
    }

    /// Change what is added, on the disk first: what could not be written down hasn't changed.
    fn change(&self, f: impl FnOnce(&mut Vec<String>)) -> Result<(), Refused> {
        let mut added = self.added();
        let mut next = added.clone();
        f(&mut next);
        let write = || {
            let tmp = self.file.with_extension("tmp");
            std::fs::create_dir_all(self.file.parent().expect("a file in a folder"))?;
            std::fs::write(&tmp, serde_json::to_vec(&next)?)?;
            std::fs::rename(&tmp, &self.file)
        };
        write().map_err(|_| Refused::Storage)?;
        *added = next;
        Ok(())
    }

    /// Find the server at `address` and allow it, if the person says so. `ask` puts a question to them.
    async fn add<F: Future<Output = bool>>(&self, address: &str, ask: impl Fn(String) -> F) -> Result<String, Refused> {
        let typed = origin_of(address)?;
        if self.allowed(&typed).is_some() {
            return Ok(typed);
        }
        let mut asked = self.asked.try_lock().map_err(|_| Refused::Wait)?;
        if asked.quiet_until.is_some_and(|t| Instant::now() < t) {
            return Err(Refused::Wait);
        }
        let mut agree = async |question: String| {
            if ask(question).await {
                asked.noes = 0;
                return Ok(());
            }
            // a script that keeps asking must not wear anyone down: 2 s of quiet, then 4, 8 ... up to 5 minutes
            asked.noes += 1;
            asked.quiet_until = Some(Instant::now() + Duration::from_secs(2u64.pow(asked.noes.min(9)).min(300)));
            Err(Refused::Declined)
        };

        // before anything is sent there: a name that a script made up could already carry something out
        agree(format!(
            "Connect to {}?\n\nThis app will look for a Delta server there and may talk to it from then on. Only connect if \
             you wanted this yourself and trust who runs it. That server has its own accounts, so never enter the password of \
             another one there.",
            host_of(&typed)
        ))
        .await?;
        let api = self.api_of(&typed).await?;
        if self.allowed(&api).is_some() {
            return Ok(api);
        }
        let domain = name_of(&typed);
        if !within(name_of(&api), domain) {
            agree(format!("{domain} says that its server is at {}.\n\nConnect to it?", host_of(&api))).await?;
        }
        self.check(&api).await?;
        self.change(|added| added.push(api.clone()))?;
        Ok(api)
    }

    /// Where the server of this domain has its API: what the domain says, else the address itself, for servers from before that.
    async fn api_of(&self, typed: &str) -> Result<String, Refused> {
        let (_, said) = self.get(&format!("{typed}{WELL_KNOWN}")).await?;
        let api = said["api"].as_str().and_then(|api| origin_of(api).ok().filter(|origin| origin == api.trim_end_matches('/')));
        // an answer about another domain, or one that sends us from the network to this machine, is not an answer
        let ours = said["domain"] == name_of(typed);
        Ok(api.filter(|api| ours && (api.starts_with("https:") || typed.starts_with("http:"))).unwrap_or_else(|| typed.to_string()))
    }

    /// Is this a Delta server that this app can use?
    async fn check(&self, api: &str) -> Result<(), Refused> {
        let is_delta = |info: &Value| info["api"]["supported"].is_array() || (info["name"].is_string() && info["gif"].is_object());
        let (status, info) = self.get(&format!("{api}/v1/info")).await?;
        if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS {
            return Err(Refused::Unreachable);
        }
        if is_delta(&info) {
            let versions = info["api"]["supported"].as_array();
            return if versions.is_none_or(|v| v.iter().any(|v| v == "v1")) { Ok(()) } else { Err(Refused::TooNew) };
        }
        // before the API had versions, this was where it said who it is
        let (_, old) = self.get(&format!("{api}/info")).await?;
        Err(if is_delta(&old) { Refused::TooOld } else { Refused::NotDelta })
    }

    /// The JSON at `url`, or null when there is something else or more than 64 KiB of it.
    async fn get(&self, url: &str) -> Result<(StatusCode, Value), Refused> {
        let res = self.http.get(url).send().await.map_err(why)?;
        let status = res.status();
        if !status.is_success() {
            return Ok((status, Value::Null));
        }
        let body = auth::body_of(res).await.map_err(why)?;
        Ok((status, body.and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null)))
    }
}

/// What went wrong on the way there. reqwest only says so in the text of the causes.
fn why(e: reqwest::Error) -> Refused {
    let e = e.without_url(); // the address may hold any of these words
    let mut cause: Option<&dyn std::error::Error> = Some(&e);
    while let Some(c) = cause {
        let text = c.to_string();
        if text.contains("dns error") {
            return Refused::NotFound;
        }
        if text.contains("certificate") {
            return Refused::Certificate;
        }
        cause = c.source();
    }
    Refused::Unreachable
}

/// Ask the person at the screen, in a dialog of the system.
async fn ask(window: &WebviewWindow, question: String) -> bool {
    const YES: &str = "Connect";
    loop {
        let (tx, mut rx) = tauri::async_runtime::channel(1);
        let dialog = window
            .dialog()
            .message(&question)
            .title("Connect to another server")
            .kind(MessageDialogKind::Warning)
            // Enter and space press the first button, and a script can open this while somebody types a message. Escape is
            // "Cancel", a button of its own, as the plugin would take it for the second one of two
            .buttons(MessageDialogButtons::YesNoCancelCustom("Don't connect".into(), YES.into(), "Cancel".into()));
        #[cfg(desktop)]
        let dialog = dialog.parent(window);
        let shown = Instant::now();
        dialog.show_with_result(move |answer| {
            let _ = tx.try_send(answer == MessageDialogResult::Custom(YES.into()));
        });
        let yes = rx.recv().await.unwrap_or(false);
        // nobody reads that fast: a click that was meant for the page hit the dialog as it opened
        if !yes || shown.elapsed() > Duration::from_secs(1) {
            return yes;
        }
    }
}

/// Add the server at `address` (a domain, an address or an invite link), if the person agrees. Returns its origin; the page has
/// to be opened again before it may talk to it.
#[tauri::command]
pub async fn server_add(window: WebviewWindow, servers: State<'_, Servers>, address: String) -> Result<String, Refused> {
    servers.add(&address, |question| ask(&window, question)).await
}

/// Forget a server that was added, and the session on it.
#[tauri::command]
pub async fn server_remove(app: AppHandle, servers: State<'_, Servers>, server: String) -> Result<(), Refused> {
    let origin = origin_of(&server)?;
    servers.change(|added| added.retain(|s| *s != origin))?;
    if servers.allowed(&origin).is_none() {
        auth::close_messages(&app); // the page opens them again if they are not of this server
        let app = app.clone();
        // without waiting: the server may be gone, which is a good reason to remove it
        tauri::async_runtime::spawn(async move { auth::sign_out(&app.state::<AuthState>(), &origin).await });
    }
    // a page keeps the policy it was opened with, so the ones that are open could go on talking to it
    for window in app.webview_windows().values() {
        let _ = window.reload();
    }
    Ok(())
}

// ---- the policy of the page ------------------------------------------------------------------------------------------

/// For files that are not pages. A worker has no policy of its page, only that of its own file: without one, a worker made from
/// a file of the app could talk to anybody.
const FILES: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'";

/// How a page reaches the commands of the app. Only the way this system has: on the others `http://ipc.localhost` isn't ours but
/// whatever web server runs on the computer.
const COMMANDS: &str = if cfg!(any(windows, target_os = "android")) { "http://ipc.localhost" } else { "ipc:" };

/// Runs before anything in the page does, in every frame, and closes what no policy covers:
/// - WebRTC, which connects to any host. The app doesn't use it.
/// - Leaving the page. `may_navigate` (lib.rs) refuses that too, but WebView2 sends the request all the same, to any host and
///   with its cookies. This stops it earlier, and calls nothing that a script in the page could have replaced.
const FIRST: &str = r#"
for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) delete window[name];
if (window === top && window.navigation) {
  NavigateEvent.prototype.refuse = Event.prototype.preventDefault;
  Object.freeze(NavigateEvent.prototype);
  Object.freeze(NavigationDestination.prototype);
  const starts = (url, text) => {
    for (let i = 0; i < text.length; i++) if (url[i] !== text[i]) return false;
    return true;
  };
  const own = location.origin + '/';
  navigation.addEventListener('navigate', (e) => {
    const { url } = e.destination;
    // blob: is for saving a file
    if (!starts(url, own) && !starts(url, 'blob:')) e.refuse();
  }, true);
}
"#;

/// The page with the policy for these servers in place of the one it was built with, and that policy. The page finds the list
/// itself in a tag next to it. None when there is no policy to change.
fn with_policy(html: &str, servers: &[String]) -> Option<(String, String)> {
    const TAG: &str = r#"<meta http-equiv="content-security-policy" content=""#;
    let (before, rest) = html.split_once(TAG)?;
    let (built, after) = rest.split_once('"')?;
    let list = servers.join(" ");
    let sockets: String = servers.iter().map(|s| format!(" {}", s.replacen("http", "ws", 1))).collect();
    let mut done = false;
    let policy: Vec<Cow<str>> = built
        .split(';')
        .map(|directive| match directive.trim() {
            d if d.starts_with("connect-src ") => {
                done = true;
                format!("connect-src 'self' {COMMANDS} {list}{sockets}").into()
            }
            d => d.into(),
        })
        .collect();
    let policy = policy.join("; ");
    done.then(|| (format!(r#"{before}<meta name="delta-servers" content="{list}">{TAG}{policy}"{after}"#), policy))
}

/// Give what the app serves its policy, as a header and (pages) in the page itself, and keep the cookies of picture hosts out.
fn guard(servers: &[String], response: &mut Response<Cow<'static, [u8]>>) {
    let is_page = response.headers().get(CONTENT_TYPE).is_none_or(|t| t.as_bytes().starts_with(b"text/html"));
    let policy = if !is_page {
        FILES.to_string()
    } else if let Some((page, policy)) = std::str::from_utf8(response.body()).ok().and_then(|html| with_policy(html, servers)) {
        *response.body_mut() = page.into_bytes().into();
        policy
    } else {
        // never without one: nothing in it runs, not even with a policy that has a hole
        *response.status_mut() = StatusCode::INTERNAL_SERVER_ERROR;
        *response.body_mut() = b"Delta can't show this page safely, as its security policy is missing. Please install Delta again."[..].into();
        response.headers_mut().insert(CONTENT_TYPE, HeaderValue::from_static("text/plain"));
        "default-src 'none'".to_string()
    };
    let policy = HeaderValue::from_str(&policy).unwrap_or(HeaderValue::from_static("default-src 'none'"));
    response.headers_mut().insert(CONTENT_SECURITY_POLICY, policy);
    // pictures from other hosts are loaded without cookies. On every file, as a page with this can't start a worker without it
    response.headers_mut().insert("cross-origin-embedder-policy", HeaderValue::from_static("credentialless"));
}

/// Open a window of tauri.conf.json. They all have `create: false` there: none may exist without the guard.
pub fn open_window(app: &AppHandle, label: &str) -> tauri::Result<WebviewWindow> {
    let config = app.config().app.windows.iter().find(|w| w.label == label).expect("a window of tauri.conf.json");
    let servers = app.clone();
    let builder = WebviewWindowBuilder::from_config(app, config)?
        .initialization_script_for_all_frames(FIRST)
        .on_web_resource_request(move |_, response| {
            // the pages of the dev server have no policy, as they need inline scripts and a socket to it
            if !tauri::is_dev() {
                guard(&servers.state::<Servers>().list(), response);
            }
        });
    // this build has no Signal code (docs/LICENSING.md), so the page hides direct messages: `getProvider` in src/lib/dm/crypto.ts
    #[cfg(not(feature = "e2ee"))]
    let builder = builder.initialization_script("window.__DELTA_NO_DMS__ = true;");
    let window = builder.build()?;
    // Pictures may come from anywhere, and their servers must not recognise a reader by a cookie. The app's own session
    // is in tokens, so it needs none.
    #[cfg(target_os = "linux")]
    window.with_webview(|webview| {
        use webkit2gtk::{CookieAcceptPolicy, CookieManagerExt, WebContextExt, WebViewExt};
        if let Some(cookies) = webview.inner().context().and_then(|c| c.cookie_manager()) {
            cookies.set_accept_policy(CookieAcceptPolicy::Never);
        }
    })?;
    Ok(window)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::tests::{run, serve};
    use serde_json::json;
    use std::{cell::RefCell, future::ready};

    fn fresh(name: &str) -> Servers {
        std::env::set_var("NO_PROXY", "127.0.0.1,localhost");
        let file = std::env::temp_dir().join(format!("delta-servers-{name}-{}", std::process::id())).join("servers.json");
        let _ = std::fs::remove_file(&file);
        Servers::load(file)
    }

    /// Adds `address` while the person gives these answers. Returns what they were asked, too.
    fn add(servers: &Servers, address: &str, answers: &[bool]) -> (Result<String, Refused>, Vec<String>) {
        let asked = RefCell::new(Vec::new());
        let result = run(servers.add(address, |question| {
            asked.borrow_mut().push(question);
            ready(answers.get(asked.borrow().len() - 1).copied().unwrap_or(false))
        }));
        (result, asked.into_inner())
    }

    fn info() -> Value {
        json!({ "name": "Chat", "gif": { "enabled": false }, "api": { "version": "v1", "supported": ["v1"] } })
    }

    #[test]
    fn an_origin_is_a_scheme_a_plain_host_and_a_port() {
        for (typed, origin) in [
            ("chat.example.org", "https://chat.example.org"),
            (" HTTPS://Chat.Example.org:8443/channels?x#y ", "https://chat.example.org:8443"),
            ("https://chat.example.org/#invite=K7QF-2MHT-9XWA", "https://chat.example.org"),
            ("chat.example.org.", "https://chat.example.org"),
            ("https://chat.example.org:443", "https://chat.example.org"),
            ("bücher.example", "https://xn--bcher-kva.example"),
            ("192.168.1.5:8443", "https://192.168.1.5:8443"),
            ("http://localhost:7831/v1", "http://localhost:7831"),
            ("http://127.0.0.1:7831", "http://127.0.0.1:7831"),
        ] {
            assert_eq!(origin_of(typed).as_deref(), Ok(origin), "{typed}");
        }
        for insecure in ["http://chat.example.org", "http://192.168.1.5:7831", "http://localhost.example.org"] {
            assert_eq!(origin_of(insecure), Err(Refused::Insecure), "{insecure}");
        }
        // `*` would allow every host in a policy, `;` would start another directive
        for bad in ["", " ", "*", "https://*", "https://*.example.org", "https://a;b", "https://a'b", "https://a,b", "https://a&b", "https://a..b", "https://u:p@x.org", "ftp://x.org", "file:///etc/passwd", "javascript:alert(1)", "two words", "https://[::1]", &*"a.".repeat(130)] {
            assert_eq!(origin_of(bad), Err(Refused::Invalid), "{bad}");
        }
    }

    #[test]
    fn only_the_domain_itself_needs_no_other_question() {
        for (name, domain) in [("example.org", "example.org"), ("chat.example.org", "example.org"), ("www.example.org", "example.org"), ("example.org", "www.example.org")] {
            assert!(within(name, domain), "{name} {domain}");
        }
        for (name, domain) in [("intranet.example", "example.org"), ("evilexample.org", "example.org"), ("example.org", "chat.example.org"), ("chat.example.org", "www.example.org"), ("", "example.org"), ("10.0.0.1", "example.org")] {
            assert!(!within(name, domain), "{name} {domain}");
        }
    }

    #[test]
    fn a_build_can_start_with_servers_of_its_own() {
        assert_eq!(servers_in(""), [OFFICIAL]);
        assert_eq!(servers_in(" https://chat.example.org  two.example.org https://chat.example.org/ "), ["https://chat.example.org", "https://two.example.org", OFFICIAL]);
        assert_eq!(servers_in("self http://evil.example *"), [OFFICIAL]);
    }

    #[test]
    fn the_list_starts_with_the_build_and_survives_a_restart() {
        let s = fresh("list");
        assert_eq!(s.list(), built_in());
        assert!(s.list().contains(&OFFICIAL.to_string()));
        s.change(|added| added.push("https://chat.example.org".into())).unwrap();
        assert_eq!(s.allowed("https://chat.example.org/v1/info").as_deref(), Some("https://chat.example.org"));
        for not in ["https://example.org", "https://chat.example.org:8443", "http://chat.example.org", "https://chat.example.org.evil.example", "https://chat.example.org@evil.example"] {
            assert_eq!(s.allowed(not), None, "{not}");
        }
        assert_eq!(Servers::load(s.file.clone()).list(), s.list());

        // the file is only believed as far as it holds server addresses
        std::fs::write(&s.file, r#"["https://*", "http://evil.example", "https://ok.example", "https://ok.example/", "x y"]"#).unwrap();
        assert_eq!(Servers::load(s.file.clone()).added().as_slice(), ["https://ok.example"]);
        for damaged in ["", "[", "{}", "[1]"] {
            std::fs::write(&s.file, damaged).unwrap();
            assert_eq!(Servers::load(s.file.clone()).list(), built_in(), "{damaged}");
        }
    }

    #[test]
    fn nothing_is_sent_before_the_person_agrees() {
        let (origin, seen) = serve(vec![(200, info()); 4]);
        let s = fresh("no");
        let (result, asked) = add(&s, &origin, &[false]);
        assert_eq!(result, Err(Refused::Declined));
        assert_eq!(asked.len(), 1);
        assert!(asked[0].starts_with(&format!("Connect to {}?", host_of(&origin))), "{}", asked[0]);
        // a script that asks again at once gets no dialog
        assert_eq!(add(&s, &origin, &[true]), (Err(Refused::Wait), vec![]));
        assert_eq!(add(&s, "https://other.example", &[true]), (Err(Refused::Wait), vec![]));
        assert_eq!(seen.lock().unwrap().len(), 0);
        assert_eq!(s.list(), built_in());

        // each no makes the pause longer
        let pause = |s: &Servers| s.asked.try_lock().unwrap().quiet_until.unwrap() - Instant::now();
        let first = pause(&s);
        s.asked.try_lock().unwrap().quiet_until = None;
        assert_eq!(add(&s, &origin, &[false]).0, Err(Refused::Declined));
        assert!(first < Duration::from_secs(3) && pause(&s) > first);
        // while a question is open there is no other one
        let open = s.asked.try_lock().unwrap();
        assert_eq!(add(&s, &origin, &[true]), (Err(Refused::Wait), vec![]));
        drop(open);
    }

    #[test]
    fn a_server_from_before_is_found_by_its_address() {
        let (origin, seen) = serve(vec![(404, json!({ "message": "Not Found" })), (200, info())]);
        let s = fresh("before");
        assert_eq!(add(&s, &format!("{origin}/#invite=K7QF"), &[true]).0.as_deref(), Ok(&*origin));
        assert!(s.allowed(&origin).is_some() && Servers::load(s.file.clone()).allowed(&origin).is_some());
        // it is known now: no question, no request
        assert_eq!(add(&s, &origin, &[]), (Ok(origin.clone()), vec![]));
        let seen = seen.lock().unwrap();
        assert!(seen[0].starts_with("GET /.well-known/delta ") && seen[1].starts_with("GET /v1/info "), "{seen:?}");
        assert_eq!(seen.len(), 2);
        assert!(!seen[0].to_lowercase().contains("authorization") && !seen[0].to_lowercase().contains("cookie"));
    }

    #[test]
    fn a_domain_leads_to_its_api_and_a_foreign_one_is_asked_about() {
        let (api, seen) = serve(vec![(200, info())]);
        let api = api.replace("127.0.0.1", "localhost");
        let says = json!({ "version": 1, "domain": "127.0.0.1", "name": "Chat", "api": api, "registration": "invite" });
        let (domain, _) = serve(vec![(200, says.clone()), (200, says)]);
        let s = fresh("domain");
        let (result, asked) = add(&s, &domain, &[true, false]);
        assert_eq!(result, Err(Refused::Declined));
        assert!(asked[1].contains(host_of(&api)), "{asked:?}");
        assert_eq!(seen.lock().unwrap().len(), 0, "not contacted either");

        s.asked.try_lock().unwrap().quiet_until = None;
        assert_eq!(add(&s, &domain, &[true, true]).0.as_deref(), Ok(&*api));
        assert_eq!(s.allowed(&domain), None, "only where the API is");
    }

    #[test]
    fn what_a_domain_says_must_be_about_itself() {
        let api = |said: Value| {
            let (origin, _) = serve(vec![(200, said)]);
            run(fresh("says").api_of(&origin)).map(|api| if api == origin { "itself".to_string() } else { api })
        };
        let says = |domain: &str, api: &str| json!({ "version": 1, "domain": domain, "api": api });
        assert_eq!(api(says("127.0.0.1", "https://chat.example.org")).unwrap(), "https://chat.example.org");
        assert_eq!(api(says("127.0.0.1", "https://chat.example.org/")).unwrap(), "https://chat.example.org");
        for said in [
            says("example.org", "https://chat.example.org"),
            says("127.0.0.1", "http://chat.example.org"),
            says("127.0.0.1", "https://*"),
            says("127.0.0.1", "https://chat.example.org/below"),
            json!({ "domain": "127.0.0.1" }),
            json!("text"),
        ] {
            assert_eq!(api(said.clone()).unwrap(), "itself", "{said}");
        }
    }

    #[test]
    fn every_failure_has_its_own_name() {
        let missing = || (404, json!({ "message": "Not Found" }));
        let old = json!({ "name": "Delta", "gif": { "enabled": true } });
        let new = json!({ "name": "Delta", "api": { "version": "v3", "supported": ["v3", "v2"] } });
        for (answers, why) in [
            (vec![missing(), missing(), missing()], Refused::NotDelta),
            (vec![(200, json!("hi")), (200, json!({ "name": "a shop" })), (200, json!([]))], Refused::NotDelta),
            (vec![missing(), (200, json!({ "name": "x".repeat(70_000), "gif": {} })), missing()], Refused::NotDelta),
            (vec![missing(), missing(), (200, old)], Refused::TooOld),
            (vec![missing(), (200, new)], Refused::TooNew),
            (vec![missing(), (503, json!({}))], Refused::Unreachable),
            (vec![missing(), (429, json!({}))], Refused::Unreachable),
            (vec![(0, Value::Null)], Refused::Unreachable),
        ] {
            let (origin, _) = serve(answers);
            let s = fresh("why");
            assert_eq!(add(&s, &origin, &[true]).0, Err(why));
            assert_eq!(s.list(), built_in(), "and it isn't added");
        }
        let s = fresh("why");
        assert_eq!(add(&s, "https://no-such-host.invalid", &[true]).0, Err(Refused::NotFound));
        assert_eq!(add(&s, "http://127.0.0.1:9", &[true]).0, Err(Refused::Unreachable));
    }

    const PAGE: &str = r#"<!doctype html><html><head><meta charset="utf-8" />
    <meta http-equiv="content-security-policy" content="default-src 'self'; connect-src 'self' https://built.example wss://built.example; img-src 'self' https:; script-src 'self' 'sha256-abc='">
    </head><body><script>1</script></body></html>"#;

    fn response(kind: &'static str, body: &'static str) -> Response<Cow<'static, [u8]>> {
        Response::builder().header(CONTENT_TYPE, kind).body(Cow::Borrowed(body.as_bytes())).unwrap()
    }
    fn text(r: &Response<Cow<'static, [u8]>>) -> (String, String) {
        (String::from_utf8(r.body().to_vec()).unwrap(), r.headers()[CONTENT_SECURITY_POLICY].to_str().unwrap().to_string())
    }

    #[test]
    fn a_page_may_talk_to_the_servers_on_the_list_and_nobody_else() {
        let list = ["https://api.deltaapp.net".to_string(), "https://http.example.org:8443".into(), "http://localhost:7831".into()];
        let mut r = response("text/html", PAGE);
        guard(&list, &mut r);
        let (page, header) = text(&r);
        let connect = "https://api.deltaapp.net https://http.example.org:8443 http://localhost:7831 \
                       wss://api.deltaapp.net wss://http.example.org:8443 ws://localhost:7831";
        assert_eq!(header, format!("default-src 'self'; connect-src 'self' {COMMANDS} {connect}; img-src 'self' https:; script-src 'self' 'sha256-abc='"));
        assert!(page.contains(&format!(r#"<meta http-equiv="content-security-policy" content="{header}">"#)), "{page}");
        assert!(page.contains(r#"<meta name="delta-servers" content="https://api.deltaapp.net https://http.example.org:8443 http://localhost:7831">"#), "{page}");
        assert!(!page.contains("built.example"), "a server that the build knew is only there when the list has it");
        assert!(page.ends_with("</head><body><script>1</script></body></html>"));
    }

    #[test]
    fn a_page_without_a_policy_does_not_run() {
        for bad in ["<!doctype html><script>steal()</script>", &*PAGE.replace("connect-src", "x-src"), &*PAGE.replace("http-equiv", "name")] {
            let mut r = response("text/html; charset=utf-8", bad.to_string().leak());
            guard(&[OFFICIAL.into()], &mut r);
            let (page, header) = text(&r);
            assert_eq!((r.status(), &*header), (StatusCode::INTERNAL_SERVER_ERROR, "default-src 'none'"));
            assert!(r.headers()[CONTENT_TYPE] == "text/plain" && !page.contains('<'), "{page}");
        }
    }

    #[test]
    fn a_worker_from_a_file_of_the_app_has_a_policy_too() {
        let mut r = response("text/javascript", "onmessage = () => {}");
        guard(&[OFFICIAL.into()], &mut r);
        let (body, header) = text(&r);
        assert_eq!((&*body, &*header), ("onmessage = () => {}", FILES));
        assert!(!header.contains("http"), "not even the servers");
        assert_eq!(r.headers()["cross-origin-embedder-policy"], "credentialless", "or the page can't start it");
    }
}
