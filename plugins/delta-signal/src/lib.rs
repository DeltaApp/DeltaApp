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
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub const ONE_TIME_PREKEYS: u32 = 100;
/// Signed and Kyber prekeys kept for messages that were in flight while the keys rotated.
const KEEP_SIGNED: usize = 3;
/// One-time prekeys kept at most. A server holds 200 of them; it also says when they run low, and could ask for more forever.
const KEEP_ONE_TIME: usize = 1000;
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
    /// The key is gone or the file is damaged: only removing this device helps.
    pub fn wrong_key() -> Self {
        Self::new("wrong_key", "The encrypted messages on this device can't be opened any more. Remove this device in Settings, then restart the app to set it up again.")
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
/// This device's own address. libsignal looks at it only when the names are Signal's service ids (UUIDs), which ours never are.
fn me() -> ProtocolAddress {
    addr("", "")
}
fn b64(b: &[u8]) -> String {
    B64.encode(b)
}
fn unb64(s: &str) -> Res<Vec<u8>> {
    B64.decode(s.trim()).map_err(|_| bad("invalid base64"))
}

// ---- state --------------------------------------------------------------------------------------

/// Which message was read: all of it has to match before its text is given out again.
#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct ReadId {
    /// "user:device" of the sender
    from: String,
    kind: u8,
    /// SHA-256 of the ciphertext
    hash: String,
    /// what the caller calls the message
    message: String,
}

/// Everything a device owns, as bytes keyed by id. Serialised as JSON (values base64).
#[derive(Clone, Default, Serialize, Deserialize)]
struct Store {
    identity_pair: Option<String>,
    registration_id: u32,
    next_id: u32,
    /// "user:device" -> serialized identity key (trusted on first use, then pinned)
    identities: BTreeMap<String, String>,
    prekeys: BTreeMap<u32, String>,
    signed: BTreeMap<u32, String>,
    kyber: BTreeMap<u32, String>,
    /// `first_messages` took its place, but older builds don't open a store without it
    kyber_used: BTreeSet<u32>,
    /// Kyber prekey -> the base keys of the first messages that were read with it, see `mark_kyber_pre_key_used`
    #[serde(default)]
    first_messages: BTreeMap<u32, BTreeSet<String>>,
    sessions: BTreeMap<String, String>,
    /// The message read last and its text: the app may stop before it has stored the text, and a ratchet reads a message once.
    /// Until the next one is read, or `forget_read`.
    last_read: Option<(ReadId, String)>,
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
    // The Kyber prekeys are "last resort" and reused until they are rotated out, so they are never consumed. A first message
    // that comes again is refused here when its session is gone: the server could show it as a new one.
    async fn mark_kyber_pre_key_used(&mut self, id: KyberPreKeyId, _: SignedPreKeyId, base_key: &PublicKey) -> Result<(), SignalProtocolError> {
        let new = self.first_messages.entry(id.into()).or_default().insert(b64(&base_key.serialize()));
        new.then_some(()).ok_or(SignalProtocolError::DuplicatedMessage(0, 0))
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
/// Replace a file so that a crash or a power cut leaves the old one or the new one, never half of it.
fn write_atomic(path: &Path, data: &[u8]) -> Res<()> {
    let tmp = path.with_extension("tmp");
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(&tmp).map_err(Error::io)?;
    file.write_all(data).and_then(|()| file.sync_all()).map_err(Error::io)?;
    drop(file);
    std::fs::rename(&tmp, path).map_err(Error::io)?;
    // the new name is on the disk once the folder is
    #[cfg(unix)]
    std::fs::File::open(path.parent().expect("a file in the store")).and_then(|dir| dir.sync_all()).map_err(Error::io)?;
    Ok(())
}
/// Only the user may look into the store: its file names say which conversations there are. Closes older stores too.
#[cfg(unix)]
fn keep_private(dir: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let set = |p: &Path, mode| std::fs::set_permissions(p, std::fs::Permissions::from_mode(mode));
    for d in [dir, &dir.join("vault")] {
        set(d, 0o700)?;
        for entry in std::fs::read_dir(d)? {
            let entry = entry?;
            if entry.file_type()?.is_file() {
                set(&entry.path(), 0o600)?;
            }
        }
    }
    Ok(())
}

impl Store {
    fn take_id(&mut self) -> u32 {
        self.next_id += 1;
        self.next_id
    }

    fn make_prekeys(&mut self, count: u32) -> Res<Vec<Value>> {
        let mut out = vec![];
        for _ in 0..count {
            let id = self.take_id();
            let pair = KeyPair::generate(&mut rng());
            let rec = PreKeyRecord::new(id.into(), &pair);
            self.prekeys.insert(id, b64(&rec.serialize()?));
            out.push(json!({"id": id, "publicKey": b64(&pair.public_key.serialize())}));
        }
        while self.prekeys.len() > KEEP_ONE_TIME {
            self.prekeys.pop_first();
        }
        Ok(out)
    }

    fn make_signed(&mut self) -> Res<Value> {
        let identity = futures_executor::block_on(self.get_identity_key_pair())?;
        let id = self.take_id();
        let pair = KeyPair::generate(&mut rng());
        let sig = identity.private_key().calculate_signature(&pair.public_key.serialize(), &mut rng())?;
        let rec = SignedPreKeyRecord::new(id.into(), Timestamp::from_epoch_millis(now_ms()), &pair, &sig);
        self.signed.insert(id, b64(&rec.serialize()?));
        // forget old ones, but keep a few for messages already on their way
        while self.signed.len() > KEEP_SIGNED {
            self.signed.pop_first();
        }
        Ok(json!({"id": id, "publicKey": b64(&pair.public_key.serialize()), "signature": b64(&sig)}))
    }

    fn make_kyber(&mut self) -> Res<Value> {
        let identity = futures_executor::block_on(self.get_identity_key_pair())?;
        let id = self.take_id();
        let rec = KyberPreKeyRecord::generate(kem::KeyType::Kyber1024, id.into(), identity.private_key())?;
        self.kyber.insert(id, b64(&rec.serialize()?));
        while self.kyber.len() > KEEP_SIGNED {
            self.kyber.pop_first();
        }
        self.first_messages.retain(|id, _| self.kyber.contains_key(id));
        Ok(json!({"id": id, "publicKey": b64(&rec.public_key()?.serialize()), "signature": b64(&rec.signature()?)}))
    }
}

impl Signal {
    /// Open (or start) the store in `dir`, sealed with `key`.
    pub fn open(dir: impl Into<PathBuf>, key: &[u8]) -> Res<Self> {
        if key.len() != 32 {
            return Err(bad("the storage key must be 32 bytes"));
        }
        let dir = dir.into();
        std::fs::create_dir_all(dir.join("vault")).map_err(|e| Error::new("io", e))?;
        // a disk without permissions is no reason to go without messages: what is in the files is sealed
        #[cfg(unix)]
        let _ = keep_private(&dir);
        let cipher = ChaCha20Poly1305::new(Key::from_slice(key));
        let store = match std::fs::read(dir.join("signal.state")) {
            Ok(sealed) => {
                let plain = open_sealed(&cipher, &sealed).map_err(|_| Error::wrong_key())?;
                serde_json::from_slice(&plain).map_err(|_| Error::wrong_key())?
            }
            Err(e) if e.kind() == ErrorKind::NotFound => Store::default(),
            Err(e) => return Err(Error::io(e)),
        };
        Ok(Self { dir, cipher, store })
    }

    /// Is there anything in `dir` that only the key it was written with can open? Yes when that can't be told.
    pub fn exists(dir: &Path) -> bool {
        let vault = match std::fs::read_dir(dir.join("vault")) {
            Ok(mut files) => files.next().is_some(),
            Err(e) => e.kind() != ErrorKind::NotFound,
        };
        vault || dir.join("signal.state").try_exists().unwrap_or(true)
    }

    /// Change the store and write it down. After an error nothing has changed, so the caller can try the same again.
    fn change<T>(&mut self, f: impl FnOnce(&mut Store) -> Res<T>) -> Res<T> {
        let mut next = self.store.clone();
        let done = f(&mut next)?;
        let json = serde_json::to_vec(&next).map_err(Error::io)?;
        write_atomic(&self.dir.join("signal.state"), &seal(&self.cipher, &json))?;
        self.store = next;
        Ok(done)
    }

    pub fn is_registered(&self) -> bool {
        self.store.identity_pair.is_some()
    }

    /// Generate this device's keys. The result is the body of `POST /devices` without `name`.
    pub fn register(&mut self, one_time: u32) -> Res<Value> {
        if self.is_registered() {
            return Err(Error::new("already_registered", "this device already has keys"));
        }
        self.change(|s| {
            let pair = IdentityKeyPair::generate(&mut rng());
            s.identity_pair = Some(b64(&pair.serialize()));
            // registration ids are 14-bit in Signal's wire formats
            s.registration_id = (rand::Rng::random::<u32>(&mut rng()) % 16380) + 1;
            Ok(json!({
                "registrationId": s.registration_id,
                "identityKey": b64(&pair.identity_key().serialize()),
                "signedPreKey": s.make_signed()?,
                "kyberPreKey": s.make_kyber()?,
                "oneTimePreKeys": s.make_prekeys(one_time)?,
            }))
        })
    }

    /// New one-time prekeys for `PUT /devices/{id}/keys`.
    pub fn replenish(&mut self, count: u32) -> Res<Value> {
        self.change(|s| Ok(json!({ "oneTimePreKeys": s.make_prekeys(count.clamp(1, 100))? })))
    }

    /// A fresh signed prekey and Kyber prekey for `PUT /devices/{id}/keys`.
    pub fn rotate_signed(&mut self) -> Res<Value> {
        self.change(|s| Ok(json!({ "signedPreKey": s.make_signed()?, "kyberPreKey": s.make_kyber()? })))
    }

    /// Can `encrypt` write to this device? If not, that takes a new bundle: also when it did not answer the first message within
    /// 30 days, or when libsignal has put the session away because the two sides kept writing in different ones.
    pub fn has_session(&self, user: &str, device: &str) -> bool {
        self.has_session_at(user, device, SystemTime::now())
    }
    fn has_session_at(&self, user: &str, device: &str, now: SystemTime) -> bool {
        let session = futures_executor::block_on(self.store.load_session(&addr(user, device)));
        matches!(session, Ok(Some(s)) if s.has_usable_sender_chain(now, SessionUsabilityRequirements::NotStale).unwrap_or(false))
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
        self.change(|s| match futures_executor::block_on(process_with(s, &a, &pb)) {
            Err(SignalProtocolError::UntrustedIdentity(_)) => {
                let mut e = Error::new("identity_changed", "the identity of this device has changed");
                e.identity_key = Some(id_b64.to_string());
                Err(e)
            }
            r => Ok(r?),
        })
    }

    /// Encrypt for one peer device. Returns `{"type", "body"}`; `body` is base64 of the raw Signal message.
    pub fn encrypt(&mut self, user: &str, device: &str, plaintext: &[u8]) -> Res<Value> {
        let a = addr(user, device);
        let msg = self.change(|s| Ok(futures_executor::block_on(encrypt_with(s, &a, plaintext))?))?;
        let (t, body) = match &msg {
            CiphertextMessage::PreKeySignalMessage(m) => (TYPE_PREKEY, m.serialized().to_vec()),
            CiphertextMessage::SignalMessage(m) => (TYPE_SIGNAL, m.serialized().to_vec()),
            _ => return Err(Error::new("protocol", "unexpected message kind")),
        };
        Ok(json!({"type": t, "body": b64(&body)}))
    }

    /// Decrypt a message from a peer device. Returns the plaintext bytes.
    ///
    /// `message` is the caller's own name for the message. The one read last can be read again under the same name, because
    /// the app may have stopped before it stored the text. Under another name, or without one, a ciphertext that comes
    /// again is a `duplicate`: otherwise the server could show somebody's last message a second time as a new one.
    pub fn decrypt(&mut self, user: &str, device: &str, kind: u8, body: &[u8], message: Option<&str>) -> Res<Vec<u8>> {
        let a = addr(user, device);
        let id = message.map(|m| ReadId { from: key(&a), kind, hash: b64(&Sha256::digest(body)), message: m.to_string() });
        if let Some((last, text)) = &self.store.last_read {
            if id.as_ref() == Some(last) {
                return Ok(dec(text));
            }
        }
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
        self.change(|s| match futures_executor::block_on(decrypt_with(s, &a, &parsed)) {
            Ok(text) => {
                s.last_read = id.map(|id| (id, b64(&text)));
                Ok(text)
            }
            Err(e) => {
                let mut e: Error = e.into();
                if e.code == "identity_changed" {
                    e.identity_key = identity;
                }
                Err(e)
            }
        })
    }

    /// The identity key (base64) pinned for a device, if any.
    pub fn identity_of(&self, user: &str, device: &str) -> Option<String> {
        self.store.identities.get(&key(&addr(user, device))).cloned()
    }

    /// The public identity key (base64) of this device itself.
    pub fn own_identity(&self) -> Res<String> {
        let pair = futures_executor::block_on(self.store.get_identity_key_pair())?;
        Ok(b64(&pair.identity_key().serialize()))
    }

    /// The user accepted a changed identity: pin the new key and drop the stale session.
    pub fn trust_identity(&mut self, user: &str, device: &str, identity_key: &str) -> Res<()> {
        IdentityKey::decode(&unb64(identity_key)?)?;
        let k = key(&addr(user, device));
        if self.store.identities.get(&k).is_some_and(|have| have == identity_key.trim()) {
            return Ok(()); // accepted before: the session belongs to this key
        }
        self.change(|s| {
            s.identities.insert(k.clone(), identity_key.trim().to_string());
            s.sessions.remove(&k);
            Ok(())
        })
    }

    /// Forget a peer device (it was removed from the account), and the text of its last message. The session is put away and not
    /// deleted: it still reads what was on its way, and knows a message that the server sends a second time.
    pub fn forget_device(&mut self, user: &str, device: &str) -> Res<()> {
        let a = addr(user, device);
        self.change(|s| {
            if let Ok(Some(mut session)) = futures_executor::block_on(s.load_session(&a)) {
                session.archive_current_state()?;
                futures_executor::block_on(s.store_session(&a, &session))?;
            } else {
                s.sessions.remove(&key(&a)); // there is none, or it can't be read
            }
            s.last_read.take_if(|(id, _)| id.from == key(&a));
            Ok(())
        })
    }

    /// These messages are gone (deleted, or their time has run out): the text of the one read last goes too if it is one of
    /// them, and can't be read again. `messages` are the names that `decrypt` was given.
    pub fn forget_read(&mut self, messages: &[String]) -> Res<()> {
        if self.store.last_read.as_ref().is_none_or(|(id, _)| !messages.contains(&id.message)) {
            return Ok(()); // it is another one, which may not be stored yet
        }
        self.change(|s| {
            s.last_read = None;
            Ok(())
        })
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
    process_prekey_bundle(a, &me(), &mut sess, &mut ident, pb, SystemTime::now(), &mut rng()).await
}
async fn encrypt_with(s: &mut Store, a: &ProtocolAddress, plain: &[u8]) -> Result<CiphertextMessage, SignalProtocolError> {
    let cell = std::cell::RefCell::new(s);
    let mut sess = View(&cell);
    let mut ident = View(&cell);
    message_encrypt(plain, a, &me(), &mut sess, &mut ident, SystemTime::now(), &mut rng()).await
}
async fn decrypt_with(s: &mut Store, a: &ProtocolAddress, m: &CiphertextMessage) -> Result<Vec<u8>, SignalProtocolError> {
    let cell = std::cell::RefCell::new(s);
    let (mut sess, mut ident, mut pre, mut kyber) = (View(&cell), View(&cell), View(&cell), View(&cell));
    let signed = View(&cell);
    message_decrypt(m, a, &me(), &mut sess, &mut ident, &mut pre, &signed, &mut kyber, &mut rng()).await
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
    async fn mark_kyber_pre_key_used(&mut self, id: KyberPreKeyId, signed: SignedPreKeyId, base_key: &PublicKey) -> Result<(), SignalProtocolError> {
        self.0.borrow_mut().mark_kyber_pre_key_used(id, signed, base_key).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_store_from_before_the_last_message_was_kept_still_opens() {
        let old = r#"{"identity_pair":"AA==","registration_id":5,"next_id":2,"identities":{},"prekeys":{},"signed":{"1":""},"kyber":{"2":""},"kyber_used":[2],"sessions":{}}"#;
        let store: Store = serde_json::from_str(old).unwrap();
        assert!(store.last_read.is_none() && store.kyber.len() == 1 && store.next_id == 2);
    }

    #[test]
    fn a_session_nobody_can_write_in_any_more_makes_room_for_a_new_one() {
        let dir = std::env::temp_dir().join(format!("delta-signal-stale-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mut alice = Signal::open(dir.join("a"), &[7; 32]).unwrap();
        let mut bob = Signal::open(dir.join("b"), &[7; 32]).unwrap();
        alice.register(1).unwrap();
        let bundle = bob.register(1).unwrap();
        let body = |m: Value| dec(m["body"].as_str().unwrap());

        // bob has not answered for a month
        alice.process_bundle("ub", "db1", &bundle).unwrap();
        let day = std::time::Duration::from_secs(24 * 60 * 60);
        assert!(alice.has_session("ub", "db1") && alice.has_session_at("ub", "db1", SystemTime::now() + 29 * day));
        assert!(!alice.has_session_at("ub", "db1", SystemTime::now() + 31 * day));
        // once he has, it stays
        bob.decrypt("ua", "da1", TYPE_PREKEY, &body(alice.encrypt("ub", "db1", b"hi").unwrap()), None).unwrap();
        alice.decrypt("ub", "db1", TYPE_SIGNAL, &body(bob.encrypt("ua", "da1", b"hi").unwrap()), None).unwrap();
        assert!(alice.has_session_at("ub", "db1", SystemTime::now() + 31 * day));

        // libsignal puts a session away
        let k = key(&addr("ub", "db1"));
        let put_away = |s: &mut Store| {
            let mut record = SessionRecord::deserialize(&dec(&s.sessions[&k]))?;
            record.archive_current_state()?;
            s.sessions.insert(k.clone(), b64(&record.serialize()?));
            Ok(())
        };
        alice.change(put_away).unwrap();
        assert!(!alice.has_session("ub", "db1"));
        assert_eq!(alice.encrypt("ub", "db1", b"x").unwrap_err().code, "no_session");
        alice.process_bundle("ub", "db1", &bundle).unwrap();
        let m = body(alice.encrypt("ub", "db1", b"again").unwrap());
        assert_eq!(bob.decrypt("ua", "da1", TYPE_PREKEY, &m, None).unwrap(), b"again");
    }

    #[test]
    fn a_server_that_always_asks_for_more_prekeys_does_not_fill_the_disk() {
        let mut store = Store::default();
        for _ in 0..12 {
            store.make_prekeys(100).unwrap();
        }
        assert_eq!(store.prekeys.len(), KEEP_ONE_TIME);
        assert_eq!(store.prekeys.last_key_value().unwrap().0, &1200, "the newest stay");
    }
}
