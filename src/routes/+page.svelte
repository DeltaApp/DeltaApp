<script lang="ts">
  import { afterNavigate, replaceState } from '$app/navigation';
  import { page } from '$app/state';
  import { inviteIn, serverInfo } from '$lib/api/host';
  import { signOutOwed } from '$lib/api/session';
  import LoginForm from '../lib/components/LoginForm.svelte';
  import RegisterForm from '../lib/components/RegisterForm.svelte';
  import ServerPicker from '../lib/components/ServerPicker.svelte';

  // an invite link: the code goes into the sign-up form, and out of the address bar and the history
  const invite = inviteIn(page.url.hash);
  afterNavigate(() => {
    if (invite) replaceState(page.url.pathname, {});
  });

  let ShowRegister = $state(!!invite);
  const closed = $derived($serverInfo.registration === 'closed');
  let owed = $state(false);
  signOutOwed().then((o) => (owed = o));
  const siteName = $derived(page.url.hostname === 's.ily.cat' ? 's.ily.cat' : 'Delta');
</script>

<svelte:head>
  <title>{ShowRegister && !closed ? 'Create account' : 'Sign in'} · {siteName}</title>
</svelte:head>

<main class="auth">
  <div class="brand">
    <img src="/delta.svg" alt="" width="40" height="40" />
    <h1>{siteName}</h1>
  </div>

  {#if owed}
    <p class="form-error" role="alert">
      The server could not be reached, so the last account is not signed out there yet. Someone else
      at this browser could still get into it. Load this page again to try once more.
    </p>
  {/if}
  {#if ShowRegister && !closed}
    <RegisterForm {invite}>
      <button class="btn-link" type="button" onclick={() => (ShowRegister = false)}>
        Have an account? Sign in
      </button>
    </RegisterForm>
  {:else}
    <LoginForm>
      {#if closed}
        <p class="shut">This server doesn't take new accounts.</p>
      {:else}
        <button class="btn-link" type="button" onclick={() => (ShowRegister = true)}>
          {$serverInfo.registration === 'invite'
            ? 'Create an account with an invite'
            : 'Create an account'}
        </button>
      {/if}
    </LoginForm>
  {/if}

  <ServerPicker />
</main>

<style>
  .auth {
    min-height: 100dvh;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 24px;
    padding: 24px 16px;
  }
  .brand {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }
  /* delta.svg is white: seat it on a dark tile so it reads on both themes */
  .brand img {
    padding: 6px;
    box-sizing: content-box;
    background: #14151a;
    border-radius: var(--radius);
  }
  .shut {
    margin: 0;
    padding: 8px 0;
    color: var(--muted);
    font-size: var(--fs-ui);
    text-align: center;
  }
  h1 {
    margin: 0;
    font-size: var(--fs-display);
    line-height: 1.1;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
</style>
