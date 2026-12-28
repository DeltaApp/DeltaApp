# Releasing the app

Push to the branch `release` and `.github/workflows/tauri-build.yaml` builds every platform, signs the files, uploads them into a
draft and publishes it. Pushing to `dev` does the same but leaves a draft pre-release: try changes to the workflow there first.
The version comes from `src-tauri/Cargo.toml` and has to be a new one each time.

## Who holds what

A build runs code of hundreds of packages. Jobs that build hold no secret and can only read the repository. The jobs `macos` and
`release` sign, and run nothing but GitHub's tools, pnpm and the Tauri CLI. iOS is the exception: Xcode builds and signs in one go.

The secrets are listed at the top of the workflow. Keep them in the environments `release` and `dev` rather than in the repository:

1. GitHub > Settings > Environments: make `release` and `dev`.
2. Under "Deployment branches and tags" allow only the branch of the same name. A changed workflow on another branch then gets nothing.
3. Move the secrets there and delete them under Settings > Secrets and variables > Actions.
4. Optional: "Required reviewers" on `release`. Then nothing is signed before someone has looked.

## Updates

Installed apps ask `releases/latest/download/latest.json` of this repository. They install what is newer than themselves and signed
with the key whose public half is in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`).

- **The address.** Versions up to 0.2.3 ask `github.com/norowachi/DeltaApp`, where the repository used to be. GitHub sends them on
  only as long as no repository of that name exists. So the account `norowachi` must keep its name, and must never get a new
  repository called `DeltaApp`. Whoever had that name could hold updates back or offer an old signed build as a new one.
- **The key.** If it is lost, installed apps can't be updated any more: keep a copy offline. If it is stolen, the thief still needs
  a way to offer the file, which takes control over the releases of this repository or over the old address.

## A new update key

Do this when the key may have been seen by others. Installed apps know only the old key, so the change takes one release that is
still signed with the **old** key and brings the **new** one along.

1. Make the new key on your own computer, with a password. Not with CLI 2.9.3 to 2.10.0: keys those made without one don't work.

   ```sh
   pnpm tauri --version
   pnpm tauri signer generate -w ~/.tauri/delta-2.key
   ```

   Store `delta-2.key` and the password somewhere safe outside of this computer, too.

2. Put the content of `delta-2.key.pub` into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`, and raise the version.
3. **Leave the secrets as they are** and release. This version is signed with the old key, so every installed app accepts it, and
   from then on trusts only the new one.
4. Check one app: it has to find the update and start again in the new version.
5. Only now replace `TAURI_SIGNING_PRIVATE_KEY` (the content of `delta-2.key`) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
6. Wait with the next release, some weeks if you can. An app that was not opened in between only knows the old key and refuses
   everything signed with the new one: whoever has it needs to download the app again. Say so in the notes of the next releases.
7. Delete the old key once nobody needs step 3 any more.
