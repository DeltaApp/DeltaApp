//! Tauri commands for encrypted direct messages. The work is done by the `delta-signal` crate; this
//! file only holds the one open device store and moves JSON and base64 across the boundary.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use delta_signal::{Error, Signal};
use serde_json::Value;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State};

#[derive(Default)]
pub struct SignalState(Mutex<Option<Signal>>);

impl SignalState {
    /// A poisoned lock only means an earlier command panicked; the store itself is still sound.
    fn lock(&self) -> std::sync::MutexGuard<'_, Option<Signal>> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }
}

type Res<T> = Result<T, Error>;

fn with<T>(state: &State<SignalState>, f: impl FnOnce(&mut Signal) -> Res<T>) -> Res<T> {
    let mut guard = state.lock();
    match guard.as_mut() {
        Some(s) => f(s),
        None => Err(Error::not_open()),
    }
}

/// One store per account on this install, so signing in as someone else never touches these keys.
fn dir(app: &AppHandle, account: &str) -> Res<std::path::PathBuf> {
    if account.is_empty() || account.len() > 64 || !account.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err(Error::bad_input("invalid account id"));
    }
    app.path().app_data_dir().map(|d| d.join("signal").join(account)).map_err(Error::io)
}

/// Open this account's device store with the 32-byte key (base64) the app keeps in the OS keyring.
/// Returns whether this device already has keys.
#[tauri::command]
pub fn signal_open(app: AppHandle, state: State<SignalState>, account: String, key: String) -> Res<bool> {
    let key = B64.decode(key.trim()).map_err(|_| Error::bad_input("invalid key"))?;
    let signal = Signal::open(dir(&app, &account)?, &key)?;
    let registered = signal.is_registered();
    *state.lock() = Some(signal);
    Ok(registered)
}

#[tauri::command]
pub fn signal_register(state: State<SignalState>, one_time: Option<u32>) -> Res<Value> {
    with(&state, |s| s.register(one_time.unwrap_or(delta_signal::ONE_TIME_PREKEYS)))
}
#[tauri::command]
pub fn signal_replenish(state: State<SignalState>, count: u32) -> Res<Value> {
    with(&state, |s| s.replenish(count))
}
#[tauri::command]
pub fn signal_rotate_signed(state: State<SignalState>) -> Res<Value> {
    with(&state, |s| s.rotate_signed())
}
#[tauri::command]
pub fn signal_has_session(state: State<SignalState>, user: String, device: String) -> Res<bool> {
    with(&state, |s| Ok(s.has_session(&user, &device)))
}
#[tauri::command]
pub fn signal_process_bundle(state: State<SignalState>, user: String, device: String, bundle: Value) -> Res<()> {
    with(&state, |s| s.process_bundle(&user, &device, &bundle))
}
#[tauri::command]
pub fn signal_encrypt(state: State<SignalState>, user: String, device: String, plaintext: String) -> Res<Value> {
    let plain = B64.decode(plaintext.trim()).map_err(|_| Error::bad_input("invalid base64"))?;
    with(&state, |s| s.encrypt(&user, &device, &plain))
}
#[tauri::command]
pub fn signal_decrypt(state: State<SignalState>, user: String, device: String, kind: u8, body: String) -> Res<String> {
    let body = B64.decode(body.trim()).map_err(|_| Error::bad_input("invalid base64"))?;
    with(&state, |s| s.decrypt(&user, &device, kind, &body).map(|p| B64.encode(p)))
}
#[tauri::command]
pub fn signal_identity_of(state: State<SignalState>, user: String, device: String) -> Res<Option<String>> {
    with(&state, |s| Ok(s.identity_of(&user, &device)))
}
#[tauri::command]
pub fn signal_trust_identity(state: State<SignalState>, user: String, device: String, identity_key: String) -> Res<()> {
    with(&state, |s| s.trust_identity(&user, &device, &identity_key))
}
#[tauri::command]
pub fn signal_forget_device(state: State<SignalState>, user: String, device: String) -> Res<()> {
    with(&state, |s| s.forget_device(&user, &device))
}
#[tauri::command]
pub fn signal_vault_get(state: State<SignalState>, name: String) -> Res<Option<String>> {
    with(&state, |s| s.vault_get(&name))
}
#[tauri::command]
pub fn signal_vault_put(state: State<SignalState>, name: String, value: String) -> Res<()> {
    with(&state, |s| s.vault_put(&name, &value))
}
#[tauri::command]
pub fn signal_vault_delete(state: State<SignalState>, name: String) -> Res<()> {
    with(&state, |s| s.vault_delete(&name))
}
/// Delete every key and the whole vault (this device was removed). Closes the store.
#[tauri::command]
pub fn signal_wipe(app: AppHandle, state: State<SignalState>, account: String) -> Res<()> {
    *state.lock() = None;
    Signal::wipe(&dir(&app, &account)?)
}
