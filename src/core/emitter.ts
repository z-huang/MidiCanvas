/** Unsubscribe function returned by {@link Emitter.on}. */
export type Unsubscribe = () => void;

/**
 * Tiny typed event emitter.
 * `Events` maps event name → payload type.
 */
export class Emitter<Events extends object> {
  private listeners = new Map<keyof Events, Set<(payload: any) => void>>();

  /** Subscribe. Returns a function that removes the listener. */
  on<K extends keyof Events>(event: K, fn: (payload: Events[K]) => void): Unsubscribe {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
    return () => this.off(event, fn);
  }

  /** Subscribe for a single emission. */
  once<K extends keyof Events>(event: K, fn: (payload: Events[K]) => void): Unsubscribe {
    const off = this.on(event, (p) => {
      off();
      fn(p);
    });
    return off;
  }

  off<K extends keyof Events>(event: K, fn: (payload: Events[K]) => void): void {
    this.listeners.get(event)?.delete(fn);
  }

  protected emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of [...set]) {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[midicanvas] listener for "${String(event)}" threw`, err);
      }
    }
  }

  protected removeAllListeners(): void {
    this.listeners.clear();
  }
}
