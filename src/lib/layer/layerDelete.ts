import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import { findLayerById } from '@/model/Layer';
import { clippedDependentsOfRemoval } from '@/model/LayerClipping';
import { countNoun } from '@/lib/shell/copyFormat';
import { layerMaskApplyDisabledReason } from './layerMaskActions';

export interface LayerDeleteSummary {
  body: string;
  /**
   * What happens to the layers clipped to the one being deleted, or `null` when
   * nothing is clipped to it. Deleting a base releases the lowest dependent and
   * re-anchors the rest, which changes the composited image without changing
   * the stack — so the confirmation has to say it before the gesture.
   */
  clippingReleaseNote: string | null;
  confirmLabel: string;
  layerId: string;
  layerName: string;
  title: string;
  totalLayerCount: number;
}

export interface LayerMaskDeleteSummary {
  body: string;
  confirmLabel: string;
  layerId: string;
  layerName: string;
  title: string;
}

export interface LayerMaskApplySummary {
  body: string;
  confirmLabel: string;
  layerId: string;
  layerName: string;
  title: string;
}

function layerWord(count: number): string {
  return count === 1 ? 'layer' : 'layers';
}

/**
 * Names what the surviving clipped layers lose when `removedIds` goes.
 *
 * "Lose its clipping base" is exactly true of every dependent: each one's
 * current base disappears. Deliberately not "will be released", which is true
 * only of the lowest one, and deliberately one clause, not two — the
 * re-anchoring is a consequence of the same fact.
 *
 * Exported so the panel's multi-selection branch, which rebuilds the dialog
 * body from scratch, says the same sentence rather than a second one.
 */
export function clippingReleaseNoteForRemoval(
  document: Document,
  removedIds: ReadonlySet<string>,
): string | null {
  const dependents = clippedDependentsOfRemoval(document.layers, removedIds);

  if (dependents.length === 0) {
    return null;
  }

  if (dependents.length === 1) {
    return 'The layer clipped to it, “' + (dependents[0]?.name ?? '') + '”, will lose its clipping base.';
  }

  return 'The ' + countNoun(dependents.length, 'layer') + ' clipped to it will lose their clipping base.';
}

export function layerDeleteSummary(document: Document | null, layerId: string | null): LayerDeleteSummary | null {
  if (!document || !layerId) {
    return null;
  }

  const layer = findLayerById(document.layers, layerId);

  if (!layer) {
    return null;
  }

  const descendantIds = getLayerAndDescendantIds(document, layerId);
  const totalLayerCount = document.layers.filter((candidate) => descendantIds.has(candidate.id)).length;
  const nestedCount = Math.max(0, totalLayerCount - 1);
  const quotedName = '“' + layer.name + '”';

  const clippingReleaseNote = clippingReleaseNoteForRemoval(document, descendantIds);
  // 'This can be undone from History.' stays last: it is the reassurance the
  // dialog closes on, and the panel pins it as the body's final sentence.
  const clippingClause = clippingReleaseNote ? ' ' + clippingReleaseNote : '';

  if (nestedCount > 0) {
    return {
      body:
        'Delete ' +
        quotedName +
        ' and its ' +
        nestedCount.toString() +
        ' nested ' +
        layerWord(nestedCount) +
        '?' +
        clippingClause +
        ' This can be undone from History.',
      clippingReleaseNote,
      confirmLabel: 'Delete Layers',
      layerId,
      layerName: layer.name,
      title: 'Delete Layer Group',
      totalLayerCount,
    };
  }

  return {
    body: 'Delete ' + quotedName + '?' + clippingClause + ' This can be undone from History.',
    clippingReleaseNote,
    confirmLabel: 'Delete Layer',
    layerId,
    layerName: layer.name,
    title: 'Delete Layer',
    totalLayerCount,
  };
}

export function layerMaskDeleteSummary(document: Document | null, layerId: string | null): LayerMaskDeleteSummary | null {
  if (!document || !layerId) {
    return null;
  }

  const layer = findLayerById(document.layers, layerId);

  if (!layer?.hasMask) {
    return null;
  }

  const quotedName = '“' + layer.name + '”';

  return {
    body: 'Delete the layer mask on ' + quotedName + '? Mask pixels can be restored with Undo from History.',
    confirmLabel: 'Delete Mask',
    layerId,
    layerName: layer.name,
    title: 'Delete Layer Mask',
  };
}

export function layerMaskApplySummary(document: Document | null, layerId: string | null): LayerMaskApplySummary | null {
  if (!document || !layerId) {
    return null;
  }

  const layer = findLayerById(document.layers, layerId);

  if (!layer || layerMaskApplyDisabledReason(layer)) {
    return null;
  }

  const quotedName = '“' + layer.name + '”';

  return {
    body: 'Apply the layer mask on ' + quotedName + ' to the layer pixels? This removes the editable mask, but can be undone from History.',
    confirmLabel: 'Apply Mask',
    layerId,
    layerName: layer.name,
    title: 'Apply Layer Mask',
  };
}
