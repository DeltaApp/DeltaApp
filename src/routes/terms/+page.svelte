<svelte:head>
  <title>Terms (placeholder) · Delta</title>
</svelte:head>

<main class="doc">
  <p class="status">Placeholder · Work in progress</p>
  <h1>Terms and conditions</h1>

  <p class="lead">
    These are not final terms. This page is a placeholder so the sign-up and sign-in forms have
    something to link to while Delta is still being built and tested.
  </p>

  <section>
    <h2>Status of this software</h2>
    <ul>
      <li>
        This client and the service behind it are a work in progress and are not ready for
        production use.
      </li>
      <li>
        Features, behaviour and data formats can change, break or disappear at any time, without
        notice.
      </li>
      <li>Testing is ongoing and incomplete. Expect bugs, outages and unfinished screens.</li>
    </ul>
  </section>

  <section>
    <h2>Regulations</h2>
    <p>
      This software has not been reviewed for compliance with any law or regulation, including
      data-protection, consumer-protection, content-moderation or age-related rules in any country.
      Nothing here should be read as a statement that it complies with them.
    </p>
  </section>

  <section>
    <h2>No promises</h2>
    <ul>
      <li>No guarantee of availability, security, privacy, accuracy or fitness for any purpose.</li>
      <li>
        No guarantee that accounts, messages or other data will be kept, backed up or recoverable.
      </li>
      <li>Everything is provided as is, without warranty of any kind.</li>
      <li>Do not rely on it for anything important or sensitive.</li>
    </ul>
  </section>

  <section>
    <h2>Final terms</h2>
    <p>
      Proper terms and a privacy policy will replace this page before any public release. Until
      then, ticking the box on the forms only acknowledges the status described above.
    </p>
  </section>

  <p class="back"><a href="/">Back</a></p>
</main>

<style>
  .doc {
    width: 100%;
    max-width: 68ch;
    margin: 0 auto;
    padding: 32px 16px 48px;
    align-self: flex-start;
  }
  .status {
    display: inline-block;
    margin: 0 0 12px;
    padding: 0 8px;
    border: 1px solid var(--accent);
    border-radius: var(--radius-sm);
    color: var(--accent-text);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 22px;
    text-transform: uppercase;
  }
  h1 {
    margin: 0 0 12px;
    font-size: var(--fs-display);
    font-weight: 800;
    line-height: 1.2;
  }
  h2 {
    margin: 28px 0 8px;
    padding-top: 12px;
    border-top: 1px solid var(--rule);
    font-size: var(--fs-h3);
    font-weight: 700;
  }
  p,
  ul {
    margin: 0 0 8px;
  }
  ul {
    padding-left: 20px;
  }
  li {
    margin-bottom: 4px;
  }
  .lead {
    color: var(--muted);
  }
  .back {
    margin-top: 28px;
  }
</style>
