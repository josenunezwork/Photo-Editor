/** Opens File ▸ Export Before and After…, whose window `useMovingPictureDialog` hosts and loads only then. */
const listeners = new Set<() => void>();

export function openBeforeAfterDialog(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeBeforeAfterOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
