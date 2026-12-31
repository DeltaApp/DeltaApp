use tauri::Manager;

mod auth;
mod commands;
mod metrics;
mod secrets;
mod servers;
#[cfg(feature = "e2ee")]
mod signal;

/// Where a window may navigate. The app is one static page served from the app's own origin (`tauri://localhost`, or
/// `http://tauri.localhost` on Windows and Android); anything else, like a link that slipped through as a plain
/// navigation, is refused here instead of loading a remote page inside a window that can call the app's commands.
/// A port is not ours: `tauri.localhost:8080` is a server on this machine, and Tauri would take its pages for the app's.
/// Where the app is `tauri://localhost`, `tauri.localhost` without a port is one too.
fn may_navigate(url: &tauri::Url, dev: bool) -> bool {
    let http = cfg!(any(windows, target_os = "android"));
    let host = url.host_str().unwrap_or("");
    match url.scheme() {
        "tauri" => host == "localhost",
        "about" => true,
        "http" | "https" => (http && host == "tauri.localhost" && url.port().is_none()) || (dev && (host == "localhost" || host == "127.0.0.1")),
        _ => false,
    }
}

/// The dialog plugin replaces the page's `confirm()` with one that answers later, and a promise counts as yes. The app has
/// dialogs of its own, but whoever writes a `confirm()` one day must get an answer. This runs first and keeps the page's own.
const KEEP_CONFIRM: &str = "for (const name of ['alert', 'confirm']) Object.defineProperty(window, name, { value: window[name], writable: false, configurable: false });";

fn navigation_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("navigation-guard")
        .on_navigation(|_webview, url| may_navigate(url, tauri::is_dev()))
        .js_init_script(KEEP_CONFIRM.to_string())
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // opt-in Prometheus exporter: does nothing unless DELTA_METRICS_ADDR is set
    metrics::init_from_env(env!("CARGO_PKG_VERSION"));

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder
            // add single instance plugin to focus the main window when the app is already running
            .plugin(tauri_plugin_single_instance::init(|app, _, _| {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
            }))
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_updater::Builder::new().build());
    }

    let builder = builder.manage(auth::AuthState::default());
    #[cfg(feature = "e2ee")]
    let builder = builder.manage(signal::SignalState::default());

    let context = tauri::generate_context!();
    secrets::set_app(&context.config().identifier);

    builder
        // before the dialog plugin, see KEEP_CONFIRM
        .plugin(navigation_guard())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // TODO: register a custom protocol handler
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            app.manage(servers::Servers::load(app.path().app_config_dir()?.join("servers.json")));
            servers::open_window(app.handle(), "main")?;
            #[cfg(desktop)]
            servers::open_window(app.handle(), "message_overlay")?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            servers::server_add,
            servers::server_remove,
            auth::auth_login,
            auth::auth_register,
            auth::auth_refresh,
            auth::auth_logout,
            commands::metrics_enabled,
            commands::metrics_inc,
            commands::metrics_set,
            commands::metrics_observe,
            #[cfg(feature = "e2ee")]
            signal::signal_open,
            #[cfg(feature = "e2ee")]
            signal::signal_register,
            #[cfg(feature = "e2ee")]
            signal::signal_replenish,
            #[cfg(feature = "e2ee")]
            signal::signal_rotate_signed,
            #[cfg(feature = "e2ee")]
            signal::signal_has_session,
            #[cfg(feature = "e2ee")]
            signal::signal_process_bundle,
            #[cfg(feature = "e2ee")]
            signal::signal_encrypt,
            #[cfg(feature = "e2ee")]
            signal::signal_decrypt,
            #[cfg(feature = "e2ee")]
            signal::signal_identity_of,
            #[cfg(feature = "e2ee")]
            signal::signal_own_identity,
            #[cfg(feature = "e2ee")]
            signal::signal_trust_identity,
            #[cfg(feature = "e2ee")]
            signal::signal_forget_device,
            #[cfg(feature = "e2ee")]
            signal::signal_forget_read,
            #[cfg(feature = "e2ee")]
            signal::signal_vault_get,
            #[cfg(feature = "e2ee")]
            signal::signal_vault_put,
            #[cfg(feature = "e2ee")]
            signal::signal_vault_delete,
            #[cfg(feature = "e2ee")]
            signal::signal_wipe,
            #[cfg(desktop)]
            commands::create_notification_window,
            #[cfg(desktop)]
            commands::update_available,
            #[cfg(desktop)]
            commands::update_application
        ])
        .run(context)
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::may_navigate;

    fn ok(u: &str) -> bool {
        may_navigate(&u.parse().unwrap(), false)
    }

    #[test]
    fn the_app_origin_is_allowed_and_the_web_is_not() {
        assert!(ok("tauri://localhost/dm"));
        for page in ["http://tauri.localhost/channels/g1/c1", "https://tauri.localhost/"] {
            assert_eq!(ok(page), cfg!(any(windows, target_os = "android")), "{page}");
        }
        assert!(!ok("https://evil.example/"));
        assert!(!ok("http://tauri.localhost.evil.example/"));
        assert!(!ok("file:///etc/passwd"));
        assert!(!ok("javascript:alert(1)"));
        // pages made by a script, and a server on this machine that Tauri would take for the app
        assert!(!ok("data:text/html,<script>1</script>"));
        assert!(!ok("blob:tauri://localhost/1234"));
        assert!(!ok("http://tauri.localhost:8080/"));
        assert!(!ok("tauri://elsewhere/"));
        assert!(!ok("http://localhost:1420/") && may_navigate(&"http://localhost:1420/".parse().unwrap(), true), "the dev server only in dev");
    }
}
