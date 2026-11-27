import { invoke, isTauri } from '@tauri-apps/api/core';

/**
 * Session token storage, one API for both builds.
 *
 * - Tauri app: the OS keyring (Keychain, Credential Manager, Secret Service) via the bundled
 *   keyring plugin. A token left in `localStorage` by an older version is moved there on first run.
 * - Web build: `localStorage`. A browser has no secure store, so this is the best a static page can do.
 *   Moving to an HttpOnly cookie needs backend support.
 * - If the keyring is unavailable (for example Linux without a Secret Service), the app falls back to
 *   `localStorage` so sign-in keeps working.
 *
 * Reads are synchronous from a cache filled by `initSession()` (called before the app starts).
 */

const KEY = 'token';
const SERVICE = 'net.deltaapp';
const USER = 'session';

let cache: string | null = null;
let ready: Promise<void> | undefined;

const local = {
  get: () => {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  set: (v: string) => {
    try {
      localStorage.setItem(KEY, v);
    } catch {
      /* private mode: the session lasts until reload */
    }
  },
  remove: () => {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* nothing to remove */
    }
  },
};

const keyring = {
  async get(): Promise<string | null> {
    try {
      const v = await invoke<string>('plugin:keyring|get_password', { service: SERVICE, user: USER });
      return v || null;
    } catch {
      return null; // missing entry and unavailable keyring look the same here
    }
  },
  async set(v: string): Promise<boolean> {
    try {
      await invoke('plugin:keyring|set_password', { service: SERVICE, user: USER, password: v });
      return true;
    } catch {
      return false;
    }
  },
  async remove() {
    try {
      await invoke('plugin:keyring|delete_password', { service: SERVICE, user: USER });
    } catch {
      /* already gone */
    }
  },
};

async function load() {
  if (!isTauri()) {
    cache = local.get();
    return;
  }
  const stored = await keyring.get();
  if (stored) {
    cache = stored;
    local.remove(); // never keep a second copy around
    return;
  }
  // migrate a token from the pre-keyring build
  const legacy = local.get();
  if (legacy && (await keyring.set(legacy))) local.remove();
  cache = legacy;
}

/** Load the stored token into memory. Safe to call many times. */
export function initSession(): Promise<void> {
  return (ready ??= load());
}

export const getToken = () => cache;

export async function setToken(token: string) {
  cache = token;
  if (isTauri() && (await keyring.set(token))) local.remove();
  else local.set(token);
}

export async function clearToken() {
  cache = null;
  local.remove();
  if (isTauri()) await keyring.remove();
}
