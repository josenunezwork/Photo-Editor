/** Finds the faces, number plates and writing that Edit ▸ Hide Private Details suggests to hide. */
import type { DetectedTextOrPlate } from '@/lib/pixelOps/hidePrivate/findPrivateDetails';
import type { HidePrivateDetailsWorkerClient } from '@/lib/pixelOps/hidePrivate/hidePrivateDetailsWorkerClient';
import type { HidePrivateRect, HidePrivateRegion } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import { extractMaskContours, freshRedactionSeed, type RgbaImageBuffer } from '@/lib/pixelOps/hidePrivate/redactPixels';
import type { Document as EditorDocument } from '@/model/Document';
import { createId } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { findFacesOnDevice } from './hidePrivateDetailsCommit';

/** Large enough to look for small print, and to see it, in a photo of 24 megapixels. */
export const PREVIEW_MAX_EDGE = 3200;

export interface PrivateFind {
  readonly region: HidePrivateRegion;
  /** How plainly it is what it is taken for; see `isSurelyPrivate`. */
  readonly score: number;
}

/** Whether a find may be hidden without a person looking at it first. */
export const isSurelyPrivate = ({ region: { kind }, score }: PrivateFind): boolean => score >= (kind === 'text' ? 1.5 : 1);

export type ReadNativeRect = (rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }) => Promise<RgbaImageBuffer | null>;

/** Shared reader for native-resolution 24 MP small-print ROI crops. */
export function createReadNativeRect(
  actions: CanvasActions | null | undefined,
  document: EditorDocument,
  signal: AbortSignal,
): ReadNativeRect | undefined {
  if (!actions?.readExportPreviewPixels) return undefined;
  const read = actions.readExportPreviewPixels;
  return (rect) => read({ document, revision: document.revision, signal, scope: 'document', rect });
}

interface NativeRoiSpec {
  readonly rect: HidePrivateRect;
  readonly seedOnly: boolean;
}

function clampCenteredRoi(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  maxW: number,
  maxH: number,
  docW: number,
  docH: number,
): HidePrivateRect {
  const w = Math.min(docW, maxW, Math.max(32, x1 - x0));
  const h = Math.min(docH, maxH, Math.max(32, y1 - y0));
  const cx = (x0 + x1) * 0.5;
  const cy = (y0 + y1) * 0.5;
  const x = Math.max(0, Math.min(docW - w, Math.round(cx - w * 0.5)));
  const y = Math.max(0, Math.min(docH - h, Math.round(cy - h * 0.5)));
  return { x, y, w: Math.round(w), h: Math.round(h) };
}

function buildSmallPrintNativeRois(
  items: readonly DetectedTextOrPlate[],
  smallPrintSeeds: readonly HidePrivateRect[],
  docW: number,
  docH: number,
): NativeRoiSpec[] {
  // Re-read compact small print found at 3200 px (12-28 px tilted text at 24 MP -> rect <= 185x420 px)
  // AND any coarse sub-threshold speck clusters where 12-15 px shaded print fell below `minH = 6` at 3200 px.
  const small = items.filter((d) => d.kind === 'text' && d.rect.h <= 185 && d.rect.w <= 420);
  const raw: { x0: number; y0: number; x1: number; y1: number; seedOnly: boolean }[] = [];

  for (const d of small) {
    const pad = Math.min(220, Math.max(120, Math.round(Math.max(d.rect.w, d.rect.h) * 0.9)));
    raw.push({
      x0: Math.max(0, Math.floor(d.rect.x - pad)),
      y0: Math.max(0, Math.floor(d.rect.y - pad)),
      x1: Math.min(docW, Math.ceil(d.rect.x + d.rect.w + pad)),
      y1: Math.min(docH, Math.ceil(d.rect.y + d.rect.h + pad)),
      seedOnly: false,
    });
  }

  for (const s of smallPrintSeeds) {
    const sx = s.x + s.w * 0.5;
    const sy = s.y + s.h * 0.5;
    const alreadyCovered = items.some((d) => sx >= d.rect.x - 40 && sx <= d.rect.x + d.rect.w + 40 && sy >= d.rect.y - 40 && sy <= d.rect.y + d.rect.h + 40);
    if (alreadyCovered) continue;
    const pad = Math.min(180, Math.max(120, Math.round(Math.max(s.w, s.h) * 0.9)));
    raw.push({
      x0: Math.max(0, Math.floor(s.x - pad)),
      y0: Math.max(0, Math.floor(s.y - pad)),
      x1: Math.min(docW, Math.ceil(s.x + s.w + pad)),
      y1: Math.min(docH, Math.ceil(s.y + s.h + pad)),
      seedOnly: true,
    });
  }

  if (raw.length === 0) return [];
  const merged: { x0: number; y0: number; x1: number; y1: number; seedOnly: boolean }[] = [];
  for (const b of raw) {
    const hit = merged.find((m) => m.x0 - 40 <= b.x1 && m.x1 + 40 >= b.x0 && m.y0 - 40 <= b.y1 && m.y1 + 40 >= b.y0);
    if (hit) {
      hit.x0 = Math.min(hit.x0, b.x0);
      hit.y0 = Math.min(hit.y0, b.y0);
      hit.x1 = Math.min(docW, Math.max(hit.x1, b.x1));
      hit.y1 = Math.min(docH, Math.max(hit.y1, b.y1));
      hit.seedOnly &&= b.seedOnly;
    } else {
      merged.push({ ...b });
    }
  }
  return merged.slice(0, 3).map((m) => ({
    rect: clampCenteredRoi(m.x0, m.y0, m.x1, m.y1, m.seedOnly ? 640 : 960, m.seedOnly ? 480 : 720, docW, docH),
    seedOnly: m.seedOnly,
  }));
}

function sampleDetectionMask(det: DetectedTextOrPlate, x: number, y: number): boolean {
  const { rect, mask } = det;
  if (x < rect.x || x > rect.x + rect.w || y < rect.y || y > rect.y + rect.h) return false;
  if (!mask || mask.width < 1 || mask.height < 1) return true;
  const mx = Math.max(0, Math.min(mask.width - 1, Math.floor(((x - rect.x) / Math.max(1e-6, rect.w)) * mask.width)));
  const my = Math.max(0, Math.min(mask.height - 1, Math.floor(((y - rect.y) / Math.max(1e-6, rect.h)) * mask.height)));
  return mask.alpha[my * mask.width + mx]! >= 64;
}

/** Mask-aware overlap share so parallel tilted lines whose axis-aligned bboxes overlap are never treated as duplicates. */
function maskOverlapShare(a: DetectedTextOrPlate, b: DetectedTextOrPlate): number {
  const x0 = Math.max(a.rect.x, b.rect.x);
  const y0 = Math.max(a.rect.y, b.rect.y);
  const x1 = Math.min(a.rect.x + a.rect.w, b.rect.x + b.rect.w);
  const y1 = Math.min(a.rect.y + a.rect.h, b.rect.y + b.rect.h);
  if (x1 <= x0 || y1 <= y0) return 0;
  if (!a.mask && !b.mask) {
    const inter = (x1 - x0) * (y1 - y0);
    return inter / Math.max(1, Math.min(a.rect.w * a.rect.h, b.rect.w * b.rect.h));
  }
  const N = 16;
  let hitsA = 0, hitsB = 0, hitsBoth = 0;
  for (let iy = 0; iy < N; iy += 1) {
    const py = a.rect.y + ((iy + 0.5) / N) * a.rect.h;
    for (let ix = 0; ix < N; ix += 1) {
      const px = a.rect.x + ((ix + 0.5) / N) * a.rect.w;
      if (!sampleDetectionMask(a, px, py)) continue;
      hitsA += 1;
      if (sampleDetectionMask(b, px, py)) hitsBoth += 1;
    }
  }
  for (let iy = 0; iy < N; iy += 1) {
    const py = b.rect.y + ((iy + 0.5) / N) * b.rect.h;
    for (let ix = 0; ix < N; ix += 1) {
      const px = b.rect.x + ((ix + 0.5) / N) * b.rect.w;
      if (sampleDetectionMask(b, px, py)) hitsB += 1;
    }
  }
  const shareA = hitsA > 0 ? hitsBoth / hitsA : 0;
  const shareB = hitsB > 0 ? (hitsBoth * (a.rect.w * a.rect.h)) / Math.max(1, hitsB * (b.rect.w * b.rect.h)) : 0;
  return Math.max(shareA, Math.min(1, shareB));
}

function mergePreviewAndNativeDetections(
  previewItems: readonly DetectedTextOrPlate[],
  nativeHits: readonly DetectedTextOrPlate[],
): DetectedTextOrPlate[] {
  const out: DetectedTextOrPlate[] = [];
  // Prefer higher-resolution native detections first, deduplicating across overlapping ROIs.
  const sortedNative = [...nativeHits].sort((a, b) => Number(b.kind === 'plate') - Number(a.kind === 'plate') || b.score - a.score);
  for (const hit of sortedNative) {
    if (!out.some((existing) => maskOverlapShare(hit, existing) >= 0.48)) out.push(hit);
  }
  // Keep every preview hit not already replaced by an overlapping native detection so native ROIs can never erase Pass 1 hits.
  for (const prev of previewItems) {
    if (!out.some((existing) => maskOverlapShare(prev, existing) >= 0.45)) out.push(prev);
  }
  return out;
}

export async function findPrivateRegions(
  preview: RgbaImageBuffer,
  width: number,
  height: number,
  worker: HidePrivateDetailsWorkerClient,
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
  readNativeRect?: ReadNativeRect,
): Promise<{ readonly finds: readonly PrivateFind[]; readonly faceUnavailable: boolean }> {
  const { faces, unavailable = false } = await findFacesOnDevice(preview, width, height, signal, (fraction) => onProgress?.(Math.max(0.05, fraction * 0.62)));
  onProgress?.(0.65);
  const faceRects = faces.map(({ rect }) => rect);
  const isLargeDoc = Boolean(readNativeRect && Math.max(width, height) > PREVIEW_MAX_EDGE);
  const { items: previewOthers, smallPrintSeeds } = await worker.findTextAndPlates(
    preview.data,
    preview.width,
    preview.height,
    width,
    height,
    faceRects,
    signal,
    {
      wantSmallPrintSeeds: isLargeDoc,
      onProgress: (fraction) => onProgress?.(0.65 + fraction * (isLargeDoc ? 0.20 : 0.33)),
    },
  );
  let others: readonly DetectedTextOrPlate[] = previewOthers;

  // On 24 MP+ photos where Pass 1 spotted compact small print or dense sub-threshold speck clusters,
  // re-read only those centered ROIs at native resolution so 12-15 px letters keep every character.
  if (isLargeDoc && readNativeRect && !signal.aborted) {
    const rois = buildSmallPrintNativeRois(previewOthers, smallPrintSeeds, width, height);
    if (rois.length > 0) {
      const nativeHits: DetectedTextOrPlate[] = [];
      for (let idx = 0; idx < rois.length; idx += 1) {
        if (signal.aborted) break;
        const { rect: roi } = rois[idx]!;
        const crop = await readNativeRect(roi).catch(() => null);
        if (!crop || crop.width < 32 || crop.height < 32 || signal.aborted) continue;
        const localFaces = faceRects
          .filter((f) => f.x + f.w > roi.x && f.x < roi.x + roi.w && f.y + f.h > roi.y && f.y < roi.y + roi.h)
          .map((f) => ({ x: f.x - roi.x, y: f.y - roi.y, w: f.w, h: f.h }));
        const { items: found } = await worker.findTextAndPlates(
          crop.data,
          crop.width,
          crop.height,
          crop.width,
          crop.height,
          localFaces,
          signal,
          { maxAttackPasses: 3 },
        );
        for (const item of found) {
          // Skip native detections truncated by an interior ROI crop edge so they never replace full Pass-1 lines.
          const clippedLeft = roi.x > 0 && item.rect.x <= 14;
          const clippedTop = roi.y > 0 && item.rect.y <= 14;
          const clippedRight = roi.x + roi.w < width && item.rect.x + item.rect.w >= crop.width - 14;
          const clippedBottom = roi.y + roi.h < height && item.rect.y + item.rect.h >= crop.height - 14;
          if (clippedLeft || clippedTop || clippedRight || clippedBottom) continue;
          nativeHits.push({
            ...item,
            rect: { x: item.rect.x + roi.x, y: item.rect.y + roi.y, w: item.rect.w, h: item.rect.h },
            ...(item.contours ? { contours: item.contours.map((loop) => loop.map((p) => ({ x: p.x + roi.x, y: p.y + roi.y }))) } : {}),
          });
        }
        onProgress?.(0.85 + ((idx + 1) / rois.length) * 0.13);
      }
      if (nativeHits.length > 0) {
        others = mergePreviewAndNativeDetections(previewOthers, nativeHits);
      }
    }
  }
  onProgress?.(1);

  const toFind = (region: HidePrivateRegion, score: number): PrivateFind => {
    const find: PrivateFind = { score, region };
    return isSurelyPrivate(find) ? find : { score, region: { ...region, unsure: true } };
  };

  return {
    faceUnavailable: unavailable,
    finds: [
      ...faces.map(({ mask, rect, score }): PrivateFind => toFind({
        id: createId('hide-face'),
        kind: 'face',
        status: 'suggested',
        rect,
        mask,
        contours: extractMaskContours(mask.alpha, mask.width, mask.height, rect),
        seed: freshRedactionSeed(),
      }, score)),
      ...others.map(({ kind, rect, score, mask, contours }): PrivateFind => toFind({
        id: createId(kind === 'plate' ? 'hide-plate' : 'hide-text'),
        kind,
        status: 'suggested',
        rect,
        ...(mask ? { mask, contours: contours ?? extractMaskContours(mask.alpha, mask.width, mask.height, rect) } : {}),
        seed: freshRedactionSeed(),
      }, score)),
    ],
  };
}
