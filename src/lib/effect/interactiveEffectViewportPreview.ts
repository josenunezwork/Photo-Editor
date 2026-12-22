import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** Coalescing quiet window after the last parameter change before full-resolution settle runs. */
export const INTERACTIVE_EFFECT_SETTLE_DELAY_MS = 80;

export interface InteractiveEffectPreviewTracker {
  lastDocument: Document | null;
  lastSourceRevisions: Map<string, number>;
  unsettled: boolean;
  settleDue: boolean;
  /** The view the last Before/After split was drawn for; null when the last frame was not a split. */
  lastSplitView: object | null;
}

export function createInteractiveEffectPreviewTracker(): InteractiveEffectPreviewTracker {
  return {
    lastDocument: null,
    lastSourceRevisions: new Map<string, number>(),
    unsettled: false,
    settleDue: false,
    lastSplitView: null,
  };
}

function sameNonEffectLayerProps(a: Layer, b: Layer): boolean {
  if (
    a.id !== b.id
    || a.type !== b.type
    || a.parentId !== b.parentId
    || a.clipToBelow !== b.clipToBelow
    || a.hasMask !== b.hasMask
    || a.maskEnabled !== b.maskEnabled
    || a.offset.x !== b.offset.x
    || a.offset.y !== b.offset.y
    || a.size.w !== b.size.w
    || a.size.h !== b.size.h
    || a.rotation !== b.rotation
    || a.quad !== b.quad
    || a.adjustmentScope !== b.adjustmentScope
    || a.adjustmentSelection !== b.adjustmentSelection
  ) {
    return false;
  }

  if (a.type === 'adjustment') {
    return a.blendMode === b.blendMode;
  }

  return a.visible === b.visible && a.blendMode === b.blendMode;
}

/**
 * True when `next` is the same underlying raster/selection document as `prev` and differs
 * only in layer effect stacks, layer styles, Blend If, layer opacity, or adjustment-layer
 * parameters/visibility/addition.
 */
export function isInteractiveEffectOnlyChange(
  prev: Document | null,
  prevRevisions: ReadonlyMap<string, number>,
  next: Document,
  getSourceRevision: (layerId: string) => number,
): { sameBase: boolean; effectChanged: boolean } {
  if (
    prev === null
    || prev.id !== next.id
    || prev.width !== next.width
    || prev.height !== next.height
    || prev.selection !== next.selection
    || prev.lutAssets !== next.lutAssets
  ) {
    return { sameBase: false, effectChanged: false };
  }

  for (const layer of next.layers) {
    if (layer.type === 'raster' || layer.hasMask) {
      const priorRev = prevRevisions.get(layer.id);
      if (priorRev !== undefined && priorRev !== getSourceRevision(layer.id)) {
        return { sameBase: false, effectChanged: false };
      }
    }
  }

  if (prev === next) {
    return { sameBase: true, effectChanged: false };
  }

  if (prev.layers.length === next.layers.length) {
    let effectChanged = false;
    for (let i = 0; i < next.layers.length; i += 1) {
      const a = prev.layers[i]!;
      const b = next.layers[i]!;
      if (!sameNonEffectLayerProps(a, b)) {
        return { sameBase: false, effectChanged: false };
      }
      if (
        a.effects !== b.effects
        || a.styles !== b.styles
        || a.blendIf !== b.blendIf
        || a.opacity !== b.opacity
        || (b.type === 'adjustment' && a.visible !== b.visible)
      ) {
        effectChanged = true;
      }
    }
    return { sameBase: true, effectChanged };
  }

  // Allow adding or removing a single adjustment layer without changing any non-adjustment layer.
  const prevNonAdj = prev.layers.filter((layer) => layer.type !== 'adjustment');
  const nextNonAdj = next.layers.filter((layer) => layer.type !== 'adjustment');
  if (
    Math.abs(next.layers.length - prev.layers.length) === 1
    && prevNonAdj.length === nextNonAdj.length
    && prevNonAdj.every((a, idx) => {
      const b = nextNonAdj[idx]!;
      return sameNonEffectLayerProps(a, b)
        && a.effects === b.effects
        && a.styles === b.styles
        && a.blendIf === b.blendIf
        && a.opacity === b.opacity;
    })
  ) {
    return { sameBase: true, effectChanged: true };
  }

  return { sameBase: false, effectChanged: false };
}

/**
 * True while a transient hover audition (Look preset hover or Effect Solo)
 * should render directly at display resolution without arming the full-res
 * settle timer, preventing 24 MP stalls while sweeping across presets.
 */
export function usesUnsettledHoverViewportPreview(
  hoverPreviewActive: boolean,
  canPreviewAtViewport: boolean,
): boolean {
  return hoverPreviewActive && canPreviewAtViewport;
}

/**
 * `splitView` is the viewport of a Before/After split. A split composites the photo twice at full size for
 * each new view, so panning or zooming one previews at screen size and settles, as an edit does. Without a
 * split a view change only re-presents the cached composite and needs no preview.
 */
export function stepInteractiveEffectPreview(
  tracker: InteractiveEffectPreviewTracker,
  next: Document,
  canPreviewAtViewport: boolean,
  getSourceRevision: (layerId: string) => number,
  splitView: object | null = null,
): 'draft-preview' | 'full-render' {
  const splitViewMoved = splitView !== null && tracker.lastSplitView !== null && tracker.lastSplitView !== splitView;
  tracker.lastSplitView = splitView;
  const { sameBase, effectChanged } = isInteractiveEffectOnlyChange(
    tracker.lastDocument,
    tracker.lastSourceRevisions,
    next,
    getSourceRevision,
  );

  tracker.lastDocument = next;
  tracker.lastSourceRevisions.clear();
  for (const layer of next.layers) {
    tracker.lastSourceRevisions.set(layer.id, getSourceRevision(layer.id));
  }

  if (!canPreviewAtViewport || !sameBase) {
    tracker.unsettled = false;
    tracker.settleDue = false;
    return 'full-render';
  }

  if (effectChanged || splitViewMoved) {
    tracker.unsettled = true;
    tracker.settleDue = false;
    return 'draft-preview';
  }

  if (tracker.unsettled && !tracker.settleDue) {
    return 'draft-preview';
  }

  tracker.unsettled = false;
  tracker.settleDue = false;
  return 'full-render';
}
