import {
  maxMines,
  MAX_HEIGHT,
  MAX_WIDTH,
  MIN_SIDE,
  pack,
  SIZES,
  unpack,
  type Game,
  type Size,
} from './rules';

export type SizeId = keyof typeof SIZES | 'own';

export interface Settings {
  size: SizeId;
  /** the size the person made up */
  own: Size;
  /** a second mark on a cell makes it a question mark */
  questions: boolean;
  /** only boards that logic alone can clear */
  noGuess: boolean;
}

export const DEFAULTS: Settings = {
  size: 'beginner',
  own: { width: 12, height: 12, mines: 24 },
  questions: false,
  noGuess: true,
};

export const sizeOf = ({ size, own }: Settings): Size => (size === 'own' ? own : SIZES[size]);

/** The best times a board counts for. The board decides and not the settings, which may be for the next one. */
export const boardOf = (g: Size) =>
  (Object.keys(SIZES) as (keyof typeof SIZES)[]).find(
    (id) =>
      SIZES[id].width === g.width && SIZES[id].height === g.height && SIZES[id].mines === g.mines,
  );

const whole = (v: unknown, min: number, max: number): v is number =>
  Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export function validSize(v: unknown): Size | undefined {
  const { width, height, mines } = (v ?? {}) as Record<string, unknown>;
  if (
    whole(width, MIN_SIDE, MAX_WIDTH) &&
    whole(height, MIN_SIDE, MAX_HEIGHT) &&
    whole(mines, 1, maxMines(width, height))
  )
    return { width, height, mines };
}

/** `lucky`: no board without guessing was found, so this one may need luck */
export const writeSave = (settings: Settings, ms: number, game: Game, lucky: boolean) => ({
  ...settings,
  ...(game.status === 'running' && { ms: Math.round(ms), lucky, game: pack(game) }),
});

/** A save is only believed field by field: people edit it, and other versions write it. */
export function readSave(v: unknown): Settings & { ms: number; lucky: boolean; game?: Game } {
  const save = (v ?? {}) as Record<string, unknown>;
  const { size, ms } = save;
  const game = whole(ms, 0, Number.MAX_SAFE_INTEGER) ? unpack(save.game) : undefined;
  return {
    size:
      typeof size === 'string' && (size === 'own' || Object.hasOwn(SIZES, size))
        ? (size as SizeId)
        : DEFAULTS.size,
    own: validSize(save.own) ?? DEFAULTS.own,
    questions: save.questions === true,
    noGuess: save.noGuess !== false,
    ms: game ? (ms as number) : 0,
    lucky: !!game && save.lucky === true,
    game,
  };
}
