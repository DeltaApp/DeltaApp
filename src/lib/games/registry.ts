import type { Game } from './types';

/** Every game, in the order of the overview. Each one is a chunk of its own that loads when it is opened. */
export const games: Game[] = [
  {
    id: 'minesweeper',
    name: 'Minesweeper',
    about: 'Clear the field without waking what lies under it.',
    boards: {
      beginner: { name: 'Beginner', unit: 'time' },
      intermediate: { name: 'Intermediate', unit: 'time' },
      expert: { name: 'Expert', unit: 'time' },
    },
    load: () => import('./minesweeper/Game.svelte'),
  },
  {
    id: 'snake',
    name: 'Snake',
    about: 'Eat, grow, and stay out of your own way.',
    boards: {
      'slow-walls': { name: 'Slow, walls', unit: 'points' },
      'normal-walls': { name: 'Normal, walls', unit: 'points' },
      'fast-walls': { name: 'Fast, walls', unit: 'points' },
      'slow-open': { name: 'Slow, open edges', unit: 'points' },
      'normal-open': { name: 'Normal, open edges', unit: 'points' },
      'fast-open': { name: 'Fast, open edges', unit: 'points' },
    },
    live: true,
    load: () => import('./snake/Game.svelte'),
  },
  {
    id: 'chess',
    name: 'Chess',
    about: 'Against a bot, from gentle to merciless.',
    // the fewest moves of a win
    boards: {
      newcomer: { name: 'Newcomer', unit: 'moves' },
      easy: { name: 'Easy', unit: 'moves' },
      medium: { name: 'Medium', unit: 'moves' },
      hard: { name: 'Hard', unit: 'moves' },
      'very-hard': { name: 'Very hard', unit: 'moves' },
      strongest: { name: 'Strongest', unit: 'moves' },
    },
    load: () => import('./chess/Game.svelte'),
  },
  {
    id: 'pool',
    name: '8-ball pool',
    about: 'Against a bot or someone beside you.',
    boards: {
      easy: { name: 'Easy bot, wins in a row', unit: 'wins' },
      medium: { name: 'Medium bot, wins in a row', unit: 'wins' },
      hard: { name: 'Hard bot, wins in a row', unit: 'wins' },
    },
    load: () => import('./pool/Game.svelte'),
  },
  {
    id: 'platformer',
    name: 'The Long Ebb',
    about: 'A small lamp, a sea that left, and a long way down.',
    boards: {
      time: { name: 'Fastest way down', unit: 'time' },
      found: { name: 'Found', unit: '%' },
    },
    live: true,
    load: () => import('./platformer/Game.svelte'),
  },
  {
    id: 'revving',
    name: 'Revving',
    about: 'Six engines, and your foot on the gas.',
    // 0 to 100 km/h with each engine
    boards: {
      gnat: { name: 'Gnat, 0 to 100', unit: 'time' },
      drudge: { name: 'Drudge, 0 to 100', unit: 'time' },
      bellows: { name: 'Bellows, 0 to 100', unit: 'time' },
      cinder: { name: 'Cinder, 0 to 100', unit: 'time' },
      sexton: { name: 'Sexton, 0 to 100', unit: 'time' },
      carillon: { name: 'Carillon, 0 to 100', unit: 'time' },
      shifts: { name: 'Perfect shifts in a row', unit: 'points' },
    },
    load: () => import('./revving/Game.svelte'),
  },
];

export const gameOf = (id: string | null | undefined) => games.find((g) => g.id === id);

/** A score as people read it. */
export function scoreText(score: number, unit: string): string {
  if (unit === 'points') return score.toLocaleString();
  if (unit === '%') return `${score.toLocaleString()} %`;
  if (unit !== 'time')
    return `${score.toLocaleString()} ${score === 1 ? unit.replace(/s$/, '') : unit}`;
  const two = (n: number) => String(n).padStart(2, '0');
  const tenths = Math.floor(score / 100);
  const [h, m, s] = [
    Math.floor(tenths / 36_000),
    Math.floor(tenths / 600) % 60,
    Math.floor(tenths / 10) % 60,
  ];
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}.${tenths % 10}`;
}
