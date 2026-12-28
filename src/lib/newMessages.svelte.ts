import { firstNew, leftOff, type Left } from '$lib/api/unread';

/**
 * The line "New messages" of an open chat, the same in servers and direct messages. It stands above the first message that was
 * unread when the chat was opened, or when it went on without the reader, and stays there until the chat is left.
 * `theirs`: what I wrote is never new. `whole`: the log goes back to the first message there is.
 */
export function newMessages<T extends { id: string }>(
  log: () => T[],
  theirs: (m: T) => boolean,
  whole: () => boolean,
) {
  let left = $state.raw<Left>();
  /** the reader has been at the line, or does not want to go there */
  let passed = $state(false);
  let above = $state(false);
  const first = $derived(left && firstNew(log(), left, theirs, whole()));

  return {
    /** the message under the line */
    get under(): string | undefined {
      return first === 'earlier' ? undefined : first?.id;
    },
    /** when the first unread message is further up than the log goes: the one before it, which was read last */
    get before(): string | undefined {
      return first === 'earlier' ? left?.position : undefined;
    },
    /** how many messages to lead the reader back to; 0 when the line is in sight, or was */
    get ahead(): number {
      if (!left || !first || passed) return 0;
      if (first === 'earlier') return left.count;
      return above
        ? log()
            .slice(log().findIndex((m) => m.id === first.id))
            .filter(theirs).length
        : 0;
    },
    /**
     * Something can be unread here. Call it before any of that counts as read. A line that stands already stays. While the unread
     * messages are not in the log yet, the place stays too: writing something moves the position past them.
     */
    mark(key: string) {
      if (first) return;
      const now = leftOff(key);
      left = left?.count && now ? { ...left, count: Math.max(left.count, now.count) } : now;
    },
    /** Something is about to come in while the reader watches. With nothing unread before it, that is not new to them. */
    watch() {
      if (!first && !left?.count) left = undefined;
    },
    /** All there was is loaded. Without a line by now nothing was unread, and what comes in from here on is read as it comes. */
    settle() {
      if (!first) left = undefined;
    },
    /** Another chat is open now. */
    reset() {
      left = undefined;
      passed = above = false;
    },
    /** The line came into view, or left it at the top (`isAbove`) or the bottom. */
    sight(inView: boolean, isAbove: boolean) {
      passed ||= inView;
      above = isAbove;
    },
    dismiss() {
      passed = true;
    },
  };
}
