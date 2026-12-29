import { invoke, isTauri } from '@tauri-apps/api/core';
import { relaunch } from '@tauri-apps/plugin-process';

/** The web app has no updates of its own: a new version is there with the next load. */
export async function checkForUpdate(): Promise<boolean> {
  return isTauri() ? invoke<boolean>('update_available').catch(() => false) : false;
}

export async function update(): Promise<void> {
  if (!isTauri()) return;
  await invoke('update_application');
  await relaunch();
}
