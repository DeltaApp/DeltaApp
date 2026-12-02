use base64::{engine::general_purpose::STANDARD as B64, Engine};
use delta_signal::Signal;
use serde_json::{json, Value};

const KEY: [u8; 32] = [7; 32];
fn dir(n: &str) -> std::path::PathBuf {
    let d = std::env::temp_dir().join(format!("delta-signal-{n}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    d
}
/// What `GET /users/{id}/keys` returns for one device, built from a registration.
fn bundle(reg: &Value, otk: Option<usize>) -> Value {
    json!({
        "registrationId": reg["registrationId"], "identityKey": reg["identityKey"],
        "signedPreKey": reg["signedPreKey"], "kyberPreKey": reg["kyberPreKey"],
        "oneTimePreKey": otk.map(|i| reg["oneTimePreKeys"][i].clone()),
    })
}
fn b(v: &Value) -> Vec<u8> {
    B64.decode(v.as_str().unwrap()).unwrap()
}

#[test]
fn two_devices_talk_and_keys_survive_a_restart() {
    let (da, db) = (dir("a"), dir("b"));
    let mut alice = Signal::open(&da, &KEY).unwrap();
    let mut bob = Signal::open(&db, &KEY).unwrap();
    let a_reg = alice.register(5).unwrap();
    let b_reg = bob.register(5).unwrap();
    assert_eq!(b_reg["oneTimePreKeys"].as_array().unwrap().len(), 5);
    assert!(alice.register(5).is_err(), "a device registers once");

    // alice starts a session from bob's bundle (with a one-time prekey) and sends a prekey message
    assert!(!alice.has_session("ub", "db1"));
    alice.process_bundle("ub", "db1", &bundle(&b_reg, Some(0))).unwrap();
    assert!(alice.has_session("ub", "db1"));
    let m1 = alice.encrypt("ub", "db1", b"hello bob").unwrap();
    assert_eq!(m1["type"], 3);
    let got = bob.decrypt("ua", "da1", 3, &b(&m1["body"])).unwrap();
    assert_eq!(got, b"hello bob");

    // bob answers on the same session; later messages are ordinary ones
    let r1 = bob.encrypt("ua", "da1", b"hi alice").unwrap();
    assert_eq!(alice.decrypt("ub", "db1", r1["type"].as_u64().unwrap() as u8, &b(&r1["body"])).unwrap(), b"hi alice");
    let m2 = alice.encrypt("ub", "db1", b"second").unwrap();
    assert_eq!(m2["type"], 1);
    assert_eq!(bob.decrypt("ua", "da1", 1, &b(&m2["body"])).unwrap(), b"second");

    // out-of-order delivery still decrypts, and a replay is refused
    let m3 = alice.encrypt("ub", "db1", b"third").unwrap();
    let m4 = alice.encrypt("ub", "db1", b"fourth").unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 1, &b(&m4["body"])).unwrap(), b"fourth");
    assert_eq!(bob.decrypt("ua", "da1", 1, &b(&m3["body"])).unwrap(), b"third");
    let replay = bob.decrypt("ua", "da1", 1, &b(&m3["body"])).unwrap_err();
    assert_eq!(replay.code, "duplicate");

    // restart both from disk: sessions and keys are intact
    drop((alice, bob));
    let mut alice = Signal::open(&da, &KEY).unwrap();
    let mut bob = Signal::open(&db, &KEY).unwrap();
    assert!(alice.is_registered() && alice.has_session("ub", "db1"));
    let m5 = alice.encrypt("ub", "db1", b"after restart").unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 1, &b(&m5["body"])).unwrap(), b"after restart");
    let _ = a_reg;

    // the wrong key cannot open the store
    assert_eq!(Signal::open(&da, &[8; 32]).err().unwrap().code, "wrong_key");
}

#[test]
fn works_without_a_one_time_prekey_and_after_replenish_and_rotation() {
    let (da, db) = (dir("c"), dir("d"));
    let mut alice = Signal::open(&da, &KEY).unwrap();
    let mut bob = Signal::open(&db, &KEY).unwrap();
    alice.register(1).unwrap();
    let b_reg = bob.register(1).unwrap();
    alice.process_bundle("ub", "db1", &bundle(&b_reg, None)).unwrap();
    let m = alice.encrypt("ub", "db1", b"signed prekey only").unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 3, &b(&m["body"])).unwrap(), b"signed prekey only");

    let more = bob.replenish(10).unwrap();
    assert_eq!(more["oneTimePreKeys"].as_array().unwrap().len(), 10);
    let rotated = bob.rotate_signed().unwrap();
    // a message built against the old signed prekey still arrives (kept for a while)
    let mut carol = Signal::open(dir("e"), &KEY).unwrap();
    carol.register(1).unwrap();
    carol.process_bundle("ub", "db1", &bundle(&b_reg, None)).unwrap();
    let m = carol.encrypt("ub", "db1", b"old bundle").unwrap();
    assert_eq!(bob.decrypt("uc", "dc1", 3, &b(&m["body"])).unwrap(), b"old bundle");
    // and the new one works too
    let mut dave = Signal::open(dir("f"), &KEY).unwrap();
    dave.register(1).unwrap();
    let mut nb = bundle(&b_reg, Some(0));
    nb["signedPreKey"] = rotated["signedPreKey"].clone();
    nb["oneTimePreKey"] = more["oneTimePreKeys"][0].clone();
    dave.process_bundle("ub", "db1", &nb).unwrap();
    let m = dave.encrypt("ub", "db1", b"new bundle").unwrap();
    assert_eq!(bob.decrypt("ud", "dd1", 3, &b(&m["body"])).unwrap(), b"new bundle");
}

#[test]
fn a_changed_identity_is_refused_until_the_user_accepts_it() {
    let mut alice = Signal::open(dir("g"), &KEY).unwrap();
    alice.register(1).unwrap();
    let mut bob = Signal::open(dir("h"), &KEY).unwrap();
    let first = bob.register(1).unwrap();
    alice.process_bundle("ub", "db1", &bundle(&first, Some(0))).unwrap();

    // "db1" shows up again with different keys (reinstall, or something worse)
    let mut impostor = Signal::open(dir("i"), &KEY).unwrap();
    let second = impostor.register(1).unwrap();
    let err = alice.process_bundle("ub", "db1", &bundle(&second, Some(0))).unwrap_err();
    assert_eq!(err.code, "identity_changed");
    assert_eq!(err.identity_key.as_deref(), second["identityKey"].as_str());
    // nothing was trusted by that attempt
    assert_eq!(alice.identity_of("ub", "db1").as_deref(), first["identityKey"].as_str());

    alice.trust_identity("ub", "db1", second["identityKey"].as_str().unwrap()).unwrap();
    assert!(!alice.has_session("ub", "db1"), "the stale session is dropped");
    alice.process_bundle("ub", "db1", &bundle(&second, Some(0))).unwrap();
    let m = alice.encrypt("ub", "db1", b"to the new keys").unwrap();
    assert_eq!(impostor.decrypt("ua", "da1", 3, &b(&m["body"])).unwrap(), b"to the new keys");
}

#[test]
fn bad_input_is_an_error_not_a_panic() {
    let mut s = Signal::open(dir("j"), &KEY).unwrap();
    s.register(1).unwrap();
    assert_eq!(s.encrypt("nobody", "d1", b"x").unwrap_err().code, "no_session");
    assert_eq!(s.decrypt("nobody", "d1", 9, b"x").unwrap_err().code, "invalid_message");
    assert_eq!(s.decrypt("nobody", "d1", 1, b"garbage").unwrap_err().code, "invalid_message");
    assert_eq!(s.process_bundle("u", "d", &json!({})).unwrap_err().code, "bad_input");
    let mut b = json!({"identityKey": "AAAA", "signedPreKey": {"id":1,"publicKey":"AAAA","signature":"AAAA"}});
    assert!(s.process_bundle("u", "d", &b).is_err());
    b["kyberPreKey"] = Value::Null;
    assert_eq!(s.process_bundle("u", "d", &b).unwrap_err().code, "bad_input"); // identity key invalid first
    assert!(Signal::open(dir("k"), &[1; 5]).is_err());
}

#[test]
fn the_vault_keeps_documents_sealed() {
    let d = dir("v");
    let s = Signal::open(&d, &KEY).unwrap();
    assert_eq!(s.vault_get("dm-c1").unwrap(), None);
    s.vault_put("dm-c1", r#"{"text":"secret words"}"#).unwrap();
    assert_eq!(s.vault_get("dm-c1").unwrap().unwrap(), r#"{"text":"secret words"}"#);
    let raw = std::fs::read(d.join("vault/dm-c1.bin")).unwrap();
    assert!(!String::from_utf8_lossy(&raw).contains("secret"), "not stored in the clear");
    assert!(Signal::open(&d, &KEY).unwrap().vault_get("dm-c1").unwrap().is_some());
    assert!(s.vault_get("../etc/passwd").is_err() && s.vault_put("", "x").is_err());
    s.vault_delete("dm-c1").unwrap();
    assert_eq!(s.vault_get("dm-c1").unwrap(), None);
    Signal::wipe(&d).unwrap();
    assert!(!d.exists());
}
