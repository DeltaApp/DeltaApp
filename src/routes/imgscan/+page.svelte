<script lang="ts">
  import { onMount } from 'svelte';
  import { NSFWClient } from '$lib/api/nsfw/nsfw.client';
  import { fileToImageData } from '$lib/api/nsfw/utils';
  import ScanSeal from '$lib/components/ScanSeal.svelte';
  import { inc, observe } from '$lib/api/metrics';

  let worker: NSFWClient;
  let preview = $state<string | null>(null);
  let scanning = $state(false);
  let ready = $state(false);
  let outcome = $state<'clear' | 'flagged' | null>(null);
  let failed = $state(false);
  let startedAt = 0;

  onMount(() => {
    worker = new NSFWClient();

    worker.onResult = (predictions) => {
      scanning = false;

      const porn = predictions.find((p) => p.className === 'Porn')?.probability ?? 0;
      const hentai = predictions.find((p) => p.className === 'Hentai')?.probability ?? 0;
      const sexy = predictions.find((p) => p.className === 'Sexy')?.probability ?? 0;

      const score = porn + hentai + sexy;

      outcome = score > 0.7 ? 'flagged' : 'clear';

      observe('delta_image_scan_duration_seconds', (performance.now() - startedAt) / 1000);
      inc('delta_image_scans_total', { result: outcome });
    };

    const checkReady = setInterval(() => {
      if (worker.ready) {
        ready = true;
        clearInterval(checkReady);
      }
    }, 100);

    return () => clearInterval(checkReady);
  });

  async function handleFile(file: File) {
    preview = URL.createObjectURL(file);
    outcome = null;
    failed = false;
    scanning = true;
    startedAt = performance.now();

    try {
      const imageData = await fileToImageData(file);
      worker.scan(imageData);
    } catch {
      scanning = false;
      failed = true;
      inc('delta_image_scans_total', { result: 'error' });
    }
  }
</script>

<svelte:head>
  <title>Image scanner · Delta</title>
</svelte:head>

<main class="scanner">
  <h1>Image scanner</h1>
  <p class="lede">
    The image is classified by a model that runs in this app. It is not uploaded anywhere.
  </p>

  {#if !ready}
    <p class="note" role="status">Loading the on-device model…</p>
  {/if}

  <div class="field">
    <label for="file">Choose an image</label>
    <input
      id="file"
      type="file"
      accept="image/*"
      disabled={!ready}
      onchange={(e) => {
        const file = e.currentTarget.files?.item(0);
        if (file) handleFile(file);
      }}
    />
  </div>

  {#if failed}
    <p class="form-error" role="alert">This file could not be read as an image. Try another one.</p>
  {/if}

  {#if preview}
    <figure>
      <img src={preview} alt="Selected file preview" />
      <figcaption>
        {#if scanning}
          <ScanSeal state="scanning" />
        {:else if outcome}
          <ScanSeal state={outcome} />
        {/if}
      </figcaption>
    </figure>
  {/if}
</main>

<style>
  .scanner {
    display: flex;
    flex-direction: column;
    gap: 16px;
    max-width: 560px;
    margin: 0 auto;
    padding: 32px 16px;
  }
  h1 {
    margin: 0;
    font-size: var(--fs-display);
    font-weight: 800;
  }
  .lede,
  .note {
    margin: 0;
    color: var(--muted);
  }
  figure {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin: 0;
  }
  img {
    max-width: 100%;
    max-height: 60dvh;
    object-fit: contain;
    align-self: flex-start;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  figcaption {
    min-height: 30px;
  }
  input[type='file'] {
    padding: 8px 0;
  }
  input[type='file']:disabled {
    opacity: 0.5;
  }
</style>
