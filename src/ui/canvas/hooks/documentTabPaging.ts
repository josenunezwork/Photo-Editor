import { releaseAskDocumentForPaging } from '@/lib/shell/askDocumentPaging';
import type { Compositor } from '@/engine/Compositor';
import { estimateLayerEffectCacheBytes, estimateDocumentSessionBytes, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { layerSourceSize } from '@/model/Layer';
import { estimateRetainedMemory, type HistoryState } from '@/state/history';
import { historyCopyLoaded, historyCopyMayWait, spillHistorySteps } from './documentHistoryCopies';
import { DOCUMENT_PAGING_COPY } from './documentPagingCopy';
import { useEditorStore } from '@/state/editorStore';

const failedPages = new WeakMap<Compositor, Map<string, Document>>();
function documentResourceIds(renderer: Compositor, document: Document): readonly string[] {
  return renderer.resources.documentResourceIds(document.id) ?? document.layers.map(layer => layer.id);
}
const visits = new WeakMap<Compositor, Promise<void>>();

/** Preview, tab activation and recovery share one full-size resource visit at a time. */
export async function acquireDocumentResourceVisit(renderer: Compositor): Promise<() => void> {
  const previous = visits.get(renderer) ?? Promise.resolve();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  visits.set(renderer, previous.then(() => held));
  await previous;
  return release;
}

/** Loads the photo's own layers before the copies History keeps, and returns the copies that did not load. */
async function loadDocumentPages(renderer: Compositor, document: Document): Promise<readonly string[]> {
  const layerIds = new Set(document.layers.map(layer => layer.id));
  const ids = documentResourceIds(renderer, document);
  const unloaded: string[] = [];
  for (const id of [...ids.filter(id => layerIds.has(id)), ...ids.filter(id => !layerIds.has(id))]) {
    try {
      await renderer.resources.hydrateLayerResource(id);
      historyCopyLoaded(renderer, id);
    } catch (error) {
      if (!historyCopyMayWait(renderer, document, id, error)) throw error;
      unloaded.push(id);
    }
  }
  return unloaded;
}

/** Resolves with the History copies that could not be loaded; a layer that cannot be loaded rejects. */
export async function hydrateDocumentResources(renderer: Compositor, document: Document): Promise<readonly string[]> {
  for (const failed of failedPages.get(renderer)?.values() ?? []) {
    if (failed.id !== document.id) await pageInactiveDocument(renderer, failed);
  }
  try {
    return await loadDocumentPages(renderer, document);
  } catch (error) {
    try { await pageInactiveDocument(renderer, document); } catch { /* Failed cleanup blocks the next visit through failedPages. */ }
    throw error;
  }
}

/** History owns its existing backup IDs; paging changes neither its commands nor their disposal lifetime. */
export async function pageInactiveDocument(renderer: Compositor, document: Document): Promise<void> {
  if (useEditorStore.getState().document?.id === document.id) return;
  const ids = documentResourceIds(renderer, document);
  renderer.prepareForDocumentPaging?.(document.id, ids);
  for (const id of ids) {
    if (useEditorStore.getState().document?.id === document.id) return;
    if (renderer.resources.isLayerResourcePaged(id)) continue;
    try { await renderer.resources.pageLayerResource(id, () => useEditorStore.getState().document?.id !== document.id, renderer.getSourceRevision(id)); }
    catch (error) {
      if (historyCopyMayWait(renderer, document, id, error)) continue;
      const failures = failedPages.get(renderer) ?? new Map<string, Document>();
      failures.set(document.id, document); failedPages.set(renderer, failures); throw error;
    }
    renderer.invalidateLayerCache(id);
  }
  renderer.releaseDocumentPagingResources?.(document.id, ids, false);
  failedPages.get(renderer)?.delete(document.id);
}

/**
 * Call before the session is disposed (disposal forgets which resources the document owned) and run the
 * result after it: clearing History is what recycles a backup into the renderer's staging slot.
 */
export function closedDocumentRelease(renderer: () => Compositor | null, document: Document): () => void {
  const opened = renderer();
  const ids = opened ? documentResourceIds(opened, document) : [];
  return () => {
    const current = renderer();
    if (!current) return;
    failedPages.get(current)?.delete(document.id);
    // `false`: another document is already showing, and its warm caches must stay.
    current.releaseDocumentPagingResources?.(document.id, [...new Set([...ids, ...document.layers.map(layer => layer.id)])], false);
  };
}

export function residentTabBytes(renderer: Compositor, tab: DocumentTabSession): number {
  if (!tab.session?.document) return 0;
  const document = tab.session.document;
  let released = 0;
  for (const layer of document.layers) {
    if (!renderer.resources.isLayerResourcePaged(layer.id)) continue;
    const { w, h } = layerSourceSize(layer);
    released += w * h * (layer.hasMask ? 12 : 8);
  }
  if (document.layers.every(layer => layer.type !== 'raster' || renderer.resources.isLayerResourcePaged(layer.id))) released += estimateLayerEffectCacheBytes(document);
  return Math.max(0, estimateDocumentSessionBytes({ ...tab.session, history: { ...tab.session.history, estimatedMemoryBytes: residentHistoryBytes(tab.session.history) } }) - released);
}

export class DocumentPagingStorageError extends Error {
  constructor(readonly cause: unknown) {
    super(DOCUMENT_PAGING_COPY.unavailable);
    this.name = 'DocumentPagingStorageError';
  }
}

/** Await every tile write before releasing source textures. Commands and cursor stay owned by the session. */
export async function spillDocumentHistory(history: HistoryState): Promise<void> {
  if (!(await spillHistorySteps(history))) throw new DocumentPagingStorageError(null);
}

/** Only the fenced document transition may page the still-published source. */
export async function pageTransitionDocument(renderer: Compositor, document: Document, history: HistoryState, ownsTransition: () => boolean): Promise<void> {
  try {
    if (!ownsTransition()) throw new Error('The document changed before preparing its local page.');
    releaseAskDocumentForPaging(document.id);
    await spillDocumentHistory(history);
    const ids = [...new Set([...document.layers.filter(layer => layer.type === 'raster' || layer.hasMask).map(layer => layer.id), ...renderer.resources.residentLayerResourceIds(document.id),
      // Copies still stored because they did not load last time: forgetting them here would mean never trying again.
      ...(renderer.resources.documentResourceIds(document.id) ?? []).filter(id => renderer.resources.isLayerResourcePaged(id))])];
    renderer.prepareForDocumentPaging?.(document.id, ids);
    renderer.resources.rememberDocumentResourceIds(document.id, ids);
    for (const id of ids) {
      if (!ownsTransition()) throw new Error('The document changed while preparing its local page.');
      let released: boolean;
      try { released = await renderer.resources.pageLayerResource(id, ownsTransition, renderer.getSourceRevision(id)); }
      catch (error) {
        if (historyCopyMayWait(renderer, document, id, error)) continue;
        throw error;
      }
      if (released === false) throw new Error('The document changed while preparing its local page.');
      renderer.invalidateLayerCache(id);
    }
    for (const layer of document.layers) {
      if (!ids.includes(layer.id)) renderer.invalidateLayerCache(layer.id);
    }
    renderer.releaseDocumentPagingResources?.(document.id, ids, true);
  } catch (error) {
    // A multi-layer write can fail after earlier layers released their textures.
    // Restore them before the caller releases its editing fence.
    await loadDocumentPages(renderer, document);
    throw error instanceof DocumentPagingStorageError ? error : new DocumentPagingStorageError(error);
  }
}

export function residentHistoryBytes(history: HistoryState): number {
  const commands = [...history.undoStack, ...history.redoStack];
  const nominal = estimateRetainedMemory(commands.map(command => ({ ...command, spill: undefined })), []);
  const untracked = Math.max(0, history.estimatedMemoryBytes - nominal);
  return untracked + estimateRetainedMemory(history.undoStack, history.redoStack);
}

const previews = new WeakMap<Document, string>();

/**
 * Display-only tab thumbnail. It runs after every edit (the idle refresh in
 * useDocumentTabPreview), so it must stay off the frame budget: the composite is read
 * through the fenced PBO path and the PNG is encoded by the browser off the main thread.
 * The synchronous readPixels + JS PNG encoder cost a 50-110 ms frame ~400 ms after each
 * brush stroke. `stillCurrent` is checked when the GPU work is submitted, so a stroke that
 * began meanwhile cannot be read into this document's cached thumbnail.
 */
export async function captureDocumentTabPreview(renderer: Compositor, document: Document, stillCurrent?: () => boolean): Promise<string> {
  const cached = previews.get(document);
  if (cached) return cached;
  const sample = typeof renderer.captureCompositeSampleAsync === 'function'
    ? await renderer.captureCompositeSampleAsync(document, 1024, undefined, stillCurrent)
    : renderer.captureCompositeSample(document, 1024);
  if (!sample) throw new Error('The tab preview was not read.');
  const preview = await encodePreviewPng(sample);
  previews.set(document, preview);
  return preview;
}

async function encodePreviewPng(sample: Readonly<{ width: number; height: number; data: Uint8Array }>): Promise<string> {
  const context = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(sample.width, sample.height).getContext('2d');
  if (context) {
    context.putImageData(new ImageData(new Uint8ClampedArray(sample.data.buffer as ArrayBuffer, sample.data.byteOffset, sample.data.byteLength), sample.width, sample.height), 0, 0);
    const { blobToDataUrl } = await import('@/ui/canvas/snapshot/snapshotEncode');
    return blobToDataUrl(await context.canvas.convertToBlob({ type: 'image/png' }));
  }
  const { encodeRgba8Png } = await import('@/lib/export/pngWriter');
  const bytes = encodeRgba8Png(sample, { level: 1 });
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 16_384) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 16_384));
  }
  return `data:image/png;base64,${btoa(binary)}`;
}
