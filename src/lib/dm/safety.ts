/** As in Signal: it makes a search for keys with a similar number that many times slower. */
const ROUNDS = 5200;

/** 30 digits for the devices of one person. */
async function half(keys: string[]): Promise<string> {
  const all = new TextEncoder().encode(
    ['delta-safety-v1', ...[...new Set(keys)].sort()].join('\n'),
  );
  let hash = new Uint8Array();
  for (let i = 0; i < ROUNDS; i++) {
    const data = new Uint8Array(hash.length + all.length);
    data.set(hash);
    data.set(all, hash.length);
    hash = new Uint8Array(await crypto.subtle.digest('SHA-512', data));
  }
  let digits = '';
  // five bytes each: the remainder of so large a number is as good as even
  for (let i = 0; i < 30; i += 5)
    digits += String(hash.slice(i, i + 5).reduce((n, b) => n * 256 + b, 0) % 100_000).padStart(
      5,
      '0',
    );
  return digits;
}

/**
 * The safety number of a conversation: 60 digits that are the same for both people if the server gave each of them the real
 * keys of the other. It is made of the identity keys (base64) of all devices of both, so a device that the server added
 * to one of the accounts changes it as well. Names and ids are not in it: those are what a server calls people.
 */
export async function safetyNumber(mine: string[], theirs: string[]): Promise<string> {
  return [await half(mine), await half(theirs)].sort().join('');
}
