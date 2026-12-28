<script lang="ts">
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { inviteIn, loadServerInfo, serverInfo } from '$lib/api/host';
  import { signIn } from '$lib/api/session';
  import { afterSignIn } from '$lib/links';

  /** `invite`: the code of the link that led here, until something else is typed */
  let { children, invite = '' } = $props();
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
      const result = await signIn('register', {
        username: (formData.get('username') as string) || undefined,
        handle: (formData.get('handle') as string) || undefined,
        password: formData.get('password') as string,
        invite: invite.trim() || undefined,
      });

      if (result.ok) {
        await goto(afterSignIn(page.url)).catch(() => goto('/app'));
        return;
      }

      error = result.message || 'Could not create the account. Try a different username.';
      // the server may ask for an invite by now, or take nobody any more
      loadServerInfo();
    } catch {
      error = 'Could not connect. Check your connection and try again.';
    } finally {
      busy = false;
    }
  }
</script>

<section class="auth-panel" aria-labelledby="register-title">
  <header id="register-title">Create account</header>
  <form {onsubmit}>
    {#if invite || $serverInfo.registration === 'invite'}
      <div class="field">
        <label for="invite">Invite code</label>
        <input
          type="text"
          id="invite"
          autocapitalize="characters"
          autocomplete="off"
          spellcheck="false"
          maxlength="200"
          bind:value={() => invite, (typed) => (invite = inviteIn(typed) || typed)}
          aria-describedby="invite-hint"
          required
        />
        <small id="invite-hint"
          >From your invite. Without one, ask whoever runs {$serverInfo.name}.</small
        >
      </div>
    {/if}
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
        >Letters, numbers, dot, dash and underscore. 3 to 32 characters, starting with a letter or
        number.</small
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
