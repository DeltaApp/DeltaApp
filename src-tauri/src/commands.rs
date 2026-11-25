// Learn more about Tauri commands at https://tauri.app/develop/calling-rust/

use crate::metrics;
use serde_json::json;
use std::collections::HashMap;
use tauri_plugin_http::reqwest;
#[cfg(desktop)]
use tauri_plugin_updater::UpdaterExt;

#[tauri::command]
pub async fn login(
    username: Option<String>,
    handle: Option<String>,
    password: String,
) -> serde_json::Value {
    let res = reqwest::Client::new()
        .post("https://api.deltaapp.net/auth/login")
        .header("Content-Type", "application/json")
        .json(&json!(
            {
                "username": Some(username),
                "handle": Some(handle),
                "password": password
            }
        ))
        .send()
        .await
        .unwrap();
    let body: serde_json::Value = res.json().await.unwrap();
    record_auth("login", &body);
    return body;
}

#[tauri::command]
pub async fn register(
    username: Option<String>,
    handle: Option<String>,
    password: String,
) -> serde_json::Value {
    let res = reqwest::Client::new()
        .post("https://api.deltaapp.net/auth/register")
        .header("Content-Type", "application/json")
        .json(&json!(
            {
                "username": Some(username),
                "handle": Some(handle),
                "password": password
            }
        ))
        .send()
        .await
        .unwrap();
    let body: serde_json::Value = res.json().await.unwrap();
    record_auth("register", &body);
    return body;
}

/// Counts the outcome only: never the username, handle, password or token.
fn record_auth(kind: &str, body: &serde_json::Value) {
    let outcome = if body.get("token").is_some() { "ok" } else { "error" };
    metrics::inc(
        "delta_auth_requests_total",
        Some(HashMap::from([
            ("kind".to_string(), kind.to_string()),
            ("outcome".to_string(), outcome.to_string()),
        ])),
        1,
    );
}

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
pub async fn create_notification_window(app: tauri::AppHandle) {
    let _webview_window =
        tauri::WebviewWindowBuilder::from_config(&app, &app.config().app.windows[1].clone())
            .unwrap()
            .build()
            .unwrap();
}

#[cfg(desktop)]
#[tauri::command]
pub fn update_application(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Some(update) = app.updater().unwrap().check().await.unwrap() {
            let mut downloaded: usize = 0;

            // calling the download method
            update
                .download_and_install(
                    |chunk_length, content_length| {
                        downloaded += chunk_length;
                        println!("downloaded {downloaded} from {content_length:?}",);
                    },
                    || {
                        println!("download finished");
                    },
                )
                .await
                .unwrap();

            println!("update installed");
        }
    });
}
