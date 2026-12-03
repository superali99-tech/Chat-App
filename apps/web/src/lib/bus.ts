/** Tiny typed event bus used to connect the data layer (socket, crypto, storage) with React. */
type Handler = (payload: any) => void;
const handlers = new Map<string, Set<Handler>>();

export function on(event: string, h: Handler): () => void {
  let set = handlers.get(event);
  if (!set) handlers.set(event, (set = new Set()));
  set.add(h);
  return () => {
    set!.delete(h);
  };
}

export function emit(event: string, payload?: unknown) {
  const set = handlers.get(event);
  if (!set) return;
  for (const h of [...set]) {
    try {
      h(payload);
    } catch (e) {
      console.error(`[bus] handler for ${event} failed`, e);
    }
  }
}

/** Serialises async work (crypto state must never be modified concurrently). */
export class Mutex {
  private last: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.last.then(fn, fn);
    this.last = next.catch(() => undefined);
    return next;
  }
}
