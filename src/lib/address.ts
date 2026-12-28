// Names that hold on every Delta server. A person is `noro@b.example`, a server (a "guild" in the API) is `g123@b.example`: its
// id at home, then the domain. What is read here was typed, pasted or sent by somebody, so anything can be in it.

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
/** The form of a domain, as in ValidDomain of the server. A port is only there on test machines. */
export const DOMAIN = `(?:${LABEL}\\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?(?::[1-9]\\d{0,4})?`;
const domain = new RegExp(`^${DOMAIN}$`);
const guild = new RegExp(`^(g\\d{1,20})(?:@(${DOMAIN}))?$`);

export const isDomain = (text: string) => text.length <= 221 && domain.test(text);

/** Whether a domain is `above` or belongs to it: whoever has a domain can make any number of names below it. */
export const isBelow = (domain: string, above: string) =>
  domain === above || domain.endsWith(`.${above}`);

/** `domain`: the server lives there. `host`: all we know is a link to a website, which can have another name than its server. */
export type Invite = { id: string; domain?: string; host?: string };

const readAddress = (text: string): Invite | undefined => {
  const [, id, at] = guild.exec(text.toLowerCase()) ?? [];
  return id ? { id, ...(at && { domain: at }) } : undefined;
};

/** Which server somebody means: an id, an address, an invite link, or a link to one of its channels. */
export function readInvite(text: string): Invite | undefined {
  const input = text.trim();
  if (input.length > 2000) return undefined;
  const address = readAddress(input);
  if (address) return address;
  const typed = /^\/?(?:channels\/)?(g\d{1,20})\//.exec(input);
  if (typed) return { id: typed[1] };
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(input) ? input : `https://${input}`);
    if (!['https:', 'http:', 'deltaapp:'].includes(url.protocol) || url.username || url.password)
      return undefined;
    const [, page, what] =
      /^\/(join|channels)\/([^/]+)(?:\/[^/]+){0,2}\/?$/.exec(url.pathname) ?? [];
    const found = page && readAddress(decodeURIComponent(what));
    if (!found || found.domain) return found || undefined;
    // a link that opens the app names its server, and one without means Delta's own
    const host =
      url.protocol === 'deltaapp:' ? (url.searchParams.get('server') ?? 'deltaapp.net') : url.host;
    return url.protocol === 'deltaapp:' && !isDomain(host) ? undefined : { ...found, host };
  } catch {
    return undefined;
  }
}

export const inviteLink = (web: string, address: string) => `${web}/join/${address}`;

/** What people on any server need to join this one. */
export const addressOf = (
  g: { id: string; domain?: string; address?: string },
  ownDomain: string,
) => (g.domain ? g.address : `${g.id}@${ownDomain}`);

/** Somebody's name in two parts. People from here have no domain, whatever their name looks like. */
export function splitName({ username, domain }: { username: string; domain?: string }): {
  name: string;
  domain?: string;
} {
  if (!domain) return { name: username };
  return {
    name: username.endsWith(`@${domain}`) ? username.slice(0, -domain.length - 1) : username,
    domain,
  };
}

/**
 * Somebody's name on one line of plain text, such as a title or a notification, which are cut off at their end. A domain that is
 * too long loses its beginning, never its end: that is who owns it, and anybody can put anything before it.
 */
export function shortName(user: { username: string; domain?: string }): string {
  const { name, domain } = splitName(user);
  return domain ? `${name}@${domain.length > 30 ? `…${domain.slice(-29)}` : domain}` : name;
}

/** A name that another server gave, on one line and without what can't be seen, turns the text around or draws over its surroundings. */
export function plainName(text: unknown, max = 100): string {
  if (typeof text !== 'string') return '';
  const seen = text
    .replace(/[\s\u2800]+/g, ' ') // an empty braille pattern looks like a space
    .replace(/(?![\u200c\u200d\ufe0e\ufe0f])[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '') // some scripts and emoji need these four
    .replace(/(\p{M}{3})\p{M}+/gu, '$1')
    .replace(/^[\s\u200c\u200d\ufe0e\ufe0f]+|[\s\u200c\u200d]+$/g, '');
  return [...seen].slice(0, max).join('');
}
