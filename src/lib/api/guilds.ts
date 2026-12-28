import { isBelow, plainName } from '$lib/address';
import { tick } from 'svelte';
import { get } from 'svelte/store';
import { applyChange, changes, loadMembers, members } from '$lib/api/live';
import { authFetch } from '$lib/api/session';
import { takeOver } from '$lib/changes';
import { currentUser } from '$lib/store.svelte';
import { apiUrl } from './host';
import { guild as shaped, list, text, user } from './shape';
import type { IGuild, IUser } from '$lib/types/delta';
import { WebSocketOP } from '$lib/types/values';

export type Failed = { ok: false; message: string };
export type GuildResult = { ok: true; id: string } | Failed;

export const OLD_SERVER =
  'Your Delta server is too old for this. Ask whoever runs it to update it.';

export const request = (
  method: string,
  path: string,
  body?: object,
): Promise<Response | undefined> =>
  authFetch(apiUrl(path), {
    method,
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  }).catch(() => undefined);

const take = (
  op: WebSocketOP,
  d: object,
  answer: Promise<Response | undefined>,
  already?: number,
) => takeOver(changes, applyChange, { op, d }, answer, already);

export async function refused(
  res: Response | undefined,
  texts: Record<number, string>,
): Promise<Failed> {
  if (!res)
    return { ok: false, message: 'Could not connect. Check your connection and try again.' };
  const body = await res.json().catch(() => undefined);
  // about another server: the text names it, says more than the status, and can end with its words
  if (body?.code && body.message) return { ok: false, message: plainName(body.message, 500) };
  if (res.status === 429)
    return { ok: false, message: 'Too many tries. Wait a minute and try again.' };
  return {
    ok: false,
    message:
      texts[res.status] ||
      text(body?.message) ||
      `That did not work (error ${res.status}). Try again later.`,
  };
}

export async function createGuild(name: string): Promise<GuildResult> {
  const res = await request('POST', '/guilds', { name });
  if (!res?.ok)
    return refused(res, {
      400: 'Use a name of 1 to 40 characters.',
      409: 'You already own 10 servers, the most one person can have.',
    });
  const guild = shaped(await res.json().catch(() => undefined));
  if (!guild) return { ok: false, message: 'The answer could not be read. Try again.' };
  // unless it was pushed already
  if (!get(currentUser).guilds.some((g) => g.id === guild.id))
    applyChange({ op: WebSocketOP.GUILD_CREATE, d: guild });
  return { ok: true, id: guild.id };
}

/** `address` when it lives on another Delta server: ours asks that one, and the answer has the id it got here. */
export async function joinGuild({
  id,
  address,
}: {
  id: string;
  address?: string;
}): Promise<GuildResult> {
  const where = address ?? id;
  const res = await request('POST', `/guilds/${encodeURIComponent(where)}/members`);
  if (!res?.ok)
    return refused(res, {
      403: 'The owner of this server has blocked you, so you cannot join.',
      404: 'There is no server with that ID.',
      409: 'You are in as many servers as one person can be in. Leave one, then try again.',
    });
  // older servers answer without a body
  const body: { id?: string } | undefined = await res.json().catch(() => undefined);
  return { ok: true, id: body?.id ?? id };
}

/** Servers this tab is leaving or deleting right now: that they are gone is no news to the person who does it. */
export const leaving = new Set<string>();

async function goAway(id: string, answer: Promise<Response | undefined>): Promise<GuildResult> {
  leaving.add(id);
  // 404: the server was deleted, or we are not in it any more
  const res = await take(WebSocketOP.GUILD_DELETE, { guildId: id }, answer, 404);
  await tick(); // the layout leads away from it now
  leaving.delete(id);
  return res?.ok || res?.status === 404 ? { ok: true, id } : refused(res, {});
}
export const leaveGuild = (id: string) =>
  goAway(id, request('DELETE', `/guilds/${encodeURIComponent(id)}/members`));
/** For its owner. */
export const deleteGuild = (id: string) =>
  goAway(id, request('DELETE', `/guilds/${encodeURIComponent(id)}`));

/** Why a server is not in our list any more, which the push does not say. */
export async function whyGone({ id, name }: Pick<IGuild, 'id' | 'name'>): Promise<string> {
  const res = await request('GET', `/guilds/${encodeURIComponent(id)}`);
  if (res?.status === 404) return `${name} was deleted.`;
  return res?.ok
    ? `You are not in ${name} any more.`
    : `${name} was deleted, or you are not in it any more.`;
}

// ---- for the owner ---------------------------------------------------------------------------------------

/** `icon: null` removes it. */
export async function updateGuild(
  id: string,
  change: { name?: string; icon?: string | null; federated?: boolean },
): Promise<GuildResult> {
  const res = await take(
    WebSocketOP.GUILD_UPDATE,
    { id, ...change },
    request('PATCH', `/guilds/${encodeURIComponent(id)}`, change),
  );
  if (!res?.ok)
    return refused(res, {
      400: 'Use a name of 1 to 40 characters, and the https address of a picture.',
      404: OLD_SERVER,
    });
  // what is pushed about it does not say this
  if (change.federated !== undefined)
    applyChange({ op: WebSocketOP.GUILD_UPDATE, d: { id, federated: change.federated } });
  return { ok: true, id };
}

export async function removeMember(guildId: string, userId: string): Promise<GuildResult> {
  const answer = request(
    'DELETE',
    `/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}`,
  );
  const res = await take(WebSocketOP.MEMBER_LEAVE, { guildId, userId }, answer);
  // out of it already, or a server that does not know this route
  const out =
    res?.status === 404 &&
    (await loadMembers(guildId)) &&
    !get(members)[guildId].some((u) => u.id === userId);
  return res?.ok || out ? { ok: true, id: userId } : refused(res, { 404: OLD_SERVER });
}

/** Removes someone too if they are a member. */
export async function blockUser(guildId: string, userId: string): Promise<GuildResult> {
  const answer = request(
    'PUT',
    `/guilds/${encodeURIComponent(guildId)}/blocks/${encodeURIComponent(userId)}`,
  );
  const res = await take(WebSocketOP.MEMBER_LEAVE, { guildId, userId }, answer);
  return res?.ok ? { ok: true, id: userId } : refused(res, { 404: OLD_SERVER });
}

export async function unblockUser(guildId: string, userId: string): Promise<GuildResult> {
  const res = await request(
    'DELETE',
    `/guilds/${encodeURIComponent(guildId)}/blocks/${encodeURIComponent(userId)}`,
  );
  // 404: not blocked any more
  return res?.ok || res?.status === 404 ? { ok: true, id: userId } : refused(res, {});
}

/** Keeps out everybody of another server and of all below its domain, and removes those who are in it. */
export async function blockDomain(guildId: string, domain: string): Promise<GuildResult> {
  const everybody = `@${domain}`;
  const res = await request(
    'PUT',
    `/guilds/${encodeURIComponent(guildId)}/blocks/${encodeURIComponent(everybody)}`,
  );
  if (!res?.ok)
    return refused(res, {
      400: 'That is not the domain of a Delta server. It looks like example.org.',
      404: OLD_SERVER,
    });
  // when they are many, not every single one is pushed
  const gone = (get(members)[guildId] ?? []).filter((u) => u.domain && isBelow(u.domain, domain));
  if (gone.length)
    applyChange({
      op: WebSocketOP.MEMBER_LEAVE,
      d: { guildId, userIds: new Set(gone.map((u) => u.id)) },
    });
  return { ok: true, id: guildId };
}

export async function unblockDomain(guildId: string, domain: string): Promise<GuildResult> {
  const everybody = `@${domain}`;
  const res = await request(
    'DELETE',
    `/guilds/${encodeURIComponent(guildId)}/blocks/${encodeURIComponent(everybody)}`,
  );
  // 404: not blocked any more
  return res?.ok || res?.status === 404 ? { ok: true, id: guildId } : refused(res, {});
}

/** `domains`: whole servers. A server from before that does not say it. */
export async function blockedUsers(
  guildId: string,
): Promise<{ ok: true; users: IUser[]; domains: string[] } | Failed> {
  const res = await request('GET', `/guilds/${encodeURIComponent(guildId)}/blocks`);
  if (!res?.ok) return refused(res, { 404: OLD_SERVER });
  const body: { users?: IUser[]; domains?: string[] } | undefined = await res
    .json()
    .catch(() => undefined);
  return body?.users
    ? {
        ok: true,
        users: list(body.users, user),
        domains: (Array.isArray(body.domains) ? body.domains : []).filter(
          (d) => typeof d === 'string',
        ),
      }
    : { ok: false, message: 'The answer could not be read. Try again.' };
}
