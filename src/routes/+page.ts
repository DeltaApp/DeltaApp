import { hasSession } from '$lib/api/session';
import { afterSignIn } from '$lib/links';
import { redirect } from '@sveltejs/kit';

export const load = async ({ url }: { url: URL }) => {
  if (hasSession()) return redirect(302, afterSignIn(url));

  return;
};
