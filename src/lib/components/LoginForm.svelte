<script lang="ts">
  import { setToken } from '$lib/api/session';
  import functions from '$lib/api/tauri';

  let { children } = $props();
  let error = $state('');
  let busy = $state(false);

  async function onsubmit(e: SubmitEvent) {
    e.preventDefault();
    error = '';

    const formData = new FormData(e.currentTarget as HTMLFormElement);

    const login = formData.get('login')?.toString();
    const password = formData.get('password')?.toString();
    let username = undefined;
    let handle = undefined;

    if (login?.toString().includes('@')) {
      handle = login;
    } else {
      username = login;
    }

    busy = true;
    try {
      const response = await functions.login({ username, handle, password });

      if (response.token) {
        await setToken(response.token);
        location.assign('/app');
        return;
      }

      error = response.message || 'Sign-in failed. Check your details and try again.';
    } catch {
      error = 'Could not reach the server. Check your connection and try again.';
    } finally {
      busy = false;
    }
  }
</script>

<section class="auth-panel" aria-labelledby="login-title">
  <header id="login-title">Sign in</header>
  <form {onsubmit}>
    <div class="field">
      <label for="login">Username or handle</label>
      <input
        type="text"
        id="login"
        name="login"
        autocapitalize="none"
        autocomplete="username"
        spellcheck="false"
        minlength="3"
        maxlength="32"
        required
      />
    </div>
    <div class="field">
      <label for="password">Password</label>
      <input
        type="password"
        id="password"
        name="password"
        autocomplete="current-password"
        minlength="8"
        required
      />
    </div>
    <div class="check">
      <input type="checkbox" id="terms" name="terms" required />
      <label for="terms">I agree to the <a href="/terms">terms and conditions</a></label>
    </div>
    {#if error}
      <p class="form-error" role="alert">{error}</p>
    {/if}
    <button class="btn-primary" type="submit" disabled={busy}>
      {busy ? 'Signing in…' : 'Sign in'}
    </button>
    {@render children()}
  </form>
</section>
