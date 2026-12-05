import { invoke, isTauri } from '@tauri-apps/api/core';
import { browserVault } from './tokenVault';

/**
 * Session token storage, one API for both builds.
 *
 * - Tauri app: the OS keyring (Keychain, Credential Manager, Secret Service) via the bundled
 *   keyring plugin. A token left in `localStorage` by an older version is moved there on first run.
 * - Web build: sealed with a non-extractable WebCrypto key in IndexedDB (see tokenVault.ts), so the token is never
 *   in plain text in storage. A token an older version left in `localStorage` is sealed and removed on first run.
 *   A browser has no real secure store: only an HttpOnly cookie would keep the token away from page script, and
 *   that needs backend support (SECURITY.md).
 * - If neither the keyring nor WebCrypto/IndexedDB is available (Linux without a Secret Service, an insecure http
 *   page), the app falls back to `localStorage` so sign-in keeps working.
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
    const vault = browserVault();
    const legacy = local.get();
    if (!vault) {
      cache = legacy;
      return;
    }
    const sealed = await vault.load();
    if (sealed) {
      cache = sealed;
      local.remove();
    } else if (legacy) {
      cache = legacy;
      try {
        await vault.save(legacy);
        local.remove(); // sealed now: never keep the plain copy
      } catch {
        /* the vault failed: the plain copy stays, so the user is not signed out */
      }
    }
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
  if (isTauri()) {
    if (await keyring.set(token)) return local.remove();
  } else {
    const vault = browserVault();
    try {
      if (vault) {
        await vault.save(token);
        return local.remove();
      }
    } catch {
      /* fall through to the plain copy */
    }
  }
  local.set(token);
}

export async function clearToken() {
  cache = null;
  local.remove();
  if (isTauri()) await keyring.remove();
  else await browserVault()?.clear().catch(() => undefined);
}
