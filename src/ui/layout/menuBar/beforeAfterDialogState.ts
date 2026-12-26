/**
 * Signal that opens File ▸ Export Before and After… without adding lines to MenuBar.tsx.
 * Subscribed by `useMovingPictureDialog` so the dialog mounts lazily only when opened.
 */
let openRequestSeq = 0;
const listeners = new Set<() => void>();

export function openBeforeAfterDialog(): void {
  openRequestSeq += 1;
  for (const listener of [...listeners]) listener();
}

export function subscribeBeforeAfterOpen(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function beforeAfterOpenSequence(): number {
  return openRequestSeq;
}
