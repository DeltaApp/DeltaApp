import { initSession } from '$lib/api/session';
import type { ClientInit } from '@sveltejs/kit';

// runs (and is awaited) before the first route loads, so every load can read the token synchronously
export const init: ClientInit = async () => {
  await initSession();
};
