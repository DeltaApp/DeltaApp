<script lang="ts">
  import { appearance } from '$lib/store.svelte';
  import { scanImage } from '$lib/api/nsfw/scanner';
  import ScanSeal from '$lib/components/ScanSeal.svelte';

  let {
    src,
    alt,
    width,
    height,
  }: { src: string; alt: string; width?: number; height?: number } = $props();

  // scanning is opt-in (Settings > Privacy); with it off this is a plain image
  const scanning = $derived(!!$appearance?.scanImages);

  // scanning: waiting on the model | clear | flagged | blocked: the server does not allow
  // reading pixels (no CORS), so the image is shown but could not be checked
  let phase = $state<'scanning' | 'clear' | 'flagged' | 'blocked'>('scanning');
  let revealed = $state(false);
  let cors = $state(true);

  async function check(img: HTMLImageElement) {
    phase = 'scanning';
    const result = await scanImage(img);
    // an unreadable result is shown as-is, never labelled clear
    phase = result === 'error' ? 'blocked' : result;
  }

  function onload(e: Event) {
    if (scanning && cors) check(e.currentTarget as HTMLImageElement);
  }

  function onerror() {
    // CORS refusal looks like a load error: retry once without it so the image still displays
    if (cors) {
      cors = false;
      phase = 'blocked';
    }
  }

  const hidden = $derived(scanning && (phase === 'scanning' || (phase === 'flagged' && !revealed)));
</script>

<span class="wrap" class:hidden>
  <img
    {src}
    {alt}
    {width}
    {height}
    loading="lazy"
    crossorigin={scanning && cors ? 'anonymous' : undefined}
    {onload}
    {onerror}
  />
  {#if scanning && phase === 'flagged' && !revealed}
    <span class="cover">
      <ScanSeal state="flagged" />
      <button type="button" class="reveal" onclick={() => (revealed = true)}>Show image</button>
    </span>
  {:else if scanning && phase === 'scanning'}
    <span class="cover" aria-live="polite"><ScanSeal state="scanning" /></span>
  {/if}
  {#if scanning && phase === 'blocked'}
    <small class="note">Couldn't check this image on this device.</small>
  {/if}
</span>

<style>
  .wrap {
    position: relative;
    display: inline-block;
    max-width: min(100%, 420px);
  }
  img {
    display: block;
    max-width: 100%;
    height: auto;
    border-radius: var(--radius-lg);
    border: 1px solid var(--rule);
    pointer-events: none;
  }
  .hidden img {
    filter: blur(28px) brightness(0.7);
    /* keep the blurred edge inside the frame */
    clip-path: inset(0 round var(--radius-lg));
  }
  .cover {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    color: var(--text-color);
  }
  .reveal {
    min-height: 36px;
    padding: 0 14px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    font-weight: 600;
  }
  .reveal:hover {
    border-color: var(--muted);
  }
  .note {
    display: block;
    margin-top: 4px;
    color: var(--muted);
    font-size: var(--fs-label);
  }
</style>
