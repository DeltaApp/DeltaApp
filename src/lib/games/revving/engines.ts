/** One of our own engines. Speeds in rpm, torque in Nm, inertia in kg m², weight in kg, times in seconds. */
export interface Engine {
  id: string;
  name: string;
  about: string;
  /** strokes per cycle: 2 or 4 */
  strokes: 2 | 4;
  /** when each cylinder fires, in degrees of the cycle (360 with two strokes, 720 with four), first to last */
  fires: number[];
  /** the exhaust pipe each of them blows into */
  pipes: number[];

  idle: number;
  /** where the limiter cuts the fuel, and for how long */
  red: number;
  cut: number;
  torque: number;
  /** where the torque is highest, and what is left of it at standstill and at the limiter */
  peak: number;
  low: number;
  high: number;
  turbo: boolean;
  flywheel: number;
  /** of the cart with this engine on it */
  weight: number;
  /** km/h at the limiter, one per gear */
  gears: number[];
  /** Let the clutch go with the needle in here for the best start. Above it the wheels spin. */
  launch: [number, number];
  /** 0 to 100 km/h in milliseconds to beat: a perfect start does it, even with the automatic gearbox, and nothing less */
  mark: number;
  /** how much it spits when the gas is let go, 0 to 1 */
  crackle: number;
}

export const engines: Engine[] = [
  {
    id: 'gnat',
    name: 'Gnat',
    about: 'One cylinder, two strokes and no patience.',
    strokes: 2,
    fires: [0],
    pipes: [0],
    idle: 1700,
    red: 11200,
    cut: 0.07,
    torque: 17,
    peak: 8600,
    low: 0.35,
    high: 0.72,
    turbo: false,
    flywheel: 0.005,
    weight: 180,
    gears: [48, 72, 98, 126, 158],
    launch: [6000, 8000],
    mark: 8700,
    crackle: 0.25,
  },
  {
    id: 'drudge',
    name: 'Drudge',
    about: 'Two big cylinders that never quite agree.',
    strokes: 4,
    fires: [0, 290],
    pipes: [0, 1],
    idle: 640,
    red: 5400,
    cut: 0.09,
    torque: 128,
    peak: 2900,
    low: 0.7,
    high: 0.7,
    turbo: false,
    flywheel: 0.2,
    weight: 520,
    gears: [60, 98, 140, 185],
    launch: [2500, 3500],
    mark: 7700,
    crackle: 0.45,
  },
  {
    id: 'bellows',
    name: 'Bellows',
    about: 'Three cylinders and a turbo that needs a breath first.',
    strokes: 4,
    fires: [0, 240, 480],
    pipes: [0, 0, 0],
    idle: 880,
    red: 7000,
    cut: 0.06,
    torque: 150,
    peak: 4200,
    low: 0.5,
    high: 0.78,
    turbo: true,
    flywheel: 0.1,
    weight: 700,
    gears: [66, 100, 138, 178, 220],
    launch: [3700, 4700],
    mark: 7450,
    crackle: 0.4,
  },
  {
    id: 'cinder',
    name: 'Cinder',
    about: 'Four small cylinders with a very short fuse.',
    strokes: 4,
    fires: [0, 180, 360, 540],
    pipes: [0, 0, 0, 0],
    idle: 1250,
    red: 12400,
    cut: 0.035,
    torque: 72,
    peak: 9400,
    low: 0.4,
    high: 0.82,
    turbo: false,
    flywheel: 0.019,
    weight: 600,
    gears: [64, 92, 122, 154, 188, 224],
    launch: [6500, 8500],
    mark: 6200,
    crackle: 0.9,
  },
  {
    id: 'sexton',
    name: 'Sexton',
    about: 'Eight cylinders in two rows, digging and grumbling.',
    strokes: 4,
    fires: [0, 90, 180, 270, 360, 450, 540, 630],
    pipes: [0, 1, 1, 0, 1, 0, 0, 1],
    idle: 720,
    red: 6600,
    cut: 0.065,
    torque: 400,
    peak: 4300,
    low: 0.62,
    high: 0.78,
    turbo: false,
    flywheel: 0.28,
    weight: 1450,
    gears: [78, 122, 168, 214, 262],
    launch: [3000, 4000],
    mark: 5380,
    crackle: 0.7,
  },
  {
    id: 'carillon',
    name: 'Carillon',
    about: 'Twelve cylinders, one long rising note.',
    strokes: 4,
    fires: [0, 60, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660],
    pipes: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1],
    idle: 1000,
    red: 9300,
    cut: 0.04,
    torque: 262,
    peak: 6900,
    low: 0.45,
    high: 0.85,
    turbo: false,
    flywheel: 0.11,
    weight: 1380,
    gears: [76, 112, 150, 192, 236, 284],
    launch: [4500, 6000],
    mark: 5300,
    crackle: 0.55,
  },
];

export const engineOf = (id: unknown) => engines.find((e) => e.id === id) ?? engines[0];
