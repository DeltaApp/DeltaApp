import { flushSync, mount, unmount } from 'svelte';
import { on } from 'svelte/events';
import { MediaQuery } from 'svelte/reactivity';
import { page } from '$app/state';
import { navFits } from '$lib/drawers.svelte';
import { leaderboard } from './leaderboard';
import { playing } from './now.svelte';
import { games } from './registry';
import Stage from './Stage.svelte';
import { createStore, PREFIX, type Trouble } from './storage';
import type { Game, GameApi, GameId } from './types';

// The game that is running. It is mounted once, into an element that is then put wherever it shows: on the page, into the small
// window or into the picture-in-picture window. So moving it loses nothing: it is still the same game.

const status = $state<{
  /** it is somewhere on a screen */
  seated: boolean;
  /** the tab is hidden */
  hidden: boolean;
  /** a dialog of the app is open, and nothing else can be reached */
  modal: boolean;
  /** the person is busy outside the game, for example with a message */
  away: boolean;
  /** the focus is in a text field outside the game */
  typing: boolean;
  /** why nothing is being stored */
  trouble?: Trouble;
  /** the game that was closed here because another tab went on with it, or deleted it */
  elsewhere?: GameId;
  /** goes up when saves or best scores change, for the overview */
  changes: number;
}>({ seated: false, hidden: false, modal: false, away: false, typing: false, changes: 0 });

export const store = createStore(
  () => localStorage,
  (t) => (status.trouble = t),
);

let game: Game | undefined;
let host: HTMLElement | undefined;
let stage: ReturnType<typeof mount> | undefined;
let unwatch = () => {};
let pip: Window | undefined;

const low = new MediaQuery('(max-height: 479px) and (min-width: 481px)');
/** Too little room for a window over the chat: it gets a part of the screen for itself, below the chat or beside it. */
export const dock = () => (low.current ? 'side' : navFits.current ? undefined : 'bottom');
/** Only its bar shows: minimised, or docked while the person writes, as the keyboard needs the room. */
export const folded = () => playing.small || (status.typing && !!dock());

function paused() {
  if (!status.seated || (game?.live && status.away)) return true;
  if (playing.where === 'pip') return false; // it shows whatever happens to the tab
  return status.hidden || status.modal || (playing.where === 'window' && folded());
}

/** What the overview tells about a game. Reactive. */
export function summary(id: GameId) {
  void status.changes;
  return { running: store.saved(id).running, bests: store.bests(id) };
}
/** Every best score on this device that has a board, for the leaderboard. Reactive. */
export const allBests = () =>
  games.flatMap(({ id, boards }) =>
    Object.entries(summary(id).bests).flatMap(([board, score]) =>
      Object.hasOwn(boards, board) ? { game: id, board, score } : [],
    ),
  );
/** Another tab went on with this game or deleted it, so it was closed here. Reactive. */
export const isElsewhere = (id: GameId) => status.elsewhere === id;
/** Saves or best scores were changed by something else, like another tab. */
export const refresh = () => void status.changes++;

function apiFor({ id }: Game, mine: HTMLElement): GameApi {
  // a timer that a closed game forgot must not bring back what the person has just deleted
  const open = () => host === mine;
  return {
    load: <T>() => store.saved(id).data as T | undefined,
    save: (value, running = true) => void (open() && store.save(id, value, running)),
    get paused() {
      return paused();
    },
    record(board, score, better) {
      if (!open()) return false;
      // also when it is no best on this device: that one may be somebody else's
      void leaderboard.submit({ game: id, board, score, better });
      if (!store.record(id, board, score, better)) return false;
      refresh();
      return true;
    },
    best(board) {
      void status.changes;
      return store.bests(id)[board];
    },
  };
}

/** Starts a game on the games page, or brings it there. One at a time: another one that is running is closed first. */
export function open(next: Game) {
  if (playing.id === next.id) {
    if (playing.where === 'window') moveTo('page');
    return;
  }
  close();
  game = next;
  host = document.createElement('div');
  host.className = 'games game-host';
  // the chat jumps to its message box on any letter, and its lists follow swipes, wherever they happen
  for (const type of ['keydown', 'touchstart'])
    host.addEventListener(type, (e) => e.stopPropagation());
  // Svelte listens on the element it mounts into, so this has to be one further in: it hears an event before that is stopped
  const target = host.appendChild(document.createElement('div'));
  target.style.display = 'contents';
  Object.assign(playing, { id: next.id, where: 'page', small: false });
  status.elsewhere = undefined;
  unwatch = watch();
  stage = mount(Stage, {
    target,
    props: {
      game: next,
      api: apiFor(next, host),
      lost: store.saved(next.id).lost,
      forget: () => store.put(next.id, undefined),
      onready: () => focusGame(false),
      get trouble() {
        return status.trouble;
      },
    },
  });
}

/** Closes the game. `keep`: with what it saves at the end. */
export function close(keep = true) {
  if (!host || !stage) return;
  const [el, last] = [host, stage];
  if (keep) lift();
  else host = undefined;
  void unmount(last);
  el.remove();
  store.flush();
  host = stage = game = undefined;
  unwatch();
  playing.id = undefined;
  status.seated = false;
  refresh();
  pip?.close();
  pip = undefined;
}

/** Deletes the saves and best scores of all games. Throws when the browser does not allow it. */
export function forgetAll() {
  close(false);
  store.clear();
  status.trouble = undefined;
  refresh();
}

/** Takes the game off the screen. It is paused until it is somewhere again, so it stops what it does and saves. */
function lift() {
  status.seated = false;
  flushSync();
  host!.remove();
}

function moveTo(where: typeof playing.where) {
  lift();
  playing.where = where;
}

/** The place of the running game on the page or in the small window: `<div {@attach seat}>`. */
export function seat(el: HTMLElement) {
  if (!host) return;
  el.append(host);
  status.seated = true;
  focusGame();
  return () => {
    if (host?.parentElement === el) status.seated = false;
  };
}

/** Gives the keys to the game. `take`: also when something else has the focus. */
export function focusGame(take = true) {
  const doc = host?.ownerDocument;
  if (!doc || (!take && doc.activeElement !== doc.body && !host!.contains(doc.activeElement)))
    return;
  const keys = host!.querySelector<HTMLElement>('[data-keys]');
  (keys?.querySelector<HTMLElement>('[data-first]') ?? keys)?.focus({ preventScroll: true });
}

/** Into the small window. Its code comes first: without it the game would be nowhere. */
export async function toWindow() {
  await import('./Floating.svelte');
  if (host) moveTo('window');
}

// ---- picture-in-picture ------------------------------------------------------------------------------------

type PipApi = { requestWindow(size?: { width: number; height: number }): Promise<Window> };
const pipApi = (globalThis as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
/** Chrome and Edge on a computer have it. Where it is missing there is no button for it. */
export const canPip = !!pipApi;

/** Into a window of the browser that stays on top of all others. The browser allows it only right after a click. */
export async function toPip() {
  const win = await pipApi!.requestWindow({ width: 360, height: 460 });
  if (!host) return win.close();
  void import('./Floating.svelte'); // the game may come back there
  for (const el of document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"], style')) {
    const copy = el.cloneNode(true) as HTMLLinkElement;
    if (el.href) copy.href = el.href; // the full address, as the new document has none of its own
    win.document.head.append(copy);
  }
  win.document.documentElement.lang = document.documentElement.lang;
  win.document.title = game!.name;
  win.document.body.className = 'games game-pip';
  moveTo('pip');
  pip = win;
  win.document.body.append(host);
  status.seated = true;
  follow(win);
  focusGame();
  // closed by the person or by the browser, which looks the same: the game comes back
  win.addEventListener('pagehide', () => pip === win && fromPip(), { once: true });
}

/** Back from picture-in-picture: to its page if that is open, or into the small window. */
export function fromPip() {
  if (!pip) return;
  const win = pip;
  pip = undefined;
  if (host)
    moveTo(
      page.route.id === '/games' && page.url.searchParams.get('play') === playing.id
        ? 'page'
        : 'window',
    );
  win.close();
}

// ---- what else is going on ---------------------------------------------------------------------------------

const outside = (t: unknown) => !host?.contains(t as Node | null);
const writes = (t: unknown) =>
  t instanceof HTMLElement &&
  outside(t) &&
  (t.isContentEditable || t.matches('textarea, input:not([type=checkbox], [type=radio])'));
const lookForDialogs = () =>
  (status.modal = [...document.querySelectorAll('dialog:modal')].some(outside));

/**
 * Notices when the person turns to something else in this window, and when they come back to the game. With Svelte's own
 * `on`: an element that Svelte takes away while it has the focus sends its focusout in the middle of an update.
 */
function follow(win: Window, signal?: AbortSignal) {
  const doc = win.document;
  const turned = (e: Event) => {
    status.away = outside(e.target);
    status.typing = writes(doc.activeElement);
    lookForDialogs();
  };
  on(doc, 'pointerdown', turned, { signal, capture: true });
  on(doc, 'focusin', turned, { signal, capture: true });
  on(doc, 'focusout', (e) => (status.typing = writes(e.relatedTarget)), { signal, capture: true });
  on(win, 'blur', () => (status.away = true), { signal });
}

/** Everything that pauses a game, for as long as one is open. */
function watch() {
  const stop = new AbortController();
  const { signal } = stop;
  Object.assign(status, { hidden: document.hidden, away: false, typing: false });
  lookForDialogs();
  follow(window, signal);
  const dialogs = new MutationObserver(lookForDialogs);
  dialogs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'] });

  // the page may never come back from this, so the game saves now
  const settle = () => {
    flushSync();
    store.flush();
  };
  document.addEventListener(
    'visibilitychange',
    () => ((status.hidden = document.hidden), settle()),
    { signal },
  );
  window.addEventListener('pagehide', () => ((status.seated = false), settle()), { signal });
  window.addEventListener('pageshow', () => (status.seated = !!host?.isConnected), { signal });
  // two tabs with the same game would overwrite each other's save, and one of them would bring back what the other deleted
  const { id } = game!;
  const taken = (e: StorageEvent) => {
    if (e.key !== PREFIX + id) return;
    store.drop(id);
    close(false);
    status.elsewhere = id;
  };
  window.addEventListener('storage', taken, { signal });
  return () => {
    stop.abort();
    dialogs.disconnect();
  };
}
