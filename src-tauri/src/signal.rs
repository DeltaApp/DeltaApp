//! Tauri commands for encrypted direct messages. The work is done by the `delta-signal` crate; this
//! file only holds the one open device store and moves JSON and base64 across the boundary.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use delta_signal::{Error, Signal};
use serde_json::Value;
use std::sync::Mutex;
use crate::secrets::{OsKeyring, Vault};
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

/// The 32-byte key that seals this account's on-disk store lives in the OS keyring and is read here, in Rust: it is
/// never sent to the webview. Without a keyring there is no store (a key kept next to the file it protects only
/// looks like security), so opening fails with `no_secure_storage`.
const KEY_SERVICE: &str = "net.deltaapp";

fn key_account(account: &str) -> String {
    format!("dm-store:{account}")
}

fn no_secure_storage() -> Error {
    Error {
        code: "no_secure_storage",
        message: "This computer has no secure storage (keyring) for the encryption key.".into(),
        identity_key: None,
    }
}

/// The stored key, or a new random one that is stored first.
fn store_key(vault: &dyn Vault, account: &str, random: impl FnOnce() -> Option<[u8; 32]>) -> Res<Vec<u8>> {
    let name = key_account(account);
    match vault.get(KEY_SERVICE, &name) {
        Ok(Some(have)) => B64.decode(have.trim()).map_err(|_| Error::bad_input("the stored key is damaged")),
        Ok(None) => {
            let fresh = random().ok_or_else(no_secure_storage)?;
            vault.set(KEY_SERVICE, &name, &B64.encode(fresh)).map_err(|_| no_secure_storage())?;
            Ok(fresh.to_vec())
        }
        Err(_) => Err(no_secure_storage()),
    }
}

fn random_key() -> Option<[u8; 32]> {
    let mut k = [0u8; 32];
    getrandom::getrandom(&mut k).ok()?;
    Some(k)
}

/// Open this account's device store. Returns whether this device already has keys.
#[tauri::command]
pub fn signal_open(app: AppHandle, state: State<SignalState>, account: String) -> Res<bool> {
    let key = store_key(&OsKeyring, &account, random_key)?;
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
    let wiped = Signal::wipe(&dir(&app, &account)?);
    let _ = OsKeyring.delete(KEY_SERVICE, &key_account(&account));
    wiped
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::Memory;

    #[test]
    fn the_key_is_made_once_and_then_read_back() {
        let v = Memory::default();
        let first = store_key(&v, "u1", || Some([7u8; 32])).unwrap();
        assert_eq!(first, vec![7u8; 32]);
        let again = store_key(&v, "u1", || panic!("must not make another key")).unwrap();
        assert_eq!(again, first);
        let other = store_key(&v, "u2", || Some([9u8; 32])).unwrap();
        assert_ne!(other, first, "one key per account");
    }

    #[test]
    fn an_old_entry_written_by_the_previous_build_is_still_found() {
        // earlier builds stored the same base64 key under this service and name through the keyring plugin
        let v = Memory::default();
        v.set("net.deltaapp", "dm-store:u1", &B64.encode([5u8; 32])).unwrap();
        assert_eq!(store_key(&v, "u1", || None).unwrap(), vec![5u8; 32]);
    }

    #[test]
    fn no_keyring_means_no_store() {
        struct Off;
        impl Vault for Off {
            fn get(&self, _: &str, _: &str) -> Result<Option<String>, String> {
                Err("down".into())
            }
            fn set(&self, _: &str, _: &str, _: &str) -> Result<(), String> {
                Err("down".into())
            }
            fn delete(&self, _: &str, _: &str) -> Result<(), String> {
                Err("down".into())
            }
        }
        assert_eq!(store_key(&Off, "u1", || Some([1u8; 32])).unwrap_err().code, "no_secure_storage");
        // a keyring that reads fine but refuses to write must not leave the app with an unsaved key
        struct ReadOnly;
        impl Vault for ReadOnly {
            fn get(&self, _: &str, _: &str) -> Result<Option<String>, String> {
                Ok(None)
            }
            fn set(&self, _: &str, _: &str, _: &str) -> Result<(), String> {
                Err("locked".into())
            }
            fn delete(&self, _: &str, _: &str) -> Result<(), String> {
                Ok(())
            }
        }
        assert_eq!(store_key(&ReadOnly, "u1", || Some([1u8; 32])).unwrap_err().code, "no_secure_storage");
    }
}
