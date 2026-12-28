import { writable } from 'svelte/store';
import { isTauri } from '@tauri-apps/api/core';
import { getServer } from '$lib/api/host';
import { limited } from '$lib/api/shape';

/**
 * Where "Support Delta" goes. This is a fixed constant on purpose: it is frozen and is not read from
 * any environment variable, setting or server response. Servers add their own link next to it
 * (see `loadHostDonate`) instead of replacing it.
 */
export const DELTA_DONATE = Object.freeze({
  name: 'Delta',
  url: 'https://deltaapp.net/donate',
} as const);

export type DonateLink = { name: string; url: string };

/** Accept only plain https addresses without credentials; the name is optional and defaults to the host. */
export function parseHostDonate(body: unknown, fallbackName = ''): DonateLink | undefined {
  const b = body as { url?: unknown; name?: unknown } | null;
  if (!b || typeof b.url !== 'string') return undefined;
  try {
    const u = new URL(b.url.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return undefined;
    const name = (typeof b.name === 'string' ? b.name : '').trim().slice(0, 60);
    return { name: name || fallbackName || u.host, url: u.href };
  } catch {
    return undefined;
  }
}

/** The API host's own donation link, if it publishes one. Nothing is shown until it does. */
export const hostDonate = writable<DonateLink | undefined>(undefined);

/**
 * Ask the API host for its link with `GET /donate`:
 *   { "name": "Chat Co", "url": "https://ko-fi.com/chatco" }
 * A missing route, an error or any other shape simply means "no host link".
 */
export async function loadHostDonate(base = getServer()): Promise<DonateLink | undefined> {
  let link: DonateLink | undefined;
  try {
    const res = await fetch(`${base}/v1/donate`, { signal: AbortSignal.timeout(4000) });
    if (res.ok) link = parseHostDonate(await limited(res).json());
  } catch {
    /* no /donate, offline or blocked */
  }
  if (base === getServer()) hostDonate.set(link);
  return link;
}

/** Click handler for donation links: the desktop app hands the address to the system browser. */
export async function openDonate(e: MouseEvent, url: string) {
  if (!isTauri()) return; // a normal link with target=_blank is all the web needs
  e.preventDefault();
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } catch {
    /* the system browser could not be opened; nothing else to do */
  }
}
