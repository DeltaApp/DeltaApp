import type { GameId } from './types';

/**
 * What is being played and where: one game at a time. The root layout knows this much of the games and no more, everything else
 * loads when one is opened (player.svelte.ts).
 */
export const playing = $state<{
  id?: GameId;
  /** on the games page, in the small window over the app, or in the browser's picture-in-picture window */
  where: 'page' | 'window' | 'pip';
  /** the small window shows its bar only */
  small: boolean;
}>({ where: 'page', small: false });
