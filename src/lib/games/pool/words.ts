import { groupOf, targets, type Frame, type Group, type Verdict, type Who } from './rules';

/** Names of the players: `friend` when two people share the screen. */
export const nameOf = (who: Who, friend: boolean) =>
  friend ? `Player ${who + 1}` : who ? 'The bot' : 'You';
const does = (who: Who, friend: boolean, you: string, others: string) =>
  `${nameOf(who, friend)} ${who || friend ? others : you}`;

export const GROUPS: Record<Group, string> = {
  solids: 'solids (1 to 7)',
  stripes: 'stripes (9 to 15)',
};
const one = (group: Group) => (group === 'solids' ? 'a solid' : 'a stripe');

/** The pockets as they are seen, also when the table stands upright on a narrow screen: it is turned to the right then. */
export const pocketName = (pocket: number, tall: boolean) =>
  (tall
    ? ['top right', 'middle right', 'bottom right', 'top left', 'middle left', 'bottom left']
    : ['top left', 'top middle', 'top right', 'bottom left', 'bottom middle', 'bottom right'])[
    pocket
  ];

const list = (balls: number[]) =>
  balls.length < 2
    ? `the ${balls[0]}`
    : `the ${balls.slice(0, -1).join(', the ')} and the ${balls.at(-1)}`;

/** What happened in a shot, in plain sentences. `before` is the game it was played in. */
export function tell(
  { by, first, fell, fouls, got, end, frame }: Verdict,
  before: Frame,
  friend: boolean,
): string {
  const said: string[] = [];
  const next = frame.turn;
  if (fell.length) said.push(`${does(by, friend, 'potted', 'potted')} ${list(fell)}.`);

  for (const foul of fouls) {
    const mine = groupOf(before, by);
    if (foul === 'break')
      said.push(
        'No numbered ball went down and fewer than 4 reached a cushion, so the balls are set up again.',
      );
    if (foul === 'nothing') said.push('Foul: the cue ball hit no other ball.');
    if (foul === 'early') said.push('Foul: the 8 was hit first, but it comes last.');
    if (foul === 'wrong')
      said.push(`Foul: the ${first} was hit first, but it had to be ${one(mine!)}.`);
    if (foul === 'only-eight')
      said.push(`Foul: the ${first} was hit first, but only the 8 is left to play.`);
    if (foul === 'cushion') said.push('Foul: after the hit no ball reached a cushion or a pocket.');
    if (foul === 'scratch') said.push('Foul: the cue ball went down.');
  }

  if (end) {
    if (end === 'early') said.push('The 8 went down too early.');
    if (end === 'foul') said.push('The 8 must not go down with a foul.');
    if (end === 'pocket') said.push('The 8 went into a pocket that was not called.');
    return [...said, `${does(frame.winner!, friend, 'win', 'wins')}.`].join(' ');
  }
  if (before.stage === 'break' && fell.includes(8)) said.push('The 8 comes back to the table.');
  if (got) said.push(`${does(by, friend, 'play', 'plays')} ${GROUPS[got]} from now on.`);
  if (fouls[0] === 'break') said.push(`${does(next, friend, 'break', 'breaks')} now.`);
  else if (next === by) said.push(`${does(by, friend, 'go', 'goes')} on.`);
  else if (!frame.hand)
    said.push(`${next || friend ? `${nameOf(next, friend)} is` : 'You are'} next.`);
  else said.push(`${nameOf(next, friend)} may put the cue ball anywhere.`);
  return said.join(' ');
}

/** What the player whose turn it is has to hit. */
export function task(frame: Frame): string {
  const [ball] = targets(frame);
  if (frame.stage === 'break') return 'Break: hit the balls hard';
  if (ball === 8) return 'Only the 8 is left';
  const mine = groupOf(frame, frame.turn);
  return mine ? `Hit ${one(mine)} first` : 'Hit any ball but the 8 first';
}

/** What a player still has to pot, in words. */
export const left = (group: Group | null, count: number) =>
  !group ? 'no group yet' : count ? `${GROUPS[group]}, ${count} left` : 'only the 8 left';

/** Where the cue points, for someone who can't see it: the ball it would hit, and the pocket that one would go to. */
export function pointing(ball: number, pocket: number, tall: boolean): string {
  const to = pocket < 0 ? '' : `the ${pocketName(pocket, tall)} pocket`;
  if (!ball) return `The cue points at ${to || 'a cushion'}.`;
  return `The cue points at the ${ball}${to && `, which would go to ${to}`}.`;
}
