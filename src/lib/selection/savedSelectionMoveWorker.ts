import { holdMovedSavedSelections, type PointMovePlan } from '@/lib/document/canvasPointMoves';
import type { SavedSelection } from '@/model/SavedSelection';

const WORKER_PIXEL_THRESHOLD = 1024 * 1024;

/**
 * Works out off the main thread where the photo's saved selections go with `plan`, for the commit that follows: on a large
 * photo eight of them would hold the window for seconds. Without a worker the commit works it out itself.
 */
export async function prepareSavedSelectionMove(plan: PointMovePlan, records: readonly SavedSelection[] | undefined): Promise<void> {
  const { expectedDocument: { width: w, height: h }, outputSize, selectionOperation: operation } = plan;
  if (!records?.length || typeof Worker !== 'function' || Math.max(w * h, outputSize.w * outputSize.h) <= WORKER_PIXEL_THRESHOLD) return;
  let worker: Worker | null = null;
  try {
    const started = worker = new Worker(new URL('./savedSelectionMove.worker.ts', import.meta.url), { type: 'module' });
    const moved = await new Promise<SavedSelection[] | null>((resolve) => {
      started.onmessage = ({ data }: MessageEvent<SavedSelection[]>) => resolve(data);
      started.onerror = (event) => { event.preventDefault(); resolve(null); };
      started.onmessageerror = () => resolve(null);
      started.postMessage({ records, from: { w, h }, operation });
    });
    if (moved) holdMovedSavedSelections(plan, records, moved);
  } catch { /* The commit works it out itself. */ } finally {
    worker?.terminate();
  }
}
