import { apiUrl } from '$lib/api/host';
import { authFetch, hasSession, onSessionEnd } from '$lib/api/session';
import type { GameId } from './types';

// The server's leaderboards. They are off until the person switches them on, and the server keeps that switch for the account:
// no score is sent before it has said that it is on. Somebody else may have reached the best scores on this device, so switching it on
// sends none of them: the person does that with a button of its own.

export interface Score {
  game: GameId;
  board: string;
  score: number;
  /** which of two is worth sending. Without it this one is */
  better?: 'high' | 'low';
}

export interface Ranking {
  top: { rank: number; name: string; score: number }[];
  /** one's own place, when there is one */
  me?: { rank: number; score: number };
}

const UNREACHABLE = 'Could not connect. Check your connection and try again.';

async function fail(res: Response, what: string): Promise<never> {
  const body = await res.json().catch(() => undefined);
  throw new Error(body?.message || res.statusText || `${what} (${res.status}).`);
}

export function createLeaderboard(
  call: (url: string, init?: RequestInit) => Promise<Response>,
  signedIn: () => boolean,
) {
  let known: Promise<boolean | undefined> | undefined;
  // shortcut: what could not be sent is tried again with the next score, but not after a reload. The button for the best scores
  // of the device sends everything; keep a list per account on the device if that is not enough
  let unsent = new Map<string, Score>();
  let sending: Promise<void> = Promise.resolve();
  /** the server did not take a score, and would not later either */
  let refused = false;

  const reach = (url: string, init?: RequestInit) =>
    call(url, init).catch(() => {
      throw new Error(UNREACHABLE);
    });

  async function ask(): Promise<boolean | undefined> {
    const res = await reach(apiUrl('/leaderboards/@me'));
    // an older server, or one that no longer knows this session
    if (res.status === 404 || res.status === 401) return undefined;
    if (!res.ok) return fail(res, 'Could not load the leaderboard');
    return (await res.json().catch(() => undefined))?.enabled === true;
  }

  /** Whether this account is on it. Undefined: signed out, or the server has no leaderboards. `again`: another device may have changed it. */
  function joined(again = false): Promise<boolean | undefined> {
    if (!signedIn()) return Promise.resolve(undefined);
    if (again) known = undefined;
    return (known ??= ask().catch((e) => {
      known = undefined;
      throw e;
    }));
  }

  async function sendAll() {
    const mine = unsent;
    // reached while it was off: switching it on later must not send it
    if (!(await joined())) return mine.clear();
    for (const [key, s] of mine) {
      const res = await reach(apiUrl(`/leaderboards/${s.game}/${s.board}`), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ score: s.score }),
      });
      if (mine !== unsent) return; // the session has ended meanwhile
      // busy or broken: later. Anything else is an answer that stays the same
      if (res.status === 429 || res.status >= 500) return;
      if (res.status === 403) {
        // switched off on another device
        known = undefined;
        return mine.clear();
      }
      if (!res.ok) refused = true;
      if (mine.get(key) === s) mine.delete(key);
    }
  }

  /** Sends scores, if the person switched the leaderboard on. The server keeps the best one. Nobody waits for it. */
  function submit(...scores: Score[]): Promise<void> {
    if (!signedIn()) return Promise.resolve();
    for (const s of scores) {
      const key = `${s.game}/${s.board}`;
      const waits = unsent.get(key);
      if (
        waits &&
        s.better &&
        (s.better === 'high' ? waits.score >= s.score : waits.score <= s.score)
      )
        continue;
      unsent.set(key, s);
    }
    return (sending = sending.then(sendAll).catch(console.error));
  }

  return {
    joined,
    submit,
    /** Switches it on, for the scores from now on. */
    async join() {
      const mine = unsent;
      const res = await reach(apiUrl('/leaderboards/@me'), { method: 'PUT' });
      if (!res.ok) return fail(res, 'Could not switch the leaderboard on');
      if (mine !== unsent) return; // the session has ended meanwhile
      unsent.clear();
      known = Promise.resolve(true);
    },
    /** Sends the best scores of this device, once the person has said that they are theirs. */
    async add(bests: Score[]) {
      refused = false;
      await submit(...bests);
      if (unsent.size) throw new Error('Not all of them could be sent. Try again in a minute.');
      if (!(await joined())) throw new Error('The leaderboard was switched off on another device.');
      if (refused) throw new Error('The server did not take all of them.');
    },
    /** Switches it off. The server deletes the scores. */
    async leave() {
      const mine = unsent;
      unsent.clear();
      const res = await reach(apiUrl('/leaderboards/@me'), { method: 'DELETE' });
      if (!res.ok) return fail(res, 'Could not switch the leaderboard off');
      if (mine !== unsent) return; // the session has ended meanwhile
      known = Promise.resolve(false);
    },
    /** The session has ended: what waits, and what is known about the account, is not for whoever signs in next. */
    forget() {
      unsent.clear(); // `sendAll` may be in the middle of it
      unsent = new Map();
      known = undefined;
    },
    async ranking(game: GameId, board: string): Promise<Ranking> {
      const res = await reach(apiUrl(`/leaderboards/${game}/${board}`));
      if (!res.ok) return fail(res, 'Could not load the leaderboard');
      const { top, me } = Object((await res.json().catch(() => undefined)) ?? {});
      const place = (p: any) => Number.isFinite(p?.rank) && Number.isFinite(p?.score);
      return {
        top: (Array.isArray(top) ? top : [])
          .filter((p) => place(p) && typeof p.user?.username === 'string')
          .map((p) => ({ rank: p.rank, name: p.user.username, score: p.score })),
        me: place(me) ? { rank: me.rank, score: me.score } : undefined,
      };
    },
  };
}

export const leaderboard = createLeaderboard((url, init) => authFetch(url, init), hasSession);
onSessionEnd(leaderboard.forget);
