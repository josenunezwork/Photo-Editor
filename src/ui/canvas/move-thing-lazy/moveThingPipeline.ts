import type { Compositor } from '@/engine/Compositor';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import type { CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';
import { createSelectionFromNormalizedMask, rasterizePolygon } from '@/model/Selection';
import type { Document } from '@/model/Document';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { selectionFillMargin } from '@/ui/canvas/pixelOps/selectionFill';
import type { PromptThing, PromptThings } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';

import type { DefringeCrop, PixelRect, RgbaImage } from './moveThingExtraction';
import type { WorkerFillJobPayload } from './moveThingWorkerClient';

/** Work resolution long edge for fast interactive pick, shadow check and quick fill. */
export const MOVE_THING_WORK_EDGE = 1024;

export interface PhotoThingsSnapshot {
  readonly width: number;
  readonly height: number;
  readonly list: readonly PromptThing[];
}

export type RawPickOutcome =
  | {
      readonly kind: 'mask';
      readonly mask: Float32Array;
      readonly width: number;
      readonly height: number;
      readonly checkBackgroundEdges: boolean;
      readonly checkPhoto: boolean;
    }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'cancelled' };

/** Text-layer bounding boxes in normalized 0..1 coordinates (matches `useAskAreaThingsLook.ts` so `things()` caches share cleanly). */
export function documentWordBoxes(doc: Pick<Document, 'layers' | 'width' | 'height'>): PromptThing['box'][] {
  return doc.layers
    .filter((layer) => layer.type === 'raster' && layer.text && layer.visible)
    .map((layer) => {
      const { x, y, w, h } = layerDocumentBounds(layer);
      return { left: x / doc.width, top: y / doc.height, width: w / doc.width, height: h / doc.height };
    });
}

/** Reads the composite photo at most `maxEdge` pixels on the long edge without stalling the window. */
export async function readCompositePhoto(
  document: Document,
  renderer: Compositor,
  maxEdge: number,
  signal: AbortSignal,
): Promise<RgbaImage | null> {
  if (signal.aborted) return null;
  const sample = await renderer.captureCompositeSampleAsync(document, maxEdge, signal).catch(() => null);
  if (signal.aborted) return null;
  if (sample && sample.width > 0 && sample.height > 0) {
    return { width: sample.width, height: sample.height, data: new Uint8Array(sample.data.buffer, sample.data.byteOffset, sample.data.byteLength) };
  }
  const sync = renderer.captureCompositeSample({ ...document, selection: null }, maxEdge);
  if (signal.aborted || !(sync.width > 0 && sync.height > 0)) return null;
  return { width: sync.width, height: sync.height, data: new Uint8Array(sync.data.buffer, sync.data.byteOffset, sync.data.byteLength) };
}

export function snapshotFromPromptThings(found: PromptThings): PhotoThingsSnapshot {
  return { width: found.width, height: found.height, list: found.things };
}

/** Looks up already-cached pre-found things (from Ask or an earlier open), or runs the finder once when cached on-device. */
export async function lookForPhotoThings(
  sampleKey: string,
  words: readonly PromptThing['box'][],
  readWork: () => Promise<RgbaImage | null>,
  signal: AbortSignal,
): Promise<PhotoThingsSnapshot | null> {
  if (typeof navigator === 'undefined' || !('gpu' in navigator) || typeof Worker === 'undefined') return null;
  try {
    const { promptSegmentationClient } = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient');
    const client = promptSegmentationClient();
    const cached = client.cachedThings(sampleKey);
    if (cached) return snapshotFromPromptThings(cached);

    const { warmAskObjectSelector } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
    const warm = await warmAskObjectSelector({
      sampleKey,
      read: async () => {
        const img = await readWork();
        return img ? { width: img.width, height: img.height, data: new Uint8Array(img.data) } : null;
      },
      signal,
    });
    if (!warm || signal.aborted) return null;
    const found = await client.things({ sampleKey, words, signal });
    if (!found.ok || signal.aborted) return null;
    return snapshotFromPromptThings(found.value);
  } catch {
    return null;
  }
}

/**
 * Queries the on-device object finder (`askObjectSelector.ts`, falling back to `runPointObjectWorker` when the finder
 * model is unavailable) and returns the raw document-sized mask for `moveThing.worker.ts` to clean off the main thread.
 * Never downloads without consent and never throws.
 */
export async function findRawThingMaskAtClick(options: {
  readonly documentId: string;
  readonly sampleKey: string;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly docX: number;
  readonly docY: number;
  readonly workPhoto: RgbaImage;
  readonly readAt: (maxEdge: number) => Promise<PixelBuffer | null>;
  readonly preFound: PromptThing | null;
  readonly preFoundSize: { readonly width: number; readonly height: number } | null;
  readonly signal: AbortSignal;
}): Promise<RawPickOutcome> {
  const { documentId, sampleKey, docWidth, docHeight, docX, docY, workPhoto, readAt, preFound, preFoundSize, signal } = options;
  if (signal.aborted) return { kind: 'cancelled' };

  const copyWork = (): PixelBuffer => ({ width: workPhoto.width, height: workPhoto.height, data: new Uint8Array(workPhoto.data) });

  // Fast path: the click landed on a pre-found thing.
  if (preFound && preFoundSize) {
    try {
      const { markFromOutline } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
      const fullMask = await markFromOutline(
        { docWidth, docHeight, read: copyWork, readAt },
        { alpha: preFound.alpha, width: preFoundSize.width, height: preFoundSize.height },
        signal,
      );
      if (signal.aborted) return { kind: 'cancelled' };
      if (fullMask) {
        return { kind: 'mask', mask: fullMask, width: docWidth, height: docHeight, checkBackgroundEdges: false, checkPhoto: false };
      }
    } catch { /* fall through to click finder */ }
  }

  // Primary finder: on-device SAM 2.1 (`askObjectSelector.ts`), only when cached / allowed.
  let modelExaminedClick = false;
  if (typeof navigator !== 'undefined' && 'gpu' in navigator && typeof Worker !== 'undefined') {
    try {
      const { selectAskObject } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
      const answer = await selectAskObject({
        sampleKey,
        read: copyWork,
        readAt,
        docWidth,
        docHeight,
        points: [{ x: docX, y: docY }],
        mode: 'click',
        signal,
      });
      if (signal.aborted) return { kind: 'cancelled' };
      if (answer.ok || answer.reason === 'no-object') modelExaminedClick = true;
      if (answer.ok) {
        return { kind: 'mask', mask: answer.mask, width: docWidth, height: docHeight, checkBackgroundEdges: true, checkPhoto: true };
      }
    } catch { /* fall through to subject worker */ }
  }

  if (signal.aborted) return { kind: 'cancelled' };
  // When the on-device object finder ran and refused the click (empty backdrop/wall), offer Lasso / Brush cleanly.
  if (modelExaminedClick) return { kind: 'not-found' };

  // Fallback finder: on-device subject / colour-connected point cutout worker.
  if (typeof Worker !== 'undefined') {
    try {
      const { runPointObjectWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
      const picked = await runPointObjectWorker(
        {
          sampleKey: `move-thing:${sampleKey}`,
          docWidth,
          docHeight,
          docX,
          docY,
          documentId,
          preferWholeSubject: true,
          excludePeople: false,
        },
        async () => copyWork(),
        signal,
      );
      if (signal.aborted) return { kind: 'cancelled' };
      if (picked?.mask && !picked.fellBack) {
        return { kind: 'mask', mask: picked.mask, width: docWidth, height: docHeight, checkBackgroundEdges: true, checkPhoto: false };
      }
    } catch { /* fall through to not-found */ }
  }

  return signal.aborted ? { kind: 'cancelled' } : { kind: 'not-found' };
}

/** Runs `cutoutEdge` defringing on a tight crop prepared by `moveThing.worker.ts`. */
export async function runDefringeOnCrop(crop: DefringeCrop | null, signal: AbortSignal): Promise<readonly CutoutEdgeTile[]> {
  if (!crop || signal.aborted) return [];
  const { width: cw, height: ch, rgba, mask, x: cx0, y: cy0 } = crop;
  const subject = createSelectionFromNormalizedMask(cw, ch, mask);
  const job = {
    photo: { width: cw, height: ch, data: rgba },
    kept: {
      subject,
      layer: { offset: { x: 0, y: 0 }, quad: null, rotation: 0, size: { w: cw, h: ch }, sourceSize: { w: cw, h: ch } },
    },
    alone: false,
  };
  try {
    let tiles: CutoutEdgeTile[];
    if (typeof Worker !== 'undefined') {
      const { runCutoutEdgeWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
      tiles = await runCutoutEdgeWorker(job);
    } else {
      const { cutoutEdge } = await import('@/lib/selection/cutoutEdgeColor');
      tiles = cutoutEdge(job);
    }
    if (signal.aborted) return [];
    return tiles.map((tile) => ({
      ...tile,
      rect: { x: tile.rect.x + cx0, y: tile.rect.y + cy0, w: tile.rect.w, h: tile.rect.h },
    }));
  } catch {
    return [];
  }
}

/** Runs `'smooth'` or `'texture'` fill in `selectionFill.worker.ts` using buffers prepared by `moveThing.worker.ts`. */
export async function runSelectionFillPayload(
  payload: WorkerFillJobPayload,
  kind: 'smooth' | 'texture',
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<Uint8ClampedArray | null> {
  if (signal.aborted) return null;
  const { createSelectionFillWorker, runSelectionFillWorker } = await import('@/ui/canvas/pixelOps/selectionFillWorkerFactory');
  if (signal.aborted) return null;
  const outcome = await runSelectionFillWorker(
    createSelectionFillWorker,
    {
      kind,
      region: payload.region,
      pixels: payload.pixels as Uint8ClampedArray<ArrayBuffer>,
      state: payload.state as Uint8Array<ArrayBuffer>,
    },
    { signal, ...(onProgress ? { onProgress } : {}) },
  );
  return signal.aborted || outcome.kind !== 'ok' ? null : outcome.pixels;
}

/** Surround margin for hole fill using the editor's shared `selectionFillMargin` rule. */
export function holeFillMarginFor(kind: 'smooth' | 'texture', width: number, height: number): number {
  return selectionFillMargin(kind, width, height);
}

/** Rasterizes a closed freehand lasso polygon into a work-sized 0..1 mask so even 24 MP lasso stays immediate. */
export function maskFromLasso(
  points: readonly { readonly x: number; readonly y: number }[],
  docWidth: number,
  docHeight: number,
  gridWidth: number,
  gridHeight: number,
): Float32Array | null {
  if (points.length < 3) return null;
  const sx = gridWidth / docWidth;
  const sy = gridHeight / docHeight;
  const scaled = points.map((p) => ({ x: p.x * sx, y: p.y * sy }));
  const selection = rasterizePolygon(scaled, { width: gridWidth, height: gridHeight });
  if (!selection.bounds) return null;
  return selection.data;
}

/** Paints or erases a soft circular brush dab along `(ax, ay) -> (bx, by)` in place and returns the touched rect. */
export function paintBrushSegment(
  mask: Float32Array,
  width: number,
  height: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radius: number,
  erase: boolean,
): PixelRect | null {
  const r = Math.max(2, radius);
  const soft = Math.max(1.5, r * 0.2);
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - r - 1));
  const x1 = Math.min(width - 1, Math.ceil(Math.max(ax, bx) + r + 1));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by) - r - 1));
  const y1 = Math.min(height - 1, Math.ceil(Math.max(ay, by) + r + 1));
  if (x1 < x0 || y1 < y0) return null;
  for (let y = y0; y <= y1; y += 1) {
    const row = y * width;
    for (let x = x0; x <= x1; x += 1) {
      const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
      const dist = Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
      const v = Math.min(1, Math.max(0, (r - dist) / soft));
      if (v <= 0) continue;
      const idx = row + x;
      mask[idx] = erase ? Math.min(mask[idx]!, 1 - v) : Math.max(mask[idx]!, v);
    }
  }
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}
