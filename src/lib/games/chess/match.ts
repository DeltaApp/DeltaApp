// A game against the bot: whose turn it is, how it ended, taking back, and what is kept of it.
import { LEVELS } from './levels';
import { longName, moveNamed, shortName } from './notation';
import { Position, type Ending, type Side } from './rules';

export type Given = 'resigned' | 'agreed';
export interface Result {
  how: Ending | Given;
  /** nobody: a draw */
  winner?: Side;
}

/** Far more than a game can have before fifty moves or a repetition end it, unless somebody works at it. */
const LONGEST = 3000;

export class Match {
  readonly position = new Position();
  readonly moves: number[] = [];
  /** the moves as people write them down */
  readonly names: string[] = [];
  result?: Result;
  /** a move was taken back, so a win is no best score */
  helped = false;

  constructor(
    /** an id from LEVELS */
    readonly level: string,
    readonly you: Side,
    readonly started = Date.now(),
  ) {}

  get yours() {
    return !this.result && this.position.turn === this.you;
  }

  /** False when the move isn't possible. */
  play(move: number): boolean {
    const { position } = this;
    if (this.result || !position.legal().includes(move)) return false;
    this.names.push(shortName(position, move));
    this.moves.push(move);
    position.make(move);
    const how = position.ending();
    if (how) this.result = { how, winner: how === 'checkmate' ? position.other : undefined };
    return true;
  }

  /** The person has moved: black's first move is the second one. */
  get canTakeBack() {
    return this.moves.length > this.you;
  }

  /** Goes back to before the last move of the person. */
  takeBack() {
    if (!this.canTakeBack) return;
    this.result = undefined;
    this.helped = true;
    do {
      this.position.unmake();
      this.moves.pop();
      this.names.pop();
    } while (this.position.turn !== this.you);
  }

  give(how: Given) {
    if (!this.result)
      this.result = { how, winner: how === 'resigned' ? ((this.you ^ 1) as Side) : undefined };
  }

  /** How many moves the person made. */
  get count() {
    return (this.moves.length + 1 - this.you) >> 1;
  }
}

/** Whether the bot takes a draw, by what the position is worth to the person who offers it. */
export const takesDraw = (score: number, full: number) => score > 60 || (full >= 30 && score > -30);

export const SIDES = ['white', 'black', 'random'] as const;
export type Choice = (typeof SIDES)[number];

export interface Kept {
  level: string;
  side: Choice;
  match?: Match;
}

export function write({ level, side, match }: Kept) {
  return {
    level,
    side,
    match: match && {
      level: match.level,
      you: match.you,
      started: match.started,
      helped: match.helped,
      given:
        match.result && ['resigned', 'agreed'].includes(match.result.how)
          ? match.result.how
          : undefined,
      moves: match.moves.map(longName).join(' '),
    },
  };
}

const isLevel = (id: unknown): id is string => LEVELS.some((level) => level.id === id);
const fieldsOf = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? { ...value } : {};

/** From what was saved, which anybody can have changed: every field is checked, and a game only counts with all its moves legal. */
export function read(saved: unknown): Kept {
  const { level, side, match } = fieldsOf(saved);
  return {
    level: isLevel(level) ? level : LEVELS[1].id,
    side: SIDES.find((each) => each === side) ?? 'white',
    match: readMatch(fieldsOf(match)),
  };
}

function readMatch({
  level,
  you,
  started,
  helped,
  given,
  moves,
}: Record<string, unknown>): Match | undefined {
  if (!isLevel(level) || (you !== 0 && you !== 1) || typeof moves !== 'string') return;
  const names = moves ? moves.split(' ', LONGEST + 1) : [];
  if (names.length > LONGEST) return;
  // a date outside of this range can't be shown
  const time =
    typeof started === 'number' && started > 0 && started <= Date.now() ? started : Date.now();
  const match = new Match(level, you, time);
  for (const name of names) if (!match.play(moveNamed(match.position, name) ?? 0)) return;
  match.helped = helped !== false;
  if (given === 'resigned' || given === 'agreed') match.give(given);
  return match;
}
