import { useSyncExternalStore } from 'react';

import { layerContentBounds, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { useEditorStore } from '@/state/editorStore';
import type { Document } from '@/model/Document';

/**
 * The box of what a Move or Transform drag is carrying, for the rulers. It changes on every frame of the drag, so it is
 * kept out of the editor store: only the two ruler spans read it.
 */
let carried: { readonly next: Document; readonly box: ContentBox; readonly resting: boolean } | null = null;
const listeners = new Set<() => void>();
const RELEASES = ['pointerup', 'pointercancel', 'blur'] as const;

function set(next: typeof carried): void {
  if (Boolean(next) !== Boolean(carried)) {
    for (const type of RELEASES) {
      if (next) window.addEventListener(type, release, true);
      else window.removeEventListener(type, release, true);
    }
  }
  carried = next;
  for (const listener of [...listeners]) listener();
}

function release(): void {
  if (carried) set(null);
}

export function showDraggedExtent(before: Document, next: Document): void {
  const target = useEditorStore.getState().activeEditTarget;
  // An unlinked mask moves inside its layer, whose box stays where it is.
  const maskAlone = target?.kind === 'mask' && next.layers.find(({ id }) => id === target.layerId)?.maskLinked === false;
  const still = new Set(before.layers);
  const box = maskAlone ? null : unionBox(next.layers.filter((layer) => layer.type === 'raster' && !still.has(layer)).map(layerContentBounds));
  if (box) set({ next, box, resting: false });
  else release();
}

/** The drag handed its preview to the store: the pointer paused, or the drag ended. `extent` tells the two apart. */
export function restDraggedExtent(): void {
  if (carried) set({ ...carried, resting: true });
}

/** A paused drag put exactly `next` in the store; Escape or an Undo put something else there. */
function extent(): ContentBox | null {
  return carried && (!carried.resting || useEditorStore.getState().document === carried.next) ? carried.box : null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const leaveStore = useEditorStore.subscribe(listener);
  return () => {
    listeners.delete(listener);
    leaveStore();
  };
}

export function useDraggedExtent(): ContentBox | null {
  return useSyncExternalStore(subscribe, extent, extent);
}
