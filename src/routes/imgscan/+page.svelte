<script lang="ts">
  import { scanImage } from '$lib/nsfw/scanner';
  import ScanSeal from '$lib/components/ScanSeal.svelte';

  let preview = $state<string>();
  let outcome = $state<'scanning' | 'clear' | 'flagged' | 'error' | 'unreadable'>();

  async function handleFile(file: File) {
    if (preview) URL.revokeObjectURL(preview);
    const src = (preview = URL.createObjectURL(file));
    outcome = 'scanning';
    const img = new Image();
    img.src = src;
    const result = await img.decode().then(
      () => scanImage(img),
      () => 'unreadable' as const,
    );
    if (src === preview) outcome = result; // or another file was chosen meanwhile
  }
</script>

<svelte:head>
  <title>Image scanner · Delta</title>
</svelte:head>

<main class="scanner">
  <p class="back"><a href="/app">← Back to chat</a></p>
  <h1>Image scanner</h1>
  <p class="lede">
    The image is classified by a model that runs in this app. It is not uploaded anywhere.
  </p>

  <div class="field">
    <label for="file">Choose an image</label>
    <input
      id="file"
      type="file"
      accept="image/*"
      onclick={(e) => (e.currentTarget.value = '') /* or choosing the same file again would do nothing */}
      onchange={(e) => {
        const file = e.currentTarget.files?.item(0);
        if (file) handleFile(file);
      }}
    />
  </div>

  {#if outcome === 'unreadable'}
    <p class="form-error" role="alert">This file could not be read as an image. Try another one.</p>
  {:else if outcome}
    <figure>
      <img src={preview} alt="Selected file preview" />
      <figcaption>
        {#if outcome === 'error'}
          <p class="form-error" role="alert">The image could not be checked. Choose it again to retry.</p>
        {:else}
          <ScanSeal state={outcome} />
        {/if}
      </figcaption>
    </figure>
  {/if}
</main>

<style>
  .back {
    margin: 0;
  }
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
  .lede {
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
</style>
