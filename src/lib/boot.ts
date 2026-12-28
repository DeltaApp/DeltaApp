import { mount, unmount } from 'svelte';
import AppSkeleton from '$lib/components/AppSkeleton.svelte';

// SvelteKit mounts nothing until the first route's data has loaded. This puts the real AppSkeleton
// component on screen the moment the client starts (hooks.client.ts), and the root layout removes it
// once the app has rendered its own copy in the same place.
/** Only the chat routes wait on several requests before they can render; Settings, Donate, Terms etc. don't. */
export const needsSkeleton = (pathname: string) => /^\/(channels|dm|join|app)(\/|$)/.test(pathname);

let host: HTMLDivElement | undefined;
let instance: ReturnType<typeof mount> | undefined;

export function showBoot() {
  if (host || typeof document === 'undefined') return;
  host = document.createElement('div');
  document.body.appendChild(host);
  instance = mount(AppSkeleton, { target: host });
}

export function hideBoot() {
  if (!host) return;
  if (instance) unmount(instance);
  host.remove();
  host = instance = undefined;
}
