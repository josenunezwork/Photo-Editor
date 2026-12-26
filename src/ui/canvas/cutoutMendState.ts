import { useSyncExternalStore } from 'react';

import { publishSelectionOverlayActive } from '@/lib/shell/canvasDraftPresence';

/**
 * Whether a cut-out is open, for mending or to choose what goes behind it. The canvas says so; the bars on the photo and
 * the selection's outline step aside, since they act on the photo under it and cover the edge one looks at.
 */
let open = false;
const openFor = new Set<'mend' | 'backdrop'>();
const listeners = new Set<() => void>();

export function publishCutoutMending(next: boolean, owner: 'mend' | 'backdrop' = 'mend'): void {
  if (next) openFor.add(owner); else openFor.delete(owner);
  if (open === openFor.size > 0) return;
  open = openFor.size > 0;
  publishSelectionOverlayActive('cutout-mend-state', open);
  for (const listener of [...listeners]) listener();
}

export function useCutoutMending(): boolean {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => open);
}
