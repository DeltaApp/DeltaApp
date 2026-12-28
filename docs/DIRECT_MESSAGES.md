# Encrypted direct messages

1:1 direct messages are end-to-end encrypted with the Signal protocol (X3DH with a Kyber prekey, Double
Ratchet). The server stores public keys and one ciphertext per receiving device; it never sees text or keys.
Server channels are unchanged and stay plaintext.

What a server could still do to them: [SECURITY.md](../SECURITY.md#the-tauri-app).

## Where it runs

Only in the Tauri app, and on Android not yet: there is no keyring there to keep the keys in. The cryptography is the libsignal Rust core
(`plugins/delta-signal`), called through Tauri commands. libsignal has no browser build, so on the web the
DM screens show "Encrypted messages need the Delta app", the _Message (encrypted)_ menu item and the device list are
hidden, and nothing is registered with the server. Everything else works the same in both.

## Layout

Direct messages and server channels share one frame, `src/routes/(chat)/+layout.svelte`: the servers on a rail at
the left, then the channels of the open server or the list of conversations, then the chat. It also keeps the one
WebSocket that serves all of them. Up to 700px wide the two lists slide over the chat, and `/dm` shows only the list. The
page itself does not scroll in there: `src/lib/scrollLock.ts` puts a `chat-lock` class on `<html>` (see `src/app.scss`) and
removes it when you leave; the lists and the message log scroll on their own. Messages show at once as
_Sending…_; if the send fails the text is kept with _Retry_ and _Discard_, also when the app is closed in between: the next
start looks whether the server has it, and never sends it again by itself. List previews are built only from messages
this device already decrypted and live in memory.

## What is stored

One sealed file per account holds keys, sessions, pinned identities and the text of the last message
read (in case the app stops before it is in the vault), and a _vault_ holds the decrypted history (a ratchet can read each
message once, so the app keeps its own copy), messages that were not sent yet, and the device id (also in `localStorage`;
either copy is enough). Both are encrypted with ChaCha20-Poly1305 under a random 32-byte key kept in the OS keyring. If no
keyring is available the feature refuses to start rather than keep the key beside the data.

## Flow

- **Keys.** First use registers the device (`POST /devices`); the app tops up one-time prekeys below 25 and rotates
  the signed and the Kyber prekey weekly, after reading every conversation, as a first message can only be read with the
  prekeys it was written for (the last three of each are kept). It checks both at start, every hour while it is open and
  after a reconnect; that is also when messages missed in the meantime are read and counted as unread, unless another
  device of yours has shown them.
- **Sending** builds one envelope for every device of the peer and every other device of yours (`409 missing/extra` triggers a
  refetch and resend, up to 3 times), with a padded payload and an HMAC franking commitment. A changed identity key blocks sending
  until the user accepts it. A device that joins either account after the first contact blocks nothing, but the
  conversation shows it: a line in the local log only (`LocalMessage` with status `device`), above the first message that
  device sent or was sent.
- **Who can write.** Only the two people of a conversation: who the other one is comes from
  `GET /direct` once and is then remembered on the device, and messages of anyone else are dropped unread.
- **Deleted and expired.** A message that the server deletes leaves a mark (status `deleted`). One that has expired leaves a line
  (status `expired`). What was deleted while the app was closed or offline loses its text when the app next loads the
  conversation: the newest page of its messages names those of the last 90 days, at most 1000 (`deleted`). An older server doesn't
  name them, and then the text stays on this device. A message that is only missing is never taken for deleted. If the message was the
  last one read, its text leaves the key file too (`forgetRead`), first: when that fails, the next try finds the message again.
- **Reports.** Each message keeps what a report needs (its exact bytes, franking key, `commitment` and `frankingTag`), and `report`
  of the service sends it, also after the server has deleted the message. A message deleted on this device can't be reported any
  more, as its text is gone here too.

Not yet built: disappearing-message timer UI, a button to report, key backup, attachments.

## Safety number

_Encrypted_ at the top of a chat opens it: 60 digits that both people see, made of the identity keys of all their
devices (`src/lib/dm/safety.ts`). Whoever has compared it marks it as the same, and the chat says _Compared_. If a device turns up
that wasn't part of it, sending stops until the number is compared again or the mark is given up. A new device of either person
changes the number, a removed one doesn't take the mark away. Ids and names are not in it, so it also works between servers.

## Message format (version 1)

Payload = UTF-8 JSON `{v, text, replyTo?, to?, frankingKey}` padded to a multiple of
160 bytes (0x80 then zeros). `to` is the user id of the other person. The author's own other devices compare it with the
conversation the server says the message is from; receivers ignore it, and so do apps from before it. Envelope body = base64(`0x01 | len | senderDeviceId | signalMessage`): the server tells a
receiver which of its own devices an envelope is for, but not which device sent it, so the sender id travels inside.
Details and routes: [openapi.yaml](openapi.yaml) (tags _Direct messages_, _Encryption_); `src/lib/dm/payload.ts`.

## Licence

libsignal is AGPL-3.0, so a build that includes it is AGPL-3.0. It is an optional Cargo feature (`e2ee`): build
without it for an MIT app with no direct messages, which says so at `/dm`. See [LICENSING.md](LICENSING.md).

## Testing

`cargo test` in `plugins/delta-signal` runs real two-party conversations (needs `protoc`), also with the keys and
messages an older libsignal left behind (`tests/old`: add the version in use before you raise its tag, see `tests/conversation.rs`);
`tests/dm.test.mts` tests the service against a fake server whose every request and answer is checked against
`docs/openapi.yaml`, a verbatim copy of the reference server's spec (`tests/spec.mts`); `tests/e2e/dm.e2e.mts` drives the screens with a fake
provider that exists only in the test build (`DELTA_E2E=1`; the production bundle contains no such hook).
