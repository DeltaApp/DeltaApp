/** How long the server may take to answer when something else waits behind it, such as the next messages. */
export const PATIENCE = 30_000;

/** Waits for `work` until `signal` ends it, also for what no signal can end, like the wait for a new access token. */
export const within = <T>(signal: AbortSignal, work: Promise<T>): Promise<T> =>
  Promise.race([
    work,
    new Promise<never>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason)),
    ),
  ]);
