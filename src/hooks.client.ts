// the skeleton uses the app's tokens, so they load here rather than waiting for the root layout
import './app.scss';
import 'virtual:uno.css';
import { initSession } from '$lib/api/session';
import { needsSkeleton, showBoot } from '$lib/boot';
import type { ClientInit } from '@sveltejs/kit';

// runs (and is awaited) before the first route loads, so every load can read the token synchronously
export const init: ClientInit = async () => {
  if (needsSkeleton(location.pathname)) showBoot();
  await initSession();
};
