import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { tokenVault, type VaultStore } from '../src/lib/api/tokenVault.ts';

// a Map stands in for IndexedDB (which also stores CryptoKey objects as they are)
function memory() {
  const m = new Map<string, unknown>();
  const store: VaultStore = {
    get: async (k) => m.get(k),
    put: async (k, v) => void m.set(k, v),
    del: async (k) => void m.delete(k),
  };
  return { m, store };
}
const subtle = webcrypto.subtle as SubtleCrypto;
const random = (n: number) => webcrypto.getRandomValues(new Uint8Array(n));
const TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.signature';

{
  const { m, store } = memory();
  const v = tokenVault(store, subtle, random);
  assert.equal(await v.load(), null, 'nothing stored yet');
  await v.save(TOKEN);
  assert.equal(await v.load(), TOKEN, 'round trip');

  // what storage holds is ciphertext, and the key cannot be exported
  const sealed = m.get('session-token') as { iv: Uint8Array; data: ArrayBuffer };
  assert.equal(
    Buffer.from(sealed.data).includes(Buffer.from(TOKEN)),
    false,
    'no plaintext in storage',
  );
  assert.equal(JSON.stringify([...m.values()]).includes('eyJ'), false);
  const key = m.get('session-key') as CryptoKey;
  assert.equal(key.extractable, false, 'the key is non-extractable');
  await assert.rejects(subtle.exportKey('raw', key));

  // saving again uses a fresh IV and keeps working
  const iv1 = Buffer.from(sealed.iv).toString('hex');
  await v.save(TOKEN + 'x');
  assert.notEqual(Buffer.from((m.get('session-token') as any).iv).toString('hex'), iv1);
  assert.equal(await v.load(), TOKEN + 'x');

  // tampered data or a lost key is "no token", never a crash or a wrong token
  const bad = new Uint8Array((m.get('session-token') as any).data);
  bad[0] ^= 1;
  m.set('session-token', { iv: (m.get('session-token') as any).iv, data: bad.buffer });
  assert.equal(await v.load(), null, 'tampering is detected');
  await v.save(TOKEN);
  m.delete('session-key');
  assert.equal(await v.load(), null, 'without the key the token is unreadable');

  await v.save(TOKEN);
  await v.clear();
  assert.equal(m.size, 0, 'signing out removes the data and the key');
  assert.equal(await v.load(), null);
}

{
  // a failing store never throws out of load()
  const v = tokenVault(
    {
      get: async () => {
        throw new Error('idb down');
      },
      put: async () => {},
      del: async () => {},
    },
    subtle,
    random,
  );
  assert.equal(await v.load(), null);
}
console.log('tokenvault test passed');
