/** Steady Lasso: snaps a closed outline off-main-thread at view zoom then full size, with >1 s busy overlay. */
import type { Compositor } from '@/engine/Compositor';
import { evenPoints, type HandPoint } from '@/lib/hand/snapPath';
import { rectAround } from '@/lib/hand/shape';
import type { Document as EditorDocument } from '@/model/Document';
import { applyFeatherRadius, combineSelections, rasterizePolygon, type PointShape, type Selection, type SelectionCombineMode } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { STEADY_LASSO_REACH_SCREEN_PX, STEADY_LASSO_STATION_STEP } from './steadyLassoMath';
import { startSteadyLassoMorph } from './steadyOverlay';
import { snapClosedLassoOffMain } from './steadyWorkerClient';

export { snapClosedLasso, STEADY_LASSO_REACH_SCREEN_PX, type SteadyLassoResult } from './steadyLassoMath';

const MAX_SNAP_PIXELS = 1_600_000;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export interface SteadyLassoCommitParams {
  readonly compositor: Compositor; readonly documentBeforeCommit: EditorDocument; readonly documentAfterDrawn: EditorDocument;
  readonly drawnPoints: readonly PointShape[]; readonly zoom: number; readonly featherRadius: number; readonly combineMode: SelectionCombineMode;
  readonly applySelection: (selection: Selection, mode: SelectionCombineMode, label: string) => void;
  readonly signal: AbortSignal; readonly cancel: () => void;
  readonly beginBusyOverlay?: (onCancel: () => void, label: string) => () => void;
}

export async function runSteadyLassoSnap(params: SteadyLassoCommitParams): Promise<boolean> {
  const { compositor, documentBeforeCommit: doc, documentAfterDrawn, drawnPoints, zoom, featherRadius, combineMode, applySelection, signal, cancel, beginBusyOverlay } = params;
  if (drawnPoints.length < 3 || signal.aborted || compositor.isContextLost()) return false;
  const isCurrent = () => !signal.aborted && !compositor.isContextLost() && useEditorStore.getState().document === documentAfterDrawn;
  const busy = { end: null as (() => void) | null };
  const busyTimer = beginBusyOverlay ? setTimeout(() => { if (isCurrent()) busy.end = beginBusyOverlay(cancel, 'Snapping lasso to edge'); }, 1_000) : null;
  try {
    await new Promise<void>((r) => setTimeout(r, 0));
    if (!isCurrent()) return false;
    const scale = Math.max(1, 1 / Math.max(0.05, zoom)), reachPhoto = clamp(Math.round(STEADY_LASSO_REACH_SCREEN_PX * scale), 3, 96);
    const runPass = async (pts: readonly HandPoint[], reach: number, maxPixels: number, step = STEADY_LASSO_STATION_STEP) => {
      const rect = rectAround(pts, reach + 16, doc);
      if (!rect) return null;
      const read = rect.w * rect.h <= maxPixels ? compositor.readCompositeRegionPixelsSrgb(doc, rect) : compositor.captureCompositeRectSample(doc, { x: rect.x, y: rect.y, width: rect.w, height: rect.h }, maxPixels);
      if (!read || !isCurrent()) return null;
      const kx = rect.w / read.width, ky = rect.h / read.height;
      const res = await snapClosedLassoOffMain({ width: read.width, height: read.height, data: read.data }, pts.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky })), { closed: true, reach: clamp(Math.round(reach / Math.max(kx, ky)), 2, 24), stationStep: step }, signal);
      return res && isCurrent() ? { kx, ky, weights: res.weights, points: res.points.map((p) => ({ x: clamp(rect.x + p.x * kx, 0, doc.width), y: clamp(rect.y + p.y * ky, 0, doc.height) })) } : null;
    };
    const stage1 = await runPass(drawnPoints, reachPhoto, scale > 1.35 ? Math.min(1_048_576, Math.max(16_384, Math.ceil((doc.width / scale) * (doc.height / scale)))) : MAX_SNAP_PIXELS);
    if (!stage1 || !isCurrent()) return false;
    let finalPoints = stage1.points;
    if (Math.max(stage1.kx, stage1.ky) > 1.25) {
      const fineStep = Math.max(2, Math.round(Math.max(stage1.kx, stage1.ky) * 1.5));
      const refined = await runPass(stage1.points, clamp(Math.ceil(Math.max(stage1.kx, stage1.ky)) + 2, 3, 8), MAX_SNAP_PIXELS, fineStep);
      if (refined && isCurrent()) {
        const base = evenPoints(stage1.points, fineStep, true);
        finalPoints = refined.points.map((p, i) => {
          const w = stage1.weights[Math.min(stage1.weights.length - 1, Math.floor((i * stage1.weights.length) / refined.points.length))] ?? 1, b = base[i] ?? p;
          return { x: clamp(b.x + (p.x - b.x) * w, 0, doc.width), y: clamp(b.y + (p.y - b.y) * w, 0, doc.height) };
        });
      }
    }
    if (finalPoints.length < 3 || !isCurrent()) return false;
    const snapped = rasterizePolygon(finalPoints, { width: doc.width, height: doc.height, antialias: true });
    if (!snapped.bounds || !isCurrent()) return false;
    startSteadyLassoMorph(documentAfterDrawn.id, evenPoints(drawnPoints, Math.max(2, drawnPoints.length / 180), true), evenPoints(finalPoints, Math.max(2, finalPoints.length / 180), true));
    const feathered = applyFeatherRadius(snapped, featherRadius, true);
    if (combineMode === 'replace') applySelection(feathered, 'replace', 'Snap lasso to edge');
    else { const c = combineSelections(doc.selection ?? null, feathered, combineMode, doc.width, doc.height); useEditorStore.getState().setSelectionDirect(c?.bounds ? c : null, 'Snap lasso to edge'); }
    return true;
  } finally {
    if (busyTimer !== null) clearTimeout(busyTimer);
    busy.end?.();
  }
}
