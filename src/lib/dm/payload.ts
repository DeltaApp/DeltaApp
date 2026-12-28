import { MAX_MESSAGE, messageLength } from '../mentions';
import { b64dec, b64enc } from './b64';

/**
 * What goes inside an encrypted direct message (version 1), and how it is framed.
 *
 * Plaintext = UTF-8 JSON `{"v":1,"text":…,"replyTo"?:…,"to"?:…,"frankingKey":"<b64 32 bytes>"}`, then ISO/IEC 7816-4
 * padding (0x80, then zeros) up to a multiple of BLOCK bytes so the length reveals little. The commitment
 * the server stores is HMAC-SHA256(frankingKey, <the padded bytes>), and the same padded bytes are what a
 * report must send as `plaintext`, so they are kept exactly as decrypted.
 *
 * `to` is the user id of the other person, for the other devices of the author: the server says which conversation a message is
 * from, and could show them one there that was written to somebody else. To the receiver it means nothing, as another
 * server may call them something else.
 *
 * Envelope body (version 1) = base64( 0x01 | len | senderDeviceId (UTF-8) | signalMessage ). The server
 * only tells a receiver which of *its* devices an envelope is for, not which device sent it, and the
 * session to open depends on that. The id is not trusted for anything else: a wrong one just fails to decrypt.
 */
export const BLOCK = 160;
const te = new TextEncoder();
const td = new TextDecoder('utf-8', { fatal: true });

export interface Payload {
  text: string;
  replyTo?: string;
  to?: string;
}

export interface Sealed {
  /** the exact bytes to encrypt */
  bytes: Uint8Array;
  frankingKey: Uint8Array;
  commitment: Uint8Array;
}

export function pad(data: Uint8Array, block = BLOCK): Uint8Array {
  const size = Math.ceil((data.length + 1) / block) * block;
  const out = new Uint8Array(size);
  out.set(data);
  out[data.length] = 0x80;
  return out;
}

export function unpad(data: Uint8Array): Uint8Array {
  let i = data.length - 1;
  while (i >= 0 && data[i] === 0) i--;
  if (i < 0 || data[i] !== 0x80) throw new Error('bad padding');
  return data.subarray(0, i);
}

export async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey(
    'raw',
    key as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data as BufferSource));
}

export async function seal(
  p: Payload,
  frankingKey = crypto.getRandomValues(new Uint8Array(32)),
): Promise<Sealed> {
  if (messageLength(p.text) > MAX_MESSAGE) throw new Error('message too long');
  const json = JSON.stringify({
    v: 1,
    text: p.text,
    ...(p.replyTo ? { replyTo: p.replyTo } : {}),
    ...(p.to ? { to: p.to } : {}),
    frankingKey: b64enc(frankingKey),
  });
  const bytes = pad(te.encode(json));
  return { bytes, frankingKey, commitment: await hmac(frankingKey, bytes) };
}

export interface Opened extends Payload {
  frankingKey: string;
}

/** Parse decrypted bytes. Throws on anything that is not a version-1 payload. */
export function open(bytes: Uint8Array): Opened {
  const body = JSON.parse(td.decode(unpad(bytes)));
  if (
    body?.v !== 1 ||
    typeof body.text !== 'string' ||
    typeof body.frankingKey !== 'string' ||
    b64dec(body.frankingKey).length !== 32
  )
    throw new Error('unknown payload');
  return {
    text: body.text,
    ...(typeof body.replyTo === 'string' ? { replyTo: body.replyTo } : {}),
    ...(typeof body.to === 'string' ? { to: body.to } : {}),
    frankingKey: body.frankingKey,
  };
}

export function wrapBody(senderDeviceId: string, signalMessage: Uint8Array): string {
  const id = te.encode(senderDeviceId);
  if (id.length === 0 || id.length > 255) throw new Error('bad device id');
  const out = new Uint8Array(2 + id.length + signalMessage.length);
  out[0] = 1;
  out[1] = id.length;
  out.set(id, 2);
  out.set(signalMessage, 2 + id.length);
  return b64enc(out);
}

export function unwrapBody(body: string): { senderDeviceId: string; signalMessage: Uint8Array } {
  const raw = b64dec(body);
  if (raw[0] !== 1 || raw.length < 3 || raw.length < 2 + raw[1])
    throw new Error('unknown envelope');
  return {
    senderDeviceId: td.decode(raw.subarray(2, 2 + raw[1])),
    signalMessage: raw.subarray(2 + raw[1]),
  };
}
