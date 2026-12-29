import { computeSharedCropRect, type CropRect } from '@/lib/align/photoAlign';
import { materializeDocumentGeometryPlan, planDocumentGeometry, type DocumentGeometryPlan } from '@/lib/document/documentGeometry';
import { applyHomography, isRenderableQuad, quadSignedArea, type Homography, type QuadCorners } from '@/lib/homography';
import { layerDocumentCorners, layerHasLockedAncestry } from '@/lib/layer/layerTransform';
import { buildLutEffect } from '@/lib/layer/lutEffect';
import { replaceLayers, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { LutAsset } from '@/model/LutAsset';

export interface LineUpDocumentPlan {
  readonly previewDocument: Document;
  readonly commitDocument: Document;
  readonly sharedCrop: CropRect | null;
  readonly croppedInCommit: boolean;
  /** The crop in `commitDocument`, which saved selections go along with. */
  readonly move: DocumentGeometryPlan | null;
  readonly hasMaskCropResources: boolean;
  readonly movedLayerCount: number;
}

export function alignedCornersForLayer(layer: Layer, forwardH: Homography): QuadCorners | null {
  const mapped = layerDocumentCorners(layer).map((pt) => applyHomography(forwardH, pt));
  if (mapped.some((pt) => pt === null)) return null;
  const quad = [mapped[0]!, mapped[1]!, mapped[2]!, mapped[3]!] as const;
  return isRenderableQuad(quad) && quadSignedArea(quad) > 0 ? quad : null;
}

export function buildLineUpDocumentPlan(input: {
  readonly before: Document; readonly layerIds: readonly string[]; readonly baseLayerId: string;
  readonly homographyByLayerId: ReadonlyMap<string, Homography>; readonly cropToShared: boolean;
  readonly matchColorLuts?: ReadonlyMap<string, LutAsset>;
}): LineUpDocumentPlan {
  const { before, layerIds, baseLayerId, homographyByLayerId, cropToShared, matchColorLuts } = input;
  const participating = new Set(layerIds), quads: QuadCorners[] = [];
  let movedLayerCount = 0;

  const layers = before.layers.map((layer): Layer => {
    if (!participating.has(layer.id)) return layer;
    const cur = layerDocumentCorners(layer);
    const fwd = layer.id === baseLayerId || layer.locked || layerHasLockedAncestry(before, layer) ? undefined : homographyByLayerId.get(layer.id);
    const quad = fwd ? alignedCornersForLayer(layer, fwd) : null;
    if (!quad) { if (isRenderableQuad(cur)) quads.push(cur); return layer; }
    quads.push(quad); movedLayerCount += 1;
    return { ...layer, quad: { corners: quad } };
  });

  let previewDoc = replaceLayers(before, layers, before.activeLayerId);
  for (const [id, asset] of matchColorLuts ?? []) {
    const t = id !== baseLayerId && participating.has(id) ? previewDoc.layers.find((l) => l.id === id) : undefined;
    if (!t || t.locked || layerHasLockedAncestry(previewDoc, t)) continue;
    const built = buildLutEffect(previewDoc, id, asset, 1);
    if (built.ok) previewDoc = built.after;
  }

  const sharedCrop = quads.length >= 2 ? computeSharedCropRect(before.width, before.height, quads) : null;
  const cropChanges = sharedCrop !== null && (sharedCrop.x !== 0 || sharedCrop.y !== 0 || sharedCrop.width !== before.width || sharedCrop.height !== before.height);
  let commitDocument = previewDoc, croppedInCommit = false, hasMaskCropResources = false, move: DocumentGeometryPlan | null = null;
  if (cropToShared && sharedCrop && cropChanges) {
    const gp = planDocumentGeometry(previewDoc, { kind: 'crop', ...sharedCrop });
    const mat = gp.kind === 'planned' ? materializeDocumentGeometryPlan(gp, previewDoc) : null;
    if (gp.kind === 'planned' && mat) {
      commitDocument = mat; croppedInCommit = true; move = gp;
      hasMaskCropResources = gp.resourceEntries.some((e) => e.source !== null || e.mask !== null);
    }
  }
  return { previewDocument: previewDoc, commitDocument, sharedCrop, croppedInCommit, move, hasMaskCropResources, movedLayerCount };
}
