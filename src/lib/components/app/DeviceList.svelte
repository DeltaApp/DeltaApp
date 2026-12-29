<script lang="ts">
  import { onMount } from 'svelte';
  import type { DeviceInfo } from '$lib/dm/api';
  import { appApi } from '$lib/dm/client';
  import { dmDeviceId, dmState, removeThisDevice, startDm } from '$lib/dm/store';
  import Dialog from './Dialog.svelte';

  const api = appApi(() => dmDeviceId());
  /** nothing until the server said so */
  let devices = $state<DeviceInfo[]>();
  let error = $state('');
  let busy = $state('');
  /** the one that is about to be removed */
  let removing = $state<DeviceInfo>();

  async function refresh() {
    error = '';
    try {
      await startDm();
      devices = await api.listDevices();
    } catch (e: any) {
      error = e?.message ?? 'Could not load your devices.';
    }
  }
  onMount(refresh);

  async function remove(d: DeviceInfo) {
    busy = d.id;
    error = '';
    try {
      await (d.id === dmDeviceId() ? removeThisDevice() : api.removeDevice(d.id));
      devices = devices?.filter((x) => x.id !== d.id);
    } catch (e: any) {
      if (e?.status === 404) await refresh(); // removed from another place meanwhile
      else error = e?.message ?? 'Could not remove the device.';
    }
    busy = '';
  }

  // two devices of one kind have the same name: the times tell them apart
  const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const times = (d: DeviceInfo) =>
    [d.createdAt && `Added ${when(d.createdAt)}`, d.lastSeenAt && `last seen ${when(d.lastSeenAt)}`].filter(Boolean).join(' · ');
</script>

<section class="devices" aria-labelledby="devices-title">
  <h2 id="devices-title">Devices for encrypted messages</h2>
  <p class="hint">Each place you use encrypted messages is a device with its own keys. Remove any you don't recognise.</p>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if devices?.length}
    <ul>
      {#each devices as d (d.id)}
        <li>
          <span class="what">
            <strong>{d.name}</strong>
            {#if d.id === dmDeviceId()}<em>this device</em>{/if}
            <small>{times(d)}</small>
          </span>
          <button type="button" disabled={busy === d.id} onclick={() => (removing = d)} aria-label={`Remove ${d.name}, ${times(d)}`}>Remove</button>
        </li>
      {/each}
    </ul>
  {:else if devices}
    <p class="hint">No devices yet.</p>
  {:else if error}
    <button type="button" onclick={refresh}>Try again</button>
  {:else}
    <p role="status">Loading…</p>
  {/if}
  {#if $dmState.status === 'removed'}<p class="hint" role="status">This device was removed.</p>{/if}
</section>

{#if removing}
  {const mine = $derived(removing.id === dmDeviceId())}
  <Dialog title={mine ? 'Remove this device?' : `Remove ${removing.name}?`} onclose={() => (removing = undefined)}>
    {#snippet children(close)}
      <p>
        {mine
          ? 'Its keys and its copy of your encrypted messages are deleted. They cannot be recovered.'
          : 'It gets no more encrypted messages.'}
      </p>
      <div class="acts">
        <button type="button" class="plain" onclick={close}>Cancel</button>
        <button
          type="button"
          class="go"
          onclick={() => {
            void remove(removing!);
            close();
          }}>Remove device</button
        >
      </div>
    {/snippet}
  </Dialog>
{/if}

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
