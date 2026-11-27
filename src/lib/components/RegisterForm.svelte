<script lang="ts">
  import { setToken } from '$lib/api/session';
  import functions from '$lib/api/tauri';

  let { children } = $props();
  let error = $state('');
  let busy = $state(false);

  function confirmPassword() {
    const passwordInput = document.getElementById('password') as HTMLInputElement;
    const confirmPasswordInput = document.getElementById('confirm-password') as HTMLInputElement;
    if (confirmPasswordInput.value !== passwordInput.value) {
      confirmPasswordInput.setCustomValidity('Passwords do not match');
    } else {
      confirmPasswordInput.setCustomValidity('');
    }
  }

  async function onsubmit(e: SubmitEvent) {
    e.preventDefault();
    error = '';

    const formData = new FormData(e.currentTarget as HTMLFormElement);

    busy = true;
    try {
      const response = await functions.register({
        username: formData.get('username') as string,
        handle: formData.get('handle') as string,
        password: formData.get('password') as string,
      });

      if (response.token) {
        await setToken(response.token);
        location.assign('/app');
        return;
      }

      error = response.message || 'Could not create the account. Try a different username.';
    } catch {
      error = 'Could not reach the server. Check your connection and try again.';
    } finally {
      busy = false;
    }
  }
</script>

<section class="auth-panel" aria-labelledby="register-title">
  <header id="register-title">Create account</header>
  <form {onsubmit}>
    <div class="field">
      <label for="username">Username</label>
      <input
        type="text"
        id="username"
        name="username"
        autocomplete="username"
        autocapitalize="none"
        spellcheck="false"
        minlength="3"
        maxlength="32"
        oninput={(e) =>
          (e.currentTarget.value = e.currentTarget.value
            .toLowerCase()
            .replace(/[^a-z0-9-_.]/gi, ''))}
        aria-describedby="username-hint"
        required
      />
      <small id="username-hint"
        >Letters, numbers, dot, dash and underscore. 3 to 32 characters.</small
      >
    </div>
    <div class="field">
      <label for="password">Password</label>
      <input
        type="password"
        id="password"
        name="password"
        autocomplete="new-password"
        minlength="8"
        oninput={confirmPassword}
        aria-describedby="password-hint"
        required
      />
      <small id="password-hint">At least 8 characters.</small>
    </div>
    <div class="field">
      <label for="confirm-password">Confirm password</label>
      <input
        type="password"
        id="confirm-password"
        name="confirm-password"
        autocomplete="new-password"
        oninput={confirmPassword}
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
      {busy ? 'Creating account…' : 'Create account'}
    </button>
    {@render children()}
  </form>
</section>
