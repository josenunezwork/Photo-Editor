import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import type { ShowNotification } from '@/lib/platform/notifications';
import { writeRecoveryCopies, writeRecoveryCopiesWithin } from '@/lib/platform/recoveryCheckpointPort';
import { recoveryCopyIsHeld } from '@/lib/platform/recoveryHold';
import { releaseAskDocumentForPaging } from '@/lib/shell/askDocumentPaging';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import type { Compositor } from '@/engine/Compositor';
import { estimateLayerEffectCacheBytes, estimateDocumentSessionBytes, layerTextureBytes, MAX_DOCUMENT_TABS_SESSION_BYTES, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { estimateRetainedMemory, type HistoryState } from '@/state/history';
import { pixelBoundsAreKept } from '@/ui/canvas/keptPixelBounds';
import { copyHoldsPhoto } from '@/ui/canvas/recoveryCheckpointWriter';
import {
  forgetHeldHistory, heldHistoryFits, historyCopiesNotice, historyCopyHeld, historyCopyLoaded, historyCopyMayWait, historyCopyWritten, retryHeldHistory, spillHistorySteps,
} from './documentHistoryCopies';
import { DOCUMENT_PAGING_COPY } from './documentPagingCopy';
import { graphicsCaughtUp } from './graphicsCaughtUp';
import { hasActiveMaskPropertiesDraft, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { contextRestoreStoreBusy, viewportChangeIsUserActivity, type ContextViewportSample } from '@/ui/canvas/contextRestorePlan';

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

/** Asked by work in the background: a person who changes photos waits for whoever has the renderer. */
export const nobodyChangesPhotos = (): boolean => !useDocumentTabsStore.getState().busy;

/** Each one read holds up to five strips of at most 16 MB, and a photo with a few edits has several to read. */
const PAGES_READ_AT_ONCE = 2;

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
export async function hydrateDocumentResources(
  renderer: Compositor,
  document: Document,
  options?: { readonly skipFailedPages?: boolean },
): Promise<readonly string[]> {
  if (!options?.skipFailedPages) {
    for (const failed of [...(failedPages.get(renderer)?.values() ?? [])]) {
      if (failed.id !== document.id) await pageInactiveDocument(renderer, failed);
    }
  }
  try {
    const unloaded = await loadDocumentPages(renderer, document);
    failedPages.get(renderer)?.delete(document.id);
    return unloaded;
  } catch (error) {
    try { await pageInactiveDocument(renderer, document); } catch { /* Failed cleanup blocks the next visit through failedPages. */ }
    throw error;
  }
}

/** History owns its existing backup IDs; paging changes neither its commands nor their disposal lifetime. */
export async function pageInactiveDocument(renderer: Compositor, document: Document, goesOn?: () => boolean): Promise<void> {
  if (useEditorStore.getState().document?.id === document.id) return;
  const ids = documentResourceIds(renderer, document);
  if (ids.some(id => !renderer.resources.isLayerResourcePaged(id))) releaseAskDocumentForPaging(document.id);
  renderer.prepareForDocumentPaging?.(document.id, ids);
  let heldHere = false;
  const fail = (error: unknown): never => {
    const failures = failedPages.get(renderer) ?? new Map<string, Document>();
    failures.set(document.id, document); failedPages.set(renderer, failures); throw error;
  };
  for (const id of ids) {
    if (useEditorStore.getState().document?.id === document.id) return;
    if (renderer.resources.isLayerResourcePaged(id)) continue;
    if (goesOn?.() === false) return;
    try { if (await renderer.resources.pageLayerResource(id, () => useEditorStore.getState().document?.id !== document.id, renderer.getSourceRevision(id), goesOn) === false && goesOn?.() === false) return; }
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
    if (renderer.resources.isLayerResourcePaged(layer.id)) released += layerTextureBytes(layer);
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

function hasUnpagedLayer(renderer: Compositor, document: Document): boolean {
  return document.layers.some(layer => (layer.type === 'raster' || layer.hasMask) && !renderer.resources.isLayerResourcePaged(layer.id));
}

/**
 * Whether the photo being left during an ordinary new-tab open may stay loaded until the app rests.
 * True only when every other open photo's layers are already paged out (ignoring History bytes) and
 * the leaving photo fits in half of `MAX_DOCUMENT_TABS_SESSION_BYTES`, leaving room for the next photo.
 */
export function canKeepLeavingPhotoLoaded(
  renderer: Compositor,
  leaving: DocumentTabSession,
  tabs: readonly DocumentTabSession[],
): boolean {
  if (!leaving.session?.document) return false;
  if ((failedPages.get(renderer)?.size ?? 0) > 0) return false;
  if (estimateDocumentSessionBytes(leaving.session) > MAX_DOCUMENT_TABS_SESSION_BYTES / 2) return false;
  return tabs.every(tab => tab.id === leaving.id || !tab.session?.document || !hasUnpagedLayer(renderer, tab.session.document));
}

/**
 * The photos that stay loaded when `leaving` makes room for `arriving`, by document id: the one being left, and those left
 * before it while all of them fit. Writing them away waits until the person rests, so a change of photos waits for none of it.
 * One photo of many layers may pass the limit alone, and is in memory either way: beside the largest there is room for half
 * the limit, so that nobody waits for all its layers to be written before a small photo shows.
 */
export function photosLeftLoaded(
  renderer: Compositor,
  leaving: DocumentTabSession,
  arriving: DocumentTabSession,
  tabs: readonly DocumentTabSession[],
): ReadonlySet<string> {
  const stay = new Set<string>();
  if (!leaving.session?.document || !arriving.session || (failedPages.get(renderer)?.size ?? 0) > 0) return stay;
  const pair = [estimateDocumentSessionBytes(leaving.session), estimateDocumentSessionBytes(arriving.session)] as const;
  // The largest first: it is the one whose writing would be felt.
  const others = tabs.flatMap(tab => {
    const document = tab.session?.document;
    return document && tab.id !== leaving.id && tab.id !== arriving.id && hasUnpagedLayer(renderer, document)
      ? [{ id: document.id, bytes: residentTabBytes(renderer, tab) }] : [];
  }).sort((a, b) => b.bytes - a.bytes);
  const limit = Math.max(MAX_DOCUMENT_TABS_SESSION_BYTES, Math.max(...pair, others[0]?.bytes ?? 0) + MAX_DOCUMENT_TABS_SESSION_BYTES / 2);
  let bytes = pair[0] + pair[1];
  if (bytes > limit) return stay;
  stay.add(leaving.session.document.id);
  for (const other of others) {
    bytes += other.bytes;
    if (bytes > limit) break;
    stay.add(other.id);
  }
  return stay;
}

/** Its latest change is in no recovery copy yet, so a page that ends now would lose it. */
const awaitsRecoveryCopy = ({ id, session }: DocumentTabSession): boolean => !!session?.document
  && (session.dirty || recoveryCopyIsHeld(id)) && !copyHoldsPhoto(id, session.document);

/** The photos a person has left that are still loaded and have no copy of their latest change: background work leaves them where they are. */
export function photosAwaitingCopy(renderer: Compositor, tabs: readonly DocumentTabSession[]): readonly string[] {
  const openId = useEditorStore.getState().document?.id;
  return tabs.flatMap(tab => tab.session?.document && tab.session.document.id !== openId && hasUnpagedLayer(renderer, tab.session.document) && awaitsRecoveryCopy(tab) ? [tab.id] : []);
}

/** For work that needs the memory now. Not inside a resource visit: a copy takes one of its own. */
export async function copyPhotosLeftLoaded(renderer: Compositor, tabs: readonly DocumentTabSession[]): Promise<void> {
  const waiting = photosAwaitingCopy(renderer, tabs);
  if (waiting.length > 0) await writeRecoveryCopies(waiting);
}

/** True when any inactive photo still holds unpaged pixels, owned resources, spillable History, or a failed page. */
function hasUnpagedInactiveTab(renderer: Compositor, tabs: readonly DocumentTabSession[]): boolean {
  if ((failedPages.get(renderer)?.size ?? 0) > 0) return true;
  const activeDocumentId = useEditorStore.getState().document?.id;
  for (const { session } of tabs) {
    const document = session?.document;
    if (!document || document.id === activeDocumentId) continue;
    if (hasUnpagedLayer(renderer, document)) return true;
    if (renderer.resources.documentResourceIds?.(document.id)?.some(id => !renderer.resources.isLayerResourcePaged(id))) return true;
    if ([...session.history.undoStack, ...session.history.redoStack].some(({ spill }) => Boolean(spill && spill.canSpill() && !spill.needsHydration()))) return true;
  }
  return false;
}

/** Rest time after opening a new tab before writing the photo that was left loaded. */
export const DEFERRED_PAGING_DELAY_MS = 1500;
const DEFERRED_PAGING_POLL_MS = 250;

const viewportSample = (state = useEditorStore.getState()): ContextViewportSample => ({
  panX: state.viewport.panX, panY: state.viewport.panY, zoom: state.viewport.zoom, documentId: state.document?.id ?? null,
});

/**
 * Schedules one deferred page-out of inactive photos once the app has rested for a full `delayMs`
 * with no pointer down, no viewport gesture, and no active edit. Canceling clears the timer and
 * detaches its listeners.
 */
export function scheduleDeferredPaging(
  run: () => Promise<void>,
  isBusy: () => boolean,
  delayMs = DEFERRED_PAGING_DELAY_MS,
): { readonly cancel: () => void } {
  const win = globalThis.window;
  if (!win) return { cancel: () => {} };
  let timer = 0;
  let canceled = false;
  let waitingForIdle = false;
  const pointersDown = new Map<number, string>();
  const clear = () => { win.clearTimeout(timer); timer = 0; };
  const schedule = (ms: number) => { clear(); timer = win.setTimeout(attempt, ms); };
  const resetRest = () => {
    if (canceled) return;
    waitingForIdle = false;
    if (pointersDown.size > 0) clear();
    else schedule(delayMs);
  };
  const onDown = (event: PointerEvent) => { pointersDown.set(event.pointerId, event.pointerType || 'mouse'); waitingForIdle = false; clear(); };
  const onUp = (event: PointerEvent) => { pointersDown.delete(event.pointerId); resetRest(); };
  const onMove = (event: PointerEvent) => {
    if (pointersDown.size === 0 || event.buttons !== 0 || (event.pointerType || 'mouse') !== 'mouse') return;
    let cleared = false;
    for (const [id, kind] of pointersDown) if (kind === 'mouse') { pointersDown.delete(id); cleared = true; }
    if (cleared) resetRest();
  };
  const onBlur = () => { if (pointersDown.size > 0) { pointersDown.clear(); resetRest(); } };
  const listeners = [
    ['pointerdown', onDown, true], ['pointerup', onUp, true], ['pointercancel', onUp, true],
    ['pointermove', onMove, true], ['wheel', resetRest, { capture: true, passive: true }], ['blur', onBlur, false],
  ] as const;
  let lastViewport: ContextViewportSample = viewportSample();
  const unsubscribeViewport = useEditorStore.subscribe((state) => {
    const next = viewportSample(state);
    const movedByUser = viewportChangeIsUserActivity(lastViewport, next, state.viewportFollowsCanvas);
    lastViewport = next;
    if (movedByUser) resetRest();
  });
  const detach = () => {
    clear();
    unsubscribeViewport();
    for (const [type, fn, opts] of listeners) win.removeEventListener(type, fn as EventListener, typeof opts === 'boolean' ? opts : opts.capture);
  };
  const attempt = () => {
    timer = 0;
    if (canceled || pointersDown.size > 0) return;
    if (isBusy()) { waitingForIdle = true; schedule(DEFERRED_PAGING_POLL_MS); return; }
    if (waitingForIdle) { waitingForIdle = false; schedule(delayMs); return; }
    canceled = true;
    detach();
    run().catch(() => { /* A change of photos pages them itself. */ });
  };
  for (const [type, fn, opts] of listeners) win.addEventListener(type, fn as EventListener, opts);
  schedule(delayMs);
  return { cancel: () => { if (!canceled) { canceled = true; detach(); } } };
}

export interface DeferredPagingSlot {
  active: { cancel: () => void; readonly rearm: () => void } | null;
  mounted: boolean;
}

interface DeferredPagingSlotPorts {
  readonly compositor: () => Compositor | null;
  readonly tabs: () => readonly DocumentTabSession[];
  readonly preparePaging: () => Promise<void>;
  readonly refreshBytes: () => Promise<void>;
  readonly isEditActive: () => boolean;
  readonly isTabBusy: () => boolean;
  readonly hasDeferredWork: () => boolean;
}

/** Arms deferred paging in `slot`; if cancelled early, the returned entry's `rearm()` restores it only when needed. */
export function armDeferredPagingSlot(slot: DeferredPagingSlot, ports: DeferredPagingSlotPorts): void {
  const prev = slot.active;
  slot.active = null;
  prev?.cancel();
  if (!slot.mounted) return;
  const entry = {
    cancel: () => {},
    rearm: () => {
      const renderer = ports.compositor();
      if (slot.mounted && renderer && hasUnpagedInactiveTab(renderer, ports.tabs())) armDeferredPagingSlot(slot, ports);
    },
  };
  const copyIsMissing = () => { const renderer = ports.compositor(); return renderer !== null && photosAwaitingCopy(renderer, ports.tabs()).length > 0; };
  const handle = scheduleDeferredPaging(async () => {
    if (slot.active === entry) slot.active = null;
    const renderer = ports.compositor();
    if (!renderer) return;
    const tabs = ports.tabs();
    if (hasUnpagedInactiveTab(renderer, tabs)) await ports.preparePaging();
    else if (tabs.some(tab => tab.memoryBytes !== residentTabBytes(renderer, tab))) await ports.refreshBytes();
    // The pending stroke first: `isEditActive` would finish it and hold the page for it.
  }, () => hasPendingRasterCommit() || ports.isEditActive() || ports.isTabBusy() || ports.hasDeferredWork() || copyIsMissing()
    || hasActiveMaskPropertiesDraft()
    || contextRestoreStoreBusy(useEditorStore.getState(), useDocumentTabsStore.getState()));
  entry.cancel = handle.cancel;
  slot.active = entry;
}

/** Acquires a visit when needed, cancels any stale deferred timer, pages inactive photos, and refreshes tab bytes. */
export async function pageOtherTabsForVisit(
  renderer: Compositor,
  tabs: () => readonly DocumentTabSession[],
  resourceVisitOwned: boolean,
  keepLoaded: ReadonlySet<string> | undefined,
  isTransitionActive: () => boolean,
  cancelDeferred: () => void,
  refreshPagedTabBytes: () => Promise<void>,
): Promise<void> {
  if (!resourceVisitOwned) await copyPhotosLeftLoaded(renderer, tabs());
  const release = resourceVisitOwned ? undefined : await acquireDocumentResourceVisit(renderer);
  try {
    if (!resourceVisitOwned && (isTransitionActive() || useEditorStore.getState().automationDocumentIsolationActive)) {
      throw new Error('Photo paging waits for the document change.');
    }
    cancelDeferred();
    await pageOtherDocuments(renderer, tabs(), keepLoaded, resourceVisitOwned ? undefined : nobodyChangesPhotos);
    await refreshPagedTabBytes();
  } finally { release?.(); }
}

/** Hydrates a document for tab activation or rollback, waits for its active layer bounds, reports missing copies, and refreshes bytes. */
export async function hydrateDocumentForTab(
  renderer: Compositor,
  document: Document,
  skipFailedPages: boolean,
  showToast: ShowNotification,
  refreshPagedTabBytes: () => Promise<void>,
): Promise<void> {
  try {
    const unloaded = await hydrateDocumentResources(renderer, document, skipFailedPages ? { skipFailedPages: true } : undefined);
    // The options bar asks for this layer's box as soon as the photo is in front.
    const active = document.layers.find(({ id }) => id === document.activeLayerId);
    if (active?.type === 'raster' && !pixelBoundsAreKept(renderer, active.id)) await graphicsCaughtUp(renderer);
    const notice = unloaded?.length ? historyCopiesNotice(renderer, unloaded) : null;
    // Bound to this photo: it is not the open one yet, and a notice for the outgoing tab would close with it.
    if (notice) showToast(notice, 'error', undefined, undefined, { subject: { kind: 'document', documentId: document.id }, ending: { kind: 'dismissed' } });
  } finally { await refreshPagedTabBytes(); }
}

/** The small picture of a photo that was left but is still loaded; null once its pixels are written away. */
export async function previewOfLeftPhoto(renderer: Compositor, source: Document): Promise<string | null> {
  const release = await acquireDocumentResourceVisit(renderer);
  try {
    await graphicsCaughtUp(renderer);
    return hasUnpagedLayer(renderer, source) ? await captureDocumentTabPreview(renderer, source) : null;
  } catch { return null; /* A picture only; the next edit or visit takes it. */ } finally { release(); }
}

/** Waits for full resolution and GPU flush, captures the leaving tab's preview, and either keeps it loaded or pages it out. */
export async function pageTabForTransition(
  renderer: Compositor,
  tab: DocumentTabSession,
  keepLoaded: boolean,
  commitPreview: (preview: string | undefined, previewRevision: number | undefined) => void,
  ownsTransition: () => boolean,
  refreshPagedTabBytes: () => Promise<void>,
): Promise<void> {
  const session = tab.session;
  if (!session?.document) return;
  const source = session.document;
  await awaitPendingFullResolutionUpgrade(source.id);
  if (keepLoaded) {
    keepLeftDocumentLoaded(renderer, source);
    // Its picture in the tab strip can be taken from the pixels it keeps, when nobody waits for it.
    if (tab.previewRevision !== source.revision) void previewOfLeftPhoto(renderer, source).then(preview => { if (preview) commitPreview(preview, source.revision); });
    return;
  }
  await graphicsCaughtUp(renderer);
  let preview = tab.preview;
  let previewRevision = tab.previewRevision;
  try {
    preview = await captureDocumentTabPreview(renderer, source);
    previewRevision = source.revision;
  } catch { /* Display-only encoding cannot block preserving the full-size photo. */ }
  commitPreview(preview, previewRevision);
  await pageTransitionDocument(renderer, source, session.history, ownsTransition);
  await refreshPagedTabBytes();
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
 * Pages out every photo but the open one and those in `keep` (document ids), History steps included. One that cannot be written stays loaded and is tried
 * again at the next visit. The caller owns the resource visit. `goesOn` is for work nobody waits for: once it is false the
 * rest stays loaded, and so does a photo without a recovery copy: writing its layers away first would hold up the copy, and
 * the page store does not outlive the page. A change of photos leaves `goesOn` out, because a person waits for the memory.
 */
export async function pageOtherDocuments(renderer: Compositor, tabs: readonly DocumentTabSession[], keep?: ReadonlySet<string>, goesOn?: () => boolean): Promise<void> {
  for (const tab of tabs) {
    const { session } = tab, document = session?.document;
    if (goesOn?.() === false) return;
    if (goesOn && awaitsRecoveryCopy(tab)) continue;
    if (!document || keep?.has(document.id) || useEditorStore.getState().document?.id === document.id) continue;
    try {
      await spillHistorySteps(renderer, document.id, session.history);
      await pageInactiveDocument(renderer, document, goesOn);
    } catch { /* Failed scratch writes retain their textures; the next resource visit retries them. */ }
  }
}

/** The longest a person waits for recovery copies when the graphics card refused the photo they asked for. */
const COPIES_BEFORE_ARRIVAL_MS = 1000;

/**
 * What a change of photos, a close or an Open gives back while a photo is on its way: one read for nothing, or, once the
 * graphics card has refused that photo, all the others. `holdVisit` lets go of the resource visit held so far and holds the
 * one given: a copy needs a visit of its own.
 */
export function pageOutForArrival(renderer: Compositor | null, tabs: () => readonly DocumentTabSession[], holdVisit: (next?: () => void) => void) {
  /**
   * Returns once there is room to load the photo a second time, and throws `error` again when it is no refusal of memory. The
   * photo in front goes through `writeLeaving`, if it is still loaded. Those left earlier are copied first, because beside
   * the arriving photo there may be no room to load them again for it.
   */
  const makeRoom = async (error: unknown, writeLeaving?: (refusal: Error) => Promise<void>): Promise<void> => {
    if (!renderer || !(error instanceof Error) || ![error, error.cause].some((why) => why instanceof TextureRefusedError)) throw error;
    await writeLeaving?.(error);
    const waiting = photosAwaitingCopy(renderer, tabs());
    if (waiting.length > 0) {
      holdVisit();
      await writeRecoveryCopiesWithin(waiting, COPIES_BEFORE_ARRIVAL_MS);
      holdVisit(await acquireDocumentResourceVisit(renderer));
    }
    await pageOtherDocuments(renderer, tabs());
  };
  return {
    unload: async (document: Document): Promise<void> => { if (renderer) await pageInactiveDocument(renderer, document); },
    makeRoom,
    /** `load`, and once more with room made for it. Not when `mayLoadAgain` says that the first try left something behind. */
    loadMakingRoom: async (load: () => Promise<unknown>, writeLeaving: (refusal: Error) => Promise<void>, mayLoadAgain = () => true): Promise<void> => {
      try { await load(); } catch (error) {
        if (!mayLoadAgain()) throw error;
        await makeRoom(error, writeLeaving);
        await load();
      }
    },
  };
}

/** Only the fenced document transition may page the still-published source. */
export async function pageTransitionDocument(renderer: Compositor, document: Document, history: HistoryState, ownsTransition: () => boolean): Promise<void> {
  try {
    if (!ownsTransition()) throw new Error('The document changed before preparing its local page.');
    for (const failed of [...(failedPages.get(renderer)?.values() ?? [])]) {
      if (failed.id !== document.id) await pageInactiveDocument(renderer, failed);
    }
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
    failedPages.get(renderer)?.delete(document.id);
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
