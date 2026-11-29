import { derived, get, writable } from 'svelte/store';
import { isTauri } from '@tauri-apps/api/core';
import type { IMessage } from '$lib/types/delta';

/** Per-channel unread state. Works the same on web and in the Tauri app. */
export type Unread = Record<string, { count: number; mention: boolean }>;

const KEY = 'delta:unread';
const BASE_TITLE = 'Delta';

function load(): Unread {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export const unread = writable<Unread>(typeof localStorage === 'undefined' ? {} : load());

unread.subscribe((v) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* storage unavailable: counts just won't survive a reload */
  }
});

/** totals across every channel, for the window title and the app badge */
export const totals = derived(unread, ($u) => {
  let count = 0;
  let mentions = 0;
  for (const c of Object.values($u)) {
    count += c.count;
    if (c.mention) mentions += 1;
  }
  return { count, mentions };
});

const pings = (content: string | undefined, userId: string) =>
  !!content && (content.includes(`<@${userId}>`) || content.includes('<@everyone>'));

/** A message arrived over the socket. Counts it unless the person is already looking at that channel. */
export function noteMessage(m: IMessage, current: string | undefined, selfId: string | undefined) {
  if (!m.channelId || m.author?.id === selfId) return;
  const watching = m.channelId === current && typeof document !== 'undefined' && !document.hidden;
  if (watching) return;
  unread.update((u) => {
    const prev = u[m.channelId] ?? { count: 0, mention: false };
    return {
      ...u,
      [m.channelId]: {
        count: prev.count + 1,
        mention: prev.mention || (!!selfId && pings(m.content, selfId)),
      },
    };
  });
}

/** the server's `mention` event: make sure the channel is marked even if the text didn't show it */
export function noteMention(channelId: string, current: string | undefined) {
  if (channelId === current && typeof document !== 'undefined' && !document.hidden) return;
  unread.update((u) => {
    // the server sends MENTION just before MESSAGE_CREATE, which does the counting
    const prev = u[channelId] ?? { count: 0, mention: false };
    return { ...u, [channelId]: { ...prev, mention: true } };
  });
}

export function markRead(channelId: string | undefined) {
  if (!channelId || !get(unread)[channelId]) return;
  unread.update((u) => {
    const { [channelId]: _gone, ...rest } = u;
    return rest;
  });
}

/** "(3) Delta" in the tab/window title, plus the dock/taskbar badge in the desktop app. */
export async function showTotals(t: { count: number; mentions: number }) {
  if (typeof document === 'undefined') return;
  const base = document.title.replace(/^\(\d+\+?\)\s*/, '') || BASE_TITLE;
  document.title = t.count ? `(${t.count > 99 ? '99+' : t.count}) ${base}` : base;
  if (!isTauri()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    // undefined clears the badge; unsupported platforms (or a missing permission) just throw, which is fine
    await getCurrentWindow().setBadgeCount(t.count || undefined);
  } catch {
    /* badge is optional */
  }
}
