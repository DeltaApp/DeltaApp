import { isTauri } from '@tauri-apps/api/core';
import { redirect } from '@sveltejs/kit';
import type { PageLoad } from './$types';

/** A window of the desktop app. In a browser there is nothing to show, and a link in a message can lead here. */
export const load: PageLoad = () => {
  if (!isTauri()) return redirect(302, '/');
};
