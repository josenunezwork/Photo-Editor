import {
  CAPTURE_KEY_VERSION,
  type EffectComparisonBeforeCaptureKeyInput,
  finiteNumber,
  nonNegativeInteger,
  normalizeEffectComparisonSplit,
} from '@/lib/effect/effectComparison';

/**
 * Non-effect capture key for the Before (`effects-bypassed`) snapshot.
 * Deliberately ignores `document.revision`, `layer.effects`, `layer.styles`,
 * and split position so dragging an effect or style slider never recomposites
 * the unchanged Before side, while any non-effect layer, mask, transform,
 * selection, source-revision, viewport, or backdrop edit recaptures it.
 */
export function effectComparisonBeforeCaptureKey(input: EffectComparisonBeforeCaptureKeyInput): string {
  const { document, getSourceRevision } = input;
  const selection = document.selection;

  return JSON.stringify({
    version: CAPTURE_KEY_VERSION,
    documentId: document.id,
    documentSize: {
      width: finiteNumber(document.width),
      height: finiteNumber(document.height),
    },
    contentGeneration: finiteNumber(input.contentGeneration),
    backdropGeneration: finiteNumber(input.backdropGeneration),
    selection: selection
      ? {
        id: selection.id,
        width: finiteNumber(selection.width),
        height: finiteNumber(selection.height),
        feather: finiteNumber(selection.feather),
        bounds: selection.bounds
          ? {
            x: finiteNumber(selection.bounds.x),
            y: finiteNumber(selection.bounds.y),
            w: finiteNumber(selection.bounds.w),
            h: finiteNumber(selection.bounds.h),
          }
          : null,
      }
      : null,
    layers: document.layers.map((layer) => {
      const sourceSize = layer.sourceSize ?? layer.size;
      return {
        id: layer.id,
        type: layer.type,
        parentId: layer.parentId,
        visible: layer.visible,
        opacity: finiteNumber(layer.opacity),
        blendMode: layer.blendMode,
        clipToBelow: layer.clipToBelow,
        hasMask: layer.hasMask,
        maskEnabled: layer.maskEnabled,
        maskProperties: layer.maskProperties ?? null,
        offset: {
          x: finiteNumber(layer.offset.x),
          y: finiteNumber(layer.offset.y),
        },
        size: {
          w: finiteNumber(layer.size.w),
          h: finiteNumber(layer.size.h),
        },
        sourceSize: {
          w: finiteNumber(sourceSize.w),
          h: finiteNumber(sourceSize.h),
        },
        rotation: finiteNumber(layer.rotation),
        quad: layer.quad
          ? layer.quad.corners.map((corner) => [finiteNumber(corner.x), finiteNumber(corner.y)])
          : null,
        blendIf: layer.blendIf ?? null,
        sourceRevision: finiteNumber(getSourceRevision?.(layer.id) ?? 0),
      };
    }),
    viewport: {
      zoom: finiteNumber(input.viewport.zoom, 1),
      panX: finiteNumber(input.viewport.panX),
      panY: finiteNumber(input.viewport.panY),
    },
    canvas: {
      width: finiteNumber(input.canvasSize.width),
      height: finiteNumber(input.canvasSize.height),
      dpr: finiteNumber(input.canvasSize.dpr, 1),
    },
    drawingBuffer: {
      width: nonNegativeInteger(input.drawingBuffer.width),
      height: nonNegativeInteger(input.drawingBuffer.height),
    },
  });
}

/**
 * Maps a document-space comparison split into a cropped preview window's local
 * coordinate range so the split divider stays anchored to the full document.
 */
export function effectComparisonWindowSplit(
  split: number,
  window: { readonly cropped: boolean; readonly fullWidth: number; readonly width: number; readonly x: number }
): number {
  const safeSplit = normalizeEffectComparisonSplit(split);
  if (!window.cropped || safeSplit <= 0 || safeSplit >= 1 || window.width <= 0) {
    return safeSplit;
  }
  return normalizeEffectComparisonSplit((window.fullWidth * safeSplit - window.x) / window.width);
}
