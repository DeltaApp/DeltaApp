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
    let got = bob.decrypt("ua", "da1", 3, &b(&m1["body"]), None).unwrap();
    assert_eq!(got, b"hello bob");

    // bob answers on the same session; later messages are ordinary ones
    let r1 = bob.encrypt("ua", "da1", b"hi alice").unwrap();
    assert_eq!(alice.decrypt("ub", "db1", r1["type"].as_u64().unwrap() as u8, &b(&r1["body"]), None).unwrap(), b"hi alice");
    let m2 = alice.encrypt("ub", "db1", b"second").unwrap();
    assert_eq!(m2["type"], 1);
    assert_eq!(bob.decrypt("ua", "da1", 1, &b(&m2["body"]), None).unwrap(), b"second");

    // out-of-order delivery still decrypts, and a replay is refused
    let m3 = alice.encrypt("ub", "db1", b"third").unwrap();
    let m4 = alice.encrypt("ub", "db1", b"fourth").unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 1, &b(&m4["body"]), None).unwrap(), b"fourth");
    assert_eq!(bob.decrypt("ua", "da1", 1, &b(&m3["body"]), None).unwrap(), b"third");
    let replay = bob.decrypt("ua", "da1", 1, &b(&m3["body"]), None).unwrap_err();
    assert_eq!(replay.code, "duplicate");

    // restart both from disk: sessions and keys are intact
    drop((alice, bob));
    let mut alice = Signal::open(&da, &KEY).unwrap();
    let mut bob = Signal::open(&db, &KEY).unwrap();
    assert!(alice.is_registered() && alice.has_session("ub", "db1"));
    let m5 = alice.encrypt("ub", "db1", b"after restart").unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 1, &b(&m5["body"]), None).unwrap(), b"after restart");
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
    assert_eq!(bob.decrypt("ua", "da1", 3, &b(&m["body"]), None).unwrap(), b"signed prekey only");

    let more = bob.replenish(10).unwrap();
    assert_eq!(more["oneTimePreKeys"].as_array().unwrap().len(), 10);
    let rotated = bob.rotate_signed().unwrap();
    // a message built against the old signed prekeys still arrives (kept for a while)
    let mut carol = Signal::open(dir("e"), &KEY).unwrap();
    carol.register(1).unwrap();
    carol.process_bundle("ub", "db1", &bundle(&b_reg, None)).unwrap();
    let m = carol.encrypt("ub", "db1", b"old bundle").unwrap();
    assert_eq!(bob.decrypt("uc", "dc1", 3, &b(&m["body"]), None).unwrap(), b"old bundle");
    // and the new one works too
    let mut dave = Signal::open(dir("f"), &KEY).unwrap();
    dave.register(1).unwrap();
    let mut nb = bundle(&b_reg, Some(0));
    nb["signedPreKey"] = rotated["signedPreKey"].clone();
    nb["kyberPreKey"] = rotated["kyberPreKey"].clone();
    nb["oneTimePreKey"] = more["oneTimePreKeys"][0].clone();
    dave.process_bundle("ub", "db1", &nb).unwrap();
    let m = dave.encrypt("ub", "db1", b"new bundle").unwrap();
    assert_eq!(bob.decrypt("ud", "dd1", 3, &b(&m["body"]), None).unwrap(), b"new bundle");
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
    assert_eq!(impostor.decrypt("ua", "da1", 3, &b(&m["body"]), None).unwrap(), b"to the new keys");
}

#[test]
fn bad_input_is_an_error_not_a_panic() {
    let mut s = Signal::open(dir("j"), &KEY).unwrap();
    s.register(1).unwrap();
    assert_eq!(s.encrypt("nobody", "d1", b"x").unwrap_err().code, "no_session");
    assert_eq!(s.decrypt("nobody", "d1", 9, b"x", None).unwrap_err().code, "invalid_message");
    assert_eq!(s.decrypt("nobody", "d1", 1, b"garbage", None).unwrap_err().code, "invalid_message");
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

/// Two devices with a session both ways, so what they send are ordinary messages.
fn pair(n: &str) -> (Signal, Signal, std::path::PathBuf) {
    let db = dir(&format!("{n}-b"));
    let mut alice = Signal::open(dir(&format!("{n}-a")), &KEY).unwrap();
    let mut bob = Signal::open(&db, &KEY).unwrap();
    alice.register(1).unwrap();
    let b_reg = bob.register(1).unwrap();
    alice.process_bundle("ub", "db1", &bundle(&b_reg, Some(0))).unwrap();
    let m = alice.encrypt("ub", "db1", b"hi").unwrap();
    bob.decrypt("ua", "da1", 3, &b(&m["body"]), None).unwrap();
    let r = bob.encrypt("ua", "da1", b"hi").unwrap();
    alice.decrypt("ub", "db1", 1, &b(&r["body"]), None).unwrap();
    (alice, bob, db)
}

#[test]
fn a_failed_save_changes_nothing_so_it_can_be_tried_again() {
    let (da, db) = (dir("l"), dir("m"));
    let mut alice = Signal::open(&da, &KEY).unwrap();
    let mut bob = Signal::open(&db, &KEY).unwrap();
    // a folder in the place of the temporary file: nothing can be saved while it is there
    let full = |d: &std::path::Path| std::fs::create_dir(d.join("signal.tmp")).unwrap();
    let free = |d: &std::path::Path| std::fs::remove_dir(d.join("signal.tmp")).unwrap();

    full(&da);
    assert_eq!(alice.register(1).unwrap_err().code, "io");
    assert!(!alice.is_registered());
    free(&da);
    alice.register(1).unwrap();

    let b_reg = bob.register(1).unwrap();
    full(&da);
    assert_eq!(alice.process_bundle("ub", "db1", &bundle(&b_reg, Some(0))).unwrap_err().code, "io");
    assert!(!alice.has_session("ub", "db1") && alice.identity_of("ub", "db1").is_none());
    free(&da);
    alice.process_bundle("ub", "db1", &bundle(&b_reg, Some(0))).unwrap();

    let m = alice.encrypt("ub", "db1", b"hello").unwrap();
    full(&db);
    assert_eq!(bob.decrypt("ua", "da1", 3, &b(&m["body"]), Some("c1/m1")).unwrap_err().code, "io");
    free(&db);
    assert_eq!(bob.decrypt("ua", "da1", 3, &b(&m["body"]), Some("c1/m1")).unwrap(), b"hello", "the message was not used up");

    full(&da);
    assert_eq!(alice.encrypt("ub", "db1", b"lost").unwrap_err().code, "io");
    assert_eq!(alice.forget_device("ub", "db1").unwrap_err().code, "io");
    assert!(alice.has_session("ub", "db1"));
    free(&da);
    let m = alice.encrypt("ub", "db1", b"again").unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 3, &b(&m["body"]), None).unwrap(), b"again");
}

#[test]
fn the_last_message_can_be_read_again_after_a_crash() {
    let (mut alice, mut bob, db) = pair("n");
    let m1 = b(&alice.encrypt("ub", "db1", b"one").unwrap()["body"]);
    assert_eq!(bob.decrypt("ua", "da1", 1, &m1, Some("c1/m1")).unwrap(), b"one");

    // the app went down before it stored the text
    drop(bob);
    let mut bob = Signal::open(&db, &KEY).unwrap();
    for _ in 0..2 {
        assert_eq!(bob.decrypt("ua", "da1", 1, &m1, Some("c1/m1")).unwrap(), b"one");
    }

    // the server must not get it shown a second time, or as somebody else's
    assert_eq!(bob.decrypt("ua", "da1", 1, &m1, Some("c1/m2")).unwrap_err().code, "duplicate", "another message id");
    assert_eq!(bob.decrypt("ua", "da1", 1, &m1, None).unwrap_err().code, "duplicate", "a call that names no message");
    assert!(bob.decrypt("uc", "dc1", 1, &m1, Some("c1/m1")).is_err(), "another sender");
    assert!(bob.decrypt("ua", "da2", 1, &m1, Some("c1/m1")).is_err(), "another device of the sender");
    assert!(bob.decrypt("ua", "da1", 3, &m1, Some("c1/m1")).is_err(), "another kind");
    let mut other = m1.clone();
    *other.last_mut().unwrap() ^= 1;
    assert!(bob.decrypt("ua", "da1", 1, &other, Some("c1/m1")).is_err(), "another ciphertext");
    // none of that took the text away
    assert_eq!(bob.decrypt("ua", "da1", 1, &m1, Some("c1/m1")).unwrap(), b"one");

    // only the last one is kept
    let m2 = b(&alice.encrypt("ub", "db1", b"two").unwrap()["body"]);
    assert_eq!(bob.decrypt("ua", "da1", 1, &m2, Some("c1/m2")).unwrap(), b"two");
    assert_eq!(bob.decrypt("ua", "da1", 1, &m1, Some("c1/m1")).unwrap_err().code, "duplicate");
    // forgetting another device leaves it, forgetting the sender's drops it
    bob.forget_device("uc", "dc1").unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 1, &m2, Some("c1/m2")).unwrap(), b"two");
    bob.forget_device("ua", "da1").unwrap();
    assert!(bob.decrypt("ua", "da1", 1, &m2, Some("c1/m2")).is_err());
}

#[test]
fn nothing_but_the_next_message_takes_the_last_one_away() {
    let (mut alice, mut bob, db) = pair("o");
    let m = b(&alice.encrypt("ub", "db1", b"one").unwrap()["body"]);
    bob.decrypt("ua", "da1", 1, &m, Some("c1/m1")).unwrap();

    let other = Signal::open(dir("p"), &KEY).unwrap().register(1).unwrap();
    bob.encrypt("ua", "da1", b"in between").unwrap();
    bob.process_bundle("uc", "dc1", &bundle(&other, Some(0))).unwrap();
    bob.replenish(1).unwrap();
    bob.rotate_signed().unwrap();
    bob.vault_put("dm-c1", "text").unwrap();
    bob.decrypt("ua", "da1", 1, b"garbage", Some("c1/m2")).unwrap_err();
    // even a new key of the sender: the text was read while the old one was trusted
    bob.trust_identity("ua", "da1", other["identityKey"].as_str().unwrap()).unwrap();
    for _ in 0..2 {
        assert_eq!(bob.decrypt("ua", "da1", 1, &m, Some("c1/m1")).unwrap(), b"one");
        bob = Signal::open(&db, &KEY).unwrap();
    }
}

#[test]
fn the_text_of_the_last_message_goes_with_its_message() {
    let (mut alice, mut bob, db) = pair("x");
    let m1 = b(&alice.encrypt("ub", "db1", b"one").unwrap()["body"]);
    bob.decrypt("ua", "da1", 1, &m1, Some("c1/m1")).unwrap();

    // others are gone: this one may not be stored yet
    bob.forget_read(&["c1/m2", "c2/m1", "m1", "c1/", ""].map(String::from)).unwrap();
    bob.forget_read(&[]).unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 1, &m1, Some("c1/m1")).unwrap(), b"one");
    // it can't be written down: nothing has changed, so it can be tried again
    std::fs::create_dir(db.join("signal.tmp")).unwrap();
    assert_eq!(bob.forget_read(&["c1/m1".into()]).unwrap_err().code, "io");
    std::fs::remove_dir(db.join("signal.tmp")).unwrap();
    assert_eq!(bob.decrypt("ua", "da1", 1, &m1, Some("c1/m1")).unwrap(), b"one");

    bob.forget_read(&["c1/m0", "c1/m1"].map(String::from)).unwrap();
    for _ in 0..2 {
        assert_eq!(bob.decrypt("ua", "da1", 1, &m1, Some("c1/m1")).unwrap_err().code, "duplicate");
        bob = Signal::open(&db, &KEY).unwrap(); // nor is it on the disk
    }
    // and the next one is kept as ever
    let m2 = b(&alice.encrypt("ub", "db1", b"two").unwrap()["body"]);
    for _ in 0..2 {
        assert_eq!(bob.decrypt("ua", "da1", 1, &m2, Some("c1/m2")).unwrap(), b"two");
    }
}

#[test]
fn rotation_replaces_the_kyber_prekey_too_and_keeps_the_last_three() {
    let mut bob = Signal::open(dir("q"), &KEY).unwrap();
    let reg = bob.register(1).unwrap();
    // someone new writes to this bundle; returns whether bob can read it
    let write = |bob: &mut Signal, who: &str, bundle: &Value| {
        let mut s = Signal::open(dir(&format!("q-{who}")), &KEY).unwrap();
        s.register(1).unwrap();
        s.process_bundle("ub", "db1", bundle).unwrap();
        let m = s.encrypt("ub", "db1", b"x").unwrap();
        bob.decrypt(who, "d1", 3, &b(&m["body"]), None).is_ok()
    };
    let mut rotated = vec![];
    for _ in 0..3 {
        let r = bob.rotate_signed().unwrap();
        for k in ["signedPreKey", "kyberPreKey"] {
            assert!(r[k]["id"].is_u64() && r[k]["publicKey"].is_string() && r[k]["signature"].is_string(), "{k}");
            assert_ne!(r[k]["id"], reg[k]["id"]);
        }
        rotated.push(json!({ "registrationId": reg["registrationId"], "identityKey": reg["identityKey"], "signedPreKey": r["signedPreKey"], "kyberPreKey": r["kyberPreKey"] }));
        if rotated.len() == 2 {
            assert!(write(&mut bob, "u-first", &bundle(&reg, None)), "two rotations later the first keys still work");
        }
    }
    for (i, r) in rotated.iter().enumerate() {
        assert!(write(&mut bob, &format!("u{i}"), r), "rotation {i}");
    }
    assert!(!write(&mut bob, "u-late", &bundle(&reg, None)), "the fourth oldest is gone");
    // the old Kyber key alone is refused too, not only the old signed one
    let mut mixed = rotated[2].clone();
    mixed["kyberPreKey"] = reg["kyberPreKey"].clone();
    assert!(!write(&mut bob, "u-mixed", &mixed));
}

#[test]
fn a_damaged_store_is_an_error_the_owner_can_act_on_and_wiping_gives_a_working_one() {
    let d = dir("r");
    assert!(!Signal::exists(&d));
    Signal::open(&d, &KEY).unwrap().register(1).unwrap();
    assert!(Signal::exists(&d));
    let state = d.join("signal.state");
    let good = std::fs::read(&state).unwrap();
    let mut flipped = good.clone();
    flipped[40] ^= 1;
    for bad in [vec![], good[..20].to_vec(), good[..good.len() - 5].to_vec(), flipped] {
        std::fs::write(&state, &bad).unwrap();
        assert_eq!(Signal::open(&d, &KEY).err().unwrap().code, "wrong_key", "{} bytes", bad.len());
        assert_eq!(std::fs::read(&state).unwrap(), bad, "and it is left alone");
    }
    Signal::wipe(&d).unwrap();
    assert!(!Signal::exists(&d));
    let mut s = Signal::open(&d, &[9; 32]).unwrap();
    s.register(1).unwrap();
    s.vault_put("dm-c1", "text").unwrap();
    drop(s);
    let s = Signal::open(&d, &[9; 32]).unwrap();
    assert!(s.is_registered() && s.vault_get("dm-c1").unwrap().is_some());
    // the history alone also needs its key
    std::fs::remove_file(&state).unwrap();
    assert!(Signal::exists(&d));
}

#[cfg(unix)]
#[test]
fn only_the_user_can_look_into_the_store() {
    use std::os::unix::fs::PermissionsExt;
    let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
    let d = dir("s");
    let mut s = Signal::open(&d, &KEY).unwrap();
    s.register(1).unwrap();
    s.vault_put("dm-c1", "text").unwrap();
    let (vault, state, doc) = (d.join("vault"), d.join("signal.state"), d.join("vault/dm-c1.bin"));
    let check = || assert_eq!([&d, &vault, &state, &doc].map(|p| mode(p)), [0o700, 0o700, 0o600, 0o600]);
    check();
    // a store from before is closed when it is opened
    for (p, m) in [(&d, 0o755), (&vault, 0o755), (&state, 0o644), (&doc, 0o644)] {
        std::fs::set_permissions(p, std::fs::Permissions::from_mode(m)).unwrap();
    }
    Signal::open(&d, &KEY).unwrap();
    check();
}

/// The server hands out the prekeys and can make the app forget a device. Without a one-time prekey nothing in the message
/// itself says that it was read before.
#[test]
fn a_first_message_is_read_once_even_when_its_session_is_forgotten() {
    let db = dir("t");
    let mut alice = Signal::open(dir("u"), &KEY).unwrap();
    let mut bob = Signal::open(&db, &KEY).unwrap();
    alice.register(1).unwrap();
    let b_reg = bob.register(1).unwrap();
    alice.process_bundle("ub", "db1", &bundle(&b_reg, None)).unwrap();
    let first = b(&alice.encrypt("ub", "db1", b"meet at nine").unwrap()["body"]);
    assert_eq!(bob.decrypt("ua", "da1", 3, &first, Some("c1/m1")).unwrap(), b"meet at nine");

    bob.forget_device("ua", "da1").unwrap();
    for _ in 0..2 {
        assert_eq!(bob.decrypt("ua", "da1", 3, &first, Some("c1/m2")).unwrap_err().code, "duplicate");
        assert!(!bob.has_session("ua", "da1"));
        bob = Signal::open(&db, &KEY).unwrap(); // also after a restart
    }
    // new sessions made with the same prekeys are no repetition, and enough of them to push the first one out of the store
    for i in 3..8 {
        alice.forget_device("ub", "db1").unwrap();
        alice.process_bundle("ub", "db1", &bundle(&b_reg, None)).unwrap();
        let again = b(&alice.encrypt("ub", "db1", b"meet at nine").unwrap()["body"]);
        assert_eq!(bob.decrypt("ua", "da1", 3, &again, Some(&format!("c1/m{i}"))).unwrap(), b"meet at nine");
    }
    assert_eq!(bob.decrypt("ua", "da1", 3, &first, Some("c1/m8")).unwrap_err().code, "duplicate");
}

#[test]
fn forgetting_a_device_does_not_lose_what_it_has_sent_already() {
    let (mut alice, mut bob, _) = pair("v");
    let m = b(&alice.encrypt("ub", "db1", b"on its way").unwrap()["body"]);
    bob.forget_device("ua", "da1").unwrap();
    assert!(!bob.has_session("ua", "da1"));
    assert_eq!(bob.decrypt("ua", "da1", 1, &m, None).unwrap(), b"on its way");
    assert_eq!(bob.decrypt("ua", "da1", 1, &m, None).unwrap_err().code, "duplicate");
}

#[test]
fn accepting_the_key_that_is_already_trusted_keeps_the_session() {
    let (mut alice, mut bob, _) = pair("w");
    let key = bob.identity_of("ua", "da1").unwrap();
    bob.trust_identity("ua", "da1", &key).unwrap();
    assert!(bob.has_session("ua", "da1"));
    let m = b(&alice.encrypt("ub", "db1", b"still here").unwrap()["body"]);
    assert_eq!(bob.decrypt("ua", "da1", 1, &m, None).unwrap(), b"still here");
}

// ---- what a build with an older libsignal left behind ---------------------------------------------

const OLD: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/old");

/// Encrypt for a device and return the envelope; `read` takes it on the other side.
fn write(s: &mut Signal, (user, device): (&str, &str), text: &str) -> Value {
    s.encrypt(user, device, text.as_bytes()).unwrap()
}
fn read(s: &mut Signal, (user, device): (&str, &str), m: &Value, name: Option<&str>) -> Result<String, delta_signal::Error> {
    s.decrypt(user, device, m["type"].as_u64().unwrap() as u8, &b(&m["body"]), name).map(|t| String::from_utf8(t).unwrap())
}
const ALICE: (&str, &str) = ("ua", "da1");
const BOB: (&str, &str) = ("ub", "db1");
const CAROL: (&str, &str) = ("uc", "dc1");
const DAVE: (&str, &str) = ("ud", "dd1");

/// Before the libsignal tag in Cargo.toml changes: run this with the old one, rename `next` to its version, and add that to
/// the test below. `cargo test --test conversation -- --ignored`
#[test]
#[ignore = "writes tests/old/next"]
fn leave_stores_and_messages_for_the_next_version() {
    let root = std::path::Path::new(OLD).join("next");
    let _ = std::fs::remove_dir_all(&root);
    let open = |who: &str| Signal::open(root.join(who), &KEY).unwrap();
    let (mut alice, mut bob, mut carol, mut dave) = (open("alice"), open("bob"), open("carol"), open("dave"));
    let first = bob.register(2).unwrap();
    let carols = carol.register(1).unwrap();
    alice.register(1).unwrap();
    dave.register(1).unwrap();
    let mut mail = json!({});

    // alice and bob have talked for a while; bob has read a4, but not the three before it and not a5
    alice.process_bundle(BOB.0, BOB.1, &bundle(&first, None)).unwrap();
    mail["alice's first"] = write(&mut alice, BOB, "hi");
    read(&mut bob, ALICE, &mail["alice's first"], None).unwrap();
    for i in 0..25 {
        let m = write(&mut alice, BOB, &format!("hi {i}"));
        read(&mut bob, ALICE, &m, None).unwrap();
        let m = write(&mut bob, ALICE, &format!("hello {i}"));
        read(&mut alice, BOB, &m, None).unwrap();
    }
    for i in 1..=5 {
        mail[format!("a{i}")] = write(&mut alice, BOB, &format!("a{i}"));
    }
    read(&mut bob, ALICE, &mail["a4"], Some("c1/a4")).unwrap();
    for i in 1..=2 {
        mail[format!("b{i}")] = write(&mut bob, ALICE, &format!("b{i}"));
    }

    // dave's first message was made with bob's first keys and without a one-time prekey; bob has changed them twice since
    dave.process_bundle(BOB.0, BOB.1, &bundle(&first, None)).unwrap();
    mail["dave"] = write(&mut dave, BOB, "from dave");
    bob.rotate_signed().unwrap();
    let mut now = bob.rotate_signed().unwrap();
    now["registrationId"] = first["registrationId"].clone();
    now["identityKey"] = first["identityKey"].clone();
    now["oneTimePreKeys"] = first["oneTimePreKeys"].clone();

    // carol and bob have written to each other at the same time
    carol.process_bundle(BOB.0, BOB.1, &bundle(&now, Some(1))).unwrap();
    bob.process_bundle(CAROL.0, CAROL.1, &bundle(&carols, Some(0))).unwrap();
    mail["carol"] = write(&mut carol, BOB, "from carol");
    mail["bob to carol"] = write(&mut bob, CAROL, "from bob");

    bob.vault_put("dm-c1", r#"{"text":"history"}"#).unwrap();
    std::fs::write(root.join("mail.json"), mail.to_string()).unwrap();
}

#[test]
fn stores_and_messages_of_older_versions_go_on() {
    for version in ["0.76.7"] {
        let old = std::path::Path::new(OLD).join(version);
        let mail: Value = serde_json::from_slice(&std::fs::read(old.join("mail.json")).unwrap()).unwrap();
        let folders = ["alice", "bob", "carol", "dave"].map(|who| {
            let d = dir(&format!("old-{version}-{who}")); // opening a store may write to it
            std::fs::create_dir_all(d.join("vault")).unwrap();
            for file in ["signal.state", "vault/dm-c1.bin"] {
                if old.join(who).join(file).exists() {
                    std::fs::copy(old.join(who).join(file), d.join(file)).unwrap();
                }
            }
            d
        });
        let [mut alice, mut bob, mut carol, dave] = folders.each_ref().map(|d| Signal::open(d, &KEY).unwrap());
        assert!([&alice, &bob, &carol, &dave].iter().all(|s| s.is_registered()));
        assert_eq!(bob.vault_get("dm-c1").unwrap().unwrap(), r#"{"text":"history"}"#);

        // the text of the last message is still there, and under another name it is still a repetition
        assert_eq!(read(&mut bob, ALICE, &mail["a4"], Some("c1/a4")).unwrap(), "a4");
        assert_eq!(read(&mut bob, ALICE, &mail["a4"], Some("c1/x")).unwrap_err().code, "duplicate");
        // what was on its way arrives, also what was skipped, and in any order
        for m in ["a2", "a5", "a1", "a3"] {
            assert_eq!(read(&mut bob, ALICE, &mail[m], None).unwrap(), m);
            assert_eq!(read(&mut bob, ALICE, &mail[m], None).unwrap_err().code, "duplicate");
        }
        for m in ["b2", "b1"] {
            assert_eq!(read(&mut alice, BOB, &mail[m], None).unwrap(), m);
        }
        // the first message made with the oldest keys, and the two that crossed
        assert_eq!(read(&mut bob, DAVE, &mail["dave"], None).unwrap(), "from dave");
        assert_eq!(read(&mut bob, CAROL, &mail["carol"], None).unwrap(), "from carol");
        assert_eq!(read(&mut carol, BOB, &mail["bob to carol"], None).unwrap(), "from bob");

        // all of them go on, one long enough to finish the post-quantum exchange the older version was in the middle of
        for (mut other, who, rounds) in [(dave, DAVE, 2), (carol, CAROL, 2), (alice, ALICE, 50)] {
            for i in 0..rounds {
                // bob's first message to carol may be more than 30 days old and unanswered: then she has to start
                if i > 0 || bob.has_session(who.0, who.1) {
                    let m = write(&mut bob, who, &format!("to {i}"));
                    assert_eq!(read(&mut other, BOB, &m, None).unwrap(), format!("to {i}"));
                }
                let m = write(&mut other, BOB, &format!("from {i}"));
                assert_eq!(read(&mut bob, who, &m, None).unwrap(), format!("from {i}"));
            }
            bob = Signal::open(&folders[1], &KEY).unwrap();
        }

        // what the older version has read is not shown again, even when the server makes the app forget the device
        bob.forget_device(ALICE.0, ALICE.1).unwrap();
        for m in ["alice's first", "a4"] {
            // `duplicate`, or `invalid_message` once a session is so far on that it has dropped the keys of its first messages
            assert!(read(&mut bob, ALICE, &mail[m], None).is_err(), "{m}");
        }

        // the pinned identity holds
        let stranger = Signal::open(dir("old-stranger"), &KEY).unwrap().register(1).unwrap();
        assert_eq!(bob.process_bundle(ALICE.0, ALICE.1, &bundle(&stranger, None)).unwrap_err().code, "identity_changed");
    }
}

#[test]
fn a_device_knows_its_own_identity() {
    let d = dir("own");
    let mut s = Signal::open(&d, &KEY).unwrap();
    assert!(s.own_identity().is_err(), "none before it is registered");
    let reg = s.register(1).unwrap();
    assert_eq!(s.own_identity().unwrap(), reg["identityKey"].as_str().unwrap());
    drop(s);
    assert_eq!(Signal::open(&d, &KEY).unwrap().own_identity().unwrap(), reg["identityKey"].as_str().unwrap());
}
