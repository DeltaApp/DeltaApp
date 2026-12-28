# Building the apps

## What you need

- Node.js 22.17 or newer, and pnpm
- Rust 1.93.1 or newer and `protoc`, both for libsignal
- For Android: Android Studio with SDK platform 36, the NDK (CI uses r29) and a JDK from 17 to 24 (CI uses 21)

```sh
pnpm install
pnpm tauri dev      # the app, reloading while you work
pnpm tauri build    # the programs and installers for the system you are on
```

`pnpm tauri build` signs the updates and stops without the key for it. Either set `TAURI_SIGNING_PRIVATE_KEY` and
`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` to a key pair of your own (next part), or turn that off with `"createUpdaterArtifacts": false`.
Android needs an upload keystore for a signed build: `src-tauri/gen/android/app/build.gradle.kts` says what it reads.

A build with encrypted messages is AGPL-3.0, one without is MIT: [LICENSING.md](LICENSING.md). How releases are made:
[RELEASING.md](RELEASING.md).

## As your own

People can use the normal app with your server. If you want one with your name on it, put what is different into a file of your own,
such as `my-app.json`. It is laid over `src-tauri/tauri.conf.json`, so the repository stays as it is.

```json
{
  "productName": "Example Chat",
  "identifier": "org.example.chat",
  "bundle": {
    "icon": [
      "../my-icons/32x32.png",
      "../my-icons/128x128.png",
      "../my-icons/128x128@2x.png",
      "../my-icons/icon.icns",
      "../my-icons/icon.ico"
    ]
  },
  "plugins": {
    "updater": {
      "pubkey": "<your public key>",
      "endpoints": ["https://example.org/app/latest.json"]
    }
  }
}
```

```sh
pnpm tauri signer generate -w ~/.tauri/example-chat.key   # once: the key pair that updates are signed with
pnpm tauri icon my-icon.png -o my-icons                   # once: all icon sizes, from one picture of 1024x1024
export TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/example-chat.key)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD="…"
DELTA_SERVERS="https://chat.example.org" pnpm tauri build --config my-app.json
```

- **Identifier.** Your own, never `net.deltaapp`. It names the app's data folder and its entries in the keyring, so both apps can be on one
  computer. Don't change it later: people would lose their encrypted messages and sign-ins.
- **Updates.** Always replace the key and the address. With ours still in it, your app would update itself to our app. Without updates:
  `"endpoints": []`, and `"createUpdaterArtifacts": false` under `bundle`, so that no key is needed. The `latest.json` is described in
  [Tauri's guide](https://v2.tauri.app/plugin/updater/). Keep the private key safe and backed up: if it is lost, installed apps never
  take an update again, and whoever has it can put any program on your people's computers.
- **Name in the pages.** `productName` is the name of the program. What the pages say is in the code: search `src/` for `Delta`, and
  replace `static/delta.svg`.
- **Window title.** It is in `app.windows`. A list is replaced as a whole, so copy both windows from `tauri.conf.json` and keep their
  `label` and `"create": false`.
- **Android.** The project in `src-tauri/gen/android` is made for `net.deltaapp`. For your identifier delete the folder, run
  `pnpm tauri android init --config my-app.json`, take over `signingConfigs` from the old `app/build.gradle.kts` and copy
  `my-icons/android/` into `app/src/main/res/`.
- **Licence.** An app with encrypted messages is AGPL-3.0: offer its source to the people who get it ([LICENSING.md](LICENSING.md)).
- **Servers.** `DELTA_SERVERS` is described in [SERVERS.md](SERVERS.md).
