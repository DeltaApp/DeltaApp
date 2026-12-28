import { authFetch } from '$lib/api/session';
import type { IMessage } from '$lib/types/delta';
import { error } from '@sveltejs/kit';
import { apiUrl } from './host';
import { message, messagePage } from './shape';
import { inc } from '../native/metrics';
import { plainName } from '$lib/address';
import { markMentions } from '$lib/mentions';

/** Fails with what the server said. HTTP/2 has no status text, and the body says more, such as the longest message allowed. */
async function refused(result: Response): Promise<never> {
  const body = await result.json().catch(() => undefined);
  return error(
    result.status,
    plainName(body?.message, 500) || result.statusText || 'Internal Server Error',
    { code: body?.code },
  );
}

/** When the newest message of each channel was sent that came in so far, by the clock of the server. */
const newest = new Map<string, number>();
export const newestIn = (channelId: string) => newest.get(channelId) ?? 0;
export function noteTime({ channelId, createdAt }: Pick<IMessage, 'channelId' | 'createdAt'>) {
  const at = new Date(createdAt).getTime();
  if (at > newestIn(channelId)) newest.set(channelId, at);
}

/** With the `nonce` of a message it already has, the server answers with that one instead of storing another. */
export async function sendMessage({
  content,
  embeds,
  guildId,
  channelId,
  nonce,
  signal,
  fetch,
}: Partial<Pick<IMessage, 'content' | 'embeds' | 'nonce'>> &
  Pick<IMessage, 'guildId' | 'channelId'> & {
    signal?: AbortSignal;
    fetch?: typeof window.fetch;
  }) {
  if (!content && !embeds) return error(400, 'No content or embeds provided');
  if (!channelId) return error(400, 'Invalid channel ID');

  const result = await authFetch(
    apiUrl(`/channels/${guildId || '@me'}/${channelId}/messages`),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        content: content && markMentions(content),
        embeds: embeds,
        nonce,
      } as Partial<IMessage>),
      signal,
    },
    fetch,
  ).catch(console.error);

  if (!result) return error(503, 'Could not connect. Check your connection and try again.');
  if (!result.ok) return refused(result);

  const data = message(await result.json().catch(console.error));

  if (!data) return error(500, 'Internal Server Error');

  noteTime(data);
  inc('delta_messages_total', { direction: 'sent' });

  return data;
}

export async function getMessages({
  guildId,
  channelId,
  page,
  around,
  before,
  after,
  signal,
  fetch,
}: Pick<IMessage, 'guildId' | 'channelId'> & {
  page?: number;
  around?: string;
  before?: string;
  after?: string;
  signal?: AbortSignal;
  fetch?: typeof window.fetch;
}): Promise<{ currentPage: number; pages: number; messages: IMessage[] }> {
  if (!guildId || !channelId) return error(400, 'Invalid guild or channel ID');

  if (!(page || around || before || after)) page = 1;
  const result = await authFetch(
    apiUrl(
      `/channels/${guildId || '@me'}/${channelId}/messages?${page ? `page=${page}&` : ''}${around ? `around=${around}&` : ''}${before ? `before=${before}&` : ''}${after ? `after=${after}&` : ''}`,
    ),
    {
      method: 'GET',
      cache: 'no-store',
      signal,
    },
    fetch,
  ).catch(console.error);

  if (!result) return error(503, 'Could not connect. Check your connection and try again.');
  if (!result.ok) return refused(result);

  const data = messagePage(await result.json().catch(console.error));

  if (!data) return error(500, 'Internal Server Error');

  data.messages.forEach(noteTime);
  return data;
}

/**
 * What was sent after a message, page by page and up to `max` of them; without `after` the newest page. `last`: that is all there
 * is. Only an empty page says so: one with very long messages ends after about 1 MiB, so a short one can have more behind it.
 */
export async function* messagesAfter(
  { after, ...where }: Pick<IMessage, 'guildId' | 'channelId'> & { after?: string },
  max = 10,
) {
  for (let i = 0; i < max; i++) {
    const page = await getMessages({ ...where, after });
    const last = !after || !page.messages.length;
    yield { ...page, last };
    if (last) return;
    after = page.messages.at(-1)!.id;
  }
}

export async function deleteMessage({
  guildId,
  channelId,
  id,
}: Pick<IMessage, 'guildId' | 'channelId' | 'id'>) {
  const result = await authFetch(
    apiUrl(`/channels/${guildId || '@me'}/${channelId}/messages/${id}`),
    { method: 'DELETE' },
  ).catch(console.error);

  if (!result) return error(503, 'Could not connect. Check your connection and try again.');
  if (!result.ok) return refused(result);

  return;
}
