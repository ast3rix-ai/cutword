// Playback clock shared by the player, the transcript highlight and the caption overlay without
// re-rendering the whole editor every frame.
import { useSyncExternalStore } from 'react';

export interface TimeStore {
  get(): number;
  set(t: number): void;
  subscribe(cb: () => void): () => void;
}

export function createTimeStore(): TimeStore {
  let t = 0;
  const subs = new Set<() => void>();
  return {
    get: () => t,
    set(v) {
      if (v === t) return;
      t = v;
      subs.forEach((s) => s());
    },
    subscribe(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
  };
}

export function useTime(store: TimeStore): number {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
