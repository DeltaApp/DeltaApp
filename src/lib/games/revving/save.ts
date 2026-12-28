import { engineOf } from './engines';

export interface Settings {
  engine: string;
  /** shifting by hand, with a clutch */
  manual: boolean;
  /** the person has switched the sound on */
  sound: boolean;
  /** 0 to 1 */
  volume: number;
}

/** A save is only believed field by field: people edit it, and other versions write it. */
export function readSave(v: unknown): Settings {
  const save = (v ?? {}) as Record<string, unknown>;
  const { volume } = save;
  return {
    engine: engineOf(save.engine).id,
    manual: save.manual === true,
    sound: save.sound === true,
    volume: typeof volume === 'number' && volume >= 0 && volume <= 1 ? volume : 0.7,
  };
}
