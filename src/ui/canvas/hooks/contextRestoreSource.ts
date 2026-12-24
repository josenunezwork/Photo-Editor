/**
 * What each open document was opened from, kept only until a raw GPU
 * checkpoint covers it.
 *
 * A WebGL context loss in the first moments after an open (before the first
 * resource checkpoint) used to leave the tab degraded: its pixels lived only on
 * the lost context. A clean tab that was opened from a file, the sample or a
 * new canvas can be rebuilt from that source instead, so the open path records
 * a lightweight reference here: the `File`/`Blob` itself, the sample, or the
 * new-canvas size and fill. Never a pixel copy. Layered files (a `.gimpshop`
 * project, OpenRaster, PSD or a layered TIFF) record their `File` the same way
 * and re-decode every layer and mask on restore.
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
import { decodeBlobToImageData, imageDataToMask, uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { assertDocumentFitsTextureLimit, assertLayerAssetFitsTextureLimit } from '@/lib/platform/gpuTextureLimits';
import type { DeepDecodedPixels } from '@/lib/image/decodeWorkerClient';
import { loadPhotoshop } from '@/lib/project/photoshopLoader';
import type { Document as EditorDocument } from '@/model/Document';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';
import { createSelectionFromMask } from '@/model/Selection';

export type ContextReopenSource =
  | { readonly kind: 'image'; readonly file: File; readonly allowTextureLimitResize?: boolean }
  | { readonly kind: 'sample' }
  | { readonly kind: 'blank'; readonly width: number; readonly height: number; readonly fill: readonly [number, number, number, number] }
  | { readonly kind: 'project'; readonly file: File }
  | { readonly kind: 'openraster'; readonly file: File }
  | { readonly kind: 'photoshop'; readonly file: File; readonly layeredTiff: boolean };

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
  | { readonly kind: 'image'; readonly bitmap: TexImageSource; readonly deepPixels?: DeepDecodedPixels; readonly width: number; readonly height: number; readonly close: () => void }
  | { readonly kind: 'sample'; readonly model: import('@/lib/image/sample').SampleDocumentModel; readonly sample: typeof import('@/lib/image/sample') }
  | { readonly kind: 'blank'; readonly width: number; readonly height: number; readonly fill: readonly [number, number, number, number] }
  | PreparedReopenLayers;

export interface PreparedReopenLayers {
  readonly kind: 'layers';
  readonly layers: readonly PreparedReopenLayer[];
  /** The parsed file, for Revert to Saved. A context restore keeps the tab's own document and never reads it. */
  readonly document: EditorDocument;
  /** What only a `.gimpshop` stores beside its layers; decoded on request, because a context restore needs none of it. */
  readonly readSelections?: () => Promise<{ readonly saved: readonly SavedSelection[]; readonly select: (document: EditorDocument) => EditorDocument }>;
  readonly close: () => void;
}

/**
 * One layer of a re-decoded layered file, in the file's own layer order.
 * `model` is the parsed layer (its ids are the file's, not the tab's), used
 * only for the structural match. `pixels` is what its open path uploads:
 * a bitmap into a source texture, straight RGBA bytes, a transparent clear,
 * or nothing (a group or adjustment without a mask).
 */
export interface PreparedReopenLayer {
  readonly model: Layer;
  readonly pixels:
    /** `readDeep` gives the file's 16-bit values for the same pixels, decoded and checked after the bitmap is uploaded; null when it holds none to use. */
    | { readonly kind: 'bitmap'; readonly bitmap: ImageBitmap; readonly readDeep?: (readEightBit: () => { readonly data: Uint8Array } | null) => DeepDecodedPixels | null }
    | { readonly kind: 'rgba'; readonly width: number; readonly height: number; readonly data: Uint8Array }
    | { readonly kind: 'clear' }
    | null;
  readonly mask: { readonly width: number; readonly height: number; readonly data: Float32Array } | null;
}

function closeReopenLayers(layers: readonly PreparedReopenLayer[]): void {
  for (const layer of layers) {
    if (layer.pixels?.kind === 'bitmap') layer.pixels.bitmap.close();
  }
}

/**
 * The restored context can have a lower texture limit than the one the file
 * was opened on: every canvas, layer and mask is checked against it, as the
 * open paths do, so an oversized file refuses (and closes its bitmaps) instead
 * of uploading.
 */
function preparedLayers(document: EditorDocument, layers: PreparedReopenLayer[], maxTextureSize: number): PreparedReopenLayers {
  try {
    assertDocumentFitsTextureLimit(document, maxTextureSize);
    for (const { model, pixels, mask } of layers) {
      if (pixels?.kind === 'bitmap') assertLayerAssetFitsTextureLimit(model, pixels.bitmap, maxTextureSize);
      if (pixels?.kind === 'rgba') assertLayerAssetFitsTextureLimit(model, pixels, maxTextureSize);
      if (mask) assertLayerAssetFitsTextureLimit(model, mask, maxTextureSize, 'mask');
    }
  } catch (error) {
    closeReopenLayers(layers);
    throw error;
  }
  return { kind: 'layers', layers, document, close: () => closeReopenLayers(layers) };
}

/** A `.gimpshop` project, decoded the way `openProject` decodes it. */
async function prepareProject(file: File, maxTextureSize: number): Promise<PreparedContextReopen> {
  const { documentWithProjectSelection, parseGimpshopProject, projectAssetBlob } = await import('@/lib/project/gimpshop');
  const { readProjectLayerDepth } = await import('./documentDepth');
  const project = await parseGimpshopProject(file);
  const assets = new Map(project.manifest.layers.map((layer) => [layer.id, layer]));
  const layers: PreparedReopenLayer[] = [];
  try {
    for (const model of project.document.layers) {
      if (model.type !== 'raster' && !model.hasMask) {
        layers.push({ model, pixels: null, mask: null });
        continue;
      }
      const manifestLayer = assets.get(model.id);
      const asset = model.type === 'raster' ? manifestLayer?.rasterAsset : undefined;
      const bitmap = asset
        ? await createImageBitmap(projectAssetBlob(project, asset), { colorSpaceConversion: 'none', imageOrientation: 'from-image', premultiplyAlpha: 'none' })
        : null;
      const entry: PreparedReopenLayer = { model, pixels: bitmap ? { kind: 'bitmap', bitmap, readDeep: (readEightBit) => readProjectLayerDepth(project, manifestLayer, readEightBit) } : { kind: 'clear' }, mask: null };
      layers.push(entry);
      const maskAsset = model.hasMask ? manifestLayer?.maskAsset : undefined;
      if (maskAsset) {
        const image = await decodeBlobToImageData(projectAssetBlob(project, maskAsset));
        layers[layers.length - 1] = { ...entry, mask: { width: image.width, height: image.height, data: imageDataToMask(image) } };
      }
    }
  } catch (error) {
    closeReopenLayers(layers);
    throw error;
  }
  return {
    ...preparedLayers(project.document, layers, maxTextureSize),
    readSelections: async () => {
      const stored = project.manifest.document.selection;
      const selection = stored
        ? createSelectionFromMask(stored.width, stored.height, imageDataToMask(await decodeBlobToImageData(projectAssetBlob(project, stored.asset))), stored.feather)
        : null;
      return { saved: project.savedSelections, select: (document) => documentWithProjectSelection(document, project.manifest, selection) };
    },
  };
}

/** An OpenRaster file, decoded the way `openOpenRaster` decodes it. */
async function prepareOpenRaster(file: File, maxTextureSize: number): Promise<PreparedContextReopen> {
  const { parseOpenRasterFile } = await import('@/lib/project/openRaster');
  const { decodeBlobToSrgbBitmap } = await import('@/lib/image/open');
  const project = await parseOpenRasterFile(file);
  const layers: PreparedReopenLayer[] = [];
  try {
    for (const model of project.document.layers) {
      if (model.type !== 'raster') {
        layers.push({ model, pixels: null, mask: null });
        continue;
      }
      const asset = project.layerAssets[model.id];
      const bytes = asset ? project.files[asset] : undefined;
      if (!bytes) throw new Error('The reopened file is missing a layer.');
      const bitmap = await decodeBlobToSrgbBitmap(new Blob([uint8ArrayToArrayBuffer(bytes)], { type: 'image/png' }));
      layers.push({ model, pixels: { kind: 'bitmap', bitmap }, mask: null });
    }
  } catch (error) {
    closeReopenLayers(layers);
    throw error;
  }
  return preparedLayers(project.document, layers, maxTextureSize);
}

/** A PSD or a layered TIFF, read the way `openPhotoshop` reads it. Pixels are plain bytes; nothing to close. */
async function preparePhotoshop(file: File, layeredTiff: boolean, maxTextureSize: number): Promise<PreparedContextReopen> {
  let project: import('@/lib/project/photoshop').ParsedPhotoshopDocument;
  if (layeredTiff) {
    const { readTiffPhotoshopLayersFromFile } = await import('@/lib/image/tiffLayers');
    const layered = await readTiffPhotoshopLayersFromFile(file, file.name.replace(/\.[^.]+$/, '') || 'Imported image');
    if (!layered) throw new Error('The reopened file no longer has its layers.');
    project = layered.parsed;
  } else {
    const photoshop = await loadPhotoshop();
    project = photoshop.parsePhotoshopBuffer(new Uint8Array(await file.arrayBuffer()), { sourceName: file.name });
  }
  return preparedLayers(project.document, project.document.layers.map((model): PreparedReopenLayer => {
    const asset = model.type === 'raster' ? project.layerAssets[model.id] : undefined;
    const mask = project.maskAssets[model.id];
    return {
      model,
      pixels: asset ? { kind: 'rgba', width: asset.width, height: asset.height, data: asset.data }
        // A masked group has no pixels, but its mask needs a layer texture to sit on.
        : mask ? { kind: 'clear' } : null,
      mask: mask ? { width: mask.width, height: mask.height, data: mask.data } : null,
    };
  }), maxTextureSize);
}

/**
 * Decodes a recorded source. Awaits only; writes nothing to the GPU, so a
 * caller that finds the world changed afterwards just releases the result.
 */
export async function prepareContextReopen(
  source: ContextReopenSource,
  options: { readonly maxTextureSize: number; /** The document being restored opened in 16 bits. */ readonly deepSource?: boolean },
): Promise<PreparedContextReopen> {
  if (source.kind === 'blank') return { kind: 'blank', width: source.width, height: source.height, fill: source.fill };
  if (source.kind === 'sample') {
    const sample = await import('@/lib/image/sample');
    return { kind: 'sample', model: sample.createSampleDocumentModel(), sample };
  }
  if (source.kind === 'project') return prepareProject(source.file, options.maxTextureSize);
  if (source.kind === 'openraster') return prepareOpenRaster(source.file, options.maxTextureSize);
  if (source.kind === 'photoshop') return preparePhotoshop(source.file, source.layeredTiff, options.maxTextureSize);
  const { openImageFile } = await import('@/lib/image/open');
  const opened = await openImageFile(
    source.file,
    { maxTextureSize: options.maxTextureSize, allowTextureLimitResize: source.allowTextureLimitResize, deepSource: options.deepSource },
    'open',
  );
  return {
    kind: 'image',
    bitmap: opened.bitmap,
    ...(opened.deepPixels && options.deepSource ? { deepPixels: opened.deepPixels } : {}),
    width: opened.width,
    height: opened.height,
    close: () => {
      if (typeof ImageBitmap !== 'undefined' && opened.bitmap instanceof ImageBitmap) opened.bitmap.close();
    },
  };
}

export function releasePreparedContextReopen(prepared: PreparedContextReopen): void {
  if (prepared.kind === 'image' || prepared.kind === 'layers') prepared.close();
}

export interface ContextReopenGpu {
  readonly resources: ResourceManager;
  uploadImageToLayer(layerId: string, source: TexImageSource): void;
  clearLayer(layerId: string, color: readonly [number, number, number, number]): void;
  uploadPixelsToLayer(layerId: string, width: number, height: number, pixels: Uint8Array): void;
  uploadDeepPixelsToLayer(layerId: string, pixels: DeepDecodedPixels): void;
  readLayerPixelsSrgb(layer: Layer): { readonly data: Uint8Array } | null;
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
    if (prepared.deepPixels) gpu.uploadDeepPixelsToLayer(layer.id, prepared.deepPixels);
    else gpu.uploadImageToLayer(layer.id, prepared.bitmap);
    return;
  }
  if (prepared.kind === 'blank') {
    const layer = singleRaster(document, prepared.width, prepared.height);
    gpu.resources.createLayerTexture(layer.id, prepared.width, prepared.height);
    gpu.clearLayer(layer.id, prepared.fill);
    return;
  }
  if (prepared.kind === 'layers') {
    installLayers(prepared.layers, document, gpu);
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

/**
 * A layered file's open remaps every layer id, so the decode is matched to the
 * tab strictly by position: same count, and at each index the same type, mask
 * presence, canvas size and source size, all before the first upload.
 */
function installLayers(layers: readonly PreparedReopenLayer[], document: EditorDocument, gpu: ContextReopenGpu): void {
  if (layers.length !== document.layers.length) throw new Error('The reopened file does not match the open document.');
  const live = document.layers.map((layer, index) => {
    const { model, pixels, mask } = layers[index]!;
    const size = layerSourceSize(model);
    const pixelsFit = pixels?.kind === 'bitmap' ? sameSourceSize(layer, pixels.bitmap.width, pixels.bitmap.height)
      : pixels?.kind === 'rgba' ? sameSourceSize(layer, pixels.width, pixels.height)
        : true;
    if (
      layer.type !== model.type || layer.hasMask !== model.hasMask || !sameSourceSize(layer, size.w, size.h)
      || layer.size.w !== model.size.w || layer.size.h !== model.size.h || !pixelsFit
      || (mask && (!layer.hasMask || !sameSourceSize(layer, mask.width, mask.height)))
      // Nothing may be left out or land without its layer texture: a raster
      // needs its pixels, a masked layer its mask, and a mask a texture to sit on.
      || (layer.type === 'raster' && !pixels)
      || (layer.hasMask && !mask)
      || (mask && !pixels)
    ) {
      throw new Error('The reopened file does not match the open document.');
    }
    return layer;
  });
  layers.forEach(({ pixels, mask }, index) => {
    const layer = live[index]!;
    if (pixels?.kind === 'rgba') {
      gpu.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);
    } else if (pixels) {
      gpu.resources.createLayerSourceTexture(layer);
      if (pixels.kind === 'bitmap') {
        gpu.uploadImageToLayer(layer.id, pixels.bitmap);
        const deep = pixels.readDeep?.(() => gpu.readLayerPixelsSrgb(layer));
        if (deep) gpu.uploadDeepPixelsToLayer(layer.id, deep);
      } else gpu.clearLayer(layer.id, [0, 0, 0, 0]);
    }
    if (mask) gpu.resources.uploadMaskDataTopDown(layer.id, mask.width, mask.height, mask.data);
  });
}
