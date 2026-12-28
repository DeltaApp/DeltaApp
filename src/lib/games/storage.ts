import type { GameId } from './types';

// What the games keep, on this device only: for each game its save and its best scores, and where the window sits. People can
// read and change it, and other versions of the app write there too, so everything is checked when it is read.

export const PREFIX = 'games:';
/** Of the wrapping around each value, not of what a game puts into it. */
const VERSION = 1;
/** Characters per entry. A browser gives an address about 5 million: the games can never take the room the app's settings need. */
export const LIMIT = 200_000;
const EVERY = 1000; // ms between two writes

/** Why nothing is being stored: there is no room left, or the browser does not allow it. */
export type Trouble = 'full' | 'blocked';

export interface Saved {
  data?: unknown;
  /** there is something to go on with */
  running: boolean;
  /** there was a save, but it can't be read */
  lost: boolean;
}

export function createStore(
  disk: () => Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>,
  onTrouble: (t: Trouble | undefined) => void,
) {
  /** what the disk does not have yet; null: to be deleted. It stays here when it can't be written, so this visit goes on */
  const waiting = new Map<string, string | null>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function text(key: string): string | null {
    if (waiting.has(key)) return waiting.get(key)!;
    try {
      return disk().getItem(PREFIX + key);
    } catch {
      return null;
    }
  }

  function read(key: string): Saved {
    const raw = text(key);
    if (raw === null) return { data: undefined, running: false, lost: false };
    try {
      const entry = JSON.parse(raw);
      if (entry?.v === VERSION && 'data' in entry)
        return { data: entry.data, running: entry.running === true, lost: false };
    } catch {
      /* not JSON */
    }
    return { data: undefined, running: false, lost: true };
  }

  function put(key: string, data: unknown, running?: boolean) {
    // the next write would overwrite what can't be read: a newer version of the app may still understand it
    if (!waiting.has(key) && read(key).lost) waiting.set(`${key}:unreadable`, text(key));
    waiting.set(key, data === undefined ? null : JSON.stringify({ v: VERSION, running, data }));
    timer ??= setTimeout(flush, EVERY);
  }

  /** Writes what is waiting now. */
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    let trouble: Trouble | undefined;
    for (const [key, value] of waiting) {
      try {
        if (value === null) disk().removeItem(PREFIX + key);
        else if (value.length > LIMIT)
          throw new DOMException(`${key} is longer than ${LIMIT}`, 'QuotaExceededError');
        else disk().setItem(PREFIX + key, value);
        waiting.delete(key);
      } catch (e) {
        console.error(e);
        // Firefox has its own name for it: NS_ERROR_DOM_QUOTA_REACHED
        trouble = /quota/i.test((e as Error).name) ? 'full' : 'blocked';
      }
    }
    onTrouble(trouble);
  }

  function bests(id: GameId): Record<string, number> {
    const data = read(`${id}:best`).data;
    const all = data && typeof data === 'object' ? Object.entries(data) : [];
    return Object.fromEntries(all.filter(([, score]) => Number.isFinite(score)));
  }

  return {
    saved: (id: GameId) => read(id),
    save: (id: GameId, data: unknown, running: boolean) => put(id, data, running),
    bests,
    /** True for a new best, which is written at once. */
    record(id: GameId, board: string, score: number, better: 'high' | 'low'): boolean {
      if (!Number.isFinite(score)) return false;
      const all = bests(id); // read again: another tab may have been better
      if (
        Object.hasOwn(all, board) &&
        (better === 'high' ? score <= all[board] : score >= all[board])
      )
        return false;
      put(`${id}:best`, { ...all, [board]: score });
      flush();
      return true;
    },
    /** Forgets what is not written yet: another tab has written something newer. */
    drop: (id: GameId) => void waiting.delete(id),
    get: (key: 'window') => read(key).data,
    put,
    flush,
    /** Deletes everything of all games, also of those that are no longer there. */
    clear() {
      waiting.clear();
      const all = disk();
      for (let i = all.length - 1; i >= 0; i--) {
        const key = all.key(i);
        if (key?.startsWith(PREFIX)) all.removeItem(key);
      }
    },
  };
}
