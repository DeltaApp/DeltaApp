import type { Level } from './search';

/** `id` is for saves and best scores, so it never changes. */
export interface BotLevel extends Level {
  id: string;
}

/** From weak to strong. tests/games/chess.selfplay.mts lets each of them play the one before. */
export const LEVELS: BotLevel[] = [
  {
    id: 'newcomer',
    name: 'Newcomer',
    about: 'Still learning. Misses a lot.',
    depth: 2,
    limit: 500,
    overlook: 0.42,
    spread: 70,
  },
  {
    id: 'easy',
    name: 'Easy',
    about: 'Sees simple threats, misses others.',
    depth: 2,
    limit: 500,
    overlook: 0.2,
    spread: 45,
  },
  {
    id: 'medium',
    name: 'Medium',
    about: 'Rarely gives a piece away.',
    depth: 3,
    limit: 1000,
    overlook: 0.08,
    spread: 25,
  },
  {
    id: 'hard',
    name: 'Hard',
    about: 'Sees threats a few moves ahead.',
    depth: 5,
    limit: 1000,
    spread: 12,
  },
  {
    id: 'very-hard',
    name: 'Very hard',
    about: 'Thinks for up to 1 second.',
    depth: 9,
    limit: 1000,
  },
  {
    id: 'strongest',
    name: 'Strongest',
    about: 'Thinks for up to 3 seconds.',
    depth: 64,
    limit: 3000,
  },
];

/** What the bot judges an offer of a draw with, whatever its level. */
export const JUDGE: Level = { name: '', about: '', depth: 6, limit: 300 };
