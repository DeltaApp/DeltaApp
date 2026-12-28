<script lang="ts">
  import { isTauri } from '@tauri-apps/api/core';
  import { dmState } from '$lib/dm/store';
</script>

{#if $dmState.status === 'off' && isTauri()}
  <p class="notice" role="status">
    <strong>This app was built without encrypted messages.</strong>
    Direct messages need an app that has them. Your server chats work as usual.
  </p>
{:else if $dmState.status === 'off'}
  <p class="notice" role="status">
    <strong>Encrypted messages need the Delta app.</strong>
    A web page can't keep the keys safely or run the encryption, so direct messages are switched off here.
    Your server chats work as usual.
  </p>
{:else if $dmState.status === 'starting'}
  <p class="notice" role="status">Setting up encrypted messages on this device…</p>
{:else if $dmState.status === 'removed'}
  <p class="notice warn" role="alert">
    <strong>This device was removed from your account.</strong>
    Its keys and the messages on it were deleted. Restart the app to set it up again, and compare safety
    numbers again: the server may have added a device meanwhile. Messages sent while it was removed can't
    be read here.
  </p>
{:else if $dmState.status === 'error'}
  <p class="notice warn" role="alert">
    <strong>Encrypted messages are not available.</strong>
    {$dmState.message}
  </p>
{/if}

<style>
  .notice {
    margin: 12px 16px;
    padding: 10px 12px;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    font-size: var(--fs-ui);
    line-height: 1.45;
  }
  .notice strong {
    display: block;
  }
  .warn {
    border-color: var(--danger);
  }
</style>
