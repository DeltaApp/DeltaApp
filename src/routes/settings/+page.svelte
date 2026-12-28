<script lang="ts">
  import { goto } from '$app/navigation';
  import { appearance, currentUser, theme } from '$lib/store.svelte';
  import { isTauri } from '@tauri-apps/api/core';
  import { home, loadHome } from '$lib/api/federation';
  import { ALLOWED_SERVERS, getServer, serverInfo } from '$lib/api/host';
  import { Moon, Sun } from '@lucide/svelte';
  import ServerPicker from '$lib/components/ServerPicker.svelte';
  import SessionList from '$lib/components/app/SessionList.svelte';
  import DeviceList from '$lib/components/app/DeviceList.svelte';
  import { devtools } from '$lib/devtools.svelte';
  import { getProvider } from '$lib/dm/crypto';
  import { Roles } from '$lib/types/values';
  import { onMount } from 'svelte';
  import { COLOR_LABELS, DEFAULTS, isHex, warnings, type ColorKey } from '$lib/appearance';

  // the editor changes the colours of the theme that is showing
  const current = $derived(($theme === 'light' ? 'light' : 'dark') as 'light' | 'dark');
  const custom = $derived($appearance?.colors?.[current] ?? {});
  const keys = Object.keys(COLOR_LABELS) as ColorKey[];
  const notes = $derived(warnings(custom, current));
  const edited = $derived(Object.keys(custom).length > 0);

  function setColor(key: ColorKey, value: string) {
    if (!isHex(value)) return;
    appearance.update((a) => ({
      ...a,
      colors: { ...a?.colors, [current]: { ...a?.colors?.[current], [key]: value } },
    }));
  }
  function resetColors() {
    appearance.update((a) => ({ ...a, colors: { ...a?.colors, [current]: {} } }));
  }

  onMount(() => void loadHome());

  const server = getServer();
  const host = new URL(server).host;

  function back() {
    if (history.length > 1) history.back();
    else goto('/app');
  }

  function resetAppearance() {
    // the root layout only ever sets custom variables, so clear them here too
    for (const key of Object.keys($appearance?.css ?? {}))
      document.documentElement.style.removeProperty(key);
    appearance.update((a) => ({
      sideMenuPinned: a?.sideMenuPinned,
      scanImages: a?.scanImages,
      devTools: a?.devTools,
    }));
    theme.set(window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  }
</script>

<svelte:head>
  <title>Settings · Delta</title>
</svelte:head>

<main class="settings">
  <header class="top">
    <button type="button" class="back" onclick={back}>← Back</button>
    <h1>Settings</h1>
  </header>

  <section aria-labelledby="s-security">
    <h2 id="s-security" class="sr-only">Security</h2>
    <SessionList />
    {#if getProvider().available}<DeviceList />{/if}
  </section>

  <section aria-labelledby="s-appearance">
    <h2 id="s-appearance">Appearance</h2>
    <fieldset class="choices">
      <legend class="sr-only">Theme</legend>
      <label class={['choice', { on: $theme === 'dark' }]}>
        <input
          type="radio"
          name="theme"
          value="dark"
          checked={$theme === 'dark'}
          onchange={() => theme.set('dark')}
        />
        <Moon size={18} aria-hidden="true" />
        <span>Dark</span>
      </label>
      <label class={['choice', { on: $theme === 'light' }]}>
        <input
          type="radio"
          name="theme"
          value="light"
          checked={$theme === 'light'}
          onchange={() => theme.set('light')}
        />
        <Sun size={18} aria-hidden="true" />
        <span>Light</span>
      </label>
    </fieldset>
    <div class="colors" role="group" aria-labelledby="colors-title">
      <p id="colors-title" class="colors-title">
        Colours for the {current} theme
        <small>Each theme keeps its own. Changes apply as you pick.</small>
      </p>
      <div class="swatches">
        {#each keys as key (key)}
          <label class="swatch">
            <input
              type="color"
              value={custom[key] ?? DEFAULTS[current][key]}
              oninput={(e) => setColor(key, e.currentTarget.value)}
            />
            <span>{COLOR_LABELS[key]}</span>
          </label>
        {/each}
      </div>
      {#if notes.length}
        <p class="note" role="status">{notes.join(' ')}</p>
      {/if}
      <button type="button" class="btn-link" onclick={resetColors} disabled={!edited}>
        Reset {current} colours
      </button>
    </div>
    <button type="button" class="btn-link" onclick={resetAppearance}>Reset appearance</button>
  </section>

  <section aria-labelledby="s-layout">
    <h2 id="s-layout">Layout</h2>
    <label class="row">
      <span>
        <strong>Show the channel list</strong>
        <small>Keeps it beside the chat on wide windows. The servers are always shown.</small>
      </span>
      <input
        type="checkbox"
        checked={!!$appearance?.sideMenuPinned}
        onchange={(e) =>
          appearance.update((a) => ({ ...a, sideMenuPinned: e.currentTarget.checked }))}
      />
    </label>
  </section>

  <section aria-labelledby="s-privacy">
    <h2 id="s-privacy">Privacy</h2>
    <label class="row">
      <span>
        <strong>Check images on this device</strong>
        <small>
          Images in messages are classified by a model that runs in this app, nothing is uploaded
          for it, and flagged images are blurred until you choose to show them. GIFs are checked on
          their first frame. Images from servers that don't allow it can't be checked and stay
          covered as well. The first check downloads the 2.7 MB model from the app itself and keeps
          it.
        </small>
      </span>
      <input
        type="checkbox"
        checked={!!$appearance?.scanImages}
        onchange={(e) => appearance.update((a) => ({ ...a, scanImages: e.currentTarget.checked }))}
      />
    </label>
  </section>

  {#if $home?.connected && $currentUser?.roles & Roles.STAFF}
    <section aria-labelledby="s-staff">
      <h2 id="s-staff">Staff</h2>
      <a class="row link" href="/settings/servers">
        <span>
          Other Delta servers
          <small>See which ones yours is connected to, and allow or block them.</small>
        </span>
        <span aria-hidden="true">→</span>
      </a>
    </section>
  {/if}

  <section aria-labelledby="s-advanced">
    <h2 id="s-advanced">Advanced</h2>
    <label class="row">
      <span>
        <strong>Developer tools</strong>
        <small
          >Adds a button above the chat that lists what the server sends, event by event. For people
          who build or debug Delta.</small
        >
      </span>
      <input
        type="checkbox"
        checked={!!$appearance?.devTools}
        onchange={(e) => {
          appearance.update((a) => ({ ...a, devTools: e.currentTarget.checked }));
          devtools.close();
        }}
      />
    </label>
  </section>

  <section aria-labelledby="s-support">
    <h2 id="s-support">Support</h2>
    <a class="row link" href="/donate">
      <span>
        Support Delta
        <small>Optional. Delta is free to use either way.</small>
      </span>
      <span aria-hidden="true">→</span>
    </a>
  </section>

  <section aria-labelledby="s-account">
    <h2 id="s-account">Account</h2>
    <dl class="facts">
      <dt>Username</dt>
      <dd>{$currentUser?.username ?? ''}</dd>
      <dt>Handle</dt>
      <dd>{$currentUser?.handle ?? ''}</dd>
      {#if !isTauri()}
        <dt>Delta server</dt>
        <dd><bdi>{$serverInfo.name}</bdi>{$serverInfo.name !== host ? ` · ${host}` : ''}</dd>
      {/if}
    </dl>
    {#if isTauri()}
      <!-- the app stays signed in on each server, so changing it here needs no signing out -->
      <div class="servers"><ServerPicker /></div>
    {:else if ALLOWED_SERVERS.length > 1}
      <p class="hint">To use another Delta server, sign out and change it on the sign-in page.</p>
    {/if}
  </section>
</main>

<style>
  .colors {
    margin: 0 0 8px;
    padding: 12px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .colors-title {
    margin: 0 0 10px;
    font-weight: 700;
  }
  .colors-title small {
    display: block;
    color: var(--muted);
    font-weight: 400;
  }
  .swatches {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 8px;
    margin-bottom: 8px;
  }
  .swatch {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 8px;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    cursor: pointer;
  }
  .swatch input {
    width: 28px;
    height: 28px;
    padding: 0;
    background: none;
    border: 0;
    cursor: pointer;
  }
  .note {
    margin: 0 0 8px;
    color: var(--danger);
    font-size: var(--fs-ui);
  }
  .btn-link:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .settings {
    width: 100%;
    max-width: 640px;
    margin: 0 auto;
    padding: 16px 16px 48px;
    align-self: flex-start;
  }
  .top {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 44px;
    margin-bottom: 8px;
    border-bottom: 1px solid var(--rule);
  }
  h1 {
    margin: 0;
    font-size: var(--fs-h2);
    font-weight: 800;
  }
  h2 {
    margin: 24px 0 8px;
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .back {
    min-height: 36px;
    padding: 0 10px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .back:hover {
    background: var(--background-hover);
  }
  .choices {
    display: flex;
    gap: 8px;
    margin: 0 0 8px;
    padding: 0;
    border: 0;
  }
  .choice {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 44px;
    padding: 0 12px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    cursor: pointer;
  }
  .choice:hover {
    border-color: var(--muted);
  }
  .choice.on {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .choice input {
    position: absolute;
    opacity: 0;
    pointer-events: none;
  }
  .choice:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 56px;
    padding: 8px 12px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  a.row {
    color: inherit;
    text-decoration: none;
  }
  a.row:hover {
    border-color: var(--muted);
  }
  .row span {
    display: flex;
    flex-direction: column;
  }
  .row small,
  .hint {
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .row input {
    width: 20px;
    height: 20px;
    margin: 0;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 6px 16px;
    margin: 0;
    padding: 12px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  .facts dt {
    color: var(--muted);
  }
  .facts dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .hint {
    margin: 8px 0 0;
  }
  .servers {
    margin-top: 12px;
  }
  .servers :global(.server) {
    max-width: none;
  }
</style>
