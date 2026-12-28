import { inc, observe } from '../native/metrics';
import { NSFWClient } from './nsfw.client';

/** Combined Porn + Hentai + Sexy score above this counts as flagged. */
export const FLAG_THRESHOLD = 0.7;

type Prediction = { className: string; probability: number };

export function classify(predictions: Prediction[]): 'clear' | 'flagged' {
  const p = (name: string) => predictions.find((x) => x.className === name)?.probability ?? 0;
  return p('Porn') + p('Hentai') + p('Sexy') > FLAG_THRESHOLD ? 'flagged' : 'clear';
}

// One shared worker, started the first time an image needs checking (so the model only loads when used).
let client: NSFWClient | undefined;
let queue: Promise<unknown> = Promise.resolve();

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The next image gets a new worker: this one may never answer, or answer late, and that must not be taken for the next image's. */
function giveUp(c: NSFWClient, why: string) {
  c.close();
  client = undefined;
  return new Error(why);
}

async function ready(c: NSFWClient, timeoutMs = 30_000) {
  const end = performance.now() + timeoutMs;
  while (!c.ready) {
    if (performance.now() > end) throw giveUp(c, 'scanner model did not load');
    await wait(100);
  }
}

function run(img: HTMLImageElement): Promise<'clear' | 'flagged'> {
  const c = (client ??= new NSFWClient());
  return (async () => {
    await ready(c);

    const canvas = document.createElement('canvas');
    canvas.width = 224;
    canvas.height = 224;
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, 224, 224);
    // throws if the image is cross-origin without CORS (canvas is tainted)
    const data = ctx.getImageData(0, 0, 224, 224);

    const started = performance.now();
    const outcome = await new Promise<'clear' | 'flagged'>((resolve, reject) => {
      const timer = setTimeout(() => reject(giveUp(c, 'scan timed out')), 20_000);
      c.onResult = (predictions) => {
        clearTimeout(timer);
        resolve(classify(predictions));
      };
      c.scan(data);
    });
    observe('delta_image_scan_duration_seconds', (performance.now() - started) / 1000);
    return outcome;
  })();
}

/**
 * Classify an already-loaded image on this device. Nothing is uploaded; only the first frame of
 * animated images is checked. Calls run one at a time because the worker answers one scan at a time.
 */
export function scanImage(img: HTMLImageElement): Promise<'clear' | 'flagged' | 'error'> {
  const job = queue.then(async () => {
    try {
      const outcome = await run(img);
      inc('delta_image_scans_total', { result: outcome });
      return outcome;
    } catch (e) {
      console.warn('image scan failed', e);
      inc('delta_image_scans_total', { result: 'error' });
      return 'error' as const;
    }
  });
  queue = job;
  return job;
}
