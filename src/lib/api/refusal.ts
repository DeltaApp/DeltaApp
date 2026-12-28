/** What the server says when it has nothing to explain: the name of the status. */
const BARE =
  /^(Bad Request|Unauthorized|Forbidden|Not Found|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout)$/;

/** Why the server refused, for people: in its own words, unless they are only the name of the status. */
export function refusal(status: number, said?: unknown): string {
  if (typeof said === 'string' && said && !BARE.test(said)) return said;
  if (status === 401) return 'You are signed out.';
  if (status === 403) return 'You are not allowed to do that.';
  if (status === 404) return 'That is not there any more.';
  if (status === 429) return 'Too many tries. Wait a minute and try again.';
  if (status >= 500) return 'The server had a problem. Try again in a moment.';
  return `That did not work (error ${status}). Try again later.`;
}
