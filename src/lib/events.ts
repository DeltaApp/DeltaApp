/**
 * A tiny typed event channel: every `emit` reaches every current listener, once, in order, and nothing is
 * remembered for listeners that join later.
 *
 * Why not a Svelte store: a store holds a *value*. Read from an `$effect`, two values set within one tick collapse
 * into the last one, and setting the same object twice is no change at all, so an event can be missed. Events are
 * not state; they need a channel.
 */
export interface Emitter<T> {
  emit(value: T): void;
  /** Listen; returns the function that stops listening. */
  on(listener: (value: T) => void): () => void;
}

export function emitter<T>(): Emitter<T> {
  const listeners = new Set<(value: T) => void>();
  return {
    emit(value) {
      for (const fn of [...listeners]) {
        try {
          fn(value);
        } catch (e) {
          // one broken listener must not hide the event from the others
          queueMicrotask(() => {
            throw e;
          });
        }
      }
    },
    on(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
