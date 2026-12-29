// The height of the screen the reader can actually see.
//
// `100dvh` follows the browser's own bars, but not always the soft keyboard: Chrome on Android resizes it only with
// `interactive-widget=resizes-content` (set in app.html), and Safari on iOS never does: the keyboard covers the
// bottom of the page and Safari scrolls the page to keep the focused box visible. On screens that lock the page the
// composer would end up under the keyboard or the header would be pushed out of view.
//
// While a screen is locked this keeps `--app-h` equal to the visual viewport when a keyboard has taken a real part of
// the screen, and leaves it unset otherwise so everything falls back to `100dvh`.

/** Pixels the keyboard (or a similar overlay) must take before the visual viewport is used instead of `100dvh`. */
export const KEYBOARD_MIN = 80;

/** The height to use instead of `100dvh`, or null to keep `100dvh`. */
export function appHeight(layoutHeight: number, visualHeight: number | undefined): number | null {
  if (!visualHeight || !Number.isFinite(visualHeight)) return null;
  return layoutHeight - visualHeight >= KEYBOARD_MIN ? Math.round(visualHeight) : null;
}

/** Starts following the visual viewport; returns the function that stops and clears it. */
export function followViewport(
  win: Window | undefined = typeof window === 'undefined' ? undefined : window,
): () => void {
  const vv = win?.visualViewport;
  if (!win || !vv) return () => {};
  const root = win.document.documentElement;
  const update = () => {
    const h = appHeight(win.innerHeight, vv.height);
    if (h === null) root.style.removeProperty('--app-h');
    else root.style.setProperty('--app-h', `${h}px`);
    // Safari scrolls the page to show the focused box; a locked page has nothing to scroll to
    if (h !== null && (win.scrollY || vv.offsetTop)) win.scrollTo(0, 0);
  };
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
  update();
  return () => {
    vv.removeEventListener('resize', update);
    vv.removeEventListener('scroll', update);
    root.style.removeProperty('--app-h');
  };
}
