<script lang="ts">
  import type { IUser } from '$lib/types/delta';

  const {
    author,
    size = 28,
  }: { author: Pick<IUser, 'avatar' | 'username'>; size?: number } = $props();

  // bundled mark: a missing avatar never triggers a request to a remote default image
  const FALLBACK = '/delta.svg';
  /** the picture that did not load: a new one gets its own chance */
  let broken = $state<string>();
  const src = $derived(author.avatar && author.avatar !== broken ? author.avatar : FALLBACK);
</script>

<img
  {src}
  alt=""
  height={size}
  width={size}
  class={['avatar', { mark: src === FALLBACK }]}
  style="width: {size}px; height: {size}px"
  loading="lazy"
  onerror={() => (broken = author.avatar ?? undefined)}
/>

<style>
  .avatar {
    flex: none;
    display: block;
    border-radius: 10px;
    background: var(--background-hover);
    object-fit: cover;
    user-select: none;
  }
  /* delta.svg is white: seat it on a dark tile so it reads in both themes */
  .avatar.mark {
    padding: 4px;
    box-sizing: border-box;
    background: #14151a;
    object-fit: contain;
  }
</style>
