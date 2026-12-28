// Small helpers for the logs and the list of conversations: when a message was sent, what to show in the list, how to
// group runs.
import { createSubscriber } from 'svelte/reactivity';

import { plainText } from '$lib/a11y';

const MIN = 60_000;
/** messages from the same person closer together than this share one run (one avatar-less stack) */
export const RUN_GAP = 10 * MIN;

export const sameDay = (a: string | number | Date, b: string | number | Date) => {
  const x = new Date(a);
  const y = new Date(b);
  return (
    x.getFullYear() === y.getFullYear() &&
    x.getMonth() === y.getMonth() &&
    x.getDate() === y.getDate()
  );
};

/** `cur` continues the run of `prev`: same author, same day, less than ten minutes apart, and neither is a line of its own. */
export function sameRun(
  prev: { authorId: string; createdAt: string | Date; status?: string } | undefined,
  cur: { authorId: string; createdAt: string | Date; status?: string },
): boolean {
  if (!prev || prev.authorId !== cur.authorId) return false;
  if ([prev, cur].some((m) => m.status === 'device' || m.status === 'expired')) return false;
  if (!sameDay(prev.createdAt, cur.createdAt)) return false;
  const gap = new Date(cur.createdAt).getTime() - new Date(prev.createdAt).getTime();
  return gap >= 0 && gap < RUN_GAP;
}

/** Whatever shows a day is shown anew once that day is over: the app stays open for weeks, and "Today" is "Yesterday" then. */
const untilMidnight = createSubscriber((update) => {
  let day = new Date().toDateString();
  const timer = setInterval(() => {
    const now = new Date().toDateString();
    if (now !== day) update();
    day = now;
  }, MIN);
  return () => clearInterval(timer);
});

/** The short time in the conversation list: a clock time today, "Yesterday", a weekday this week, else a date. */
export function shortWhen(iso: string, now: number = Date.now()): string {
  untilMidnight();
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  if (sameDay(d, now))
    return d.toLocaleTimeString(undefined, { timeStyle: 'short', hourCycle: 'h23' });
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days === 1) return 'Yesterday';
  if (days > 1 && days < 7) return d.toLocaleDateString(undefined, { weekday: 'short' });
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(
    undefined,
    sameYear
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' },
  );
}

/** The heading of a day separator inside a conversation. */
export function dayLabel(iso: string | Date, now: number = Date.now()): string {
  untilMidnight();
  const d = new Date(iso);
  if (sameDay(d, now)) return 'Today';
  if (Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000) === 1) return 'Yesterday';
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(
    undefined,
    sameYear
      ? { weekday: 'short', month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' },
  );
}

function startOfDay(t: number | Date) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Not a line about a new device, and not what is left of a message that was deleted or has expired. */
export const isMessage = (m: { status: string }) =>
  !['device', 'deleted', 'expired'].includes(m.status);

/** One line of a conversation for the list. Unreadable messages say so; markup noise is flattened. */
export function snippet(m: { text: string; status: string; outgoing: boolean }, max = 80): string {
  if (!isMessage(m)) return '';
  if (m.status === 'identity') return 'Waiting for a new safety number';
  if (m.status !== 'ok') return 'Message could not be read';
  const flat = plainText(m.text).replace(/\s+/g, ' ').trim();
  const line = flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  return m.outgoing ? `You: ${line}` : line;
}
