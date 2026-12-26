import { releaseAskDocumentForPaging } from '@/lib/shell/askDocumentPaging';
import type { Compositor } from '@/engine/Compositor';
import { estimateLayerEffectCacheBytes, estimateDocumentSessionBytes, MAX_DOCUMENT_TABS_SESSION_BYTES, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { layerSourceSize } from '@/model/Layer';
import { estimateRetainedMemory, type HistoryState } from '@/state/history';
import {
  forgetHeldHistory, heldHistoryFits, historyCopyHeld, historyCopyLoaded, historyCopyMayWait, historyCopyWritten, retryHeldHistory, spillHistorySteps,
} from './documentHistoryCopies';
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

/** Each one read holds up to two strips of at most 16 MB, and a photo with a few edits has several to read. */
const PAGES_READ_AT_ONCE = 3;

/** Loads the photo's own layers before the copies History keeps, and returns the copies that did not load. */
async function loadDocumentPages(renderer: Compositor, document: Document): Promise<readonly string[]> {
  const layerIds = new Set(document.layers.map(layer => layer.id));
  const ids = documentResourceIds(renderer, document);
  const waiting = [...ids.filter(id => layerIds.has(id)), ...ids.filter(id => !layerIds.has(id))];
  const unloaded: string[] = [];
  const failures: unknown[] = [];
  const loadNext = async (): Promise<void> => {
    for (let id = waiting.shift(); id !== undefined && failures.length === 0; id = waiting.shift()) {
      try {
        await renderer.resources.hydrateLayerResource(id);
        historyCopyLoaded(renderer, id);
      } catch (error) {
        if (historyCopyMayWait(renderer, document, id, error)) unloaded.push(id);
        else failures.push(error);
      }
    }
  };
  // Every read has ended before a failure is passed on, so that the caller's clean-up finds nothing still on its way.
  await Promise.all(Array.from({ length: PAGES_READ_AT_ONCE }, loadNext));
  if (failures.length > 0) throw failures[0];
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
  let heldHere = false;
  const fail = (error: unknown): never => {
    const failures = failedPages.get(renderer) ?? new Map<string, Document>();
    failures.set(document.id, document); failedPages.set(renderer, failures); throw error;
  };
  for (const id of ids) {
    if (useEditorStore.getState().document?.id === document.id) return;
    if (renderer.resources.isLayerResourcePaged(id)) continue;
    try { await renderer.resources.pageLayerResource(id, () => useEditorStore.getState().document?.id !== document.id, renderer.getSourceRevision(id)); }
    catch (error) {
      if (!historyCopyMayWait(renderer, document, id, error)) return fail(error);
      historyCopyHeld(renderer, document.id, id);
      heldHere = true;
      continue;
    }
    historyCopyWritten(renderer, document.id, id);
    renderer.invalidateLayerCache(id);
  }
  if (heldHere && !heldHistoryFits(renderer)) fail(new DocumentPagingStorageError(null));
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
  // Closing the open photo is how a person makes room, so what it holds must not refuse its own close.
  if (opened && useEditorStore.getState().document?.id === document.id) forgetHeldHistory(opened, document.id);
  return () => {
    const current = renderer();
    if (!current) return;
    forgetHeldHistory(current, document.id);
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

/** Refuses once the History all open photos keep in memory, for want of a place to write it, passes the limit. */
async function requireHeldHistoryFits(renderer: Compositor, leavingId: string): Promise<void> {
  if (heldHistoryFits(renderer)) return;
  await retryHeldHistory(renderer, leavingId);
  if (!heldHistoryFits(renderer)) throw new DocumentPagingStorageError(null);
}

/** Everything a document holds in the renderer: its layers, and the copies its History keeps. */
function heldResourceIds(renderer: Compositor, document: Document): string[] {
  return [...new Set([...document.layers.filter(layer => layer.type === 'raster' || layer.hasMask).map(layer => layer.id), ...renderer.resources.residentLayerResourceIds(document.id),
    // Copies still stored because they did not load last time: forgetting them here would mean never trying again.
    ...(renderer.resources.documentResourceIds(document.id) ?? []).filter(id => renderer.resources.isLayerResourcePaged(id))])];
}

/** The two photos of Two Up may both stay loaded while they fit; larger ones go through the page store at every switch. */
export function photosFitTogether(first: DocumentTabSession, second: DocumentTabSession): boolean {
  return [first, second].reduce((bytes, tab) => bytes + (tab.session ? estimateDocumentSessionBytes(tab.session) : 0), 0) <= MAX_DOCUMENT_TABS_SESSION_BYTES;
}

/**
 * Leaves the photo being left loaded, so Two Up can come back to it at once. What it owns is written down first: the
 * next photo's own page-out takes every resource that no other document is known to own.
 */
export function keepLeftDocumentLoaded(renderer: Compositor, document: Document): void {
  renderer.prepareForDocumentPaging?.(document.id, document.layers.map(layer => layer.id));
  const ids = heldResourceIds(renderer, document);
  renderer.resources.rememberDocumentResourceIds(document.id, ids);
  renderer.releaseDocumentPagingResources?.(document.id, ids, true);
}

/** Loads a photo that is not the open one, ahead of the switch to it. */
export async function loadDocumentAhead(renderer: Compositor, document: Document): Promise<void> {
  if (!renderer.resources.documentResourceIds(document.id)) renderer.resources.rememberDocumentResourceIds(document.id, document.layers.map(layer => layer.id));
  await hydrateDocumentResources(renderer, document);
}

/**
 * Pages out every photo but the open one, History steps included. One that cannot be written stays loaded and is tried
 * again at the next visit. The caller owns the resource visit.
 */
export async function pageOtherDocuments(renderer: Compositor, tabs: readonly DocumentTabSession[], keepId?: string): Promise<void> {
  for (const { session } of tabs) {
    const document = session?.document;
    if (!document || document.id === keepId || useEditorStore.getState().document?.id === document.id) continue;
    try {
      await spillHistorySteps(renderer, document.id, session.history);
      await pageInactiveDocument(renderer, document);
    } catch { /* Failed scratch writes retain their textures; the next resource visit retries them. */ }
  }
}

/** Only the fenced document transition may page the still-published source. */
export async function pageTransitionDocument(renderer: Compositor, document: Document, history: HistoryState, ownsTransition: () => boolean): Promise<void> {
  try {
    if (!ownsTransition()) throw new Error('The document changed before preparing its local page.');
    releaseAskDocumentForPaging(document.id);
    // Everything this photo holds is tried again below; only what fails again is counted.
    forgetHeldHistory(renderer, document.id);
    // Await every tile write before releasing source textures. Commands and cursor stay owned by the session.
    await spillHistorySteps(renderer, document.id, history);
    await requireHeldHistoryFits(renderer, document.id);
    const ids = heldResourceIds(renderer, document);
    renderer.prepareForDocumentPaging?.(document.id, ids);
    renderer.resources.rememberDocumentResourceIds(document.id, ids);
    for (const id of ids) {
      if (!ownsTransition()) throw new Error('The document changed while preparing its local page.');
      let released: boolean;
      try { released = await renderer.resources.pageLayerResource(id, ownsTransition, renderer.getSourceRevision(id)); }
      catch (error) {
        if (!historyCopyMayWait(renderer, document, id, error)) throw error;
        historyCopyHeld(renderer, document.id, id);
        await requireHeldHistoryFits(renderer, document.id);
        continue;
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
    forgetHeldHistory(renderer, document.id);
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
    ? await renderer.captureCompositeSampleAsync(document, 1024, undefined, stillCurrent, true)
    : renderer.captureCompositeSample(document, 1024, true);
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
