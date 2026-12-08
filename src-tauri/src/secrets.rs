//! Secrets the app keeps for the user, behind Rust. The webview never gets a way to read them: there is no generic
//! "read keyring entry" command, only the commands that use a secret for one purpose (`auth.rs`, `signal.rs`).

use std::{collections::HashMap, sync::Mutex};

pub trait Vault: Send + Sync {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String>;
    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String>;
    /// Deleting something that is not there is not an error.
    fn delete(&self, service: &str, account: &str) -> Result<(), String>;
}

/// The operating system's store: Keychain, Credential Manager, or a Secret Service such as GNOME Keyring.
pub struct OsKeyring;

#[cfg(target_os = "android")]
impl Vault for OsKeyring {
    // no keyring backend on Android: `WithMemoryFallback` keeps the session in memory until the app quits
    fn get(&self, _: &str, _: &str) -> Result<Option<String>, String> {
        Err("no keyring on Android".into())
    }
    fn set(&self, _: &str, _: &str, _: &str) -> Result<(), String> {
        Err("no keyring on Android".into())
    }
    fn delete(&self, _: &str, _: &str) -> Result<(), String> {
        Err("no keyring on Android".into())
    }
}

#[cfg(not(target_os = "android"))]
impl Vault for OsKeyring {
    fn get(&self, service: &str, account: &str) -> Result<Option<String>, String> {
        match keyring::Entry::new(service, account).map_err(|e| e.to_string())?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }
    fn set(&self, service: &str, account: &str, secret: &str) -> Result<(), String> {
        keyring::Entry::new(service, account)
            .and_then(|e| e.set_password(secret))
            .map_err(|e| e.to_string())
    }
    fn delete(&self, service: &str, account: &str) -> Result<(), String> {
        match keyring::Entry::new(service, account).map_err(|e| e.to_string())?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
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
        self.primary.get(service, account)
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
