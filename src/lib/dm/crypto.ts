import { invoke, isTauri } from '@tauri-apps/api/core';
import { b64dec, b64enc } from './b64';

/** A bundle as `GET /users/{id}/keys` lists it for one device. */
export interface DeviceBundle {
  /** the device id (`d…`) */
  id?: string;
  deviceId?: string;
  registrationId?: number;
  identityKey: string;
  signedPreKey: { id: number; publicKey: string; signature: string };
  kyberPreKey?: { id: number; publicKey: string; signature: string } | null;
  oneTimePreKey?: { id: number; publicKey: string } | null;
}

/** What `POST /devices` takes, minus the device name. */
export interface DeviceKeys {
  registrationId: number;
  identityKey: string;
  signedPreKey: { id: number; publicKey: string; signature: string };
  kyberPreKey: { id: number; publicKey: string; signature: string };
  oneTimePreKeys: { id: number; publicKey: string }[];
}

export interface Envelope {
  /** 3 = prekey message, 1 = ordinary */
  type: number;
  /** base64 of the raw Signal message */
  body: string;
}

export type CryptoErrorCode =
  | 'unavailable'
  | 'no_secure_storage'
  | 'identity_changed'
  | 'no_session'
  | 'duplicate'
  | 'invalid_message'
  | 'no_kyber'
  | 'wrong_key'
  | 'corrupt'
  | 'io'
  | 'bad_input'
  | 'protocol'
  | 'not_open'
  | 'already_registered';

export class CryptoError extends Error {
  constructor(
    public code: CryptoErrorCode,
    message: string,
    /** for identity_changed: the new identity key (base64) */
    public identityKey?: string,
  ) {
    super(message);
    this.name = 'CryptoError';
  }
}

/**
 * Everything the DM layer needs from a Signal implementation. The real one lives in Rust
 * (`plugins/delta-signal`, reached through Tauri commands); there is no browser implementation, because
 * the Signal library has no WebAssembly build, so on the web `available` is false and DMs are switched off.
 * Users and devices are named by their Delta ids.
 */
export interface CryptoProvider {
  readonly available: boolean;
  /** open this account's store; true when the device already has keys */
  open(account: string): Promise<boolean>;
  register(): Promise<DeviceKeys>;
  replenish(count: number): Promise<{ oneTimePreKeys: { id: number; publicKey: string }[] }>;
  rotateSigned(): Promise<{ signedPreKey: DeviceKeys['signedPreKey'] }>;
  hasSession(user: string, device: string): Promise<boolean>;
  processBundle(user: string, device: string, bundle: DeviceBundle): Promise<void>;
  encrypt(user: string, device: string, plaintext: Uint8Array): Promise<Envelope>;
  decrypt(user: string, device: string, type: number, body: Uint8Array): Promise<Uint8Array>;
  identityOf(user: string, device: string): Promise<string | null>;
  trustIdentity(user: string, device: string, identityKey: string): Promise<void>;
  forgetDevice(user: string, device: string): Promise<void>;
  vaultGet(name: string): Promise<string | null>;
  vaultPut(name: string, value: string): Promise<void>;
  vaultDelete(name: string): Promise<void>;
  /** delete every key and the whole vault of the open account */
  wipe(): Promise<void>;
}

// ---- web: not available -----------------------------------------------------------------------

export const unavailableProvider: CryptoProvider = new Proxy({ available: false } as CryptoProvider, {
  get(target, prop) {
    if (prop === 'available') return false;
    if (prop === 'then') return undefined;
    return () => Promise.reject(new CryptoError('unavailable', 'Encrypted messages need the Delta app.'));
  },
});

// ---- Tauri: the Rust crate ---------------------------------------------------------------------

const SERVICE = 'net.deltaapp';

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e: any) {
    // the crate's errors arrive as {code, message, identityKey?}
    if (e && typeof e === 'object' && typeof e.code === 'string')
      throw new CryptoError(e.code, e.message ?? e.code, e.identityKey);
    throw new CryptoError('io', String(e));
  }
}

/** The 32-byte key that seals the on-disk store lives in the OS keyring, one per account. */
async function storageKey(account: string): Promise<string> {
  const user = `dm-store:${account}`;
  try {
    const have = await invoke<string>('plugin:keyring|get_password', { service: SERVICE, user }).catch(() => '');
    if (have) return have;
    const fresh = b64enc(crypto.getRandomValues(new Uint8Array(32)));
    await invoke('plugin:keyring|set_password', { service: SERVICE, user, password: fresh });
    return fresh;
  } catch {
    // A key kept next to the file it protects would only look like security, so refuse instead.
    throw new CryptoError('no_secure_storage', 'This computer has no secure storage (keyring) for the encryption key.');
  }
}

export function tauriProvider(): CryptoProvider {
  let account = '';
  return {
    available: true,
    async open(a) {
      account = a;
      return call<boolean>('signal_open', { account: a, key: await storageKey(a) });
    },
    register: () => call('signal_register', {}),
    replenish: (count) => call('signal_replenish', { count }),
    rotateSigned: () => call('signal_rotate_signed'),
    hasSession: (user, device) => call('signal_has_session', { user, device }),
    processBundle: (user, device, bundle) => call('signal_process_bundle', { user, device, bundle }),
    encrypt: (user, device, plaintext) => call('signal_encrypt', { user, device, plaintext: b64enc(plaintext) }),
    decrypt: async (user, device, kind, body) =>
      b64dec(await call<string>('signal_decrypt', { user, device, kind, body: b64enc(body) })),
    identityOf: (user, device) => call('signal_identity_of', { user, device }),
    trustIdentity: (user, device, identityKey) => call('signal_trust_identity', { user, device, identityKey }),
    forgetDevice: (user, device) => call('signal_forget_device', { user, device }),
    vaultGet: (name) => call('signal_vault_get', { name }),
    vaultPut: (name, value) => call('signal_vault_put', { name, value }),
    vaultDelete: (name) => call('signal_vault_delete', { name }),
    wipe: async () => {
      await call('signal_wipe', { account });
      await invoke('plugin:keyring|delete_password', { service: SERVICE, user: `dm-store:${account}` }).catch(() => {});
    },
  };
}

let provider: CryptoProvider | undefined;
/** The provider for this build: the Rust one in the app, a disabled one on the web. */
export function getProvider(): CryptoProvider {
  if (typeof __DELTA_E2E__ !== 'undefined' && __DELTA_E2E__) {
    const fake = (globalThis as { __deltaTestCrypto?: CryptoProvider }).__deltaTestCrypto;
    if (fake) return fake;
  }
  // a Tauri build without the `e2ee` feature has no Signal code to call (LICENSING.md)
  return (provider ??= isTauri() && (typeof __DELTA_E2EE__ === 'undefined' || __DELTA_E2EE__) ? tauriProvider() : unavailableProvider);
}
