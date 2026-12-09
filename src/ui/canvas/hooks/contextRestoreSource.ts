/**
 * What each open document was opened from, kept only until a raw GPU
 * checkpoint covers it.
 *
 * A WebGL context loss in the first moments after an open (before the first
 * resource checkpoint) used to leave the tab degraded: its pixels lived only on
 * the lost context. A clean tab that was opened from a file, the sample or a
 * new canvas can be rebuilt from that source instead, so the open path records
 * a lightweight reference here: the `File`/`Blob` itself, the sample, or the
 * new-canvas size and fill. Never a pixel copy.
 *
 * The map lives in memory only. It is never persisted, never serialized, and an
 * entry leaves as soon as a checkpoint covers its document or its document is
 * no longer open (pruned on every record and every checkpoint).
 *
 * The re-open keeps the live document and its layer ids: the decoded pixels are
 * uploaded under the ids the tab already holds, after a structural match, so
 * re-opening publishes nothing to either store.
 */

import type { ResourceManager } from '@/engine/ResourceManager';
import type { Document as EditorDocument } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';

export type ContextReopenSource =
  | { readonly kind: 'image'; readonly file: File; readonly allowTextureLimitResize?: boolean }
  | { readonly kind: 'sample' }
  | { readonly kind: 'blank'; readonly width: number; readonly height: number; readonly fill: readonly [number, number, number, number] };

export interface RecordedContextReopenSource {
  readonly documentId: string;
  /** The document revision it landed at; any later revision means the tab is no longer the opened one. */
  readonly revision: number;
  readonly source: ContextReopenSource;
}

const sources = new Map<string, RecordedContextReopenSource>();

export function recordContextReopenSource(document: Pick<EditorDocument, 'id' | 'revision'>, source: ContextReopenSource): void {
  sources.set(document.id, { documentId: document.id, revision: document.revision, source });
}

export function contextReopenSourceFor(documentId: string): RecordedContextReopenSource | null {
  return sources.get(documentId) ?? null;
}

/** Drops the sources of documents a checkpoint now covers. */
export function forgetContextReopenSources(documentIds: Iterable<string>): void {
  for (const id of documentIds) sources.delete(id);
}

/** Keeps only the sources of documents still open, so a closed or replaced tab never holds its file. */
export function pruneContextReopenSources(liveDocumentIds: ReadonlySet<string>): void {
  for (const id of [...sources.keys()]) {
    if (!liveDocumentIds.has(id)) sources.delete(id);
  }
}

export function contextReopenSourceCount(): number {
  return sources.size;
}

export function clearContextReopenSources(): void {
  sources.clear();
}

/** A source decoded off the GPU, ready to upload. Nothing is on the context yet. */
export type PreparedContextReopen =
  | { readonly kind: 'image'; readonly bitmap: TexImageSource; readonly width: number; readonly height: number; readonly close: () => void }
  | { readonly kind: 'sample'; readonly model: import('@/lib/image/sample').SampleDocumentModel; readonly sample: typeof import('@/lib/image/sample') }
  | { readonly kind: 'blank'; readonly width: number; readonly height: number; readonly fill: readonly [number, number, number, number] };

/**
 * Decodes a recorded source. Awaits only; writes nothing to the GPU, so a
 * caller that finds the world changed afterwards just releases the result.
 */
export async function prepareContextReopen(
  source: ContextReopenSource,
  options: { readonly maxTextureSize: number },
): Promise<PreparedContextReopen> {
  if (source.kind === 'blank') return { kind: 'blank', width: source.width, height: source.height, fill: source.fill };
  if (source.kind === 'sample') {
    const sample = await import('@/lib/image/sample');
    return { kind: 'sample', model: sample.createSampleDocumentModel(), sample };
  }
  const { openImageFile } = await import('@/lib/image/open');
  const opened = await openImageFile(
    source.file,
    { maxTextureSize: options.maxTextureSize, allowTextureLimitResize: source.allowTextureLimitResize },
    'open',
  );
  return {
    kind: 'image',
    bitmap: opened.bitmap,
    width: opened.width,
    height: opened.height,
    close: () => {
      if (typeof ImageBitmap !== 'undefined' && opened.bitmap instanceof ImageBitmap) opened.bitmap.close();
    },
  };
}

export function releasePreparedContextReopen(prepared: PreparedContextReopen): void {
  if (prepared.kind === 'image') prepared.close();
}

export interface ContextReopenGpu {
  readonly resources: ResourceManager;
  uploadImageToLayer(layerId: string, source: TexImageSource): void;
  clearLayer(layerId: string, color: readonly [number, number, number, number]): void;
}

function sameSourceSize(live: Layer, width: number, height: number): boolean {
  const size = layerSourceSize(live);
  return size.w === width && size.h === height;
}

function singleRaster(document: EditorDocument, width: number, height: number): Layer {
  const layer = document.layers[0];
  if (document.layers.length !== 1 || !layer || layer.type !== 'raster' || !sameSourceSize(layer, width, height)) {
    throw new Error('The reopened source does not match the open document.');
  }
  return layer;
}

/**
 * Uploads a prepared source under the live document's own layer ids. Every
 * structural check runs before the first upload; a refusal part-way (a failed
 * allocation) is cleaned up by the caller, which clears the whole context.
 */
export function installPreparedReopen(prepared: PreparedContextReopen, document: EditorDocument, gpu: ContextReopenGpu): void {
  if (prepared.kind === 'image') {
    const layer = singleRaster(document, prepared.width, prepared.height);
    gpu.resources.createLayerSourceTexture(layer);
    gpu.uploadImageToLayer(layer.id, prepared.bitmap);
    return;
  }
  if (prepared.kind === 'blank') {
    const layer = singleRaster(document, prepared.width, prepared.height);
    gpu.resources.createLayerTexture(layer.id, prepared.width, prepared.height);
    gpu.clearLayer(layer.id, prepared.fill);
    return;
  }
  // The sample lands as its base layer and hydrates the rest a moment later,
  // so the live document is a positional prefix of the sample model.
  const modelLayers = prepared.model.document.layers;
  if (document.layers.length === 0 || document.layers.length > modelLayers.length) {
    throw new Error('The reopened sample does not match the open document.');
  }
  const liveAt = new Map<string, Layer>();
  document.layers.forEach((live, index) => {
    const model = modelLayers[index]!;
    const modelSize = layerSourceSize(model);
    if (live.type !== model.type || !sameSourceSize(live, modelSize.w, modelSize.h) || live.size.w !== model.size.w || live.size.h !== model.size.h) {
      throw new Error('The reopened sample does not match the open document.');
    }
    liveAt.set(model.id, live);
  });
  const upload = (layerId: string, source: TexImageSource) => gpu.uploadImageToLayer(layerId, source);
  for (const raster of prepared.model.rasterLayers) {
    const live = liveAt.get(raster.layer.id);
    if (live) prepared.sample.uploadSampleLayer(gpu.resources, upload, { ...raster, layer: live });
  }
  for (const mask of prepared.model.maskLayers) {
    const live = liveAt.get(mask.layer.id);
    if (live?.hasMask) prepared.sample.uploadSampleMask(gpu.resources, { ...mask, layer: live });
  }
}
