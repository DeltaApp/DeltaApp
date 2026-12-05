// Small, pure helpers for the DM screens: when a message was sent, what to show in the list, how to group runs.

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

/** `cur` continues the run of `prev`: same author, same day, less than ten minutes apart. */
export function sameRun(
  prev: { authorId: string; createdAt: string } | undefined,
  cur: { authorId: string; createdAt: string },
): boolean {
  if (!prev || prev.authorId !== cur.authorId) return false;
  if (!sameDay(prev.createdAt, cur.createdAt)) return false;
  const gap = Date.parse(cur.createdAt) - Date.parse(prev.createdAt);
  return gap >= 0 && gap < RUN_GAP;
}

/** The short time in the conversation list: a clock time today, "Yesterday", a weekday this week, else a date. */
export function shortWhen(iso: string, now: number = Date.now()): string {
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
export function dayLabel(iso: string, now: number = Date.now()): string {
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

/** One line of a conversation for the list. Unreadable messages say so; markup noise is flattened. */
export function snippet(m: { text: string; status: string; outgoing: boolean }, max = 80): string {
  if (m.status === 'identity') return 'Waiting for a new safety number';
  if (m.status !== 'ok') return 'Message could not be read';
  const flat = m.text.replace(/\s+/g, ' ').trim();
  const line = flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
  return m.outgoing ? `You: ${line}` : line;
}
