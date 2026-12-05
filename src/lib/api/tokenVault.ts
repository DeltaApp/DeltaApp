/**
 * Keeps the web build's session token encrypted at rest.
 *
 * The token is sealed with AES-GCM under a key that WebCrypto generates as *non-extractable*: page script can use
 * it but can never read its bytes, and the key lives in IndexedDB, not in `localStorage`. So the token is no longer
 * sitting in plain text in storage (a profile copy, a backup, a browser extension that reads storage, a stray
 * `localStorage` dump in a bug report all see only ciphertext).
 *
 * What this does NOT do: stop script running inside the page (XSS) from asking the page to decrypt and use the token.
 * Only keeping the token out of the browser, an HttpOnly session cookie behind a backend-for-frontend, does that; the
 * reference API authenticates with a bearer header only, so it is not possible yet (see SECURITY.md). The strict CSP
 * in svelte.config.js is the defence for now.
 *
 * Everything here is injected (`store`, `subtle`) so it can be tested without a browser.
 */

export interface VaultStore {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
}

const KEY = 'session-key';
const DATA = 'session-token';
const te = new TextEncoder();
const td = new TextDecoder();

interface Sealed {
  iv: Uint8Array;
  data: ArrayBuffer;
}

async function key(
  store: VaultStore,
  subtle: SubtleCrypto,
  create: boolean,
): Promise<CryptoKey | null> {
  const have = await store.get(KEY);
  if (have) return have as CryptoKey;
  if (!create) return null;
  const k = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  await store.put(KEY, k);
  return k;
}

export function tokenVault(
  store: VaultStore,
  subtle: SubtleCrypto,
  random: (n: number) => Uint8Array,
) {
  return {
    async save(token: string): Promise<void> {
      const k = (await key(store, subtle, true))!;
      const iv = random(12);
      const data = await subtle.encrypt(
        { name: 'AES-GCM', iv: iv as BufferSource },
        k,
        te.encode(token),
      );
      await store.put(DATA, { iv, data } satisfies Sealed);
    },
    /** The token, or null when there is none or it cannot be opened (a wiped key, tampered data). */
    async load(): Promise<string | null> {
      try {
        const sealed = (await store.get(DATA)) as Sealed | undefined;
        const k = await key(store, subtle, false);
        if (!sealed || !k) return null;
        const plain = await subtle.decrypt(
          { name: 'AES-GCM', iv: sealed.iv as BufferSource },
          k,
          sealed.data,
        );
        return td.decode(plain);
      } catch {
        return null;
      }
    },
    async clear(): Promise<void> {
      await store.del(DATA);
      await store.del(KEY); // a fresh key for the next sign-in
    },
  };
}

/** The browser's vault, or undefined where WebCrypto or IndexedDB are missing (an insecure http page, some private modes). */
export function browserVault(): ReturnType<typeof tokenVault> | undefined {
  try {
    if (typeof indexedDB === 'undefined' || !globalThis.crypto?.subtle) return undefined;
    return tokenVault(idbStore(), crypto.subtle, (n) => crypto.getRandomValues(new Uint8Array(n)));
  } catch {
    return undefined;
  }
}

function idbStore(): VaultStore {
  let opened: Promise<IDBDatabase> | undefined;
  const db = () =>
    (opened ??= new Promise((resolve, reject) => {
      const r = indexedDB.open('delta-session', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }));
  const run = async <T>(
    mode: IDBTransactionMode,
    f: (s: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const d = await db();
    return new Promise((resolve, reject) => {
      const tx = d.transaction('kv', mode);
      const req = f(tx.objectStore('kv'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  };
  return {
    get: (k) => run('readonly', (s) => s.get(k)),
    put: async (k, v) => void (await run('readwrite', (s) => s.put(v, k))),
    del: async (k) => void (await run('readwrite', (s) => s.delete(k))),
  };
}
