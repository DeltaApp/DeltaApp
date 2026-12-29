import { engineOf } from './engines';
import { Synth } from './synth';

// Runs on the audio thread of the browser, so a busy page can't make it crackle. sound.ts loads it.

/** What the page tells it; everything is optional. */
export interface Order {
  engine?: string;
  points?: number[];
  volume?: number;
  on?: boolean;
}

// TypeScript's page types do not know the audio thread
declare const sampleRate: number;
declare const registerProcessor: (name: string, processor: unknown) => void;
declare const AudioWorkletProcessor: { new (): { readonly port: MessagePort } };

class Revving extends AudioWorkletProcessor {
  private synth = new Synth(sampleRate);

  constructor() {
    super();
    this.port.onmessage = ({ data }: MessageEvent<Order>) => {
      if (data.engine !== undefined) this.synth.use(engineOf(data.engine));
      if (data.points) this.synth.feed(data.points);
      if (data.volume !== undefined) this.synth.volume = data.volume;
      if (data.on !== undefined) this.synth.on = data.on;
    };
  }

  process(_: Float32Array[][], [[left, ...others]]: Float32Array[][]) {
    this.synth.render(left);
    for (const other of others) other.set(left);
    return true;
  }
}

registerProcessor('revving', Revving);
