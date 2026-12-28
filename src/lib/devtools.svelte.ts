import type { RealtimeMessage } from './api/realtime';
import { WebSocketOP } from './types/values';

/** One thing the server pushed, as it came, before the app looked at it. */
export interface DevEvent {
  id: number;
  name: string;
  data: unknown;
  at: Date;
  /** how long the app took to work it in */
  ms: number;
}

const MAX_EVENTS = 300;

/**
 * What the developer tools show. Events are only kept while they are open. What this app sends is not in here, as the
 * token goes with it.
 */
class DevTools {
  open = $state(false);
  paused = $state(false);
  /** newest first */
  events = $state.raw<DevEvent[]>([]);
  #next = 0;

  note(message: RealtimeMessage, ms: number) {
    if (!this.open || this.paused) return;
    const event = {
      id: this.#next++,
      name: WebSocketOP[message.op] ?? `OP ${message.op}`,
      data: message.d,
      at: new Date(),
      ms,
    };
    this.events = [event, ...this.events].slice(0, MAX_EVENTS);
  }

  clear() {
    this.events = [];
  }

  close() {
    this.open = this.paused = false;
    this.clear();
  }
}

export const devtools = new DevTools();
