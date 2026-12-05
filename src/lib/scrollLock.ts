// Some screens scroll inside their own panes (direct messages, the channel chat), so the page itself must not
// scroll there. This puts a class on <html> (the CSS is in app.scss) and takes it off again; other routes are
// never touched, so Settings, Donate and Terms keep scrolling.
//
// Calls are counted per class: when one route replaces another, SvelteKit may mount the new screen before it
// destroys the old one, and a plain add/remove pair would then unlock the screen that is showing.

import { followViewport } from './viewport';

export type PageLock = 'dm-lock' | 'chat-lock';

const held = new Map<PageLock, number>();
let stopFollowing: (() => void) | undefined;

/** Locks the page scroll. Returns the function that releases this lock (calling it twice is harmless). */
export function lockPageScroll(name: PageLock): () => void {
  if (typeof document === 'undefined') return () => {};
  held.set(name, (held.get(name) ?? 0) + 1);
  document.documentElement.classList.add(name);
  stopFollowing ??= followViewport(); // keep the screen above the soft keyboard while any screen is locked
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const left = (held.get(name) ?? 1) - 1;
    if (left > 0) return void held.set(name, left);
    held.delete(name);
    document.documentElement.classList.remove(name);
    if (!held.size) {
      stopFollowing?.();
      stopFollowing = undefined;
    }
  };
}
