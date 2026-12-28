import { get, writable } from 'svelte/store';
import { isDomain, plainName, readInvite } from '$lib/address';
import { getServer, webAddress } from './host';
import { OLD_SERVER, refused, request, type Failed } from './guilds';
import { limited } from './shape';

/** Our server among others: the domain in the handles here, and whether it talks to other Delta servers at all. */
export type Home = { domain: string; connected: boolean };

/** Undefined until our server said it, and for one from before federation. Without `connected` nothing about other servers is offered. */
export const home = writable<Home | undefined>();

/** It is the same document that other servers read. */
export async function loadHome(): Promise<void> {
  try {
    const res = await fetch(`${getServer()}/.well-known/delta`, {
      signal: AbortSignal.timeout(4000),
    });
    const body = res.ok ? await limited(res).json() : undefined;
    home.set(
      typeof body?.domain === 'string' && isDomain(body.domain)
        ? { domain: body.domain, connected: !!body.federation }
        : undefined,
    );
  } catch {
    // no answer: what we know stays
  }
}

/** Which server to join: `id` on ours, or the `address` of one that lives elsewhere. */
export type Target = { id: string; address?: string };

/** What somebody typed, pasted or opened. Nothing when it leads to no server. */
export function inviteTarget(text: string): Target | undefined {
  const invite = readInvite(text);
  if (!invite) return undefined;
  const { id, domain, host } = invite;
  const ours = get(home);
  const own = [getServer(), webAddress(), location.origin].map((base) => new URL(base).host);
  // a link names a website. On most servers that is also the domain; the others say so when they are asked
  const at = domain ?? (ours?.connected && host && !own.includes(host) ? host : undefined);
  return at && at !== ours?.domain ? { id, address: `${id}@${at}` } : { id };
}

export type Preview = { name: string; icon: string | null; memberCount: number; domain?: string };

/** What an invite leads to, before anybody joins. */
export async function previewGuild({
  id,
  address,
}: Target): Promise<{ ok: true; guild: Preview } | Failed> {
  if (address && !get(home)) await loadHome();
  if (address && !get(home)?.connected)
    return {
      ok: false,
      message:
        'Your Delta server is not connected to others, so you cannot join this one from here.',
    };
  const res = await (address
    ? request('GET', `/federation/lookup?address=${encodeURIComponent(address)}`)
    : request('GET', `/guilds/${encodeURIComponent(id)}`));
  if (!res?.ok) return refused(res, { 404: 'This server does not exist any more.' });
  const body = await res.json().catch(() => undefined);
  const guild = address ? body?.guild : body;
  if (typeof guild?.name !== 'string')
    return { ok: false, message: 'The answer could not be read. Try again.' };
  return {
    ok: true,
    guild: {
      name: plainName(guild.name) || id,
      icon: typeof guild.icon === 'string' ? guild.icon : null,
      memberCount: Number(guild.memberCount) || 0,
      domain: address?.split('@')[1],
    },
  };
}

// ---- for staff -------------------------------------------------------------------------------------------

export type ServerStatus = 'allowed' | 'blocked' | 'default';
/** Another server that ours has to do with. */
export type OtherServer = {
  domain: string;
  name?: string;
  status: ServerStatus;
  connected?: boolean;
  note?: string;
  updatedAt?: string | null;
  lastSeenAt?: string | null;
  users?: number;
};
export type Overview = {
  domain: string;
  mode: 'off' | 'allowlist' | 'open';
  check?: { ok: boolean; message?: string };
  queues?: {
    domain: string;
    waiting: number;
    since: string | null;
    attempts: number;
    nextAt: string | null;
    lastError?: string;
  }[];
};

export async function loadServers(): Promise<
  { ok: true; overview: Overview; servers: OtherServer[] } | Failed
> {
  const [res, list] = await Promise.all([
    request('GET', '/admin/federation'),
    request('GET', '/admin/federation/servers'),
  ]);
  const wrong = [res, list].find((r) => !r?.ok);
  if (!res?.ok || !list?.ok)
    return refused(wrong, { 403: 'Only staff can see this.', 404: OLD_SERVER });
  const overview = await res.json().catch(() => undefined);
  const body = await list.json().catch(() => undefined);
  if (!overview?.mode || !Array.isArray(body?.servers))
    return { ok: false, message: 'The answer could not be read. Try again.' };
  return { ok: true, overview, servers: body.servers };
}

/** `default`: nothing is decided about it, so the settings of our server count. */
export async function setServer(
  domain: string,
  status: ServerStatus,
  note?: string,
): Promise<{ ok: true; server: OtherServer } | Failed> {
  const res = await request('PUT', `/admin/federation/servers/${encodeURIComponent(domain)}`, {
    status,
    ...(note && { note }),
  });
  if (!res?.ok)
    return refused(res, {
      400: 'That is not the domain of a Delta server. It looks like example.org.',
      403: 'Only staff can do this.',
    });
  const server = await res.json().catch(() => undefined);
  return server?.domain
    ? { ok: true, server }
    : { ok: false, message: 'The answer could not be read. Try again.' };
}
