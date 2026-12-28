import { getMessages, messagesAfter } from '$lib/api/message';
import type { IMessage } from '$lib/types/delta';

/**
 * How far the log of a channel is without gaps. The server pushes nothing that was sent before it joined the channel, nor while
 * the socket was down, so what it pushes can come after a gap, and so can what we sent: that was taken says nothing about what
 * was pushed before it, as the socket can be dead without anyone knowing yet.
 */
export function logEnd() {
  let pushing = false;
  /** the first message that was pushed since the server pushes everything again: nothing is missing after it */
  let pushedFrom: string | undefined;

  const end = {
    /** the newest message with nothing missing before it */
    upTo: undefined as string | undefined,
    /**
     * Nothing is missing after it either, so each pushed message moves it on, and the newest one can be read. Over as soon as the
     * server may not push everything, which is before it can push something with a gap before it.
     */
    caughtUp: false,
    /** `pushing` of `api/live` */
    setPushing(on: boolean) {
      pushing = on;
      if (on) return;
      end.caughtUp = false;
      pushedFrom = undefined;
    },
    pushed(id: string) {
      if (end.caughtUp) end.upTo = id;
      else if (pushing) pushedFrom ??= id;
    },
    /** The log is another one now, and ends with this message. */
    reset(id: string | undefined) {
      end.upTo = id;
      end.caughtUp = false;
      pushedFrom = undefined;
    },
    /**
     * Fetch what is missing. True once that is all, false when there is more than ten pages of it, and nothing when it was
     * `stopped` in between.
     */
    async fill(
      channel: Pick<IMessage, 'guildId' | 'channelId'>,
      add: (page: { messages: IMessage[]; pages: number; currentPage: number }) => void,
      stopped: () => boolean,
    ) {
      end.caughtUp = false;
      for await (const page of messagesAfter({ ...channel, after: end.upTo })) {
        if (stopped()) return;
        add(page);
        end.upTo = page.messages.at(-1)?.id ?? end.upTo;
        if (!page.last && !page.messages.some((m) => m.id === pushedFrom)) continue;
        pushedFrom = undefined;
        return (end.caughtUp = true);
      }
      return false;
    },
  };
  return end;
}

/**
 * An edit or a deletion is pushed only once. What the socket missed of them is found by asking for the messages of `log` again, the
 * newest first and up to `max` pages: what is further up stays as it is. `before`: the message in the log right after those, if any.
 * Returns what becomes of each message.
 */
export async function lookAgain(
  channel: Pick<IMessage, 'guildId' | 'channelId'>,
  log: IMessage[],
  before?: string,
  max = 10,
) {
  const time = (m: IMessage) => new Date(m.createdAt).getTime();
  const now = new Map<string, IMessage>();
  /** when the oldest message was sent that the server named */
  let from = Infinity;
  for (let i = 0; i < max && log.length && from > time(log[0]); i++) {
    const { messages } = await getMessages({ ...channel, before });
    for (const m of messages) now.set(m.id, m);
    before = messages[0]?.id;
    from = messages.length ? time(messages[0]) : -Infinity;
  }
  // one that was changed meanwhile is another object by now, and newer than the answer
  const asked = new Set(log);
  return (m: IMessage): IMessage[] => {
    if (!asked.has(m)) return [m];
    const found = now.get(m.id);
    if (found) return [found];
    return time(m) > from ? [] : [m];
  };
}
