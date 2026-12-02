<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import LiveRegion from '$lib/components/app/LiveRegion.svelte';
  import { wsUrl } from '$lib/api/server';
  import { getToken } from '$lib/api/session';
  import { connectRealtime, type Realtime } from '$lib/api/realtime';
  import { dmDeviceId, handleDmFrame, onRemoved, startDm } from '$lib/dm/store';

  let { children } = $props();
  let realtime: Realtime | undefined;

  // This area has no guild sockets of its own, so it opens one just for direct messages.
  onMount(() => {
    realtime = connectRealtime({
      url: wsUrl(),
      token: () => getToken(),
      deviceId: dmDeviceId,
      channels: () => [],
      onState: (s) => {
        if (s === 'revoked') void onRemoved();
      },
      onEvent: (m) => void handleDmFrame(m),
    });
    startDm().then(() => realtime?.reidentify());
  });
  onDestroy(() => realtime?.close());
</script>

<LiveRegion />
{@render children()}
