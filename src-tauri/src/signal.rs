//! Tauri commands for encrypted direct messages. The work is done by the `delta-signal` crate; this
//! file only holds the one open device store and moves JSON and base64 across the boundary.
//!
//! The commands are `(async)` because they wait for the disk: on the main thread that would freeze the window. So they can
//! overlap, and the caller has to wait for one before it makes another that depends on it.

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use delta_signal::{Error, Signal};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use crate::auth::AuthState;
use crate::secrets::{OsKeyring, Vault};
use crate::servers::{origin_of, OFFICIAL};
use tauri::{AppHandle, Manager, Runtime, State};

#[derive(Default)]
pub struct SignalState(Mutex<Option<Signal>>);

impl SignalState {
    /// A poisoned lock only means an earlier command panicked; the store itself is still sound.
    fn lock(&self) -> std::sync::MutexGuard<'_, Option<Signal>> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }

    /// Open the store of `account`. Returns whether this device already has keys.
    pub fn open(&self, vault: &dyn Vault, account: &str, dir: &Path) -> Res<bool> {
        // locked from start to end: the commands run side by side, and a wipe must not take the files away halfway
        let mut open = self.lock();
        *open = None; // if this fails, the store of another account must not stay open
        let signal = open_store(vault, account, dir)?;
        let registered = signal.is_registered();
        *open = Some(signal);
        Ok(registered)
    }

    /// Nothing can be read until it is opened again.
    pub fn close(&self) {
        *self.lock() = None;
    }

    /// Close the store and delete it. Works when it could not be opened, and again when it is gone.
    fn wipe(&self, vault: &dyn Vault, account: &str, dir: &Path) -> Res<()> {
        let mut open = self.lock();
        *open = None;
        wipe_store(vault, account, dir)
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

/// One store per account and server on this install, so signing in as someone else never touches these keys. Two servers can
/// give the same id to different people. Returns what the store is called in the keyring, and its folder below `signal`.
fn store_of(server: &str, account: &str) -> Res<(String, PathBuf)> {
    if account.is_empty() || account.len() > 64 || !account.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
        return Err(Error::bad_input("invalid account id"));
    }
    let origin = origin_of(server).map_err(|_| Error::bad_input("invalid server"))?;
    if origin == OFFICIAL {
        // where development builds kept them before there were others (no release had messages). No account can take the name
        // of a server's folder: ids have no `+`
        return Ok((account.to_string(), account.into()));
    }
    Ok((format!("{origin}|{account}"), Path::new(&origin.replace([':', '/'], "+")).join(account)))
}

fn store_in<R: Runtime>(app: &AppHandle<R>, server: &str, account: &str) -> Res<(String, PathBuf)> {
    let (name, folder) = store_of(server, account)?;
    app.path().app_data_dir().map(|d| (name, d.join("signal").join(folder))).map_err(Error::io)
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
        message: "This device has no secure storage (keyring) for the encryption key.".into(),
        identity_key: None,
    }
}

/// The stored key, or a new random one that is stored first. `has_store`: there are files only the old key can open.
fn store_key(vault: &dyn Vault, account: &str, has_store: bool, random: impl FnOnce() -> Option<[u8; 32]>) -> Res<Vec<u8>> {
    let name = key_account(account);
    let have = vault.get(KEY_SERVICE, &name).map_err(|_| no_secure_storage())?;
    if let Some(key) = have.and_then(|k| B64.decode(k.trim()).ok()).filter(|k| k.len() == 32) {
        return Ok(key);
    }
    // a new key would not open them either, and would take the place of an old one that may come back
    if has_store {
        return Err(Error::wrong_key());
    }
    let fresh = random().ok_or_else(no_secure_storage)?;
    vault.set(KEY_SERVICE, &name, &B64.encode(fresh)).map_err(|_| no_secure_storage())?;
    Ok(fresh.to_vec())
}

fn random_key() -> Option<[u8; 32]> {
    let mut k = [0u8; 32];
    getrandom::getrandom(&mut k).ok()?;
    Some(k)
}

fn open_store(vault: &dyn Vault, account: &str, dir: &Path) -> Res<Signal> {
    Signal::open(dir, &store_key(vault, account, Signal::exists(dir), random_key)?)
}

/// The files first: they are of no use without the key, but a key that is left over does no harm.
fn wipe_store(vault: &dyn Vault, account: &str, dir: &Path) -> Res<()> {
    Signal::wipe(dir)?;
    let _ = vault.delete(KEY_SERVICE, &key_account(account));
    Ok(())
}

/// The store is only there for the account that is signed in: a script in the page could ask for that of another one that was
/// used here before.
fn check(auth: &AuthState, server: &str, account: &str) -> Res<()> {
    let origin = origin_of(server).map_err(|_| Error::bad_input("invalid server"))?;
    if auth.signed_in(&origin, account) {
        return Ok(());
    }
    Err(Error::bad_input("This account is not signed in."))
}

/// Open this account's device store. Returns whether this device already has keys.
#[tauri::command(async)]
pub fn signal_open<R: Runtime>(app: AppHandle<R>, state: State<SignalState>, auth: State<AuthState>, server: String, account: String) -> Res<bool> {
    state.close(); // whoever asks for another one is done with this one, also when they don't get it
    check(&auth, &server, &account)?;
    let (name, dir) = store_in(&app, &server, &account)?;
    let registered = state.open(&OsKeyring, &name, &dir)?;
    // the keyring may have asked the person something first, and a sign-out in that time found nothing to close
    check(&auth, &server, &account).inspect_err(|_| state.close())?;
    Ok(registered)
}

#[tauri::command(async)]
pub fn signal_register(state: State<SignalState>) -> Res<Value> {
    with(&state, |s| s.register(delta_signal::ONE_TIME_PREKEYS))
}
#[tauri::command(async)]
pub fn signal_replenish(state: State<SignalState>, count: u32) -> Res<Value> {
    with(&state, |s| s.replenish(count))
}
#[tauri::command(async)]
pub fn signal_rotate_signed(state: State<SignalState>) -> Res<Value> {
    with(&state, |s| s.rotate_signed())
}
#[tauri::command(async)]
pub fn signal_has_session(state: State<SignalState>, user: String, device: String) -> Res<bool> {
    with(&state, |s| Ok(s.has_session(&user, &device)))
}
#[tauri::command(async)]
pub fn signal_process_bundle(state: State<SignalState>, user: String, device: String, bundle: Value) -> Res<()> {
    with(&state, |s| s.process_bundle(&user, &device, &bundle))
}
#[tauri::command(async)]
pub fn signal_encrypt(state: State<SignalState>, user: String, device: String, plaintext: String) -> Res<Value> {
    let plain = B64.decode(plaintext.trim()).map_err(|_| Error::bad_input("invalid base64"))?;
    with(&state, |s| s.encrypt(&user, &device, &plain))
}
#[tauri::command(async)]
pub fn signal_decrypt(state: State<SignalState>, user: String, device: String, kind: u8, body: String, message: Option<String>) -> Res<String> {
    let body = B64.decode(body.trim()).map_err(|_| Error::bad_input("invalid base64"))?;
    with(&state, |s| s.decrypt(&user, &device, kind, &body, message.as_deref()).map(|p| B64.encode(p)))
}
#[tauri::command(async)]
pub fn signal_identity_of(state: State<SignalState>, user: String, device: String) -> Res<Option<String>> {
    with(&state, |s| Ok(s.identity_of(&user, &device)))
}
#[tauri::command(async)]
pub fn signal_own_identity(state: State<SignalState>) -> Res<String> {
    with(&state, |s| s.own_identity())
}
#[tauri::command(async)]
pub fn signal_trust_identity(state: State<SignalState>, user: String, device: String, identity_key: String) -> Res<()> {
    with(&state, |s| s.trust_identity(&user, &device, &identity_key))
}
#[tauri::command(async)]
pub fn signal_forget_device(state: State<SignalState>, user: String, device: String) -> Res<()> {
    with(&state, |s| s.forget_device(&user, &device))
}
#[tauri::command(async)]
pub fn signal_forget_read(state: State<SignalState>, messages: Vec<String>) -> Res<()> {
    with(&state, |s| s.forget_read(&messages))
}
#[tauri::command(async)]
pub fn signal_vault_get(state: State<SignalState>, name: String) -> Res<Option<String>> {
    with(&state, |s| s.vault_get(&name))
}
#[tauri::command(async)]
pub fn signal_vault_put(state: State<SignalState>, name: String, value: String) -> Res<()> {
    with(&state, |s| s.vault_put(&name, &value))
}
#[tauri::command(async)]
pub fn signal_vault_delete(state: State<SignalState>, name: String) -> Res<()> {
    with(&state, |s| s.vault_delete(&name))
}
/// Delete every key and the whole vault (this device was removed).
#[tauri::command(async)]
pub fn signal_wipe<R: Runtime>(app: AppHandle<R>, state: State<SignalState>, auth: State<AuthState>, server: String, account: String) -> Res<()> {
    check(&auth, &server, &account)?;
    let (name, dir) = store_in(&app, &server, &account)?;
    state.wipe(&OsKeyring, &name, &dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::Memory;

    fn folder(n: &str) -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("delta-store-{n}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_lost_or_damaged_key_is_not_replaced_while_there_is_a_store() {
        let (v, d) = (Memory::default(), folder("lost"));
        open_store(&v, "u1", &d).unwrap().register(1).unwrap();
        let entry = key_account("u1");
        let right = v.get(KEY_SERVICE, &entry).unwrap().unwrap();

        v.delete(KEY_SERVICE, &entry).unwrap();
        let e = open_store(&v, "u1", &d).err().unwrap();
        assert_eq!(e.code, "wrong_key");
        assert!(e.message.contains("Remove this device in Settings"), "{}", e.message);
        assert_eq!(v.get(KEY_SERVICE, &entry).unwrap(), None, "no new key in its place");
        for damaged in ["not base64!", "c2hvcnQ="] {
            v.set(KEY_SERVICE, &entry, damaged).unwrap();
            assert_eq!(open_store(&v, "u1", &d).err().unwrap().code, "wrong_key");
            assert_eq!(v.get(KEY_SERVICE, &entry).unwrap().as_deref(), Some(damaged));
        }

        // the entry comes back, for example with a restored keyring
        v.set(KEY_SERVICE, &entry, &right).unwrap();
        assert!(open_store(&v, "u1", &d).unwrap().is_registered());
    }

    #[test]
    fn wiping_works_without_the_key_and_the_device_can_start_again() {
        let (v, d) = (Memory::default(), folder("again"));
        open_store(&v, "u1", &d).unwrap().register(1).unwrap();
        v.delete(KEY_SERVICE, &key_account("u1")).unwrap();
        assert!(open_store(&v, "u1", &d).is_err());

        for _ in 0..2 {
            wipe_store(&v, "u1", &d).unwrap();
        }
        let mut s = open_store(&v, "u1", &d).unwrap();
        assert!(!s.is_registered());
        s.register(1).unwrap();
        drop(s);
        assert!(open_store(&v, "u1", &d).unwrap().is_registered(), "also after the next start");
    }

    #[test]
    fn a_store_that_does_not_open_leaves_none_open() {
        let (v, state) = (Memory::default(), SignalState::default());
        let (one, two) = (folder("one"), folder("two"));
        state.open(&v, "u2", &two).unwrap();
        state.lock().as_mut().unwrap().register(1).unwrap();
        v.delete(KEY_SERVICE, &key_account("u2")).unwrap();
        assert!(!state.open(&v, "u1", &one).unwrap());

        assert_eq!(state.open(&v, "u2", &two).unwrap_err().code, "wrong_key");
        assert!(state.lock().is_none(), "the store of u1 is not used for u2");
        state.wipe(&v, "u2", &two).unwrap();
        assert!(!state.open(&v, "u2", &two).unwrap() && state.lock().is_some());
    }

    #[test]
    fn nothing_can_be_read_once_the_store_is_closed() {
        let (v, state, d) = (Memory::default(), SignalState::default(), folder("closed"));
        state.open(&v, "u1", &d).unwrap();
        state.lock().as_mut().unwrap().vault_put("dm-c1", "secret").unwrap();
        state.close();
        assert!(state.lock().is_none());
        state.open(&v, "u1", &d).unwrap();
        assert_eq!(state.lock().as_ref().unwrap().vault_get("dm-c1").unwrap().as_deref(), Some("secret"), "it is still there for the next sign-in");
    }

    #[test]
    fn a_store_is_only_there_for_the_account_that_is_signed_in() {
        let signed_in = Memory::default();
        signed_in.set("net.deltaapp.session", "https://a.test", "u1").unwrap();
        let app = tauri::test::mock_app();
        app.manage(AuthState::new(Box::new(signed_in)));
        app.manage(SignalState::default());
        assert!(check(&app.state::<AuthState>(), "https://a.test/", "u1").is_ok());

        let (state, d) = (app.state::<SignalState>(), folder("check"));
        for (server, account) in [("https://a.test", "u2"), ("https://b.test", "u1"), ("https://a.test.b.test", "u1"), ("nonsense", "u1"), ("https://a.test", "")] {
            assert_eq!(check(&app.state::<AuthState>(), server, account).unwrap_err().code, "bad_input", "{server} {account}");
            state.open(&Memory::default(), "u1", &d).unwrap();
            let e = signal_wipe(app.handle().clone(), app.state(), app.state(), server.into(), account.into()).unwrap_err();
            assert_eq!(e.code, "bad_input", "{server} {account}");
            assert!(state.lock().is_some(), "nothing was deleted");
            let e = signal_open(app.handle().clone(), app.state(), app.state(), server.into(), account.into()).unwrap_err();
            assert_eq!(e.code, "bad_input", "{server} {account}");
            assert!(state.lock().is_none(), "and the one that was open is closed");
            assert_eq!(signal_forget_read(app.state(), vec!["c1/m1".into()]).unwrap_err().code, "not_open");
            Signal::wipe(&d).unwrap(); // its key was only in memory
        }
    }

    #[test]
    fn a_damaged_key_without_a_store_is_replaced() {
        let (v, d) = (Memory::default(), folder("fresh"));
        v.set(KEY_SERVICE, &key_account("u1"), "c2hvcnQ=").unwrap();
        open_store(&v, "u1", &d).unwrap().register(1).unwrap();
        assert!(open_store(&v, "u1", &d).unwrap().is_registered());
    }

    #[test]
    fn the_key_stays_when_the_files_could_not_be_deleted() {
        let (v, d) = (Memory::default(), folder("stuck"));
        v.set(KEY_SERVICE, &key_account("u1"), "key").unwrap();
        std::fs::write(&d, "a file, so deleting the folder fails").unwrap();
        assert_eq!(wipe_store(&v, "u1", &d).unwrap_err().code, "io");
        assert!(v.get(KEY_SERVICE, &key_account("u1")).unwrap().is_some());
        std::fs::remove_file(&d).unwrap();
        wipe_store(&v, "u1", &d).unwrap();
        assert_eq!(v.get(KEY_SERVICE, &key_account("u1")).unwrap(), None);
    }

    #[test]
    fn the_key_is_made_once_and_then_read_back() {
        let v = Memory::default();
        let first = store_key(&v, "u1", false, || Some([7u8; 32])).unwrap();
        assert_eq!(first, vec![7u8; 32]);
        let again = store_key(&v, "u1", false, || panic!("must not make another key")).unwrap();
        assert_eq!(again, first);
        let other = store_key(&v, "u2", false, || Some([9u8; 32])).unwrap();
        assert_ne!(other, first, "one key per account");
    }

    #[test]
    fn the_same_id_on_two_servers_is_two_stores() {
        let of = |server: &str| store_of(server, "u1").unwrap();
        // stores from before there were other servers stay where they are
        assert_eq!(of(OFFICIAL), ("u1".into(), "u1".into()));
        let (one, two, port) = (of("https://chat.example.org"), of("https://chat.example.com"), of("https://chat.example.org:8443"));
        assert!(one != two && one != port && one.1 != two.1 && one.1 != port.1);
        assert_eq!(of("HTTPS://chat.example.org./"), one, "one server has one name");
        for (_, folder) in [&one, &port] {
            let folder = folder.to_str().unwrap();
            assert!(!folder.contains([':', '*', '?', '"', '<', '>', '|']) && !folder.contains(".."), "{folder}");
        }
        for (server, account) in [("https://chat.example.org", "../u1"), ("https://chat.example.org", ""), ("../..", "u1"), ("https://a/../../b", "a/b")] {
            assert!(store_of(server, account).is_err(), "{server} {account}");
        }

        // what happens to one of them does nothing to the other
        let (v, root, state) = (Memory::default(), folder("servers"), SignalState::default());
        for (name, folder) in [&of(OFFICIAL), &one] {
            assert!(!state.open(&v, name, &root.join(folder)).unwrap());
            state.lock().as_mut().unwrap().register(1).unwrap();
        }
        state.wipe(&v, &one.0, &root.join(&one.1)).unwrap();
        assert!(state.open(&v, "u1", &root.join("u1")).unwrap(), "the store on Delta's server is still there");
        assert!(!state.open(&v, &one.0, &root.join(&one.1)).unwrap(), "the other one starts again");
    }

    #[test]
    fn an_old_entry_written_by_the_previous_build_is_still_found() {
        // earlier builds stored the same base64 key under this service and name through the keyring plugin
        let v = Memory::default();
        v.set("net.deltaapp", "dm-store:u1", &B64.encode([5u8; 32])).unwrap();
        assert_eq!(store_key(&v, "u1", false, || None).unwrap(), vec![5u8; 32]);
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
        assert_eq!(store_key(&Off, "u1", false, || Some([1u8; 32])).unwrap_err().code, "no_secure_storage");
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
        assert_eq!(store_key(&ReadOnly, "u1", false, || Some([1u8; 32])).unwrap_err().code, "no_secure_storage");
    }
}
