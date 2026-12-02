<script lang="ts">
  import { onMount } from 'svelte';
  import type { DeviceInfo } from '$lib/dm/api';
  import { appApi } from '$lib/dm/client';
  import { dmDeviceId, dmState, onRemoved, startDm } from '$lib/dm/store';

  const api = appApi(() => dmDeviceId());
  let devices = $state<DeviceInfo[]>([]);
  let loading = $state(true);
  let error = $state('');
  let busy = $state('');

  async function refresh() {
    try {
      await startDm();
      devices = await api.listDevices();
      error = '';
    } catch (e: any) {
      error = e?.message ?? 'Could not load your devices.';
    }
    loading = false;
  }
  onMount(refresh);

  async function remove(d: DeviceInfo) {
    const mine = d.id === dmDeviceId();
    const ok = confirm(
      mine
        ? 'Remove this device? Its keys and its copy of your encrypted messages are deleted and cannot be recovered.'
        : `Remove "${d.name}"? It will stop receiving encrypted messages.`,
    );
    if (!ok) return;
    busy = d.id;
    try {
      await api.removeDevice(d.id);
      if (mine) await onRemoved();
      devices = devices.filter((x) => x.id !== d.id);
    } catch (e: any) {
      error = e?.message ?? 'Could not remove the device.';
    }
    busy = '';
  }

  const seen = (d: DeviceInfo) => (d.lastSeen ? `Last seen ${new Date(d.lastSeen).toLocaleDateString()}` : '');
</script>

<section class="devices" aria-labelledby="devices-title">
  <h2 id="devices-title">Devices for encrypted messages</h2>
  <p class="hint">Each place you use encrypted messages is a device with its own keys. Remove any you don't recognise.</p>
  {#if loading}
    <p role="status">Loading…</p>
  {:else if error}
    <p class="error" role="alert">{error}</p>
  {:else if !devices.length}
    <p class="hint">No devices yet.</p>
  {:else}
    <ul>
      {#each devices as d (d.id)}
        <li>
          <span class="what">
            <strong>{d.name}</strong>
            {#if d.id === dmDeviceId()}<em>this device</em>{/if}
            <small>{seen(d)}</small>
          </span>
          <button type="button" disabled={busy === d.id} onclick={() => remove(d)} aria-label={`Remove ${d.name}`}>Remove</button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if $dmState.status === 'removed'}<p class="hint" role="status">This device was removed.</p>{/if}
</section>

<style>
  .devices {
    margin: 16px 0;
  }
  h2 {
    margin: 0 0 4px;
    font-size: var(--fs-ui);
  }
  .hint {
    margin: 0 0 8px;
    color: var(--muted);
    font-size: var(--fs-ui);
  }
  .error {
    color: var(--danger);
  }
  ul {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
  }
  li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    background: var(--higher-color);
  }
  li + li {
    border-top: 1px solid var(--rule);
  }
  .what {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }
  em {
    color: var(--accent-text);
    font-style: normal;
    font-size: 12px;
  }
  small {
    color: var(--muted);
  }
  button {
    min-height: 40px;
    padding: 0 12px;
    background: none;
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--text-color);
  }
</style>
