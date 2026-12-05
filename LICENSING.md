# Licensing of builds

The Delta client's own code is **MIT** (`LICENSE`). The end-to-end encryption for direct messages uses
[libsignal](https://github.com/signalapp/libsignal), which is **AGPL-3.0-only**. Because the two have different
terms, the Tauri app can be built in two ways, and the difference is real: with the second one there is no libsignal
code in the binary or in its dependency graph.

| Build                                | Command                                                  | Direct messages                 | Licence of what you ship                                             |
| ------------------------------------ | -------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------- |
| With end-to-end encryption (default) | `pnpm tauri build`                                       | yes                             | AGPL-3.0-only (the whole app, with its source offered to every user) |
| Without                              | `DELTA_E2EE=0 pnpm tauri build -- --no-default-features` | no, the entry points are hidden | MIT                                                                  |

How it works: `src-tauri/Cargo.toml` has an `e2ee` feature (on by default) that pulls in `plugins/delta-signal`.
`DELTA_E2EE=0` tells the web bundle that the Rust side has no Signal commands, so it hides direct messages. The web
build never contains libsignal (it has no browser build), so it is MIT and has no direct messages either.

`cargo tree --no-default-features` in `src-tauri` lists no libsignal crate; `cargo tree` lists six.

Which one to ship is a legal and product decision for the project owner. Distributing the first one means
publishing the complete corresponding source under the AGPL-3.0, including for users who only use a hosted service
built on it. If in doubt, ask a lawyer; this file is not legal advice.

Other third-party notices: `plugins/delta-signal/NOTICE.md`, `src/lib/emoji/NOTICE.md` (Twemoji art, CC-BY 4.0).
