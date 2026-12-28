// A file of the app's own and not a blob: the policy of the page (CSP) allows nothing else.
import url from './worklet.ts?worker&url';
import type { Order } from './worklet';

/** The way to the audio thread. It is made at the first click that switches the sound on, as browsers allow it no sooner. */
export class Sound {
  private context: AudioContext | undefined;
  private node: AudioWorkletNode | undefined;
  private closed = false;

  /** Loads what is needed. Throws when the browser has no AudioWorklet or no audio at all. */
  async open() {
    const context = new AudioContext({ latencyHint: 'interactive' });
    this.context = context;
    try {
      await context.audioWorklet.addModule(url);
      if (this.closed) return;
      this.node = new AudioWorkletNode(context, 'revving', {
        numberOfInputs: 0,
        outputChannelCount: [2],
      });
      this.node.connect(context.destination);
    } catch (e) {
      this.close();
      throw e;
    }
  }

  send(order: Order) {
    this.node?.port.postMessage(order);
  }

  /** Silent at once, and no work until it goes on. */
  rest(quiet: boolean) {
    if (this.closed) return;
    void (quiet ? this.context?.suspend() : this.context?.resume())?.catch(console.error);
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.node?.disconnect();
    void this.context?.close().catch(console.error);
  }
}
