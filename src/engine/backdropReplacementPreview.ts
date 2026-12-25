import { hexToRgba, rgbaToLinearTuple } from '@/lib/color/color';
import { documentSelectionToSource } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { layersWithPhotoMask, newGround, type PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';

/** Synthetic draft-only layer id for live Background Replacement preview. */
export const BACKDROP_PREVIEW_LAYER_ID = '__gimpshop_backdrop_preview__';

export interface BackdropReplacementPreviewSpec {
  /** The layer, or the group of the photo's layers, being previewed over the backdrop. */
  layerId: string;
  /** Holds `layerId` when it is a group the open document does not have yet. */
  target?: PhotoMaskTarget;
  /** Pending subject selection in document coordinates (null when the layer already has a mask). */
  subjectSelection: Selection | null;
  /** Solid hex backdrop color (e.g. '#ffffff'), or null for a transparent cutout preview. */
  color: string | null;
}

export interface BackdropReplacementMaskCache {
  key: string;
  coverage: Selection;
}

export interface BackdropReplacementPreviewPlan {
  document: Document;
  targetLayer: Layer;
  backdropLayerId: string | null;
  backdropFill: readonly [number, number, number, number] | null;
  pendingMaskSource: Selection | null;
}

const VALID_HEX_COLOR = /^#[0-9a-f]{6}$/i;

/**
 * Builds the transient preview document matching `editorStore.replaceLayerBackground`
 * pixel-for-pixel (including `documentSelectionToSource` on offset/transformed layers)
 * without mutating the store or canonical layer resources.
 */
export function buildBackdropReplacementPreview(
  source: Document,
  spec: BackdropReplacementPreviewSpec,
  cachedMask?: BackdropReplacementMaskCache | null,
): { plan: BackdropReplacementPreviewPlan; maskCache: BackdropReplacementMaskCache | null } | null {
  const document = spec.target?.document ?? source;
  const layerIndex = document.layers.findIndex(entry => entry.id === spec.layerId);
  const layer = layerIndex >= 0 ? document.layers[layerIndex] : null;
  if (!layer || !(layer.type === 'raster' || (spec.target && layer.type === 'group')) || layer.clipToBelow || (layer.hasMask && !layer.maskEnabled)) {
    return null;
  }
  const color = spec.color !== null && VALID_HEX_COLOR.test(spec.color) ? spec.color : null;
  if (spec.color !== null && color === null) return null;
  if (layer.hasMask && color === null) return null;
  if (!layer.hasMask && (
    !spec.subjectSelection?.bounds
    || spec.subjectSelection.width !== document.width
    || spec.subjectSelection.height !== document.height
  )) {
    return null;
  }

  let maskCache: BackdropReplacementMaskCache | null = null;
  let pendingMaskSource: Selection | null = null;
  if (!layer.hasMask && spec.subjectSelection) {
    const key = [
      layer.id,
      spec.subjectSelection.id,
      layer.offset.x,
      layer.offset.y,
      layer.size.w,
      layer.size.h,
      layer.sourceSize?.w ?? '',
      layer.sourceSize?.h ?? '',
      layer.rotation ?? 0,
      layer.quad ? layer.quad.corners.map(point => `${point.x},${point.y}`).join(';') : '',
    ].join('|');
    if (cachedMask && cachedMask.key === key) {
      pendingMaskSource = cachedMask.coverage;
      maskCache = cachedMask;
    } else {
      pendingMaskSource = documentSelectionToSource(spec.subjectSelection, layer);
      maskCache = { key, coverage: pendingMaskSource };
    }
  }

  const backdropLayer: Layer | null = color === null
    ? null
    : { ...newGround(document, layer, 'Backdrop preview', spec.target), id: BACKDROP_PREVIEW_LAYER_ID };
  const backdropFill = color === null ? null : rgbaToLinearTuple(hexToRgba(color));
  // The ground whose place the new color takes is gone once that is kept, wherever it lies.
  const { copiesBelow, ground } = spec.target ?? {};
  const layers = layersWithPhotoMask(document.layers, layer, color === null ? copiesBelow : ground && [ground.id]);
  const targetLayer = layers[layerIndex]!;
  if (backdropLayer) {
    layers.splice(layerIndex, 0, backdropLayer);
  }
  return {
    plan: {
      document: { ...document, layers },
      targetLayer,
      backdropLayerId: backdropLayer?.id ?? null,
      backdropFill,
      pendingMaskSource,
    },
    maskCache,
  };
}

/** Converts top-down `[0, 1]` coverage into bottom-up RGBA8 pixels for WebGL mask upload. */
export function topDownMaskToRgba8(data: Float32Array, width: number, height: number): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const sourceOffset = (height - row - 1) * width;
    const targetOffset = row * width;
    for (let column = 0; column < width; column += 1) {
      const value = Math.round(Math.min(1, Math.max(0, data[sourceOffset + column] ?? 0)) * 255);
      const offset = (targetOffset + column) * 4;
      pixels[offset] = value;
      pixels[offset + 1] = value;
      pixels[offset + 2] = value;
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}
