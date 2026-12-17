import { useSyncExternalStore } from 'react';

/**
 * Which detected-object row is linked to the photo right now: the row the pointer or focus is on, or the row whose
 * badge on the photo is hovered. Presentation only; nothing reads it to decide what an edit touches.
 */
let linked: string | null = null;
const listeners = new Set<() => void>();

export function setLinkedRegion(id: string | null): void {
  if (linked === id) return;
  linked = id;
  for (const listener of [...listeners]) listener();
}

/** Clears the link only when it still names `id`, so a late leave from one row never unlinks the next. */
export function releaseLinkedRegion(id: string): void {
  if (linked === id) setLinkedRegion(null);
}

export function linkedRegion(): string | null {
  return linked;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLinkedRegion(): string | null {
  return useSyncExternalStore(subscribe, linkedRegion, linkedRegion);
}
