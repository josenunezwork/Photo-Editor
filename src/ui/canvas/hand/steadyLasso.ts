/**
 * Steady Lasso: moves a roughly drawn closed freehand outline onto clear photo edges nearby (up to ~12 screen px),
 * leaves low-contrast or ambiguous stretches as drawn, runs off the main thread in `steady.worker.ts` with
 * cancellation and a delayed (>1 s) busy indicator on 24 MP photos, and combines with `combineSelections`.
 */
import type { Compositor } from '@/engine/Compositor';
import {
  applyFeatherRadius,
  combineSelections,
  rasterizePolygon,
  type PointShape,
  type Selection,
  type SelectionCombineMode,
} from '@/model/Selection';
import type { Document as EditorDocument } from '@/model/Document';
import { evenPoints, type HandPoint } from '@/lib/hand/snapPath';
import { rectAround, type HandRect } from '@/lib/hand/shape';
import { useEditorStore } from '@/state/editorStore';
import {
  polygonInsideIsNear,
  STEADY_LASSO_REACH_SCREEN_PX,
  STEADY_LASSO_STATION_STEP,
  verifyStage1AtFullSize,
} from './steadyLassoMath';
import { startSteadyLassoMorph } from './steadyOverlay';
import { snapClosedLassoOffMain } from './steadyWorkerClient';

export { snapClosedLasso, STEADY_LASSO_REACH_SCREEN_PX, type SteadyLassoResult } from './steadyLassoMath';

const FULL_SIZE_SINGLE_READ_MAX_PIXELS = 1_600_000;
const CHUNK_STATIONS = 180;
const CHUNK_OVERLAP = 18;
const MIN_CHUNK_STATIONS = 16;
const BUSY_DELAY_MS = 1_000;
const BUSY_LABEL = 'Snapping lasso to edge';

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function yieldFrame(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Refines a stage-1 snapped closed loop once at full size, verifying stage-1 leaps at 1:1 resolution before
 * tightening and dynamically subdividing oversized 24 MP perimeter chunks so no stretch is ever skipped.
 */
async function refineClosedLassoFullSize(
  compositor: Compositor,
  document: EditorDocument,
  drawnPolyline: readonly HandPoint[] | null,
  stage1Points: readonly HandPoint[],
  stage1Weights: Float32Array,
  fineReach: number,
  stationStep: number,
  isCurrent: () => boolean,
  signal: AbortSignal,
): Promise<HandPoint[] | null> {
  const margin = fineReach + 16;
  const fullRect = rectAround(
    drawnPolyline ? [...drawnPolyline, ...stage1Points] : stage1Points,
    margin,
    { width: document.width, height: document.height },
  );
  if (!fullRect) return null;

  const insideIsNear = polygonInsideIsNear(stage1Points);
  const mapWeight = (idx: number, total: number) => {
    if (stage1Weights.length === 0) return 1;
    const k = Math.min(stage1Weights.length - 1, Math.floor((idx * stage1Weights.length) / Math.max(1, total)));
    return stage1Weights[k]!;
  };

  if (fullRect.w * fullRect.h <= FULL_SIZE_SINGLE_READ_MAX_PIXELS) {
    const read = compositor.readCompositeRegionPixelsSrgb(document, fullRect);
    if (!read || !isCurrent()) return null;
    const photo = { width: read.width, height: read.height, data: read.data };
    let localPts = stage1Points.map((p) => ({ x: p.x - fullRect.x, y: p.y - fullRect.y }));
    if (drawnPolyline && drawnPolyline.length >= 3) {
      const localDrawn = drawnPolyline.map((p) => ({ x: p.x - fullRect.x, y: p.y - fullRect.y }));
      localPts = verifyStage1AtFullSize(photo, localDrawn, localPts, true);
    }
    const refined = await snapClosedLassoOffMain(
      photo,
      localPts,
      { closed: true, reach: fineReach, stationStep, insideIsNear },
      signal,
    );
    if (refined === undefined || !isCurrent()) return null;
    if (!refined) return localPts.map((p) => ({ x: clamp(fullRect.x + p.x, 0, document.width), y: clamp(fullRect.y + p.y, 0, document.height) }));
    const base = evenPoints(localPts, stationStep, true);
    return refined.points.map((p, i) => {
      const keep = mapWeight(i, refined.points.length);
      const b = base[i] ?? p;
      return {
        x: clamp(fullRect.x + b.x + (p.x - b.x) * keep, 0, document.width),
        y: clamp(fullRect.y + b.y + (p.y - b.y) * keep, 0, document.height),
      };
    });
  }

  // Large 24 MP outline: refine chunk-by-chunk along the perimeter so we never read interior pixels.
  const stations = evenPoints(stage1Points, Math.max(2, stationStep), true);
  const n = stations.length;
  const out: HandPoint[] = stations.map((p) => ({ ...p }));
  let lastYield = performance.now();

  let start = 0;
  while (start < n) {
    if (!isCurrent()) return null;
    let span = Math.min(CHUNK_STATIONS, n - start);
    let end = start + span;
    let slice: HandPoint[] = [];
    let chunkRect: HandRect | null = null;

    // Dynamically halve diagonal chunks whose bbox exceeds the single-read cap instead of skipping them.
    while (span >= MIN_CHUNK_STATIONS) {
      end = Math.min(n, start + span);
      slice = [];
      for (let idx = start - CHUNK_OVERLAP; idx < end + CHUNK_OVERLAP; idx += 1) {
        slice.push(stations[((idx % n) + n) % n]!);
      }
      chunkRect = rectAround(slice, margin, { width: document.width, height: document.height });
      if (!chunkRect || chunkRect.w * chunkRect.h <= FULL_SIZE_SINGLE_READ_MAX_PIXELS || span === MIN_CHUNK_STATIONS) break;
      span = Math.max(MIN_CHUNK_STATIONS, Math.floor(span / 2));
    }

    if (chunkRect && chunkRect.w * chunkRect.h <= FULL_SIZE_SINGLE_READ_MAX_PIXELS) {
      const read = compositor.readCompositeRegionPixelsSrgb(document, chunkRect);
      if (!read || !isCurrent()) return null;
      const localSlice = slice.map((p) => ({ x: p.x - chunkRect!.x, y: p.y - chunkRect!.y }));
      const refined = await snapClosedLassoOffMain(
        { width: read.width, height: read.height, data: read.data },
        localSlice,
        { closed: false, reach: fineReach, stationStep, insideIsNear },
        signal,
      );
      if (refined === undefined || !isCurrent()) return null;
      if (refined) {
        const total = refined.points.length;
        const sliceLen = slice.length;
        for (let k = start; k < end; k += 1) {
          const frac = (k - start + CHUNK_OVERLAP) / Math.max(1, sliceLen - 1);
          const rIdx = clamp(Math.round(frac * (total - 1)), 0, total - 1);
          const rp = refined.points[rIdx]!;
          const keep = mapWeight(k, n);
          const orig = stations[k]!;
          out[k] = {
            x: clamp(orig.x + (chunkRect.x + rp.x - orig.x) * keep, 0, document.width),
            y: clamp(orig.y + (chunkRect.y + rp.y - orig.y) * keep, 0, document.height),
          };
        }
      }
    }

    start = end;
    if (performance.now() - lastYield > 12) {
      await yieldFrame();
      lastYield = performance.now();
    }
  }
  return out;
}

export interface SteadyLassoCommitParams {
  readonly compositor: Compositor;
  readonly documentBeforeCommit: EditorDocument;
  readonly documentAfterDrawn: EditorDocument;
  readonly drawnPoints: readonly PointShape[];
  readonly zoom: number;
  readonly featherRadius: number;
  readonly combineMode: SelectionCombineMode;
  readonly applySelection: (selection: Selection, mode: SelectionCombineMode, label: string) => void;
  readonly signal: AbortSignal;
  readonly cancel: () => void;
  readonly beginBusyOverlay?: (onCancel: () => void, label: string) => () => void;
}

/**
 * Runs Steady Lasso edge snapping off the main thread after the drawn outline commits as Undo step 1.
 * Commits the snapped outline as Undo step 2 ('Snap lasso to edge') so one Undo restores the drawn outline
 * and a second Undo removes the selection completely.
 */
export async function runSteadyLassoSnap(params: SteadyLassoCommitParams): Promise<boolean> {
  const {
    compositor,
    documentBeforeCommit,
    documentAfterDrawn,
    drawnPoints,
    zoom,
    featherRadius,
    combineMode,
    applySelection,
    signal,
    cancel,
    beginBusyOverlay,
  } = params;
  if (drawnPoints.length < 3 || signal.aborted || compositor.isContextLost()) return false;

  const isCurrent = () => {
    if (signal.aborted || compositor.isContextLost()) return false;
    return useEditorStore.getState().document === documentAfterDrawn;
  };

  const busy = { end: null as (() => void) | null };
  const busyTimer = beginBusyOverlay
    ? setTimeout(() => {
      if (isCurrent()) busy.end = beginBusyOverlay(cancel, BUSY_LABEL);
    }, BUSY_DELAY_MS)
    : null;

  try {
    // Let the drawn commit paint first so pointer-up never stalls on 24 MP.
    await yieldFrame();
    if (!isCurrent()) return false;

    const safeZoom = Math.max(0.05, zoom);
    const reachPhoto = clamp(Math.round(STEADY_LASSO_REACH_SCREEN_PX / safeZoom), 3, 96);
    const scale = Math.max(1, 1 / safeZoom);
    const margin = reachPhoto + Math.ceil(18 * scale);
    const rect = rectAround(drawnPoints, margin, { width: documentBeforeCommit.width, height: documentBeforeCommit.height });
    if (!rect) return false;

    let finalPoints: HandPoint[] | null = null;

    if (scale > 1.35) {
      const maxPixels = Math.min(1_048_576, Math.max(16_384, Math.ceil((rect.w / scale) * (rect.h / scale))));
      const sampled = compositor.captureCompositeRectSample(
        documentBeforeCommit,
        { x: rect.x, y: rect.y, width: rect.w, height: rect.h },
        maxPixels,
      );
      if (!sampled || !isCurrent()) return false;
      const kx = rect.w / sampled.width;
      const ky = rect.h / sampled.height;
      const localDrawn = drawnPoints.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky }));
      const stage1 = await snapClosedLassoOffMain(
        { width: sampled.width, height: sampled.height, data: sampled.data },
        localDrawn,
        { closed: true, reach: STEADY_LASSO_REACH_SCREEN_PX },
        signal,
      );
      if (!stage1 || !isCurrent()) return false;
      const stage1Doc = stage1.points.map((p) => ({
        x: clamp(rect.x + p.x * kx, 0, documentBeforeCommit.width),
        y: clamp(rect.y + p.y * ky, 0, documentBeforeCommit.height),
      }));
      const drawnBaseDoc = evenPoints(localDrawn, STEADY_LASSO_STATION_STEP, true).map((p) => ({
        x: clamp(rect.x + p.x * kx, 0, documentBeforeCommit.width),
        y: clamp(rect.y + p.y * ky, 0, documentBeforeCommit.height),
      }));

      const fineReach = clamp(Math.ceil(Math.max(kx, ky)) + 1, 2, 6);
      const fineStep = Math.max(2, Math.round(Math.max(kx, ky) * 1.5));
      finalPoints = await refineClosedLassoFullSize(
        compositor,
        documentBeforeCommit,
        drawnBaseDoc,
        stage1Doc,
        stage1.weights,
        fineReach,
        fineStep,
        isCurrent,
        signal,
      );
    } else {
      const refined = await refineClosedLassoFullSize(
        compositor,
        documentBeforeCommit,
        null,
        drawnPoints,
        new Float32Array(0),
        clamp(reachPhoto, 3, 16),
        STEADY_LASSO_STATION_STEP,
        isCurrent,
        signal,
      );
      if (refined) {
        const base = evenPoints(drawnPoints, STEADY_LASSO_STATION_STEP, true);
        let maxDiff = 0;
        for (let i = 0; i < Math.min(base.length, refined.length); i += 1) {
          const d = Math.hypot(refined[i]!.x - base[i]!.x, refined[i]!.y - base[i]!.y);
          if (d > maxDiff) maxDiff = d;
        }
        finalPoints = maxDiff >= 0.75 ? refined : null;
      }
    }

    if (!finalPoints || finalPoints.length < 3 || !isCurrent()) return false;

    const snappedSelection = rasterizePolygon(finalPoints, {
      width: documentBeforeCommit.width,
      height: documentBeforeCommit.height,
      antialias: true,
    });
    if (!snappedSelection.bounds || !isCurrent()) return false;

    startSteadyLassoMorph(documentAfterDrawn.id, drawnPoints, finalPoints);
    const feathered = applyFeatherRadius(snappedSelection, featherRadius, true);
    if (combineMode === 'replace') {
      applySelection(feathered, 'replace', 'Snap lasso to edge');
    } else {
      const combined = combineSelections(
        documentBeforeCommit.selection ?? null,
        feathered,
        combineMode,
        documentBeforeCommit.width,
        documentBeforeCommit.height,
      );
      useEditorStore.getState().setSelectionDirect(combined?.bounds ? combined : null, 'Snap lasso to edge');
    }
    return true;
  } finally {
    if (busyTimer !== null) clearTimeout(busyTimer);
    busy.end?.();
  }
}
