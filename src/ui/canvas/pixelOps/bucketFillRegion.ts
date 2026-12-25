import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { PixelBuffer, WandSelectOptions } from '@/tools/select/fuzzy';
import type { SelectionReadbackCompositor, SelectionSourceCache } from '@/tools/select/selectionSourceCache';
import type { WandSelectWorkerHost } from '@/tools/select/wandSelectWorkerHost';

export interface BucketFillRegionRequest {
  readonly compositor: SelectionReadbackCompositor;
  readonly document: Document;
  /** The layer whose own pixels are sampled; null samples the merged document. */
  readonly layer: Layer | null;
  readonly sourceCache: SelectionSourceCache;
  /** Maps the click to a source pixel once the source size is known; null when it misses. */
  readonly samplePoint: (width: number, height: number) => { x: number; y: number } | null;
  readonly options: WandSelectOptions;
  readonly resolveWorkerHost: () => Promise<WandSelectWorkerHost | null>;
  /** The same flood the worker runs, for when the worker cannot answer. */
  readonly computeOnMainThread: (pixels: PixelBuffer, x: number, y: number, options: WandSelectOptions) => Selection;
  /** True once the click's document or canvas is no longer the live one. */
  readonly isStale: () => boolean;
}

export type BucketFillRegionOutcome =
  | { readonly kind: 'region'; readonly region: Selection }
  /** Nothing to fill, or the document moved on while the region was computed. */
  | { readonly kind: 'dropped' }
  /** The photo is still the live one, but its pixels could not be read. */
  | { readonly kind: 'unread' }
  /** The source cannot be proven unchanged across a wait; the caller must fill in one synchronous step. */
  | { readonly kind: 'unwitnessed' };

function retainedSourceKey(request: BucketFillRegionRequest): string | null {
  const cached = request.layer
    ? request.sourceCache.getCachedLayer(request.compositor, request.layer)
    : request.sourceCache.getCachedComposite(request.compositor, request.document);
  return cached?.sourceKey ?? null;
}

/**
 * Finds the region a Bucket Fill click covers without holding the main thread:
 * the source is read back asynchronously and the flood runs in the Magic Wand
 * worker, which keeps the source between clicks.
 *
 * A fill writes pixels, so the region is returned only while the source cache
 * still proves the sampled texels are the live ones. Never return a region
 * past that check: a stroke or undo that lands during the wait would be
 * filled from pixels that no longer exist.
 */
export async function computeBucketFillRegion(request: BucketFillRegionRequest): Promise<BucketFillRegionOutcome> {
  const { compositor, document, layer, sourceCache } = request;
  const source = layer
    ? await sourceCache.readLayerAsync(compositor, layer)
    : await sourceCache.readCompositeAsync(compositor, document);
  if (request.isStale()) return { kind: 'dropped' };
  if (!source) return { kind: 'unread' };
  if (retainedSourceKey(request) !== source.sourceKey) return { kind: 'unwitnessed' };

  const sample = request.samplePoint(source.pixels.width, source.pixels.height);
  if (!sample) return { kind: 'dropped' };

  let region = null as Selection | null;
  const host = await request.resolveWorkerHost().catch(() => null);
  if (request.isStale()) return { kind: 'dropped' };
  if (host) {
    const outcome = await host.run({
      identity: host.nextIdentity(document.id, document.revision),
      sourceKey: source.sourceKey,
      sourcePixels: source.pixels,
      expectedWidth: source.pixels.width,
      expectedHeight: source.pixels.height,
      operation: {
        kind: 'wand',
        x: sample.x,
        y: sample.y,
        options: request.options,
        layerToDocument: null,
        featherRadius: 0,
        buildBlockSummary: false,
      },
    });
    if (request.isStale()) return { kind: 'dropped' };
    if (outcome.kind === 'ok') region = outcome.selection;
  }

  if (retainedSourceKey(request) !== source.sourceKey) return { kind: 'dropped' };
  // A worker that failed or was taken over by another request must not lose
  // the click: the same flood runs here on the still-witnessed source.
  region ??= request.computeOnMainThread(source.pixels, sample.x, sample.y, request.options);
  return { kind: 'region', region };
}
