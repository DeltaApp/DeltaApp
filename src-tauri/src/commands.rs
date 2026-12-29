// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/

use crate::metrics;
use std::collections::HashMap;
#[cfg(desktop)]
use tauri_plugin_updater::UpdaterExt;

// ---- Prometheus metrics (opt-in, see metrics.rs) ----

#[tauri::command]
pub fn metrics_enabled() -> bool {
    metrics::enabled()
}

#[tauri::command]
pub fn metrics_inc(name: String, labels: Option<HashMap<String, String>>, by: Option<u64>) {
    metrics::inc(&name, labels, by.unwrap_or(1));
}

#[tauri::command]
pub fn metrics_set(name: String, value: f64) {
    metrics::set_gauge(&name, value);
}

#[tauri::command]
pub fn metrics_observe(name: String, seconds: f64) {
    metrics::observe(&name, seconds);
}

#[cfg(desktop)]
#[tauri::command]
pub async fn create_notification_window(app: tauri::AppHandle) -> Result<(), String> {
    crate::servers::open_window(&app, "message_overlay").map(|_| ()).map_err(|e| e.to_string())
}

/// Is there an update? It is looked for and installed here, with nothing the page could choose: the plugin's own commands take a
/// proxy and headers, so a script in the page could reach any host with them.
#[cfg(desktop)]
#[tauri::command]
pub async fn update_available(app: tauri::AppHandle) -> Result<bool, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    updater.check().await.map(|update| update.is_some()).map_err(|e| e.to_string())
}

/// Returns once the update is installed, so the app restarts into the new version and not in the middle of the download.
#[cfg(desktop)]
#[tauri::command]
pub async fn update_application(app: tauri::AppHandle) -> Result<(), String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    if let Some(update) = updater.check().await.map_err(|e| e.to_string())? {
        update.download_and_install(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(all(test, desktop))]
mod tests {
    #[test]
    fn an_old_version_can_not_be_offered_as_a_new_one() {
        let app: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater: tauri_plugin_updater::Config = serde_json::from_value(app["plugins"]["updater"].clone()).unwrap();
        // a misspelled setting would be ignored without a word
        assert!(updater.require_signed_version && !updater.allow_downgrades);
    }
}
