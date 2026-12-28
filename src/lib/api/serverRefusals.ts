/** `::1`, `[2001:db8::1]:8443`, `https://[2001:db8::1]` */
const IPV6 = /^\s*([a-z][a-z0-9+.-]*:\/\/)?\[?[0-9a-f]*:[0-9a-f]*:/i;

/** Why the app could not add a server: what `server_add` fails with (src-tauri/src/servers.rs). `invalid` gets what was typed. */
export const REFUSED: Record<string, (host: string) => string> = {
  invalid: (typed) =>
    IPV6.test(typed)
      ? "An IPv6 address does not work: the rule that keeps Delta to your servers can't name one. Enter the domain of the server, such as chat.example.org."
      : 'That is not a server address. Enter a domain, such as chat.example.org.',
  insecure: (h) =>
    `http:// is not encrypted: anyone on the way could read your password and messages. Enter ${h} without it.`,
  not_found: (h) => `There is no server at ${h}. Check the spelling, and that you are online.`,
  unreachable: (h) => `${h} doesn't answer. It may be down. Try again later.`,
  certificate: (h) =>
    `${h} can't prove that it is ${h}: its certificate is not valid. Whoever runs it has to fix that.`,
  not_delta: (h) =>
    `${h} is there, but it is not a Delta server. Ask whoever runs your server for its address.`,
  too_old: (h) =>
    `The Delta server at ${h} is too old for this app. Ask whoever runs it to update it.`,
  too_new: (h) =>
    `The Delta server at ${h} is newer than this app. Update the app, then try again.`,
  wait: () => 'The app does not ask again right away. Wait a little, then try again.',
  declined: () => '',
};
