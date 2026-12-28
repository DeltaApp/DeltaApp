// Asks for a move without ever holding up the page: in a worker, and where there is none, in short slices on the page.
import { Position } from './rules';
import { Search, type Answer, type Level } from './search';

export interface Question {
  /** every move since the start: the bot has to know which positions came up before */
  moves: number[];
  level: Level;
}

/** Milliseconds of thinking on the page before it gets its turn again. */
const SLICE = 6;

export function begin({ moves, level }: Question) {
  const position = new Position();
  for (const move of moves) position.make(move);
  return new Search(position, level);
}

const start = () => new Worker(new URL('./bot.worker.ts', import.meta.url), { type: 'module' });

export class Bot {
  private worker?: Worker;
  private broken = false;
  private stop?: () => void;

  /** `open` makes the worker. */
  constructor(private readonly open: () => Worker = start) {}

  /** Calls `done` with the answer. A new question, or `cancel()`, drops the one before. */
  ask(question: Question, done: (answer: Answer) => void) {
    this.cancel();
    if (!this.broken) {
      try {
        this.worker ??= this.open();
      } catch {
        this.broken = true;
      }
    }
    if (!this.worker) return this.onPage(question, done);

    const { worker } = this;
    // a worker in the middle of a search hears nothing, so it can only be ended
    this.stop = () => this.end();
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      this.stop = undefined;
      worker.onerror = null;
      done(data);
    };
    worker.onerror = () => {
      this.broken = true;
      this.end();
      this.onPage(question, done);
    };
    worker.postMessage(question);
  }

  cancel() {
    this.stop?.();
    this.stop = undefined;
  }

  close() {
    this.cancel();
    this.end();
  }

  private end() {
    this.worker?.terminate();
    this.worker = undefined;
  }

  private onPage(question: Question, done: (answer: Answer) => void) {
    const search = begin(question);
    // unlike timers, messages to oneself aren't slowed down while the game is in a picture-in-picture window
    const { port1, port2 } = new MessageChannel();
    const stop = () => {
      port1.onmessage = null;
      port1.close();
    };
    this.stop = stop;
    port1.onmessage = () => {
      if (!search.step(SLICE)) return port2.postMessage(0);
      stop();
      this.stop = undefined;
      done(search.answer());
    };
    port2.postMessage(0);
  }
}
