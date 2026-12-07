import { invoke, isTauri } from '@tauri-apps/api/core';
import native from './native';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { relaunch } from '@tauri-apps/plugin-process';
import { check } from '@tauri-apps/plugin-updater';

async function fetch(...params: Parameters<typeof window.fetch>): ReturnType<typeof window.fetch> {
  return tauriFetch(...params);
}

async function checkForUpdate(): ReturnType<typeof native.checkForUpdate> {
  return !!(await check().catch(() => null));
}

async function update(): ReturnType<typeof native.update> {
  await invoke('update_application');
  await relaunch();
  return;
}

const functions: typeof native =
  typeof window !== 'undefined' && isTauri()
    ? {
        fetch,
        update,
        checkForUpdate,
      }
    : native;

export default functions;
