import { normalizeServer, OFFICIAL_SERVER } from './api/host';

// Where a link in a message may go. Message text comes from other people, so only web and mail links are
// followed: a `javascript:` or `data:` target is shown as plain text instead of becoming a link.

const ALLOWED = new Set(['http:', 'https:', 'mailto:']);
/** Delta's own sites. A page that belongs to Delta's server opens their links itself; elsewhere the same ids mean other channels. */
export const DELTA_SITES = ['deltaapp.net', 's.ily.cat', 'tauri.localhost'];
/** The pages a link may open in the app: they only show something, unlike /auth/logout. Exactly them, as for any other address
    SvelteKit loads the whole page anew, and a sign-in that is kept in memory would be gone. */
const PAGES = /^\/(channels(\/[^/]+){1,3}|dm(\/[^/]+)?|join\/[^/]+|settings|donate|terms)\/?$/;

/** `path`: the page of this app it leads to. Without it the link belongs in the browser. */
export type LinkTarget = { href: string; path?: string };

/**
 * What a link shows: its address as it was typed, but only if that begins with where the link leads (`href`). Some letters are
 * blank or look like a slash, so "https://google.com" can go on with ".evil.example" far below. Characters that can't be seen
 * are written out.
 */
export function linkText(target: string, href?: string): string {
  const real = href && new URL(href);
  const text =
    !real || target.toLowerCase().startsWith(`${real.protocol}//${real.host}`) ? target : real.href;
  return text.replace(/[\p{Cc}\p{Cf}]/gu, encodeURIComponent);
}

/**
 * Where a link that opens the app leads: `deltaapp://open/<path>`, and on Android `https://deltaapp.net/<path>` (see
 * AndroidManifest.xml). Any website and any other app can send one, with any address. Nothing for what is not one of `PAGES`.
 */
export function deepLinkPath(link: string): string | undefined {
  try {
    const url = new URL(link);
    if (url.protocol !== 'deltaapp:' && (url.protocol !== 'https:' || url.host !== 'deltaapp.net'))
      return undefined;
    // read it the way the browser will: there, unlike in a deltaapp: link, `\` is a slash and `\..` goes up
    const { pathname, search } = new URL(url.pathname + url.search, 'http://localhost');
    decodeURI(pathname); // throws for one that no page can be found for
    return PAGES.test(pathname) ? pathname + search : undefined;
  } catch {
    return undefined;
  }
}

/** false for a hash like `#%`, which SvelteKit fails half way on */
export function decodes(hash: string): boolean {
  try {
    decodeURIComponent(hash);
    return true;
  } catch {
    return false;
  }
}

/** The part of an address the app goes to. Without the hash in the chat, where nothing would take it away again. */
export const pagePath = ({ pathname, search, hash }: URL) =>
  pathname + search + (/^\/(channels|dm)(\/|$)/.test(pathname) || !decodes(hash) ? '' : hash);

/**
 * The server a link that opens the app is about, as `?server=` in it says. Without that it is about Delta's own, also for
 * https://deltaapp.net/…. Nothing for pages that are the same everywhere, and for an invite that names its server itself.
 */
export function deepLinkServer(link: string): string | undefined {
  const path = deepLinkPath(link);
  if (
    !path ||
    !/^\/(channels|dm|join\/[^/@]+\/?($|\?))/.test(decodeURIComponent(path.split('?')[0]))
  )
    return undefined;
  return (
    normalizeServer(new URL(link).searchParams.get('server') ?? OFFICIAL_SERVER) ?? OFFICIAL_SERVER
  );
}

/** Where somebody who is not signed in is sent from the page `url`: to sign in, and then on to that page. */
export const signInFor = ({ pathname, search }: URL) =>
  PAGES.test(pathname) ? `/?to=${encodeURIComponent(pathname + search)}` : '/';

/** Where signing in at `url` leads. Anybody can write such an address too, so it goes by the rules of `deepLinkPath`. */
export const afterSignIn = ({ searchParams }: { searchParams: Pick<URLSearchParams, 'get'> }) =>
  deepLinkPath(`deltaapp://open${searchParams.get('to') ?? ''}`) ?? '/app';

/** `raw` is resolved against `here` (the page's address), `own` are other hosts to open here. Returns nothing for a link that must not be followed. */
export function linkTarget(raw: string, here: string, own = DELTA_SITES): LinkTarget | undefined {
  let url: URL;
  let page: URL;
  try {
    page = new URL(here);
    url = new URL(raw, page);
  } catch {
    return undefined;
  }
  if (!ALLOWED.has(url.protocol)) return undefined;
  if (url.username || url.password) return undefined; // https://google.com@evil.example reads like google.com
  const internal =
    url.protocol !== 'mailto:' && (url.origin === page.origin || own.includes(url.hostname));
  // older versions of our site sign out there, so a link someone else wrote must not lead there
  if (internal && /^\/+(%61|a)(%75|u)(%74|t)(%68|h)(\/|%2f|$)/i.test(url.pathname))
    return undefined;
  const path = internal && PAGES.test(url.pathname) ? pagePath(url) : undefined;
  return { href: url.href, path };
}
