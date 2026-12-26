/**
 * Pure document plan builder for `Layer ▸ Line Up Photos`.
 *
 * Maps each moving layer's existing document corners through its solved forward homography into a
 * non-destructive `layer.quad` (preserving original pixels, masks, styles, and effects), optionally
 * attaches non-destructive Match Color 3D LUT adjustments, and computes both the largest shared-area
 * crop rectangle and the cropped commit document so Keep lands in ONE Undo step.
 */

import { computeSharedCropRect, type CropRect } from '@/lib/align/sharedCrop';
import { materializeDocumentGeometryPlan, planDocumentGeometry } from '@/lib/document/documentGeometry';
import {
  applyHomography,
  isRenderableQuad,
  quadSignedArea,
  type Homography,
  type QuadCorners,
} from '@/lib/homography';
import { layerDocumentCorners, layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { buildLutEffect } from '@/lib/layer/lutEffect';
import { replaceLayers, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { LutAsset } from '@/model/LutAsset';

export interface LineUpDocumentPlanInput {
  readonly before: Document;
  /** Selected visible raster layer ids participating in the alignment, bottom-to-top. */
  readonly layerIds: readonly string[];
  /** Id of the stationary reference layer. */
  readonly baseLayerId: string;
  /** Map from moving layer id -> forward homography (`moving doc px -> base doc px`). */
  readonly homographyByLayerId: ReadonlyMap<string, Homography>;
  /** Whether to crop the canvas to the largest shared rectangle on Keep. */
  readonly cropToShared: boolean;
  /** Optional Match Color LUT assets (keyed by moving layer id) when Match light and color is on. */
  readonly matchColorLuts?: ReadonlyMap<string, LutAsset>;
}

export interface LineUpDocumentPlan {
  /** Uncropped document with aligned layer quads + optional Match Color LUTs (for live canvas preview). */
  readonly previewDocument: Document;
  /** Final document to commit on Keep (cropped to shared area whenever requested and planned). */
  readonly commitDocument: Document;
  /** Largest axis-aligned rectangle covered by all aligned participating layers, or null if degenerate. */
  readonly sharedCrop: CropRect | null;
  /** True when the shared crop changed the canvas dimensions in `commitDocument`. */
  readonly croppedInCommit: boolean;
  /** True when the shared crop also reallocates document-grid masks (groups/adjustments) in the same single History step. */
  readonly hasMaskCropResources: boolean;
  /** Number of layers whose geometry was updated. */
  readonly movedLayerCount: number;
}

/** Projects a layer's 4 document corners through `forwardH` and validates convexity + positive winding. */
export function alignedCornersForLayer(layer: Layer, forwardH: Homography): QuadCorners | null {
  const currentCorners = layerDocumentCorners(layer);
  const mapped = currentCorners.map((pt) => applyHomography(forwardH, pt));
  if (mapped.some((pt) => pt === null)) return null;
  const quad = [mapped[0]!, mapped[1]!, mapped[2]!, mapped[3]!] as const;
  if (!isRenderableQuad(quad) || quadSignedArea(quad) <= 0) return null;
  return quad;
}

export function buildLineUpDocumentPlan(input: LineUpDocumentPlanInput): LineUpDocumentPlan {
  const { before, layerIds, baseLayerId, homographyByLayerId, cropToShared, matchColorLuts } = input;
  const participating = new Set(layerIds);
  const alignedQuads: QuadCorners[] = [];
  let movedLayerCount = 0;

  const updatedLayers = before.layers.map((layer): Layer => {
    if (!participating.has(layer.id)) return layer;

    if (layer.id === baseLayerId) {
      const baseCorners = layerDocumentCorners(layer);
      if (isRenderableQuad(baseCorners)) alignedQuads.push(baseCorners);
      return layer;
    }

    const forwardH = homographyByLayerId.get(layer.id);
    if (!forwardH || layer.locked || layerHasLockedAncestry(before, layer)) {
      const cur = layerDocumentCorners(layer);
      if (isRenderableQuad(cur)) alignedQuads.push(cur);
      return layer;
    }

    const quad = alignedCornersForLayer(layer, forwardH);
    if (!quad) {
      const cur = layerDocumentCorners(layer);
      if (isRenderableQuad(cur)) alignedQuads.push(cur);
      return layer;
    }

    alignedQuads.push(quad);
    movedLayerCount += 1;
    return { ...layer, quad: { corners: quad } };
  });

  let previewDoc = replaceLayers(before, updatedLayers, before.activeLayerId);

  if (matchColorLuts && matchColorLuts.size > 0) {
    for (const [layerId, asset] of matchColorLuts) {
      if (layerId === baseLayerId || !participating.has(layerId)) continue;
      const target = previewDoc.layers.find((l) => l.id === layerId);
      if (!target || target.locked || layerHasLockedAncestry(previewDoc, target)) continue;
      const built = buildLutEffect(previewDoc, layerId, asset, 1);
      if (built.ok) previewDoc = built.after;
    }
  }

  const sharedCrop = alignedQuads.length >= 2
    ? computeSharedCropRect(before.width, before.height, alignedQuads)
    : null;

  const cropChangesSize = sharedCrop !== null
    && (sharedCrop.x !== 0 || sharedCrop.y !== 0 || sharedCrop.width !== before.width || sharedCrop.height !== before.height);

  let commitDocument = previewDoc;
  let croppedInCommit = false;
  let hasMaskCropResources = false;

  if (cropToShared && sharedCrop && cropChangesSize) {
    const geomPlan = planDocumentGeometry(previewDoc, {
      kind: 'crop',
      x: sharedCrop.x,
      y: sharedCrop.y,
      width: sharedCrop.width,
      height: sharedCrop.height,
    });
    if (geomPlan.kind === 'planned') {
      const materialized = materializeDocumentGeometryPlan(geomPlan, previewDoc);
      if (materialized) {
        commitDocument = materialized;
        croppedInCommit = true;
        hasMaskCropResources = geomPlan.resourceEntries.some(
          (entry) => entry.source !== null || entry.mask !== null,
        );
      }
    }
  }

  return {
    previewDocument: previewDoc,
    commitDocument,
    sharedCrop,
    croppedInCommit,
    hasMaskCropResources,
    movedLayerCount,
  };
}
