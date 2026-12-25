import type { MutableRefObject } from 'react';

import { withPhotoFrames } from '@/lib/layer/photoFrame';
import { replaceLayers, type Document as PhotoDocument } from '@/model/Document';
import { anyBadge, badgeCopies, loadBadgeCopies } from '@/state/copiedBadges';
import { useEditorStore } from '@/state/editorStore';
import { graphicsMemoryNotice } from '@/state/graphicsMemoryNotice';
import { cloneLayerForest, insertClonesAfterSourceAnchors, normalizeLayerOperationIds, operationLayerIdsForRequestedLayer } from '@/state/layerStateHelpers';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

import { updateMovedLayerOffsets } from './gestureGeometry';
import type { MoveCopy, MoveSession } from './interactionTypes';

/** The layers a copying drag takes: what a plain drag would have moved. */
function copiedLayerIds({ before, layerId }: MoveSession): readonly string[] {
  const { selectedLayerIds } = useEditorStore.getState();
  return normalizeLayerOperationIds(before, withPhotoFrames(before.layers,
    operationLayerIdsForRequestedLayer(before, selectedLayerIds, layerId, 'structural')), 'structural');
}

/** `withCopies` with the copies, and only them, `delta` away from their layers. */
function placed(move: MoveSession, withCopies: PhotoDocument, copyIds: ReadonlyMap<string, string>, delta: LocalPoint): PhotoDocument {
  const offsets = Object.fromEntries(Object.entries(move.offsets).flatMap(([id, offset]) => {
    const copyId = copyIds.get(id);
    return copyId ? [[copyId, offset]] : [];
  }));
  return updateMovedLayerOffsets(withCopies, offsets, delta.x, delta.y);
}

/**
 * Puts copies on show for an Option-drag, outside History. They are gone the frame after the drag ends, however it
 * ends: `moveRef` lets go of the session in every such place, a lost canvas included. False when the graphics card had
 * no room; the person has been told.
 */
export function showMoveCopy(move: MoveSession, moveRef: MutableRefObject<MoveSession | null>): boolean {
  const bridge = useEditorStore.getState().resourceBridge;
  const rootIds = copiedLayerIds(move);
  if (anyBadge(move.before, rootIds)) void loadBadgeCopies();
  const { clones, idMap, resourcePairs } = cloneLayerForest(move.before, rootIds);
  const dispose = () => { for (const { target } of resourcePairs) bridge?.disposeLayer(target.id); };
  try {
    for (const { sourceId, target } of resourcePairs) bridge?.duplicateLayer(sourceId, target);
  } catch (error) {
    dispose();
    const historyMemoryWarning = graphicsMemoryNotice(error, 'edit');
    if (!historyMemoryWarning) throw error;
    useEditorStore.setState({ historyMemoryWarning });
    return false;
  }
  const document = replaceLayers(move.before, insertClonesAfterSourceAnchors(move.before, rootIds, clones, idMap), move.before.activeLayerId);
  move.copy = { document, copyIds: idMap };
  const watch = () => {
    if (moveRef.current === move) requestAnimationFrame(watch);
    // A lost canvas took its textures with it, and the bridge that knew them.
    else if (useEditorStore.getState().resourceBridge === bridge) dispose();
  };
  requestAnimationFrame(watch);
  return true;
}

export function shownMoveCopy(move: MoveSession, copy: MoveCopy, delta: LocalPoint): PhotoDocument {
  return placed(move, copy.document, copy.copyIds, delta);
}

/** The release: one History step holds the copies where they were let go. The photo must be back as the press found it. */
export function keepMoveCopy(move: MoveSession): void {
  const delta = move.marks?.delta;
  if (!delta || (delta.x === 0 && delta.y === 0)) return;
  const layerIds = copiedLayerIds(move);
  const keep = () => {
    const { document, duplicateActiveLayer } = useEditorStore.getState();
    if (document?.id !== move.before.id) return;
    duplicateActiveLayer({ moved: { layerIds, place: (withCopies, copyIds) => {
      const there = placed(move, withCopies, copyIds, delta);
      return badgeCopies()?.withNextNumbers(there, copyIds) ?? there;
    } } });
  };
  if (anyBadge(move.before, layerIds) && !badgeCopies()) void loadBadgeCopies().then(keep); else keep();
}
