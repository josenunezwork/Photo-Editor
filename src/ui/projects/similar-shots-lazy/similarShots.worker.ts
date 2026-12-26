import { extractSimilarShotFeature, type SimilarShotFeature } from './similarShotFeatures';
import { groupSimilarShots, type SimilarShotInput, type SimilarShotsGrouping } from './similarShotGrouping';

export interface SimilarShotsExtractItem { readonly id: string; readonly bytes: ArrayBuffer; readonly mimeType: string }
export type SimilarShotsWorkerRequest =
  | { readonly type: 'extract-batch'; readonly runId: number; readonly items: readonly SimilarShotsExtractItem[] }
  | { readonly type: 'group'; readonly runId: number; readonly items: readonly SimilarShotInput[] };
export type SimilarShotsWorkerResponse =
  | { readonly type: 'extracted'; readonly runId: number; readonly results: readonly { readonly id: string; readonly feature: SimilarShotFeature | null }[] }
  | { readonly type: 'grouped'; readonly runId: number; readonly grouping: SimilarShotsGrouping }
  | { readonly type: 'error'; readonly runId: number; readonly message: string };

let canvas: OffscreenCanvas | null = null;
let ctx: OffscreenCanvasRenderingContext2D | null = null;

async function extractOne(item: SimilarShotsExtractItem): Promise<SimilarShotFeature | null> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas === 'undefined') return null;
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(new Blob([item.bytes], { type: item.mimeType || 'image/webp' }));
    const maxDim = Math.max(bitmap.width, bitmap.height);
    if (maxDim < 8) return null;
    const scale = Math.min(1, 256 / maxDim);
    const width = Math.max(8, Math.round(bitmap.width * scale)), height = Math.max(8, Math.round(bitmap.height * scale));
    if (!canvas) { canvas = new OffscreenCanvas(width, height); ctx = canvas.getContext('2d', { willReadFrequently: true }); }
    else if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    if (!ctx) return null;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    return extractSimilarShotFeature({ width, height, data: ctx.getImageData(0, 0, width, height).data });
  } catch { return null; }
  finally { bitmap?.close(); }
}

const scope = self as unknown as { onmessage: ((e: MessageEvent<SimilarShotsWorkerRequest>) => void) | null; postMessage: (m: SimilarShotsWorkerResponse) => void };
scope.onmessage = async ({ data: msg }) => {
  try {
    if (msg.type === 'extract-batch') {
      const results: Array<{ id: string; feature: SimilarShotFeature | null }> = [];
      for (const item of msg.items) results.push({ id: item.id, feature: await extractOne(item) });
      scope.postMessage({ type: 'extracted', runId: msg.runId, results });
    } else if (msg.type === 'group') {
      scope.postMessage({ type: 'grouped', runId: msg.runId, grouping: groupSimilarShots(msg.items) });
    }
  } catch (err) {
    scope.postMessage({ type: 'error', runId: msg.runId, message: err instanceof Error ? err.message : 'Similar-shot analysis failed.' });
  }
};
