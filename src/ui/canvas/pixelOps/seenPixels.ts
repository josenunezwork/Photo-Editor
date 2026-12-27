import type { ReadbackPixels } from '@/engine/Compositor';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import type { Document } from '@/model/Document';
import type { RectShape } from '@/model/Selection';

type SeenPixelsReader = (document: Document, rect: RectShape) => ReadbackPixels | null;
type SeenPixelsAsyncReader = (document: Document, rect: RectShape, signal?: AbortSignal) => Promise<ReadbackPixels | null>;
type SeenSampleAsyncReader = (document: Document, maxEdge: number, signal?: AbortSignal) => Promise<ReadbackPixels | null>;

let reader: SeenPixelsReader | null = null;
let asyncReader: SeenPixelsAsyncReader | null = null;
let asyncSampleReader: SeenSampleAsyncReader | null = null;

/** The canvas lends its reader while it is mounted. The returned call takes it back, unless a newer canvas has lent its own. */
export function lendSeenPixels(next: SeenPixelsReader): () => void {
  reader = next;
  return () => { if (reader === next) reader = null; };
}

/** Lends asynchronous PBO composite readers so large-photo reads never stall the main thread. */
export function lendSeenPixelsAsync(
  nextRegion: SeenPixelsAsyncReader,
  nextSample?: SeenSampleAsyncReader,
): () => void {
  asyncReader = nextRegion;
  if (nextSample) asyncSampleReader = nextSample;
  return () => {
    if (asyncReader === nextRegion) asyncReader = null;
    if (nextSample && asyncSampleReader === nextSample) asyncSampleReader = null;
  };
}

/** Reads the full visible composite of `document` over `rect`, or null when the canvas cannot read just now. */
export function readSeenDocument(document: Document, rect: RectShape): ReadbackPixels | null {
  try {
    return reader?.(document, rect) ?? null;
  } catch { return null; }
}

/** Reads the full visible composite of `document` over `rect` asynchronously via PBO when available, falling back to sync. */
export async function readSeenDocumentAsync(
  document: Document,
  rect: RectShape,
  signal?: AbortSignal,
): Promise<ReadbackPixels | null> {
  if (signal?.aborted) return null;
  if (asyncReader) {
    try {
      return await asyncReader(document, rect, signal);
    } catch { return null; }
  }
  return readSeenDocument(document, rect);
}

/** Reads an averaged downscaled sample of the whole visible composite asynchronously when available. */
export async function readSeenSampleAsync(
  document: Document,
  maxEdge: number,
  signal?: AbortSignal,
): Promise<ReadbackPixels | null> {
  if (signal?.aborted || !asyncSampleReader) return null;
  try {
    return await asyncSampleReader(document, maxEdge, signal);
  } catch { return null; }
}

function documentUpToLayer(document: Document, layerId: string): Document | null {
  const above = new Set<string>();
  const visited = new Set<string>();
  for (let id: string | null = layerId; id !== null && !visited.has(id);) {
    visited.add(id);
    const at = document.layers.findIndex((layer) => layer.id === id);
    const own = document.layers[at];
    if (!own) return null;
    for (const layer of document.layers.slice(at + 1)) if (layer.parentId === own.parentId) above.add(layer.id);
    id = own.parentId;
  }
  if (above.size === 0) return document;
  const layers = document.layers.map((layer) => (above.has(layer.id) ? { ...layer, visible: false } : layer));
  return { ...document, layers, revision: nextTransientRenderRevision(0) };
}

/**
 * The picture as it is up to and including one layer. What lies above is left out: an adjustment up there is applied to
 * whatever is put on this layer, so reading through it would apply it twice.
 */
export function readSeenUpTo(document: Document, layerId: string, rect: RectShape): ReadbackPixels | null {
  const target = documentUpToLayer(document, layerId);
  if (!target) return null;
  try {
    return reader?.(target, rect) ?? null;
  } catch { return null; } // An adjustment the graphics card has no room for: read as nothing, like any other failed read.
}

/** Async sister of {@link readSeenUpTo}: uses the lent PBO composite reader when available. */
export async function readSeenUpToAsync(
  document: Document,
  layerId: string,
  rect: RectShape,
  signal?: AbortSignal,
): Promise<ReadbackPixels | null> {
  const target = documentUpToLayer(document, layerId);
  return target ? readSeenDocumentAsync(target, rect, signal) : null;
}
