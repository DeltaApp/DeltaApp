import { get } from 'svelte/store';
import { MediaQuery } from 'svelte/reactivity';
import { appearance, membersmenu, sidemenu } from '$lib/store.svelte';

/** Room for the channel list beside the chat. Without it the servers and channels slide over the chat together. */
export const navFits = new MediaQuery('min-width: 701px');
/** Room for the member list beside the chat. */
export const membersFit = new MediaQuery('min-width: 1100px');

/** Only for windows too narrow to show them beside the chat; there the choice is remembered in `appearance`. */
export const drawers = $state({ nav: false, members: false });

export function toggleNav() {
  if (navFits.current) appearance.update((a) => ({ ...a, sideMenuPinned: !a?.sideMenuPinned }));
  else drawers.nav = !drawers.nav;
}

export function toggleMembers() {
  if (membersFit.current) appearance.update((a) => ({ ...a, membersHidden: !a?.membersHidden }));
  else drawers.members = !drawers.members;
}

export function closeDrawers() {
  drawers.nav = false;
  drawers.members = false;
}

/**
 * For a list that can slide in: it takes the focus when it opens, and when it closes gives it back to the button that opens it
 * (the one with its id in `aria-controls`). Otherwise the keyboard would be left behind the list, or nowhere.
 */
export const takesFocus = (slides: boolean, open: boolean) => (list: HTMLElement) => {
  if (!slides) return;
  const to = open
    ? (list.querySelector<HTMLElement>('[aria-current=page]') ??
      list.querySelector<HTMLElement>('a, button'))
    : list.contains(document.activeElement) &&
      document.querySelector<HTMLElement>(`[aria-controls="${list.id}"]`);
  if (to) to.focus({ preventScroll: true });
};

const SLOP = 8; // px before a touch counts as a swipe
const FLICK_MS = 300;

/** Swipes on touch screens: from left to right opens the servers and channels, from right to left the members. */
export function followSwipes(): () => void {
  let from: { x: number; y: number; at: number } | undefined;
  let moving: { el: HTMLElement; which: 'nav' | 'members'; shut: number; dx: number } | undefined;

  const pick = (dx: number) => {
    const which = drawers.nav ? 'nav' : drawers.members ? 'members' : dx > 0 ? 'nav' : 'members';
    const el = get(which === 'nav' ? sidemenu : membersmenu);
    if (!el || (which === 'nav' ? navFits : membersFit).current) return;
    return { el, which, shut: which === 'nav' ? -el.offsetWidth : el.offsetWidth, dx } as const;
  };

  function start(e: TouchEvent) {
    const t = e.changedTouches[0];
    // code blocks scroll sideways on their own
    from = (e.target as Element).closest?.('pre')
      ? undefined
      : { x: t.clientX, y: t.clientY, at: Date.now() };
    moving = undefined;
  }

  function move(e: TouchEvent) {
    if (!from) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - from.x;
    const dy = t.clientY - from.y;
    if (!moving) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
      const picked = Math.abs(dx) > Math.abs(dy) ? pick(dx) : undefined;
      if (!picked) return void (from = undefined);
      moving = { ...picked };
    }
    e.preventDefault();
    moving.dx = dx;
    const { el, which, shut } = moving;
    const x = (drawers[which] ? 0 : shut) + dx;
    el.style.transition = 'none';
    el.style.transform = `translateX(${Math.min(Math.max(x, Math.min(shut, 0)), Math.max(shut, 0))}px)`;
  }

  function end() {
    if (!from || !moving) return void (from = undefined);
    const { el, which, shut, dx } = moving;
    el.style.transition = '';
    el.style.transform = '';
    const toOpen = Math.sign(dx) !== Math.sign(shut);
    if (Date.now() - from.at < FLICK_MS || Math.abs(dx) > Math.abs(shut) / 2)
      drawers[which] = toOpen;
    from = moving = undefined;
  }

  document.addEventListener('touchstart', start, { passive: true });
  document.addEventListener('touchmove', move, { passive: false });
  document.addEventListener('touchend', end);
  document.addEventListener('touchcancel', end);
  return () => {
    document.removeEventListener('touchstart', start);
    document.removeEventListener('touchmove', move);
    document.removeEventListener('touchend', end);
    document.removeEventListener('touchcancel', end);
  };
}
