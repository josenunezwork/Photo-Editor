import { locksOn, locksOnMove } from '@/lib/layer/layerLocks';
import type { NotificationAction, ShowNotification } from '@/lib/platform/notifications';
import { findAddedLightGroup, openAddLight } from '@/lib/shell/addLightState';
import type { Document } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';
import { unlockTransparentPixels } from '@/state/transparencyLock';

import { layersMovedWith, moveCarriesMaskAlone, transparencyLockRefuses } from './hooks/toolPressBlock';

export const lockRefusalCopy = {
  layer: (name: string) => `“${name}” is locked.`,
  inGroup: (name: string, group: string) => `“${name}” is in a locked group, “${group}”.`,
  holds: (name: string, inside: string) => `“${name}” holds a locked layer, “${inside}”.`,
  transparentPixels: (name: string) => `The transparent pixels of “${name}” are locked.`,
  photoStays: 'Click the photo first, then drag to move it.',
  light: 'Open Edit Light to move this light.',
  editLight: 'Edit Light…',
  unlock: 'Unlock',
  unlockGroup: 'Unlock Group',
} as const;

/** What is locked, in one line, and the button that unlocks it, so the next try works. */
export interface LockRefusal {
  readonly message: string;
  readonly action: NotificationAction;
}

/** Runs against the live store: the notice can outlive the photo it was about. */
function onLivePhoto(documentId: string, run: (state: ReturnType<typeof useEditorStore.getState>) => void): () => void {
  return () => {
    const live = useEditorStore.getState();
    if (live.document?.id === documentId) run(live);
  };
}

function refusalFor(document: Document, layer: Layer, locks: readonly Layer[]): LockRefusal | null {
  const [nearest] = locks;
  if (!nearest) return null;
  const isItsGroup = nearest.id !== layer.id && locksOn(document, layer).includes(nearest);
  const ids = locks.map(({ id }) => id);
  return {
    message: nearest.id === layer.id ? lockRefusalCopy.layer(layer.name)
      : isItsGroup ? lockRefusalCopy.inGroup(layer.name, nearest.name) : lockRefusalCopy.holds(layer.name, nearest.name),
    action: {
      label: isItsGroup ? lockRefusalCopy.unlockGroup : lockRefusalCopy.unlock,
      run: onLivePhoto(document.id, (live) => live.setLayerLocked(nearest.id, false, ids)),
    },
  };
}

/** Why the pixels, the mask or the words of a layer stay as they are: its own lock, or that of a group it is in. */
export function lockRefusal(document: Document, layer: Layer): LockRefusal | null {
  return refusalFor(document, layer, locksOn(document, layer));
}

/** An added light holds the bright and dark places of the photo under it, and would carry them along as a ghost. Its window moves it. */
function lightAloneRefusal(document: Document, moved: readonly Layer[]): LockRefusal | null {
  const lights = moved.map((layer) => (layer.type === 'raster' ? null : findAddedLightGroup(document, layer.id)));
  const [light] = lights;
  if (!light || !lights.every(Boolean) || document.layers.some(({ parentId, type }) => type === 'raster' && parentId === light.id)) return null;
  return { message: lockRefusalCopy.light, action: { label: lockRefusalCopy.editLight, run: onLivePhoto(document.id, () => openAddLight(light.id)) } };
}

/**
 * Why a drag, a nudge or a transform of `target` stays put. A locked layer inside a group stops it too, and any locked
 * one of several that move together, as `moveRefusedByLock` answers. An added light moves only together with a picture.
 */
export function moveLockRefusal(document: Document, target: Layer, maskTargetId?: string, selectedLayerIds?: readonly string[]): LockRefusal | null {
  if (moveCarriesMaskAlone(target, maskTargetId)) return lockRefusal(document, target);
  const moved = layersMovedWith(document, target, selectedLayerIds);
  const stopped = moved.filter((layer) => locksOnMove(document, layer).length > 0);
  return stopped[0] ? refusalFor(document, stopped[0], stopped.flatMap((layer) => locksOnMove(document, layer))) : lightAloneRefusal(document, moved);
}

export function transparentPixelsRefusal(document: Document, layer: Layer): LockRefusal {
  return {
    message: lockRefusalCopy.transparentPixels(layer.name),
    action: { label: lockRefusalCopy.unlock, run: onLivePhoto(document.id, () => unlockTransparentPixels(layer.id)) },
  };
}

/** What a press of a painting tool on the photo is refused for, as far as it is a lock. */
export function paintLockRefusal(document: Document, tool: ToolId, onMask: boolean): LockRefusal | null {
  const layer = activeLayerOf(document);
  if (!layer) return null;
  return lockRefusal(document, layer)
    ?? (!onMask && transparencyLockRefuses(tool, layer) ? transparentPixelsRefusal(document, layer) : null);
}

/**
 * For a command that found no pixel layer it may change: says which lock is in the way, with the button that takes it
 * away, or `otherwise` when it is no lock. Returns what it said.
 */
export function refuseWithoutPixelLayer(notify: ShowNotification | undefined, otherwise: string): string {
  const { document } = useEditorStore.getState();
  const layer = activeLayerOf(document);
  const lock = document && layer?.type === 'raster' ? lockRefusal(document, layer) : null;
  notify?.(lock?.message ?? otherwise, 'refused', lock?.action);
  return lock?.message ?? otherwise;
}
