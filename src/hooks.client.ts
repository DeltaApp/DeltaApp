// the skeleton uses the app's tokens, so they load here rather than waiting for the root layout
import './app.scss';
import { initSession } from '$lib/api/session';
import { needsSkeleton, showBoot } from '$lib/boot';
import { decodes } from '$lib/links';
import type { ClientInit, HandleClientError } from '@sveltejs/kit/hooks';

// runs (and is awaited) before the first route loads, so every load can read the token synchronously
export const init: ClientInit = async () => {
  if (needsSkeleton(location.pathname)) showBoot();
  // SvelteKit fails half way on a hash like `#%`, and every link would then load the app anew
  if (!decodes(location.hash))
    history.replaceState(history.state, '', location.pathname + location.search);
  await initSession();
};

// what an error page or a mark on a message stands for is still reported like any other error of the page
export const handleError: HandleClientError = ({ kind, error }) => {
  if (kind === 'unknown') reportError(error);
};
