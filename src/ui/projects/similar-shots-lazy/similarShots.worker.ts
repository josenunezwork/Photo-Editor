/**
 * Dedicated Web Worker for "Group similar shots".
 *
 * Decodes thumbnail blobs into bounded OffscreenCanvas buffers (<= 256 px),
 * extracts visual fingerprints & quality metrics, and runs non-chaining
 * clustering + ranking completely off the main thread so a 400-photo project
 * never blocks scrolling, input, or cancellation.
 */

import { extractSimilarShotFeature, type SimilarShotFeature } from './similarShotFeatures';
import { groupSimilarShots, type SimilarShotInput, type SimilarShotsGrouping } from './similarShotGrouping';

const WORK_MAX_EDGE = 256;

export interface SimilarShotsExtractItem {
  readonly id: string;
  readonly bytes: ArrayBuffer;
  readonly mimeType: string;
}

export type SimilarShotsWorkerRequest =
  | { readonly type: 'extract-batch'; readonly runId: number; readonly items: readonly SimilarShotsExtractItem[] }
  | { readonly type: 'group'; readonly runId: number; readonly items: readonly SimilarShotInput[] };

export type SimilarShotsWorkerResponse =
  | { readonly type: 'extracted'; readonly runId: number; readonly results: readonly { readonly id: string; readonly feature: SimilarShotFeature | null }[] }
  | { readonly type: 'grouped'; readonly runId: number; readonly grouping: SimilarShotsGrouping }
  | { readonly type: 'error'; readonly runId: number; readonly message: string };

let sharedCanvas: OffscreenCanvas | null = null;
let sharedCtx: OffscreenCanvasRenderingContext2D | null = null;

function getContext(width: number, height: number): OffscreenCanvasRenderingContext2D | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  if (!sharedCanvas) {
    sharedCanvas = new OffscreenCanvas(width, height);
    sharedCtx = sharedCanvas.getContext('2d', { willReadFrequently: true });
  } else if (sharedCanvas.width !== width || sharedCanvas.height !== height) {
    sharedCanvas.width = width;
    sharedCanvas.height = height;
  }
  return sharedCtx;
}

async function extractOne(item: SimilarShotsExtractItem): Promise<SimilarShotFeature | null> {
  if (typeof createImageBitmap !== 'function') return null;
  let bitmap: ImageBitmap | null = null;
  try {
    const blob = new Blob([item.bytes], { type: item.mimeType || 'image/webp' });
    bitmap = await createImageBitmap(blob);
    const maxDim = Math.max(bitmap.width, bitmap.height);
    if (maxDim < 8) return null;
    const scale = Math.min(1, WORK_MAX_EDGE / maxDim);
    const width = Math.max(8, Math.round(bitmap.width * scale));
    const height = Math.max(8, Math.round(bitmap.height * scale));
    const ctx = getContext(width, height);
    if (!ctx) return null;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    const imageData = ctx.getImageData(0, 0, width, height);
    return extractSimilarShotFeature({ width, height, data: imageData.data });
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

const workerScope = self as unknown as {
  onmessage: ((event: MessageEvent<SimilarShotsWorkerRequest>) => void) | null;
  postMessage: (message: SimilarShotsWorkerResponse) => void;
};

workerScope.onmessage = async (event: MessageEvent<SimilarShotsWorkerRequest>) => {
  const message = event.data;
  try {
    if (message.type === 'extract-batch') {
      const results: Array<{ id: string; feature: SimilarShotFeature | null }> = [];
      for (const item of message.items) {
        const feature = await extractOne(item);
        results.push({ id: item.id, feature });
      }
      workerScope.postMessage({ type: 'extracted', runId: message.runId, results });
      return;
    }
    if (message.type === 'group') {
      const grouping = groupSimilarShots(message.items);
      workerScope.postMessage({ type: 'grouped', runId: message.runId, grouping });
    }
  } catch (error) {
    workerScope.postMessage({
      type: 'error',
      runId: message.runId,
      message: error instanceof Error ? error.message : 'Similar-shot analysis failed.',
    });
  }
};
