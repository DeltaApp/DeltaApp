#[cfg(desktop)]
use tauri::Manager;

mod auth;
mod commands;
mod metrics;
mod secrets;
#[cfg(feature = "e2ee")]
mod signal;

/// Where a window may navigate. The app is one static page served from the app's own origin (`tauri://localhost`, or
/// `http(s)://tauri.localhost` on Windows and Android); anything else, like a link that slipped through as a plain
/// navigation, is refused here instead of loading a remote page inside a window that can call the app's commands.
/// Debug builds also allow the dev server.
fn may_navigate(url: &tauri::Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        "http" | "https" => {
            let host = url.host_str().unwrap_or("");
            host == "tauri.localhost" || (cfg!(debug_assertions) && (host == "localhost" || host == "127.0.0.1"))
        }
        _ => false,
    }
}

fn navigation_guard<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("navigation-guard")
        .on_navigation(|_webview, url| may_navigate(url))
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
                let _ = app
                    .get_webview_window("main")
                    .expect("no main window")
                    .set_focus();
            }))
            // create the overlay (2nd) window
            .setup(|app| {
                let _ = tauri::WebviewWindowBuilder::from_config(
                    app,
                    &app.config().app.windows[1].clone(),
                )
                .unwrap()
                .build()
                .unwrap();
                Ok(())
            })
            .plugin(tauri_plugin_process::init())
            .plugin(tauri_plugin_updater::Builder::new().build());
    }

    let builder = builder.manage(auth::AuthState::default());
    #[cfg(feature = "e2ee")]
    let builder = builder.manage(signal::SignalState::default());

    builder
        .plugin(navigation_guard())
        .plugin(tauri_plugin_opener::init())
        // TODO: register a custom protocol handler
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_http::init())
        .invoke_handler(tauri::generate_handler![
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
            signal::signal_trust_identity,
            #[cfg(feature = "e2ee")]
            signal::signal_forget_device,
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
            commands::update_application
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::may_navigate;

    fn ok(u: &str) -> bool {
        may_navigate(&u.parse().unwrap())
    }

    #[test]
    fn the_app_origin_is_allowed_and_the_web_is_not() {
        assert!(ok("tauri://localhost/dm"));
        assert!(ok("http://tauri.localhost/channels/g1/c1"));
        assert!(ok("https://tauri.localhost/"));
        assert!(!ok("https://evil.example/"));
        assert!(!ok("http://tauri.localhost.evil.example/"));
        assert!(!ok("file:///etc/passwd"));
        assert!(!ok("javascript:alert(1)"));
    }
}
