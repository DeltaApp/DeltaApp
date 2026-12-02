#![allow(clippy::await_holding_refcell_ref)] // the stores are plain maps: every await here is already ready
//! Device keys, Signal sessions and an encrypted local vault for Delta direct messages.
//!
//! Everything crosses the boundary as JSON strings or base64, so the Tauri layer stays thin and the
//! behaviour can be tested here without a window. Server identifiers become protocol addresses as
//! `"<userId>:<deviceId>"` with a fixed numeric device id, because Delta ids are strings.
//!
//! State (keys, sessions, trusted identities) lives in one file, sealed with ChaCha20-Poly1305 under
//! a 32-byte key the caller keeps in the OS keyring. The vault holds the decrypted local history in
//! the same way, because a ratchet can decrypt each message once only.

use async_trait::async_trait;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{aead::Aead, ChaCha20Poly1305, Key, KeyInit, Nonce};
use libsignal_protocol::*;
use rand::{rngs::OsRng, TryRngCore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub const ONE_TIME_PREKEYS: u32 = 100;
/// Signed prekeys kept for messages that were in flight while the key rotated.
const KEEP_SIGNED: usize = 3;
/// Ciphertext types as the Delta envelope names them.
pub const TYPE_PREKEY: u8 = 3;
pub const TYPE_SIGNAL: u8 = 1;

/// Errors cross the boundary as `{"code", "message", "identityKey"?}`.
#[derive(Debug, Serialize)]
pub struct Error {
    pub code: &'static str,
    pub message: String,
    #[serde(rename = "identityKey", skip_serializing_if = "Option::is_none")]
    pub identity_key: Option<String>,
}
impl Error {
    pub fn not_open() -> Self {
        Self::new("not_open", "the device store is not open")
    }
    pub fn io(e: impl ToString) -> Self {
        Self::new("io", e)
    }
    pub fn bad_input(m: impl ToString) -> Self {
        Self::new("bad_input", m)
    }
    fn new(code: &'static str, message: impl ToString) -> Self {
        Self { code, message: message.to_string(), identity_key: None }
    }
}
impl From<libsignal_core::curve::CurveError> for Error {
    fn from(e: libsignal_core::curve::CurveError) -> Self {
        Error::new("bad_input", e)
    }
}
impl From<SignalProtocolError> for Error {
    fn from(e: SignalProtocolError) -> Self {
        let code = match e {
            SignalProtocolError::UntrustedIdentity(_) => "identity_changed",
            SignalProtocolError::SessionNotFound(_) => "no_session",
            SignalProtocolError::DuplicatedMessage(..) => "duplicate",
            SignalProtocolError::InvalidMessage(..) | SignalProtocolError::InvalidProtobufEncoding => "invalid_message",
            _ => "protocol",
        };
        Error::new(code, e)
    }
}
type Res<T> = Result<T, Error>;
fn bad(m: impl ToString) -> Error {
    Error::new("bad_input", m)
}

fn rng() -> impl rand::CryptoRng + rand::Rng {
    OsRng.unwrap_err()
}
fn now_ms() -> u64 {
    SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}
fn addr(user: &str, device: &str) -> ProtocolAddress {
    ProtocolAddress::new(format!("{user}:{device}"), DeviceId::new(1).expect("1 is a valid device id"))
}
fn b64(b: &[u8]) -> String {
    B64.encode(b)
}
fn unb64(s: &str) -> Res<Vec<u8>> {
    B64.decode(s.trim()).map_err(|_| bad("invalid base64"))
}

// ---- state --------------------------------------------------------------------------------------

/// Everything a device owns, as bytes keyed by id. Serialised as JSON (values base64).
#[derive(Default, Serialize, Deserialize)]
struct Store {
    identity_pair: Option<String>,
    registration_id: u32,
    next_id: u32,
    /// "user:device" -> serialized identity key (trusted on first use, then pinned)
    identities: BTreeMap<String, String>,
    prekeys: BTreeMap<u32, String>,
    signed: BTreeMap<u32, String>,
    kyber: BTreeMap<u32, String>,
    kyber_used: BTreeSet<u32>,
    sessions: BTreeMap<String, String>,
}

fn key(a: &ProtocolAddress) -> String {
    a.name().to_string()
}
fn missing(what: &str) -> SignalProtocolError {
    SignalProtocolError::InvalidState("store", format!("no {what}"))
}
fn dec(s: &str) -> Vec<u8> {
    B64.decode(s).unwrap_or_default()
}

#[async_trait(?Send)]
impl IdentityKeyStore for Store {
    async fn get_identity_key_pair(&self) -> Result<IdentityKeyPair, SignalProtocolError> {
        let s = self.identity_pair.as_ref().ok_or_else(|| missing("identity"))?;
        IdentityKeyPair::try_from(dec(s).as_slice())
    }
    async fn get_local_registration_id(&self) -> Result<u32, SignalProtocolError> {
        Ok(self.registration_id)
    }
    async fn save_identity(&mut self, a: &ProtocolAddress, id: &IdentityKey) -> Result<IdentityChange, SignalProtocolError> {
        let new = b64(&id.serialize());
        let old = self.identities.insert(key(a), new.clone());
        Ok(IdentityChange::from_changed(old.is_some_and(|o| o != new)))
    }
    async fn is_trusted_identity(&self, a: &ProtocolAddress, id: &IdentityKey, _d: Direction) -> Result<bool, SignalProtocolError> {
        // trust on first use; a different key for a known device is refused until the user accepts it
        Ok(self.identities.get(&key(a)).is_none_or(|k| *k == b64(&id.serialize())))
    }
    async fn get_identity(&self, a: &ProtocolAddress) -> Result<Option<IdentityKey>, SignalProtocolError> {
        self.identities.get(&key(a)).map(|s| IdentityKey::decode(&dec(s))).transpose()
    }
}
#[async_trait(?Send)]
impl PreKeyStore for Store {
    async fn get_pre_key(&self, id: PreKeyId) -> Result<PreKeyRecord, SignalProtocolError> {
        PreKeyRecord::deserialize(&dec(self.prekeys.get(&u32::from(id)).ok_or(SignalProtocolError::InvalidPreKeyId)?))
    }
    async fn save_pre_key(&mut self, id: PreKeyId, r: &PreKeyRecord) -> Result<(), SignalProtocolError> {
        self.prekeys.insert(id.into(), b64(&r.serialize()?));
        Ok(())
    }
    async fn remove_pre_key(&mut self, id: PreKeyId) -> Result<(), SignalProtocolError> {
        self.prekeys.remove(&u32::from(id));
        Ok(())
    }
}
#[async_trait(?Send)]
impl SignedPreKeyStore for Store {
    async fn get_signed_pre_key(&self, id: SignedPreKeyId) -> Result<SignedPreKeyRecord, SignalProtocolError> {
        SignedPreKeyRecord::deserialize(&dec(self.signed.get(&u32::from(id)).ok_or(SignalProtocolError::InvalidSignedPreKeyId)?))
    }
    async fn save_signed_pre_key(&mut self, id: SignedPreKeyId, r: &SignedPreKeyRecord) -> Result<(), SignalProtocolError> {
        self.signed.insert(id.into(), b64(&r.serialize()?));
        Ok(())
    }
}
#[async_trait(?Send)]
impl KyberPreKeyStore for Store {
    async fn get_kyber_pre_key(&self, id: KyberPreKeyId) -> Result<KyberPreKeyRecord, SignalProtocolError> {
        KyberPreKeyRecord::deserialize(&dec(self.kyber.get(&u32::from(id)).ok_or(SignalProtocolError::InvalidKyberPreKeyId)?))
    }
    async fn save_kyber_pre_key(&mut self, id: KyberPreKeyId, r: &KyberPreKeyRecord) -> Result<(), SignalProtocolError> {
        self.kyber.insert(id.into(), b64(&r.serialize()?));
        Ok(())
    }
    // the one Kyber prekey is "last resort" and reused, so it is never consumed
    async fn mark_kyber_pre_key_used(&mut self, id: KyberPreKeyId) -> Result<(), SignalProtocolError> {
        self.kyber_used.insert(id.into());
        Ok(())
    }
}
#[async_trait(?Send)]
impl SessionStore for Store {
    async fn load_session(&self, a: &ProtocolAddress) -> Result<Option<SessionRecord>, SignalProtocolError> {
        self.sessions.get(&key(a)).map(|s| SessionRecord::deserialize(&dec(s))).transpose()
    }
    async fn store_session(&mut self, a: &ProtocolAddress, r: &SessionRecord) -> Result<(), SignalProtocolError> {
        self.sessions.insert(key(a), b64(&r.serialize()?));
        Ok(())
    }
}

// ---- the device ---------------------------------------------------------------------------------

pub struct Signal {
    dir: PathBuf,
    cipher: ChaCha20Poly1305,
    store: Store,
}

fn seal(c: &ChaCha20Poly1305, plain: &[u8]) -> Vec<u8> {
    let mut nonce = [0u8; 12];
    OsRng.try_fill_bytes(&mut nonce).expect("system randomness");
    let mut out = nonce.to_vec();
    out.extend(c.encrypt(Nonce::from_slice(&nonce), plain).expect("encryption cannot fail"));
    out
}
fn open_sealed(c: &ChaCha20Poly1305, data: &[u8]) -> Res<Vec<u8>> {
    if data.len() < 12 + 16 {
        return Err(Error::new("corrupt", "file too short"));
    }
    c.decrypt(Nonce::from_slice(&data[..12]), &data[12..]).map_err(|_| Error::new("wrong_key", "could not decrypt the local store"))
}
fn write_atomic(path: &Path, data: &[u8]) -> Res<()> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, data).map_err(|e| Error::new("io", e))?;
    std::fs::rename(&tmp, path).map_err(|e| Error::new("io", e))
}

impl Signal {
    /// Open (or start) the store in `dir`, sealed with `key`.
    pub fn open(dir: impl Into<PathBuf>, key: &[u8]) -> Res<Self> {
        if key.len() != 32 {
            return Err(bad("the storage key must be 32 bytes"));
        }
        let dir = dir.into();
        std::fs::create_dir_all(dir.join("vault")).map_err(|e| Error::new("io", e))?;
        let cipher = ChaCha20Poly1305::new(Key::from_slice(key));
        let file = dir.join("signal.state");
        let store = if file.exists() {
            let plain = open_sealed(&cipher, &std::fs::read(&file).map_err(|e| Error::new("io", e))?)?;
            serde_json::from_slice(&plain).map_err(|e| Error::new("corrupt", e))?
        } else {
            Store::default()
        };
        Ok(Self { dir, cipher, store })
    }

    fn save(&self) -> Res<()> {
        let json = serde_json::to_vec(&self.store).map_err(|e| Error::new("io", e))?;
        write_atomic(&self.dir.join("signal.state"), &seal(&self.cipher, &json))
    }

    pub fn is_registered(&self) -> bool {
        self.store.identity_pair.is_some()
    }

    fn take_id(&mut self) -> u32 {
        self.store.next_id += 1;
        self.store.next_id
    }

    fn make_prekeys(&mut self, count: u32) -> Res<Vec<Value>> {
        let mut out = vec![];
        for _ in 0..count {
            let id = self.take_id();
            let pair = KeyPair::generate(&mut rng());
            let rec = PreKeyRecord::new(id.into(), &pair);
            self.store.prekeys.insert(id, b64(&rec.serialize()?));
            out.push(json!({"id": id, "publicKey": b64(&pair.public_key.serialize())}));
        }
        Ok(out)
    }

    fn make_signed(&mut self) -> Res<Value> {
        let identity = futures_executor::block_on(self.store.get_identity_key_pair())?;
        let id = self.take_id();
        let pair = KeyPair::generate(&mut rng());
        let sig = identity.private_key().calculate_signature(&pair.public_key.serialize(), &mut rng())?;
        let rec = SignedPreKeyRecord::new(id.into(), Timestamp::from_epoch_millis(now_ms()), &pair, &sig);
        self.store.signed.insert(id, b64(&rec.serialize()?));
        // forget old ones, but keep a few for messages already on their way
        while self.store.signed.len() > KEEP_SIGNED {
            let oldest = *self.store.signed.keys().next().expect("not empty");
            self.store.signed.remove(&oldest);
        }
        Ok(json!({"id": id, "publicKey": b64(&pair.public_key.serialize()), "signature": b64(&sig)}))
    }

    /// Generate this device's keys. The result is the body of `POST /devices` without `name`.
    pub fn register(&mut self, one_time: u32) -> Res<Value> {
        if self.is_registered() {
            return Err(Error::new("already_registered", "this device already has keys"));
        }
        let pair = IdentityKeyPair::generate(&mut rng());
        self.store.identity_pair = Some(b64(&pair.serialize()));
        // registration ids are 14-bit in Signal's wire formats
        self.store.registration_id = (rand::Rng::random::<u32>(&mut rng()) % 16380) + 1;
        let signed = self.make_signed()?;
        let kid = self.take_id();
        let kyber = KyberPreKeyRecord::generate(kem::KeyType::Kyber1024, kid.into(), pair.private_key())?;
        self.store.kyber.insert(kid, b64(&kyber.serialize()?));
        let kyber_json = json!({"id": kid, "publicKey": b64(&kyber.public_key()?.serialize()), "signature": b64(&kyber.signature()?)});
        let otks = self.make_prekeys(one_time)?;
        self.save()?;
        Ok(json!({
            "registrationId": self.store.registration_id,
            "identityKey": b64(&pair.identity_key().serialize()),
            "signedPreKey": signed,
            "kyberPreKey": kyber_json,
            "oneTimePreKeys": otks,
        }))
    }

    /// New one-time prekeys for `PUT /devices/{id}/keys`.
    pub fn replenish(&mut self, count: u32) -> Res<Value> {
        let keys = self.make_prekeys(count.clamp(1, 100))?;
        self.save()?;
        Ok(json!({ "oneTimePreKeys": keys }))
    }

    /// A fresh signed prekey for `PUT /devices/{id}/keys`.
    pub fn rotate_signed(&mut self) -> Res<Value> {
        let k = self.make_signed()?;
        self.save()?;
        Ok(json!({ "signedPreKey": k }))
    }

    pub fn has_session(&self, user: &str, device: &str) -> bool {
        self.store.sessions.contains_key(&key(&addr(user, device)))
    }

    /// Start a session from a peer device's bundle (an entry of `GET /users/{id}/keys`).
    /// Fails with `identity_changed` (carrying the new key) when the device's identity differs from the trusted one.
    pub fn process_bundle(&mut self, user: &str, device: &str, bundle: &Value) -> Res<()> {
        let get = |p: &str| bundle.pointer(p).and_then(Value::as_str);
        let id_b64 = get("/identityKey").ok_or_else(|| bad("identityKey missing"))?;
        let identity = IdentityKey::decode(&unb64(id_b64)?).map_err(bad)?;
        let spk = |p: &str| -> Res<(u32, Vec<u8>, Vec<u8>)> {
            let id = bundle.pointer(&format!("{p}/id")).and_then(Value::as_u64).ok_or_else(|| bad(format!("{p}/id missing")))?;
            let pk = unb64(get(&format!("{p}/publicKey")).ok_or_else(|| bad(format!("{p}/publicKey missing")))?)?;
            let sig = unb64(get(&format!("{p}/signature")).unwrap_or(""))?;
            Ok((id as u32, pk, sig))
        };
        let (sid, spub, ssig) = spk("/signedPreKey")?;
        if bundle.get("kyberPreKey").is_none_or(Value::is_null) {
            return Err(Error::new("no_kyber", "this device published no Kyber prekey"));
        }
        let (kid, kpub, ksig) = spk("/kyberPreKey")?;
        let otk = match bundle.get("oneTimePreKey").filter(|v| !v.is_null()) {
            Some(o) => {
                let id = o.get("id").and_then(Value::as_u64).ok_or_else(|| bad("oneTimePreKey/id"))? as u32;
                let pk = unb64(o.get("publicKey").and_then(Value::as_str).ok_or_else(|| bad("oneTimePreKey/publicKey"))?)?;
                Some((PreKeyId::from(id), PublicKey::deserialize(&pk)?))
            }
            None => None,
        };
        let reg = bundle.get("registrationId").and_then(Value::as_u64).unwrap_or(0) as u32;
        let pb = PreKeyBundle::new(
            reg,
            DeviceId::new(1).expect("valid"),
            otk,
            sid.into(),
            PublicKey::deserialize(&spub)?,
            ssig,
            kid.into(),
            kem::PublicKey::deserialize(&kpub).map_err(bad)?,
            ksig,
            identity,
        )?;
        let a = addr(user, device);
        let r = futures_executor::block_on(async {
            let mut s = std::mem::take(&mut self.store);
            let res = process_with(&mut s, &a, &pb).await;
            self.store = s;
            res
        });
        match r {
            Ok(()) => self.save(),
            Err(SignalProtocolError::UntrustedIdentity(_)) => {
                let mut e = Error::new("identity_changed", "the identity of this device has changed");
                e.identity_key = Some(id_b64.to_string());
                Err(e)
            }
            Err(e) => Err(e.into()),
        }
    }

    /// Encrypt for one peer device. Returns `{"type", "body"}`; `body` is base64 of the raw Signal message.
    pub fn encrypt(&mut self, user: &str, device: &str, plaintext: &[u8]) -> Res<Value> {
        let a = addr(user, device);
        let msg = futures_executor::block_on(async {
            let mut s = std::mem::take(&mut self.store);
            let res = encrypt_with(&mut s, &a, plaintext).await;
            self.store = s;
            res
        })?;
        self.save()?;
        let (t, body) = match &msg {
            CiphertextMessage::PreKeySignalMessage(m) => (TYPE_PREKEY, m.serialized().to_vec()),
            CiphertextMessage::SignalMessage(m) => (TYPE_SIGNAL, m.serialized().to_vec()),
            _ => return Err(Error::new("protocol", "unexpected message kind")),
        };
        Ok(json!({"type": t, "body": b64(&body)}))
    }

    /// Decrypt a message from a peer device. Returns the plaintext bytes.
    pub fn decrypt(&mut self, user: &str, device: &str, kind: u8, body: &[u8]) -> Res<Vec<u8>> {
        let a = addr(user, device);
        let parsed = match kind {
            TYPE_PREKEY => CiphertextMessage::PreKeySignalMessage(
                PreKeySignalMessage::try_from(body).map_err(|e| Error::new("invalid_message", e))?,
            ),
            TYPE_SIGNAL => CiphertextMessage::SignalMessage(SignalMessage::try_from(body).map_err(|e| Error::new("invalid_message", e))?),
            _ => return Err(Error::new("invalid_message", format!("unknown envelope type {kind}"))),
        };
        let identity = match &parsed {
            CiphertextMessage::PreKeySignalMessage(m) => Some(b64(&m.identity_key().serialize())),
            _ => None,
        };
        let res = futures_executor::block_on(async {
            let mut s = std::mem::take(&mut self.store);
            let res = decrypt_with(&mut s, &a, &parsed).await;
            self.store = s;
            res
        });
        match res {
            Ok(p) => {
                self.save()?;
                Ok(p)
            }
            Err(e) => {
                let mut e: Error = e.into();
                if e.code == "identity_changed" {
                    e.identity_key = identity;
                }
                Err(e)
            }
        }
    }

    /// The identity key (base64) pinned for a device, if any.
    pub fn identity_of(&self, user: &str, device: &str) -> Option<String> {
        self.store.identities.get(&key(&addr(user, device))).cloned()
    }

    /// The user accepted a changed identity: pin the new key and drop the stale session.
    pub fn trust_identity(&mut self, user: &str, device: &str, identity_key: &str) -> Res<()> {
        IdentityKey::decode(&unb64(identity_key)?)?;
        let k = key(&addr(user, device));
        self.store.identities.insert(k.clone(), identity_key.trim().to_string());
        self.store.sessions.remove(&k);
        self.save()
    }

    /// Forget a peer device (it was removed from the account).
    pub fn forget_device(&mut self, user: &str, device: &str) -> Res<()> {
        let k = key(&addr(user, device));
        self.store.sessions.remove(&k);
        self.save()
    }

    // ---- vault: small named JSON documents, sealed like the state ------------------------------

    fn vault_path(&self, name: &str) -> Res<PathBuf> {
        if name.is_empty() || name.len() > 80 || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_') {
            return Err(bad("vault names are letters, digits, - and _"));
        }
        Ok(self.dir.join("vault").join(format!("{name}.bin")))
    }
    pub fn vault_get(&self, name: &str) -> Res<Option<String>> {
        let p = self.vault_path(name)?;
        if !p.exists() {
            return Ok(None);
        }
        let plain = open_sealed(&self.cipher, &std::fs::read(p).map_err(|e| Error::new("io", e))?)?;
        String::from_utf8(plain).map(Some).map_err(|_| Error::new("corrupt", "not text"))
    }
    pub fn vault_put(&self, name: &str, value: &str) -> Res<()> {
        write_atomic(&self.vault_path(name)?, &seal(&self.cipher, value.as_bytes()))
    }
    pub fn vault_delete(&self, name: &str) -> Res<()> {
        let p = self.vault_path(name)?;
        if p.exists() {
            std::fs::remove_file(p).map_err(|e| Error::new("io", e))?;
        }
        Ok(())
    }

    /// Delete every key and every vault file (device removed, or logout on request).
    pub fn wipe(dir: &Path) -> Res<()> {
        if dir.exists() {
            std::fs::remove_dir_all(dir).map_err(|e| Error::new("io", e))?;
        }
        Ok(())
    }
}

async fn process_with(s: &mut Store, a: &ProtocolAddress, pb: &PreKeyBundle) -> Result<(), SignalProtocolError> {
    // libsignal wants the session and identity stores separately; they are one struct here, so give it
    // two views of it through a cell.
    let cell = std::cell::RefCell::new(s);
    let mut sess = View(&cell);
    let mut ident = View(&cell);
    process_prekey_bundle(a, &mut sess, &mut ident, pb, SystemTime::now(), &mut rng(), UsePQRatchet::Yes).await
}
async fn encrypt_with(s: &mut Store, a: &ProtocolAddress, plain: &[u8]) -> Result<CiphertextMessage, SignalProtocolError> {
    let cell = std::cell::RefCell::new(s);
    let mut sess = View(&cell);
    let mut ident = View(&cell);
    message_encrypt(plain, a, &mut sess, &mut ident, SystemTime::now(), &mut rng()).await
}
async fn decrypt_with(s: &mut Store, a: &ProtocolAddress, m: &CiphertextMessage) -> Result<Vec<u8>, SignalProtocolError> {
    let cell = std::cell::RefCell::new(s);
    let (mut sess, mut ident, mut pre, mut kyber) = (View(&cell), View(&cell), View(&cell), View(&cell));
    let signed = View(&cell);
    message_decrypt(m, a, &mut sess, &mut ident, &mut pre, &signed, &mut kyber, &mut rng(), UsePQRatchet::Yes).await
}

/// A shared handle on the one `Store`, so it can be passed for several store traits at once.
struct View<'a, 'b>(&'a std::cell::RefCell<&'b mut Store>);

#[async_trait(?Send)]
impl IdentityKeyStore for View<'_, '_> {
    async fn get_identity_key_pair(&self) -> Result<IdentityKeyPair, SignalProtocolError> {
        self.0.borrow().get_identity_key_pair().await
    }
    async fn get_local_registration_id(&self) -> Result<u32, SignalProtocolError> {
        Ok(self.0.borrow().registration_id)
    }
    async fn save_identity(&mut self, a: &ProtocolAddress, i: &IdentityKey) -> Result<IdentityChange, SignalProtocolError> {
        self.0.borrow_mut().save_identity(a, i).await
    }
    async fn is_trusted_identity(&self, a: &ProtocolAddress, i: &IdentityKey, d: Direction) -> Result<bool, SignalProtocolError> {
        self.0.borrow().is_trusted_identity(a, i, d).await
    }
    async fn get_identity(&self, a: &ProtocolAddress) -> Result<Option<IdentityKey>, SignalProtocolError> {
        self.0.borrow().get_identity(a).await
    }
}
#[async_trait(?Send)]
impl SessionStore for View<'_, '_> {
    async fn load_session(&self, a: &ProtocolAddress) -> Result<Option<SessionRecord>, SignalProtocolError> {
        self.0.borrow().load_session(a).await
    }
    async fn store_session(&mut self, a: &ProtocolAddress, r: &SessionRecord) -> Result<(), SignalProtocolError> {
        self.0.borrow_mut().store_session(a, r).await
    }
}
#[async_trait(?Send)]
impl PreKeyStore for View<'_, '_> {
    async fn get_pre_key(&self, id: PreKeyId) -> Result<PreKeyRecord, SignalProtocolError> {
        self.0.borrow().get_pre_key(id).await
    }
    async fn save_pre_key(&mut self, id: PreKeyId, r: &PreKeyRecord) -> Result<(), SignalProtocolError> {
        self.0.borrow_mut().save_pre_key(id, r).await
    }
    async fn remove_pre_key(&mut self, id: PreKeyId) -> Result<(), SignalProtocolError> {
        self.0.borrow_mut().remove_pre_key(id).await
    }
}
#[async_trait(?Send)]
impl SignedPreKeyStore for View<'_, '_> {
    async fn get_signed_pre_key(&self, id: SignedPreKeyId) -> Result<SignedPreKeyRecord, SignalProtocolError> {
        self.0.borrow().get_signed_pre_key(id).await
    }
    async fn save_signed_pre_key(&mut self, id: SignedPreKeyId, r: &SignedPreKeyRecord) -> Result<(), SignalProtocolError> {
        self.0.borrow_mut().save_signed_pre_key(id, r).await
    }
}
#[async_trait(?Send)]
impl KyberPreKeyStore for View<'_, '_> {
    async fn get_kyber_pre_key(&self, id: KyberPreKeyId) -> Result<KyberPreKeyRecord, SignalProtocolError> {
        self.0.borrow().get_kyber_pre_key(id).await
    }
    async fn save_kyber_pre_key(&mut self, id: KyberPreKeyId, r: &KyberPreKeyRecord) -> Result<(), SignalProtocolError> {
        self.0.borrow_mut().save_kyber_pre_key(id, r).await
    }
    async fn mark_kyber_pre_key_used(&mut self, id: KyberPreKeyId) -> Result<(), SignalProtocolError> {
        self.0.borrow_mut().mark_kyber_pre_key_used(id).await
    }
}
