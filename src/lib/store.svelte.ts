import { writable } from 'svelte/store';
import type { IAppearance } from './appearance';
import type { IUser, IMessage } from './types/delta';

/**
 * heights for the [top bar, message bar]
 */
export const heights = $state<[number, number]>([0, 0]);

/**
 * used for the app's theme
 */
export const theme = writable<'dark' | 'light'>();

export const appearance = writable<IAppearance | undefined>();

/**
 * auth'd user
 */
export const currentUser = writable<IUser>();

/** Realtime connection state: undefined until the first connect attempt resolves. */
export const connected = writable<boolean | undefined>();

/**
 * messages store
 */
export const messages = writable<IMessage[]>([]);

/**
 * messages container element
 */
export const messageContainer = writable<HTMLElement>();

/**
 * servers and channels, on the left
 */
export const sidemenu = writable<HTMLElement | undefined>();

/**
 * members of the open channel, on the right
 */
export const membersmenu = writable<HTMLElement | undefined>();

/**
 * input box for messages
 */
export const chatBox = writable<HTMLElement | undefined>();

/**
 * what is being written in the open channel; MessageBox keeps the drafts of the others
 */
export const draft = writable<string | undefined>();

/**
 * used for navigating to a certain message
 */
export const messageLinking = writable<string>();

/**
 * the channel that message is in
 */
export const messageLinkingIn = writable<string>();

/** A message the person sent that the server has not confirmed yet, or that failed. */
export type OutboxItem = {
  /** also the nonce it is sent with */
  id: string;
  guildId: string;
  channelId: string;
  content?: string;
  embeds?: IMessage['embeds'];
  status: 'sending' | 'failed';
  error?: string;
  /** when the newest message in the channel was sent, as it was written: it can only come after that. By the clock of the server, as the one here can be wrong */
  after: number;
  /** no answer came, so the server may have it */
  lost?: boolean;
  /** the server had it, and somebody deleted it: nothing to try again */
  gone?: boolean;
};

export const outbox = writable<OutboxItem[]>([]);
