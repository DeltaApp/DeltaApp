<script lang="ts">
  import { Ellipsis } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import type { IUser } from '$lib/types/delta';
  import UserAvatar from '../UserAvatar.svelte';
  import UserName from '../UserName.svelte';

  /** One message of a log, the same in servers and in direct messages. `children` is what it says. */
  let {
    author,
    at,
    lead,
    onname,
    menu,
    newest = false,
    what,
    children,
    ...rest
  }: {
    author: Pick<IUser, 'username' | 'avatar'> & Partial<Pick<IUser, 'id' | 'bot' | 'domain'>>;
    at: string | Date;
    /** starts a run: avatar, name and time. The rest of a run shows its time in the lane, on hover. */
    lead: boolean;
    /** without it the name is plain text */
    onname?: (e: MouseEvent) => void;
    /** says which message it is in the button that opens its menu; without it there is no button */
    menu?: string;
    /** the last one of the log */
    newest?: boolean;
    /** what `children` draws. It is drawn anew when this changes, or an edit could not repair a message that failed. */
    what: string;
    children: Snippet;
  } & HTMLAttributes<HTMLDivElement> = $props();

  const date = $derived(new Date(at));
  // the server can send any text as a time
  const known = $derived(!Number.isNaN(date.getTime()));
  const clock = $derived(
    known ? date.toLocaleTimeString(undefined, { timeStyle: 'short', hourCycle: 'h23' }) : '',
  );

  /** The same as a right-click on the message. */
  function openMenu(e: MouseEvent & { currentTarget: HTMLElement }) {
    e.stopPropagation(); // a click closes the menu
    const { left: clientX, bottom: clientY } = e.currentTarget.getBoundingClientRect();
    e.currentTarget.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX, clientY }),
    );
  }

  /** Of all these buttons Tab stops only at the one of the newest message. From there the arrow keys lead to the others. */
  function walk(e: KeyboardEvent & { currentTarget: HTMLElement }) {
    const step = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = [...document.querySelectorAll<HTMLElement>('.entry > .more')].filter(
      (el) => el.offsetParent,
    );
    const next = all[all.indexOf(e.currentTarget) + step];
    next?.focus({ preventScroll: true });
    next?.parentElement?.scrollIntoView({ block: 'nearest' });
  }
</script>

{#snippet time(place: 'stamp' | 'when')}
  <time
    class={place}
    datetime={known ? date.toISOString() : undefined}
    title={known ? date.toLocaleString() : undefined}>{clock}</time
  >
{/snippet}

<div {...rest} class={['entry', { lead }]}>
  <div class="lane">
    {#if lead}
      <span class="avatar-target" data-user-target={author.id}
        ><UserAvatar {author} size={36} /></span
      >
    {:else}
      {@render time('stamp')}
    {/if}
  </div>
  <div class="body">
    {#if lead}
      <div class="author">
        {#if onname}
          <button
            type="button"
            class="name"
            data-user-target={author.id}
            aria-haspopup="menu"
            onclick={onname}><UserName user={author} /></button
          >
        {:else}
          <span class="name"><UserName user={author} /></span>
        {/if}
        {#if author.bot}<span class="tag">BOT</span>{/if}
        {@render time('when')}
      </div>
    {/if}
    <!-- a message that cannot be drawn must not take the channel with it, for everybody who opens it -->
    <div class="content">
      {#key what}<svelte:boundary>
          {@render children()}{#snippet failed()}<span class="unshown"
              >This message could not be shown.</span
            >{/snippet}
        </svelte:boundary>{/key}
    </div>
  </div>
  {#if menu}
    <button
      type="button"
      class="more"
      title="Message options"
      aria-label={`${menu}, message options`}
      aria-haspopup="menu"
      tabindex={newest ? 0 : -1}
      onclick={openMenu}
      onkeydown={walk}
    >
      <Ellipsis size={18} aria-hidden="true" />
    </button>
  {/if}
</div>

<style>
  .entry {
    position: relative;
    display: grid;
    grid-template-columns: var(--lane-w) minmax(0, 1fr);
    padding: 1px 12px 1px 12px;
    margin: 0 4px;
    border-radius: var(--radius);
    /* letters with hundreds of marks on them reach far over the messages around */
    overflow: clip;
    overflow-clip-margin: 4px;
    transition: background-color 0.1s var(--ease-out);
  }
  .entry.lead {
    margin-top: 8px;
    padding-top: 4px;
  }
  .entry:hover,
  .entry:focus-within {
    background: color-mix(in oklab, var(--background-hover) 70%, transparent);
  }

  /* avatar lane: the avatar leads a run, a continuation shows its time on hover */
  .avatar-target {
    display: block;
    width: 36px;
    height: 36px;
    margin-top: 2px;
  }
  /* flex-end so a wide "10:05 PM" overflows to the left, away from the message text. As high as one line of that text, or
     the gaps in a run would differ */
  .stamp {
    position: relative;
    top: 1px; /* on the baseline of the text */
    display: flex;
    justify-content: flex-end;
    padding-right: 14px;
    color: transparent;
    font-size: var(--fs-label);
    line-height: calc(var(--fs-body) * 1.45);
    text-align: center;
    white-space: nowrap;
    user-select: none;
    transition: color 0.1s var(--ease-out);
  }
  .entry:hover .stamp,
  .entry:focus-within .stamp {
    color: var(--muted);
  }
  /* touch has no hover: keep every time visible rather than hidden behind a gesture */
  @media (hover: none) {
    .stamp {
      color: var(--muted);
    }
  }

  .body {
    min-width: 0;
  }
  .author {
    display: flex;
    align-items: baseline;
    gap: 8px;
    min-height: 22px;
  }
  .name {
    min-width: 0;
    padding: 0;
    background: none;
    border: 0;
    font-weight: 700;
    line-height: 22px;
    color: var(--text-color);
  }
  button.name:hover {
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.2em;
  }
  .when {
    color: var(--muted);
    font-size: var(--fs-label);
  }
  .tag {
    padding: 0 5px;
    border: 1px solid var(--muted);
    border-radius: var(--radius-sm);
    color: var(--muted);
    font-size: var(--fs-label);
    font-weight: 700;
    letter-spacing: 0.06em;
    line-height: 18px;
  }

  .unshown {
    color: var(--muted);
  }
  .content {
    overflow-wrap: anywhere;
    white-space: pre-line;
    max-width: 75ch;
    /* nor over the name of who wrote them */
    overflow: clip;
    overflow-clip-margin: 4px;
  }

  /* there for the mouse over the message, for a finger that tapped it and for the keyboard */
  .more {
    position: absolute;
    top: -2px;
    right: 8px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    background: var(--higher-color);
    border: 1px solid var(--rule);
    border-radius: var(--radius);
    color: var(--muted);
    opacity: 0;
    outline-offset: -1px;
    pointer-events: none;
  }
  .entry.lead > .more {
    top: 1px;
  }
  .entry:hover > .more,
  .more:focus-visible {
    opacity: 1;
    pointer-events: auto;
  }
  .more:hover {
    background: var(--background-hover);
    color: var(--text-color);
  }
  @media (pointer: coarse) {
    .more {
      width: 40px;
    }
  }
</style>
