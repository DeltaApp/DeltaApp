<script lang="ts">
  import { page } from '$app/state';
  import LoginForm from '../lib/components/LoginForm.svelte';
  import RegisterForm from '../lib/components/RegisterForm.svelte';
  import ServerPicker from '../lib/components/ServerPicker.svelte';

  let ShowRegister = $state(false);
  const siteName = $derived(page.url.hostname === 's.ily.cat' ? 's.ily.cat' : 'Delta');
</script>

<svelte:head>
  <title>{ShowRegister ? 'Create account' : 'Sign in'} · {siteName}</title>
</svelte:head>

<main class="auth">
  <div class="brand">
    <img src="/delta.svg" alt="" width="40" height="40" />
    <h1>{siteName}</h1>
  </div>

  {#if ShowRegister}
    <RegisterForm>
      <button class="btn-link" type="button" onclick={() => (ShowRegister = false)}>
        Have an account? Sign in
      </button>
    </RegisterForm>
  {:else}
    <LoginForm>
      <button class="btn-link" type="button" onclick={() => (ShowRegister = true)}>
        Create an account
      </button>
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
  h1 {
    margin: 0;
    font-size: var(--fs-display);
    line-height: 1.1;
    font-weight: 800;
    letter-spacing: -0.01em;
  }
</style>
