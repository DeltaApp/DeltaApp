// Where a link in a message may go. Message text comes from other people, so only web and mail links are
// followed: a `javascript:` or `data:` target is shown as plain text instead of becoming a link.

const ALLOWED = new Set(['http:', 'https:', 'mailto:']);
/** hosts of our own sites: their links open inside the app instead of a new window */
const OWN_HOSTS = ['deltaapp.net', 's.ily.cat', 'tauri.localhost'];

export type LinkTarget = { href: string; internal: boolean };

/** `raw` is resolved against `here` (the page's address). Returns nothing for a link that must not be followed. */
export function linkTarget(raw: string, here: string): LinkTarget | undefined {
  let url: URL;
  let page: URL;
  try {
    page = new URL(here);
    url = new URL(raw, page);
  } catch {
    return undefined;
  }
  if (!ALLOWED.has(url.protocol)) return undefined;
  const internal =
    url.protocol !== 'mailto:' && (url.origin === page.origin || OWN_HOSTS.includes(url.hostname));
  return { href: url.href, internal };
}
