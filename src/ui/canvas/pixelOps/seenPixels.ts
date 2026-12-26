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

/**
 * The picture as it is up to and including one layer. What lies above is left out: an adjustment up there is applied to
 * whatever is put on this layer, so reading through it would apply it twice.
 */
export function readSeenUpTo(document: Document, layerId: string, rect: RectShape): ReadbackPixels | null {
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
  const layers = document.layers.map((layer) => (above.has(layer.id) ? { ...layer, visible: false } : layer));
  try {
    return reader?.(above.size === 0 ? document : { ...document, layers, revision: nextTransientRenderRevision(0) }, rect) ?? null;
  } catch { return null; } // An adjustment the graphics card has no room for: read as nothing, like any other failed read.
}

/**
 * Whether masks, its own or those of its groups, hide all that the layer holds in `rect` where `selected` answers above 0.
 * False without a mask, and where the canvas cannot read just now.
 */
export function masksHideAll(document: Document, layerId: string, rect: RectShape, selected: (x: number, y: number) => number): boolean {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer])), line = new Set<string>();
  for (let id: string | null = layerId; id !== null && !line.has(id); id = byId.get(id)?.parentId ?? null) line.add(id);
  if (![...line].some((id) => byId.get(id)?.hasMask && byId.get(id)?.maskEnabled)) return false;
  // Alone and without its shadow; how strongly it shows is no matter of the masks.
  const layers = document.layers.map((layer) => (line.has(layer.id)
    ? { ...layer, opacity: 1, clipToBelow: false, styles: [], blendIf: undefined } : { ...layer, visible: false }));
  const read = readSeenDocument({ ...document, layers, selection: null, revision: nextTransientRenderRevision(0) }, rect);
  if (!read || read.width !== rect.w || read.height !== rect.h) return false;
  for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    if (read.data[(y * rect.w + x) * 4 + 3]! > 0 && selected(rect.x + x, rect.y + y) > 0) return false;
  }
  return true;
}
