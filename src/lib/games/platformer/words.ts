// Every word of the story, and there are few of them.

export const TITLE = 'The Long Ebb';

/** Before the first step. */
export const OPENING = [
  'One night the sea went out.',
  'By morning it had not come back.',
  'They took their lamps and followed it down.',
  'One was left on its hook.',
];

/** After the Keeper, while the water rises. */
export const ENDING = [
  'The lamp on its back takes the flame.',
  'Far out, the sea stops and looks round.',
  'Then it comes home.',
];

/** Letters in bottles, by the id of the thing. */
export const LETTERS: Record<string, string> = {
  'berth/letter1': 'The boats lie on their sides. Father says the sea will be back by noon.',
  'stairs/letter1':
    'Noon came. We walked out to look at the anchors. It was so quiet that we whispered.',
  'lofts/letter1': 'The gulls left on the third day. They knew the way. We did not think to ask.',
  'breakwater/letter1': 'Everyone who can walk goes down today. One mile, then we turn round.',
  'keel/letter1': 'Eleven miles. The kelp is still standing. It is waiting, as we are.',
  'wreck/letter1':
    'The Merganser, lost before I was born. The table was still laid. We closed the door again.',
  'hold/letter1': 'At night there is a light far below us. It turns, the way ours did at home.',
  'grove/letter1':
    'There was a light on the Point. It went out the night before the sea did. Nobody talks about that.',
  'whalefall/letter1': 'It is the lamp room of the Point. Something is wearing it. It walks.',
  'sill/letter1': 'No oil left. Whoever reads this: it is not angry. It is afraid of the dark.',
};

/** What a new ability is called and what it does. How to use it depends on the controls, so the game adds that. */
export const GIFTS = {
  hooks: { name: 'Gaff hooks', text: 'Two bent hooks from a net loft. They hold on to any wall.' },
  squall: {
    name: 'A squall',
    text: 'A gust that never found its way out. It carries you, and it tears old nets.',
  },
  flask: { name: 'A flask of oil', text: 'One more flame, for good.' },
} as const;
