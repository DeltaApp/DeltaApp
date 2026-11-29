import assert from 'node:assert/strict';

// minimal browser + Tauri stand-ins
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};
const keyring = new Map<string, string>();
let keyringBroken = false;
(globalThis as any).window = globalThis;
(globalThis as any).isTauri = true;
(globalThis as any).__TAURI_INTERNALS__ = {
  invoke: async (cmd: string, args: any) => {
    if (keyringBroken) throw 'no secret service';
    if (cmd.endsWith('get_password')) {
      const v = keyring.get(args.service + args.user);
      if (v === undefined) throw 'NoEntry';
      return v;
    }
    if (cmd.endsWith('set_password')) return void keyring.set(args.service + args.user, args.password);
    if (cmd.endsWith('delete_password')) return void keyring.delete(args.service + args.user);
    throw new Error('unexpected ' + cmd);
  },
};

async function fresh() {
  return await import('../src/lib/api/session.ts?' + Math.random());
}

// 1) legacy localStorage token migrates into the keyring and is removed from storage
store.set('token', 'legacy');
let s = await fresh();
await s.initSession();
assert.equal(s.getToken(), 'legacy');
assert.equal(store.get('token'), undefined);
assert.equal([...keyring.values()][0], 'legacy');

// 2) next launch reads the keyring only
s = await fresh();
await s.initSession();
assert.equal(s.getToken(), 'legacy');

// 3) set then clear
await s.setToken('new');
assert.equal([...keyring.values()][0], 'new');
assert.equal(store.get('token'), undefined);
await s.clearToken();
assert.equal(s.getToken(), null);
assert.equal(keyring.size, 0);

// 4) broken keyring: fall back to localStorage so sign-in still works
keyringBroken = true;
s = await fresh();
await s.initSession();
await s.setToken('fallback');
assert.equal(store.get('token'), 'fallback');
s = await fresh();
await s.initSession();
assert.equal(s.getToken(), 'fallback');

// 5) web mode: plain localStorage
keyringBroken = false;
(globalThis as any).isTauri = false;
store.set('token', 'web');
s = await fresh();
await s.initSession();
assert.equal(s.getToken(), 'web');
await s.setToken('web2');
assert.equal(store.get('token'), 'web2');
await s.clearToken();
assert.equal(store.get('token'), undefined);
console.log('session tests passed');
