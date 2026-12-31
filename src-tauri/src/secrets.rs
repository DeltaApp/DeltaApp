//! Secrets the app keeps for the user, behind Rust. The webview never gets a way to read them: there is no generic
//! "read keyring entry" command, only the commands that use a secret for one purpose (`auth.rs`, `signal.rs`).

#[cfg(not(target_os = "android"))]
use keyring::{Entry, Error};
#[cfg(target_os = "android")]
use keyring_core::{Entry, Error};
use std::{
    collections::HashMap,
    sync::{Mutex, OnceLock},
};

pub trait Vault: Send + Sync {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String>;
    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String>;
    /// Deleting something that is not there is not an error.
    fn delete(&self, service: &str, account: &str) -> Result<(), String>;
}

/// The operating system's store: Keychain, Credential Manager, a Secret Service such as GNOME Keyring, or on Android
/// preferences sealed with a key in the Android Keystore.
pub struct OsKeyring;

/// The identifier of tauri.conf.json, once `set_app` was called.
static APP: OnceLock<String> = OnceLock::new();

/// Entries are named after the app. Somebody's own build of it can be on the same computer: if both shared their entries, removing
/// a device in one would delete the key that the messages of the other are sealed with.
pub fn set_app(_identifier: &str) {
    let _ = APP.set(_identifier.to_string());
}

fn service_of(app: Option<&String>, service: &str) -> String {
    app.map_or(service.to_string(), |app| service.replacen("net.deltaapp", app, 1))
}

#[cfg(not(target_os = "android"))]
fn new_entry(service: &str, account: &str) -> Result<Entry, String> {
    Entry::new(service, account).map_err(|e| e.to_string())
}

#[cfg(target_os = "android")]
fn new_entry(service: &str, account: &str) -> Result<Entry, String> {
    use android_native_keyring_store::Store;
    use keyring_core::api::CredentialStoreApi;
    use std::sync::Arc;

    // only a success is kept, so a failure is tried again on the next call
    static STORE: OnceLock<Arc<Store>> = OnceLock::new();
    let store = match STORE.get() {
        Some(store) => store,
        None => {
            let store = Store::new().map_err(|e| e.to_string())?;
            STORE.get_or_init(|| store)
        }
    };
    store.build(service, account, None).map_err(|e| e.to_string())
}

fn entry(service: &str, account: &str) -> Result<Entry, String> {
    new_entry(&service_of(APP.get(), service), account)
}

impl Vault for OsKeyring {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        match entry(service, account)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        entry(service, account)?.set_password(secret).map_err(|e| e.to_string())
    }
    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
        match entry(service, account)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

/// Process memory only. Used as the fallback below and by tests.
#[derive(Default)]
pub struct Memory(Mutex<HashMap<(String, String), String>>);

impl Memory {
    fn map(&self) -> std::sync::MutexGuard<'_, HashMap<(String, String), String>> {
        self.0.lock().unwrap_or_else(|p| p.into_inner())
    }
}

impl Vault for Memory {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        Ok(self.map().get(&(service.into(), account.into())).cloned())
    }
    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        self.map().insert((service.into(), account.into()), secret.into());
        Ok(())
    }
    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
        self.map().remove(&(service.into(), account.into()));
        Ok(())
    }
}

/// The OS store first. When it refuses (no Secret Service on this Linux machine, a locked keychain), the secret is kept in
/// memory instead: the user stays signed in until the app quits, and nothing is written next to the app's files.
pub struct WithMemoryFallback<P: Vault> {
    primary: P,
    memory: Memory,
}

impl<P: Vault> WithMemoryFallback<P> {
    pub fn new(primary: P) -> Self {
        Self { primary, memory: Memory::default() }
    }
}

impl<P: Vault> Vault for WithMemoryFallback<P> {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        if let Some(v) = self.memory.get(service, account)? {
            return Ok(Some(v));
        }
        // unreadable counts as empty: an error here would look like "try again later" forever and hide the sign-in form
        Ok(self.primary.get(service, account).unwrap_or(None))
    }
    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        match self.primary.set(service, account, secret) {
            Ok(()) => self.memory.delete(service, account),
            Err(_) => self.memory.set(service, account, secret),
        }
    }
    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
        let _ = self.memory.delete(service, account);
        self.primary.delete(service, account)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Broken;
    impl Vault for Broken {
        fn get(&self, _: &str, _: &str) -> Result<Option<String>, String> {
            Err("no secret service".into())
        }
        fn set(&self, _: &str, _: &str, _: &str) -> Result<(), String> {
            Err("no secret service".into())
        }
        fn delete(&self, _: &str, _: &str) -> Result<(), String> {
            Err("no secret service".into())
        }
    }

    #[test]
    fn an_app_with_another_identifier_has_its_own_entries() {
        let own = "org.example.chat".to_string();
        assert_eq!(service_of(Some(&own), "net.deltaapp.session"), "org.example.chat.session");
        assert_eq!(service_of(Some(&own), "net.deltaapp"), "org.example.chat");
        // ours keep the names they always had
        for app in [None, Some(&"net.deltaapp".to_string())] {
            assert_eq!(service_of(app, "net.deltaapp.session"), "net.deltaapp.session");
        }
    }

    #[test]
    fn memory_vault_stores_and_forgets() {
        let v = Memory::default();
        assert_eq!(v.get("s", "a").unwrap(), None);
        v.set("s", "a", "x").unwrap();
        assert_eq!(v.get("s", "a").unwrap().as_deref(), Some("x"));
        assert_eq!(v.get("s", "b").unwrap(), None, "accounts do not mix");
        assert_eq!(v.get("t", "a").unwrap(), None, "services do not mix");
        v.delete("s", "a").unwrap();
        v.delete("s", "a").unwrap();
        assert_eq!(v.get("s", "a").unwrap(), None);
    }

    #[test]
    fn a_refused_keyring_falls_back_to_memory() {
        let v = WithMemoryFallback::new(Broken);
        assert_eq!(v.get("s", "a").unwrap(), None, "signed out, not an error");
        v.set("s", "a", "secret").unwrap();
        assert_eq!(v.get("s", "a").unwrap().as_deref(), Some("secret"));
    }

    #[test]
    fn a_working_keyring_is_used_and_memory_holds_nothing() {
        let v = WithMemoryFallback::new(Memory::default());
        v.set("s", "a", "one").unwrap();
        v.set("s", "a", "two").unwrap();
        assert_eq!(v.get("s", "a").unwrap().as_deref(), Some("two"));
        v.delete("s", "a").unwrap();
        assert_eq!(v.get("s", "a").unwrap(), None);
    }
}
