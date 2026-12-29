/// The app's own commands. Listing them here makes each one need an explicit `allow-<name>` permission in a
/// capability (see capabilities/), so a window that is not granted it (the message overlay) cannot call it.
const COMMANDS: &[&str] = &[
    "server_add",
    "server_remove",
    "auth_login",
    "auth_register",
    "auth_refresh",
    "auth_logout",
    "metrics_enabled",
    "metrics_inc",
    "metrics_set",
    "metrics_observe",
    "signal_open",
    "signal_register",
    "signal_replenish",
    "signal_rotate_signed",
    "signal_has_session",
    "signal_process_bundle",
    "signal_encrypt",
    "signal_decrypt",
    "signal_identity_of",
    "signal_own_identity",
    "signal_trust_identity",
    "signal_forget_device",
    "signal_forget_read",
    "signal_vault_get",
    "signal_vault_put",
    "signal_vault_delete",
    "signal_wipe",
    "create_notification_window",
    "update_available",
    "update_application",
];

fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS)),
    )
    .expect("failed to run tauri-build");
}
