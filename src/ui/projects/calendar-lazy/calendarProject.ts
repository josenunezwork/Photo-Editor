/** Calendar project persistence, WebGL2 Compositor rendering, cross-page design apply + Undo, and PDF/pictures export. */

import { storedRows } from '@/lib/platform/storedList';
import { formatCalendarYearSpan } from '@/lib/document/calendar/calendarDates';
import {
  buildCalendarPageDocument, buildCalendarPrintPdf, CALENDAR_PHOTO_MIN_LONG_EDGE, CENTER_FOCUS, decodeFittedCalendarPhoto,
  extractCalendarPhotoFocus, findCalendarPhotoLayer, isWholeArrayBuffer, releaseOwnedPixels, type CalendarCompositeRenderer, type CalendarPagePhotoSource,
} from '@/lib/document/calendar/calendarDocument';
import { calendarPageCount, calendarPagePixels, computeCalendarPageLayout, type CalendarProjectRecord, type CalendarSpec } from '@/lib/document/calendar/calendarLayout';
import { downloadBlob, encodePixelsToBlob, type PixelBuffer } from '@/lib/export/exportFormats';
import { FOLDER_EXPORT_LOCK, folderNameKey, writeFolderFile } from '@/lib/export/folderConflictWriter';
import { createStoredZip } from '@/lib/export/storedZip';
import { loadProjectStrict, MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences } from '@/lib/library/libraryDb';
import {
  discardFreshProjectDocumentSnapshotV1, loadProjectDocumentComposite, loadProjectDocumentSnapshotHeader,
  loadProjectDocumentSnapshotHeaders, loadProjectDocumentSnapshotResource, saveProjectDocumentSnapshotDetailed,
  type SavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import { pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryProject } from '@/lib/library/types';
import { pickDirectory, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { findCalendarPageIdentity } from '@/lib/shell/calendarState';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { tabsSettled } from '@/ui/layout/stepPhoto';
import { documentShowsUnsaved, projectCollectionSavepointMatches } from '@/ui/projects/projectCollectionSaveState';
import { forgetProjectDocumentLink, getProjectDocumentLink, projectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { refreshProjectPhotoCache, saveProjectEdit } from '@/ui/projects/saveProjectEdit';

import { bumpCalendarUiRevision } from './calendarUiActions';

export const CALENDAR_PROJECTS_STORAGE_KEY = 'gimpshop:calendars:v1';
export interface CalendarBuildProgress { readonly completed: number; readonly total: number; readonly label: string }
export interface CalendarPhotoSlotInput { readonly name: string; readonly file?: File; readonly tabId?: string; readonly pixels?: PixelBuffer; readonly existingPageIndex?: number; readonly focus: Point }

const calendarRecords = storedRows<CalendarProjectRecord>({
  key: CALENDAR_PROJECTS_STORAGE_KEY, tidy: records => records.slice(0, 48),
  row: r => typeof r === 'object' && r !== null && typeof (r as CalendarProjectRecord).calendarId === 'string' && Array.isArray((r as CalendarProjectRecord).pages) ? r as CalendarProjectRecord : null,
});
export const loadCalendarRecord = (calendarId: string): CalendarProjectRecord | null => calendarRecords.read().find((r) => r.calendarId === calendarId) ?? null;
export function saveCalendarRecord(record: CalendarProjectRecord): void {
  calendarRecords.change(records => [record, ...records.filter((r) => r.calendarId !== record.calendarId)]);
  bumpCalendarUiRevision();
}

const projectTitle = (s: CalendarSpec) => `${formatCalendarYearSpan(s.year, s.startMonth)} ${s.design === 'poster' ? 'Year Poster' : 'Calendar'}`;
export const nextCalendarProjectName = (currentName: string, currentSpec: CalendarSpec, nextSpec: CalendarSpec): string =>
  (currentName === projectTitle(currentSpec) ? projectTitle(nextSpec) : currentName);
const withFolderExportLock = <T,>(run: () => Promise<T>): Promise<T> =>
  (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(FOLDER_EXPORT_LOCK, run) : run());
const pictureFileName = (page: { readonly pageIndex: number; readonly title: string }, ext: string) =>
  `${page.pageIndex.toString().padStart(2, '0')}-${page.title.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || 'page'}.${ext}`;
const decodeFloor = (s: CalendarSpec) => Math.max(CALENDAR_PHOTO_MIN_LONG_EDGE, Math.round(Math.max(calendarPagePixels(s.paper, s.orientation).width, calendarPagePixels(s.paper, s.orientation).height) * 0.92));

function createGpuCompositorSession(): { readonly render: CalendarCompositeRenderer; readonly dispose: () => void } {
  let comp: import('@/engine/Compositor').Compositor | null = null, broken = false;
  return {
    render: async ({ document: doc, layerPixels, maskPixels, signal }) => {
      if (broken || typeof document === 'undefined' || signal?.aborted) return null;
      if (!comp) {
        try { const { Compositor } = await import('@/engine/Compositor'); if (signal?.aborted) return null; comp = new Compositor(document.createElement('canvas')); }
        catch { broken = true; return null; }
      }
      if (comp.isContextLost()) { broken = true; return null; }
      const uploaded: string[] = [];
      try {
        for (const l of doc.layers) {
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          const px = l.type === 'raster' ? layerPixels.get(l.id) : undefined;
          if (!px) continue;
          comp.uploadPixelsToLayer(l.id, px.width, px.height, px.data);
          uploaded.push(l.id);
          const mBuf = l.hasMask ? maskPixels.get(l.id) : undefined;
          if (mBuf) {
            const f32 = new Float32Array(mBuf.width * mBuf.height);
            for (let i = 0; i < f32.length; i += 1) f32[i] = (mBuf.data[i * 4] ?? 255) / 255;
            comp.uploadMaskDataTopDown(l.id, mBuf.width, mBuf.height, f32);
          }
        }
        const out = await comp.readCompositePixelsSrgbAsync(doc, signal);
        return out ? { width: out.width, height: out.height, data: new Uint8Array(out.data.buffer, out.data.byteOffset, out.data.byteLength) } : null;
      } finally { for (const id of uploaded) try { comp.disposeLayerResource(id); } catch { /* Cleanup. */ } }
    },
    dispose: () => { try { comp?.dispose(); } catch { /* Disposed. */ } comp = null; },
  };
}

async function resolveProject(projectId: string): Promise<LibraryProject | null> {
  if (!useLibraryStore.getState().hydrated) await useLibraryStore.getState().hydrateLibrary().catch(() => undefined);
  const fresh = await loadProjectStrict(projectId);
  if (fresh) {
    if (useLibraryStore.getState().projects.some((p) => p.id === fresh.id)) refreshProjectPhotoCache(fresh);
    else useLibraryStore.setState((s) => ({ projects: [fresh, ...s.projects.filter((p) => p.id !== fresh.id)] }));
    return fresh;
  }
  return useLibraryStore.getState().projects.find((p) => p.id === projectId) ?? null;
}

async function openAndLink(project: LibraryProject, ref: LibraryDocumentRef, actions: CanvasActions, replace: boolean): Promise<boolean> {
  if (ref.source.kind !== 'snapshot') return false;
  if (replace) {
    const oldDoc = useEditorStore.getState().document;
    if (oldDoc) { forgetProjectDocumentLink(oldDoc.id); if (useEditorStore.getState().dirty) useEditorStore.getState().markDocumentSaved(null); }
    const oldTab = useDocumentTabsStore.getState().activeTabId;
    if (oldTab) await actions.closeDocumentTab(oldTab);
  }
  useEditorStore.getState().setHubOpen(false);
  if (!(await actions.openLibrarySnapshotInTab(ref.source.tileDocumentId, ref.title)).opened) return false;
  const doc = useEditorStore.getState().document;
  if (doc) rememberProjectDocumentLink(doc.id, { ...projectDocumentLink(project.id, ref, doc.revision, project.createdAt), projectName: project.name });
  return true;
}

const archiveVersion = (ref: LibraryDocumentRef, savedAt: number): LibraryDocumentVersion | null =>
  ref.source.kind === 'snapshot' ? { id: createId('library-doc-version'), tileDocumentId: ref.source.tileDocumentId, savedAt, estimatedBytes: ref.storageBytes ?? 0, revisionAtSave: ref.revisionAtAdd ?? 0, fidelity: ref.source.fidelity, title: ref.title, width: ref.width, height: ref.height, layerCount: ref.layerCount, ...(ref.headPinned ? { pinned: true } : {}), ...(ref.sourceByteHash !== undefined ? { sourceByteHash: ref.sourceByteHash } : {}) } : null;

function mergeVersions(existing: readonly LibraryDocumentVersion[] | undefined, adds: readonly LibraryDocumentVersion[], keep: ReadonlySet<string>): LibraryDocumentVersion[] {
  const byTile = new Map<string, LibraryDocumentVersion>();
  for (const v of [...(existing ?? []), ...adds]) if (!byTile.has(v.tileDocumentId)) byTile.set(v.tileDocumentId, v);
  const all = [...byTile.values()].sort((a, b) => (a.savedAt - b.savedAt) || a.id.localeCompare(b.id));
  const unpinned = all.filter((v) => !v.pinned), drop = new Set<string>();
  for (const v of unpinned) { if (unpinned.length - drop.size <= MAX_DOCUMENT_VERSIONS) break; if (!keep.has(v.tileDocumentId)) drop.add(v.id); }
  for (const v of unpinned) { if (unpinned.length - drop.size <= MAX_DOCUMENT_VERSIONS) break; drop.add(v.id); }
  return all.filter((v) => v.pinned || !drop.has(v.id));
}

/** The pages change; whatever else a person put into the calendar's project stays in it, behind them. */
function withOtherPhotos(pages: readonly LibraryDocumentRef[], project: LibraryProject, record: CalendarProjectRecord): LibraryDocumentRef[] {
  const own = new Set([...pages.map((d) => d.id), ...record.pages.map((p) => p.refId)]);
  return [...pages, ...project.documents.filter((d) => !own.has(d.id))];
}

const TAB_SETTLE_WAIT_MS = 15_000;
const CLOSE_RETRY_WINDOW_MS = 5_000;
const CLOSE_RETRY_PAUSE_MS = 100;

function checkAbort(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
}

async function waitTabsSettled(atMostMs: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  const settled = tabsSettled(atMostMs);
  if (!signal) return settled;
  return new Promise<boolean>((resolve) => {
    const onAbort = () => resolve(false);
    signal.addEventListener('abort', onAbort, { once: true });
    void settled.then((ok) => { signal.removeEventListener('abort', onAbort); resolve(ok); });
  });
}

async function waitCloseRetry(deadline: number): Promise<void> {
  const remaining = deadline - Date.now();
  if (remaining <= 0) return;
  await tabsSettled(remaining);
  const pause = Math.min(CLOSE_RETRY_PAUSE_MS, deadline - Date.now());
  if (pause > 0) await new Promise<void>((resolve) => { globalThis.setTimeout(resolve, pause); });
}

async function ensureProjects(projectId: string): Promise<readonly LibraryProject[]> {
  let projects = useLibraryStore.getState().projects;
  if (!projects.some((p) => p.id === projectId)) {
    const resolved = await resolveProject(projectId);
    if (resolved) projects = useLibraryStore.getState().projects;
  }
  return projects;
}

function isLinkedCalendarDoc(doc: Document | null | undefined, record: CalendarProjectRecord): doc is Document {
  return Boolean(doc && findCalendarPageIdentity(doc)?.calendarId === record.calendarId
    && getProjectDocumentLink(doc.id)?.projectId === record.projectId);
}

/** Only a linked project page (or an unsaved crash-recovered tab) belongs to the calendar; duplicates and file copies do not. */
function isDetachedCalendarCopy(
  doc: Document | null | undefined,
  tab: { readonly origin?: { readonly kind: string }; readonly session?: { readonly savedProjectName?: string | null } | null } | undefined,
  savedProjectName?: string | null,
): boolean {
  if (!doc || getProjectDocumentLink(doc.id)) return false;
  return !(tab?.origin?.kind === 'recovered' && !savedProjectName && !tab.session?.savedProjectName);
}

function calendarPageNeedsSave(
  doc: Document,
  dirty: boolean,
  savedToFile: boolean,
  projects: readonly LibraryProject[],
): boolean {
  if (projectCollectionSavepointMatches(doc, projects)) return false;
  if (documentShowsUnsaved(dirty, doc, savedToFile, projects)) return true;
  const link = getProjectDocumentLink(doc.id);
  return link?.revisionAtOpen !== undefined && link.revisionAtOpen !== doc.revision;
}

async function saveActivePageIfDirty(
  record: CalendarProjectRecord,
  actions: CanvasActions | null,
  options?: { readonly silent?: boolean; readonly requireLinked?: boolean },
): Promise<boolean> {
  if (!actions) return true;
  const editor = useEditorStore.getState();
  const doc = editor.document, id = findCalendarPageIdentity(doc);
  if (!doc || id?.calendarId !== record.calendarId) return true;
  const link = getProjectDocumentLink(doc.id);
  if (options?.requireLinked && link?.projectId !== record.projectId) return true;
  if (link && link.projectId !== record.projectId) return true;
  const tabsState = useDocumentTabsStore.getState();
  const activeTab = tabsState.tabs.find((t) => t.id === tabsState.activeTabId);
  if (!link && isDetachedCalendarCopy(doc, activeTab, editor.savedProjectName)) return true;
  const savedToFile = tabsState.activeTabId !== null && tabsState.savedDocumentByTabId.has(tabsState.activeTabId);
  const projects = await ensureProjects(record.projectId);
  if (link && !calendarPageNeedsSave(doc, editor.dirty, savedToFile, projects)) return true;
  const project = await resolveProject(record.projectId);
  // Never the photo that happens to stand at this place: it would be saved over.
  const ref = project?.documents.find((d) => d.id === (link?.refId ?? record.pages.find((p) => p.pageIndex === id.pageIndex)?.refId));
  if (!project || !ref) {
    if (!options?.silent) actions.showToast('This page is no longer in its project, so it can’t be saved there.', 'error');
    return false;
  }
  if (!link) rememberProjectDocumentLink(doc.id, { ...projectDocumentLink(project.id, ref, doc.revision - 1, project.createdAt), projectName: project.name }, false);
  try { await saveProjectEdit(project.id, ref, doc, actions, 'editable'); return true; }
  catch (e) {
    if (!options?.silent) actions.showToast(e instanceof Error ? e.message : 'Could not save calendar page.', 'error');
    return false;
  }
}

interface SavedOtherTab { readonly document: Document; readonly revision: number }
type SaveOpenPagesResult =
  | { readonly ok: true; readonly savedTabs: ReadonlyMap<string, SavedOtherTab> }
  | { readonly ok: false; readonly failedOtherTabName?: string };

const otherTabSaveError = (failedOtherTabName: string | undefined, activeFallback: string, otherRest: string): string =>
  (failedOtherTabName === undefined ? activeFallback : `${failedOtherTabName || 'A page in another tab'} ${otherRest}`);

async function saveOpenPages(
  record: CalendarProjectRecord,
  actions: CanvasActions | null,
  onProgress?: (p: CalendarBuildProgress) => void,
  signal?: AbortSignal,
): Promise<SaveOpenPagesResult> {
  const savedTabs = new Map<string, SavedOtherTab>();
  if (!actions) return { ok: true, savedTabs };
  checkAbort(signal);
  if (!await saveActivePageIfDirty(record, actions)) return { ok: false };
  checkAbort(signal);
  const projects = await ensureProjects(record.projectId);
  checkAbort(signal);

  const { tabs, activeTabId: startTabId, savedDocumentByTabId } = useDocumentTabsStore.getState();
  const activeDoc = useEditorStore.getState().document;
  if (startTabId && isLinkedCalendarDoc(activeDoc, record)) {
    savedTabs.set(startTabId, { document: activeDoc, revision: activeDoc.revision });
  }
  const dirtyOthers: { readonly id: string; readonly name: string }[] = [];
  for (const tab of tabs) {
    if (tab.id === startTabId || (startTabId === null && tab.session?.document === activeDoc)) continue;
    const doc = tab.session?.document;
    if (!isLinkedCalendarDoc(doc, record)) continue;
    if (!calendarPageNeedsSave(doc, Boolean(tab.dirty || tab.session?.dirty), savedDocumentByTabId.has(tab.id), projects)) {
      savedTabs.set(tab.id, { document: doc, revision: doc.revision });
    } else {
      dirtyOthers.push({ id: tab.id, name: (tab.displayTitle ?? tab.title).trim() });
    }
  }
  if (dirtyOthers.length === 0) return { ok: true, savedTabs };

  let lastShownTabId: string | null = startTabId;
  try {
    for (let i = 0; i < dirtyOthers.length; i += 1) {
      const tab = dirtyOthers[i]!;
      checkAbort(signal);
      onProgress?.({ completed: i, total: dirtyOthers.length, label: `Saving ${tab.name || 'calendar page'}…` });
      if (!(await waitTabsSettled(TAB_SETTLE_WAIT_MS, signal))) {
        checkAbort(signal);
        return { ok: false, failedOtherTabName: tab.name };
      }
      checkAbort(signal);
      try { await actions.switchDocumentTab(tab.id); }
      catch { return { ok: false, failedOtherTabName: tab.name }; }
      if (useDocumentTabsStore.getState().activeTabId === tab.id) lastShownTabId = tab.id;
      checkAbort(signal);
      if (useDocumentTabsStore.getState().activeTabId !== tab.id) return { ok: false, failedOtherTabName: tab.name };
      if (!await saveActivePageIfDirty(record, actions, { silent: true, requireLinked: true })) {
        return { ok: false, failedOtherTabName: tab.name };
      }
      const savedDoc = useEditorStore.getState().document;
      if (savedDoc && isLinkedCalendarDoc(savedDoc, record)) {
        savedTabs.set(tab.id, { document: savedDoc, revision: savedDoc.revision });
      }
      onProgress?.({ completed: i + 1, total: dirtyOthers.length, label: `Saving ${tab.name || 'calendar page'}…` });
    }
    return { ok: true, savedTabs };
  } finally {
    // Return to where the person was, unless they moved to another tab themselves.
    if (
      startTabId && lastShownTabId !== null && lastShownTabId !== startTabId
      && useDocumentTabsStore.getState().activeTabId === lastShownTabId
      && useDocumentTabsStore.getState().tabs.some((t) => t.id === startTabId)
    ) {
      await tabsSettled(TAB_SETTLE_WAIT_MS);
      if (useDocumentTabsStore.getState().activeTabId === lastShownTabId) {
        try { await actions.switchDocumentTab(startTabId); } catch { /* Best-effort return; startTabId is in savedTabs. */ }
      }
    }
  }
}

function setTabDirtyFlag(tabId: string, dirty: boolean, sessionDirty: boolean): void {
  const tabsState = useDocumentTabsStore.getState();
  if (typeof tabsState.publish !== 'function') return;
  tabsState.publish(tabsState.tabs.map((t) => (t.id === tabId
    ? { ...t, dirty, session: t.session ? { ...t.session, dirty: sessionDirty } : null }
    : t)));
}

function isCloseableSavedTab(
  tab: ReturnType<typeof useDocumentTabsStore.getState>['tabs'][number] | undefined,
  activeTabId: string | null,
  record: CalendarProjectRecord,
  savedTabs: ReadonlyMap<string, SavedOtherTab>,
): boolean {
  if (!tab || tab.id === activeTabId) return false;
  const doc = tab.session?.document, saved = savedTabs.get(tab.id);
  return Boolean(doc && saved && saved.document === doc && saved.revision === doc.revision
    && isLinkedCalendarDoc(doc, record));
}

async function closeSavedOtherCalendarTabs(
  record: CalendarProjectRecord,
  savedTabs: ReadonlyMap<string, SavedOtherTab>,
  actions: CanvasActions,
): Promise<void> {
  if (savedTabs.size === 0) return;
  const initial = useDocumentTabsStore.getState();
  const candidateIds = initial.tabs
    .filter((tab) => isCloseableSavedTab(tab, initial.activeTabId, record, savedTabs))
    .map((tab) => tab.id);
  const deadline = Date.now() + CLOSE_RETRY_WINDOW_MS;
  for (const tabId of candidateIds) {
    for (;;) {
      const tabsState = useDocumentTabsStore.getState();
      const tab = tabsState.tabs.find((t) => t.id === tabId);
      if (!isCloseableSavedTab(tab, tabsState.activeTabId, record, savedTabs)) break;
      if (tabsState.busy || tabsState.transitioning) {
        if (Date.now() >= deadline) break;
        await waitCloseRetry(deadline);
        continue;
      }
      const doc = tab!.session!.document!;
      const priorLink = getProjectDocumentLink(doc.id);
      const wasDirty = tab!.dirty, wasSessionDirty = tab!.session?.dirty ?? false;
      // The page was saved above and its project head now holds the new design, so close without prompting.
      forgetProjectDocumentLink(doc.id);
      if (wasDirty || wasSessionDirty) setTabDirtyFlag(tabId, false, false);
      let refusedBusy = false;
      try {
        await actions.closeDocumentTab(tabId, (observation) => {
          if (observation.phase === 'settled' && observation.outcome.disposition === 'refused'
            && observation.outcome.code === 'busy') refusedBusy = true;
        });
      } catch { /* Refusal leaves the tab open below. */ }
      if (useDocumentTabsStore.getState().tabs.some((t) => t.id === tabId)) {
        if (priorLink) rememberProjectDocumentLink(doc.id, priorLink, false);
        if (wasDirty || wasSessionDirty) setTabDirtyFlag(tabId, wasDirty, wasSessionDirty);
        if (refusedBusy && Date.now() < deadline) {
          await waitCloseRetry(deadline);
          continue;
        }
      }
      break;
    }
  }
}

interface BuiltSavedPage { readonly pageIndex: number; readonly refId: string; readonly title: string; readonly width: number; readonly height: number; readonly layerCount: number; readonly thumbnail: string | null; readonly saved: SavedProjectDocumentSnapshot; readonly revision: number; readonly focus: Point }

async function buildAndSavePages(params: {
  readonly calendarId: string; readonly spec: CalendarSpec;
  readonly resolvePhoto: (pageIndex: number, frame: { w: number; h: number }) => Promise<CalendarPagePhotoSource | null>;
  readonly refIdFor: (pageIndex: number) => string;
  readonly onProgress?: (p: CalendarBuildProgress) => void; readonly signal?: AbortSignal;
}): Promise<{ readonly pages: BuiltSavedPage[]; readonly snaps: SavedProjectDocumentSnapshot[] }> {
  const { calendarId, spec, resolvePhoto, refIdFor, onProgress, signal } = params;
  const total = calendarPageCount(spec.design), snaps: SavedProjectDocumentSnapshot[] = [], pages: BuiltSavedPage[] = [];
  const gpu = createGpuCompositorSession();
  try {
    for (let i = 0; i < total; i += 1) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const preview = computeCalendarPageLayout(spec, i);
      onProgress?.({ completed: i, total, label: preview.title });
      const photo = await resolvePhoto(i, preview.photoFrame);
      const built = await buildCalendarPageDocument({ calendarId, spec, pageIndex: i, photo, signal, renderComposite: gpu.render });
      const saved = await saveProjectDocumentSnapshotDetailed({ document: built.document, fidelity: 'editable', composite: built.composite, readLayerPixels: (l) => built.layerPixels.get(l.id) ?? null, readMaskPixels: (l) => built.maskPixels.get(l.id) ?? null });
      snaps.push(saved);
      pages.push({ pageIndex: i, refId: refIdFor(i), title: built.layout.title, width: built.document.width, height: built.document.height, layerCount: built.document.layers.length, thumbnail: pixelsToLibraryThumbnail(built.composite), saved, revision: built.document.revision, focus: photo?.focus ?? { x: 0.5, y: 0.5 } });
      onProgress?.({ completed: i + 1, total, label: built.layout.title });
    }
    return { pages, snaps };
  } catch (e) {
    await Promise.allSettled(snaps.map((s) => discardFreshProjectDocumentSnapshotV1({ ...s, fidelity: s.fidelity ?? 'editable' })));
    throw e;
  } finally { gpu.dispose(); }
}

const slotCacheKey = (slot: CalendarPhotoSlotInput, floor: number) => `${slot.name}:${slot.file?.size ?? 0}:${slot.file?.lastModified ?? 0}:${slot.tabId ?? ''}:${floor}`;

async function decodeSlot(slot: CalendarPhotoSlotInput | null, frame: { w: number; h: number }, floor: number, actions: CanvasActions | null, cache: Map<string, PixelBuffer>, usesLeft: Map<string, number>, signal?: AbortSignal): Promise<CalendarPagePhotoSource | null> {
  if (!slot) return null;
  if (slot.pixels) return { name: slot.name, pixels: slot.pixels, focus: slot.focus };
  const key = slotCacheKey(slot, floor), left = (usesLeft.get(key) ?? 1) - 1;
  usesLeft.set(key, left);
  const hit = cache.get(key);
  if (hit) { if (left <= 0) cache.delete(key); return { name: slot.name, pixels: hit, focus: slot.focus }; }
  const blob: Blob | undefined = slot.file ?? (slot.tabId && actions?.photoLayouts ? (await actions.photoLayouts.readPhotos([slot.tabId])).files[0] : undefined);
  const pixels = blob ? await decodeFittedCalendarPhoto(blob, frame, signal, floor) : null;
  if (pixels && left > 0) cache.set(key, pixels);
  return pixels ? { name: slot.name, pixels, focus: slot.focus } : null;
}

function countSlotUses(slots: readonly (CalendarPhotoSlotInput | null)[] | undefined, total: number, floor: number): Map<string, number> {
  const counts = new Map<string, number>();
  for (let i = 0; i < total; i += 1) {
    const s = slots?.[i];
    if (s && !s.pixels && (s.file || s.tabId)) { const k = slotCacheKey(s, floor); counts.set(k, (counts.get(k) ?? 0) + 1); }
  }
  return counts;
}

export async function createCalendarProject(params: {
  readonly spec: CalendarSpec; readonly slots: readonly (CalendarPhotoSlotInput | null)[]; readonly openPageIndex: number;
  readonly actions: CanvasActions | null; readonly onProgress?: (p: CalendarBuildProgress) => void; readonly signal?: AbortSignal;
}): Promise<CalendarProjectRecord> {
  const { spec, slots, actions, onProgress, signal } = params;
  const calendarId = createId('cal').replace(/[^a-z0-9_-]/giu, ''), floor = decodeFloor(spec), now = Date.now(), cache = new Map<string, PixelBuffer>();
  const usesLeft = countSlotUses(slots, calendarPageCount(spec.design), floor);
  const { pages, snaps } = await buildAndSavePages({ calendarId, spec, resolvePhoto: (i, f) => decodeSlot(slots[i] ?? null, f, floor, actions, cache, usesLeft, signal), refIdFor: () => createId('library-doc-ref'), onProgress, signal });
  let committed = false;
  try {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const docRefs: LibraryDocumentRef[] = pages.map((p) => ({ id: p.refId, title: p.title, width: p.width, height: p.height, layerCount: p.layerCount, thumbnail: p.thumbnail, source: { kind: 'snapshot', tileDocumentId: p.saved.tileDocumentId, fidelity: 'editable' }, addedAt: now + p.pageIndex, revisionAtAdd: p.revision, storageBytes: p.saved.estimatedBytes }));
    const project = await useLibraryStore.getState().createProject(projectTitle(spec), docRefs);
    committed = true;
    const record: CalendarProjectRecord = { calendarId, projectId: project.id, spec, pages: pages.map(({ pageIndex, refId, title, focus }) => ({ pageIndex, refId, title, focus })), updatedAt: Date.now() };
    saveCalendarRecord(record);
    if (signal?.aborted) return record;
    const targetRef = project.documents[Math.max(0, Math.min(pages.length - 1, params.openPageIndex))] ?? project.documents[0];
    if (actions && targetRef) await openAndLink(project, targetRef, actions, false);
    return record;
  } finally {
    cache.clear();
    if (!committed) await Promise.allSettled(snaps.map((s) => discardFreshProjectDocumentSnapshotV1({ ...s, fidelity: s.fidelity ?? 'editable' })));
  }
}

export async function applyCalendarDesignToAllPages(params: {
  readonly record: CalendarProjectRecord; readonly nextSpec: CalendarSpec; readonly slotOverrides?: readonly (CalendarPhotoSlotInput | null)[];
  readonly actions: CanvasActions | null; readonly onProgress?: (p: CalendarBuildProgress) => void; readonly signal?: AbortSignal;
}): Promise<CalendarProjectRecord> {
  const { record, nextSpec, slotOverrides, actions, onProgress, signal } = params;
  const savedOpen = await saveOpenPages(record, actions, onProgress, signal);
  if (!savedOpen.ok) {
    throw new Error(otherTabSaveError(
      savedOpen.failedOtherTabName,
      'The current page could not be saved, so the design was not changed. Save the page, then try again.',
      'could not be saved, so the design was not changed. Open that page and try again.',
    ));
  }
  const project = await resolveProject(record.projectId);
  if (!project) throw new Error('The calendar project could not be found.');
  const floor = decodeFloor(nextSpec), now = Date.now(), cache = new Map<string, PixelBuffer>();
  const usesLeft = countSlotUses(slotOverrides, calendarPageCount(nextSpec.design), floor);
  const srcByIdx = new Map(record.pages.flatMap((p) => { const r = project.documents.find((d) => d.id === p.refId); return r?.source.kind === 'snapshot' ? [[p.pageIndex, { tileId: r.source.tileDocumentId, focus: p.focus }] as const] : []; }));
  const prevByIdx = new Map((record.previousDesign?.pageRefs ?? []).map((p) => [p.pageIndex, { tileId: p.tileDocumentId, focus: record.previousDesign!.pages.find((l) => l.pageIndex === p.pageIndex)?.focus ?? CENTER_FOCUS }] as const));

  const readPreserved = async (idx: number): Promise<CalendarPagePhotoSource | null> => {
    const meta = srcByIdx.get(idx) ?? prevByIdx.get(idx) ?? srcByIdx.get(0);
    if (!meta) return null;
    const header = await loadProjectDocumentSnapshotHeader(meta.tileId);
    const photo = header ? findCalendarPhotoLayer(header.document) : null;
    const resId = photo ? header!.layerSourceResourceIds.get(photo.id) : undefined;
    const pixels = resId ? await loadProjectDocumentSnapshotResource(meta.tileId, resId) : null;
    if (!header || !photo || !pixels) return null;
    const mRes = photo.hasMask ? header.layerMaskResourceIds.get(photo.id) : undefined;
    const maskPixels = mRes ? (await loadProjectDocumentSnapshotResource(meta.tileId, mRes)) ?? undefined : undefined;
    return {
      name: photo.name, pixels, focus: extractCalendarPhotoFocus(header.document, meta.focus),
      preservedStyle: { effects: photo.effects, opacity: photo.opacity, blendMode: photo.blendMode, ...(photo.styles?.length ? { styles: photo.styles } : {}), ...(photo.blendIf ? { blendIf: photo.blendIf } : {}), ...(photo.hasMask && maskPixels ? { hasMask: true, maskEnabled: photo.maskEnabled, maskLinked: photo.maskLinked, ...(photo.maskProperties ? { maskProperties: { ...photo.maskProperties } } : {}), maskPixels } : {}) },
    };
  };

  const { pages, snaps } = await buildAndSavePages({
    calendarId: record.calendarId, spec: nextSpec, onProgress, signal,
    refIdFor: (i) => record.pages.find((p) => p.pageIndex === i)?.refId ?? record.previousDesign?.pages.find((p) => p.pageIndex === i)?.refId ?? createId('library-doc-ref'),
    resolvePhoto: async (i, f) => {
      const ov = slotOverrides?.[i] ?? null;
      if (ov && (ov.file || ov.tabId || ov.pixels)) return decodeSlot(ov, f, floor, actions, cache, usesLeft, signal);
      const p = await readPreserved(ov?.existingPageIndex ?? i);
      return p ? { ...p, focus: ov?.focus ?? p.focus } : null;
    },
  });

  const editor = useEditorStore.getState();
  const activeDoc = editor.document, activeId = findCalendarPageIdentity(activeDoc);
  const activeTabsState = useDocumentTabsStore.getState();
  const activeTab = activeTabsState.tabs.find((t) => t.id === activeTabsState.activeTabId);
  const replaceActive = Boolean(actions && activeDoc && activeId?.calendarId === record.calendarId
    && !isDetachedCalendarCopy(activeDoc, activeTab, editor.savedProjectName));
  const priorLink = replaceActive && activeDoc ? getProjectDocumentLink(activeDoc.id) : undefined;
  if (replaceActive && activeDoc) forgetProjectDocumentLink(activeDoc.id);
  let committed = false, prevDesign: CalendarProjectRecord['previousDesign'];

  try {
    const result = await mutateProjectTileReferences(project.id, (fresh) => {
      const byId = new Map(fresh.documents.map((d) => [d.id, d]));
      const prevRefs = record.pages.map((l) => { const r = byId.get(l.refId); return r?.source.kind === 'snapshot' ? { pageIndex: l.pageIndex, refId: r.id, tileDocumentId: r.source.tileDocumentId, title: r.title, width: r.width, height: r.height, layerCount: r.layerCount, storageBytes: r.storageBytes, revisionAtAdd: r.revisionAtAdd } : null; }).filter((e): e is NonNullable<typeof e> => e !== null);
      prevDesign = prevRefs.length ? { spec: record.spec, pages: record.pages, pageRefs: prevRefs } : undefined;
      // Archive any dropped pages (13 -> 1 Poster) onto page 0's versions so one-click Undo restores all 13 pages intact.
      const extraArchived = pages.length === 1 ? record.pages.slice(1).map((l) => byId.get(l.refId)).map((r, i) => (r ? archiveVersion(r, now + i + 1) : null)).filter((v): v is LibraryDocumentVersion => Boolean(v)) : [];
      const nextDocs: LibraryDocumentRef[] = pages.map((e) => {
        const prior = byId.get(e.refId), headV = prior ? archiveVersion(prior, now) : null;
        const adds = [...(headV ? [headV] : []), ...(e.pageIndex === 0 ? extraArchived : [])];
        const versions = mergeVersions(prior?.versions, adds, new Set(adds.map((v) => v.tileDocumentId)));
        const { headPinned: _clearedHeadPinned, ...priorBase } = prior ?? {};
        return { ...priorBase, id: e.refId, title: e.title, width: e.width, height: e.height, layerCount: e.layerCount, thumbnail: e.thumbnail, source: { kind: 'snapshot' as const, tileDocumentId: e.saved.tileDocumentId, fidelity: 'editable' as const }, addedAt: prior?.addedAt ?? (now + e.pageIndex), revisionAtAdd: e.revision, storageBytes: e.saved.estimatedBytes, ...(versions.length ? { versions } : {}) };
      });
      return { ...fresh, name: nextCalendarProjectName(fresh.name, record.spec, nextSpec), updatedAt: Math.max(Date.now(), fresh.updatedAt + 1), documents: withOtherPhotos(nextDocs, fresh, record) };
    }, 'project-replace', now);
    if (result.status !== 'changed') throw new Error('Could not update the calendar project.');
    committed = true;
    refreshProjectPhotoCache(result.project);
    const updated: CalendarProjectRecord = { calendarId: record.calendarId, projectId: result.project.id, spec: nextSpec, pages: pages.map(({ pageIndex, refId, title, focus }) => ({ pageIndex, refId, title, focus })), ...(prevDesign ? { previousDesign: prevDesign } : {}), updatedAt: Date.now() };
    saveCalendarRecord(updated);
    // Close background calendar tabs while the starting tab is still active, avoiding GPU hydration and flash of old pages.
    if (actions) await closeSavedOtherCalendarTabs(record, savedOpen.savedTabs, actions);
    if (replaceActive && actions && activeId) {
      const target = result.project.documents[Math.min(activeId.pageIndex, pages.length - 1)] ?? result.project.documents[0];
      if (target) await openAndLink(result.project, target, actions, true);
    }
    return updated;
  } catch (e) {
    if (activeDoc && priorLink) rememberProjectDocumentLink(activeDoc.id, priorLink, false);
    throw e;
  } finally {
    if (!committed) await Promise.allSettled(snaps.map((s) => discardFreshProjectDocumentSnapshotV1({ ...s, fidelity: s.fidelity ?? 'editable' })));
  }
}

export async function undoCalendarDesignChange(record: CalendarProjectRecord, actions: CanvasActions | null): Promise<CalendarProjectRecord | null> {
  const prev = record.previousDesign;
  if (!prev?.pageRefs.length) return null;
  const project = await resolveProject(record.projectId);
  if (!project) throw new Error('The calendar project could not be found.');
  const thumbs = new Map(await Promise.all(prev.pageRefs.map(async (r) => {
    const comp = await loadProjectDocumentComposite(r.tileDocumentId);
    return [r.tileDocumentId, comp ? pixelsToLibraryThumbnail(comp) : null] as const;
  })));
  const editor = useEditorStore.getState();
  const activeDoc = editor.document, activeId = findCalendarPageIdentity(activeDoc);
  const activeTabsState = useDocumentTabsStore.getState();
  const activeTab = activeTabsState.tabs.find((t) => t.id === activeTabsState.activeTabId);
  const replaceActive = Boolean(actions && activeDoc && activeId?.calendarId === record.calendarId
    && !isDetachedCalendarCopy(activeDoc, activeTab, editor.savedProjectName));
  const priorLink = replaceActive && activeDoc ? getProjectDocumentLink(activeDoc.id) : undefined;
  if (replaceActive && activeDoc) forgetProjectDocumentLink(activeDoc.id);
  try {
    const result = await mutateProjectTileReferences(project.id, (fresh) => {
      const owned = new Set<string>();
      for (const d of fresh.documents) { if (d.source.kind === 'snapshot') owned.add(d.source.tileDocumentId); for (const v of d.versions ?? []) owned.add(v.tileDocumentId); }
      if (!prev.pageRefs.every((p) => owned.has(p.tileDocumentId))) return null;
      const byId = new Map(fresh.documents.map((d) => [d.id, d])), headTiles = new Set(prev.pageRefs.map((p) => p.tileDocumentId));
      const docs: LibraryDocumentRef[] = prev.pageRefs.map((p) => {
        const cur = byId.get(p.refId), versions = (cur?.versions ?? []).filter((v) => !headTiles.has(v.tileDocumentId));
        return { ...(cur ?? {}), id: p.refId, title: p.title, width: p.width, height: p.height, layerCount: p.layerCount, thumbnail: thumbs.get(p.tileDocumentId) ?? cur?.thumbnail ?? null, source: { kind: 'snapshot' as const, tileDocumentId: p.tileDocumentId, fidelity: 'editable' as const }, addedAt: cur?.addedAt ?? (Date.now() + p.pageIndex), revisionAtAdd: p.revisionAtAdd, storageBytes: p.storageBytes, ...(versions.length ? { versions } : {}) };
      });
      return { ...fresh, name: nextCalendarProjectName(fresh.name, record.spec, prev.spec), updatedAt: Math.max(Date.now(), fresh.updatedAt + 1), documents: withOtherPhotos(docs, fresh, record) };
    }, 'project-replace', Date.now());
    if (result.status !== 'changed') throw new Error('The previous calendar design could not be restored.');
    refreshProjectPhotoCache(result.project);
    const restored: CalendarProjectRecord = { calendarId: record.calendarId, projectId: result.project.id, spec: prev.spec, pages: prev.pages, updatedAt: Date.now() };
    saveCalendarRecord(restored);
    if (replaceActive && actions && activeId) {
      const target = result.project.documents[Math.min(activeId.pageIndex, restored.pages.length - 1)] ?? result.project.documents[0];
      if (target) await openAndLink(result.project, target, actions, true);
    }
    return restored;
  } catch (e) { if (activeDoc && priorLink) rememberProjectDocumentLink(activeDoc.id, priorLink, false); throw e; }
}

export async function openCalendarPage(record: CalendarProjectRecord, pageIndex: number, actions: CanvasActions | null): Promise<boolean> {
  if (!actions) return false;
  const editor = useEditorStore.getState();
  const tabsState = useDocumentTabsStore.getState();
  const activeTab = tabsState.tabs.find((t) => t.id === tabsState.activeTabId);
  const activeDetached = isDetachedCalendarCopy(editor.document, activeTab, editor.savedProjectName);
  const activeId = activeDetached ? null : findCalendarPageIdentity(editor.document);
  if (activeId?.calendarId === record.calendarId && activeId.pageIndex === pageIndex) return true;
  const tab = tabsState.tabs.find((t) => {
    const doc = t.session?.document;
    const id = findCalendarPageIdentity(doc);
    return id?.calendarId === record.calendarId && id.pageIndex === pageIndex && isLinkedCalendarDoc(doc, record);
  });
  if (tab) { await actions.switchDocumentTab(tab.id); return true; }
  if (!await saveActivePageIfDirty(record, actions)) return false;
  const project = await resolveProject(record.projectId);
  const ref = project?.documents.find((d) => d.id === record.pages.find((p) => p.pageIndex === pageIndex)?.refId);
  if (!ref) actions.showToast('This page is no longer in the calendar’s project.', 'error');
  return Boolean(project && ref && await openAndLink(project, ref, actions, activeId?.calendarId === record.calendarId));
}

async function planPages(record: CalendarProjectRecord, actions: CanvasActions | null, onProgress?: (p: CalendarBuildProgress) => void, signal?: AbortSignal) {
  const savedOpen = await saveOpenPages(record, actions, onProgress, signal);
  if (!savedOpen.ok) {
    throw new Error(otherTabSaveError(
      savedOpen.failedOtherTabName,
      'The current page could not be saved, so nothing was exported. Save the page, then export again.',
      'could not be saved, so nothing was exported. Open that page and try again.',
    ));
  }
  const project = await resolveProject(record.projectId);
  checkAbort(signal);
  if (!project) throw new Error('The calendar project could not be found.');
  if (!record.pages.length) throw new Error('Calendar has no pages to export.');
  return record.pages.map((link) => {
    const layout = computeCalendarPageLayout(record.spec, link.pageIndex), ref = project.documents.find((d) => d.id === link.refId);
    if (!ref || ref.source.kind !== 'snapshot') throw new Error(`Page "${link.title}" is missing.`);
    return { pageIndex: link.pageIndex, title: link.title, dpi: layout.dpi, tileDocumentId: ref.source.tileDocumentId, ...(layout.foldLineY !== undefined ? { foldLineY: layout.foldLineY } : {}) };
  });
}

async function loadPage(plan: { readonly title: string; readonly dpi: number; readonly tileDocumentId: string }) {
  const [header, pixels] = await Promise.all([loadProjectDocumentSnapshotHeader(plan.tileDocumentId), loadProjectDocumentComposite(plan.tileDocumentId)]);
  if (!pixels) throw new Error(`Page "${plan.title}" could not be loaded.`);
  return { dpi: header?.document.dpi || plan.dpi, pixels };
}

export async function exportCalendarPdf(params: { readonly record: CalendarProjectRecord; readonly options: { readonly bleedMm: number; readonly cropMarks: boolean }; readonly actions: CanvasActions | null; readonly onProgress?: (p: CalendarBuildProgress) => void; readonly signal?: AbortSignal }) {
  const { record, options, actions, onProgress, signal } = params, plans = await planPages(record, actions, onProgress, signal);
  const first = computeCalendarPageLayout(record.spec, plans[0]?.pageIndex ?? 0), fileName = `${formatCalendarYearSpan(record.spec.year, record.spec.startMonth)}-calendar-print.pdf`;
  const blob = await buildCalendarPrintPdf({ pages: plans, load: (i) => loadPage(plans[i]!), ownedPixels: true, options: { ...options, targetWidth: first.width, targetHeight: first.height, paperColor: record.spec.colors.paper }, onProgress, signal });
  checkAbort(signal); downloadBlob(blob, fileName); return { fileName, pageCount: plans.length };
}

export async function exportCalendarPictures(params: { readonly record: CalendarProjectRecord; readonly options: { readonly format: 'png' | 'jpeg'; readonly destination: 'zip' | 'folder' }; readonly actions: CanvasActions | null; readonly onProgress?: (p: CalendarBuildProgress) => void; readonly signal?: AbortSignal }) {
  const { record, options, actions, onProgress, signal } = params, ext = options.format === 'jpeg' ? 'jpg' : 'png', span = formatCalendarYearSpan(record.spec.year, record.spec.startMonth);
  const dir = options.destination === 'folder' && supportsDirectoryPicker() ? await pickDirectory() : null;
  if (options.destination === 'folder' && supportsDirectoryPicker() && !dir) throw new DOMException('Cancelled', 'AbortError');
  const plans = await planPages(record, actions, onProgress, signal), current = () => !signal?.aborted, folderNames = new Set<string>();
  const plannedNames = dir ? new Set(plans.map((p) => folderNameKey(pictureFileName(p, ext)))) : null, parts: BlobPart[] = [], append = async (part: BlobPart) => { parts.push(part); };
  const zip = dir || plans.length === 1 ? null : createStoredZip({ write: append, writeBlob: append, rewind: async () => undefined }, { writeFailed: 'Could not write calendar pictures archive.', fileNameTooLong: 'A calendar page file name is too long for a ZIP archive.' });
  for (let i = 0; i < plans.length; i += 1) {
    checkAbort(signal);
    const plan = plans[i]!; onProgress?.({ completed: i, total: plans.length, label: `Saving ${plan.title}` });
    const blob = await loadPage(plan).then((p) => { if (signal?.aborted) { releaseOwnedPixels(p.pixels); checkAbort(signal); } return encodePixelsToBlob(p.pixels, { format: options.format, quality: 0.92, resolution: p.dpi }, isWholeArrayBuffer(p.pixels), signal).catch((e) => { checkAbort(signal); throw e; }); });
    checkAbort(signal);
    const name = pictureFileName(plan, ext);
    if (dir && plannedNames) {
      if ((await withFolderExportLock(() => writeFolderFile(dir, new File([blob], name, { type: blob.type }), name, { policy: 'keep-both', current, names: folderNames, plannedNames }))).status === 'stopped') throw new DOMException('Cancelled', 'AbortError');
    } else if (plans.length === 1) { const single = `${span}-calendar.${ext}`; downloadBlob(blob, single); return { count: 1, fileName: single }; }
    else if (!await zip!.add(name, blob, current)) throw new DOMException('Cancelled', 'AbortError');
  }
  if (dir) return { count: plans.length, fileName: dir.name };
  checkAbort(signal); await zip!.finish(); checkAbort(signal);
  const zipName = `${span}-calendar-pictures.zip`; downloadBlob(new Blob(parts, { type: 'application/zip' }), zipName); return { count: plans.length, fileName: zipName };
}

export async function loadCalendarProjectPreviewSlots(record: CalendarProjectRecord, options?: { readonly priorityPageIndex?: number; readonly signal?: AbortSignal; readonly onThumbnail?: (pageIndex: number, url: string) => void }) {
  const project = await resolveProject(record.projectId);
  if (!project || options?.signal?.aborted) return [];
  const entries = record.pages.map((l) => ({ pageIndex: l.pageIndex, title: l.title, focus: l.focus, tileId: project.documents.find((d) => d.id === l.refId)?.source }));
  const headers = await loadProjectDocumentSnapshotHeaders(entries.map((e) => (e.tileId?.kind === 'snapshot' ? e.tileId.tileDocumentId : '')).filter(Boolean));
  if (options?.signal?.aborted) return [];
  const editor = useEditorStore.getState();
  const activeDoc = editor.document, activeId = findCalendarPageIdentity(activeDoc);
  const { tabs, activeTabId } = useDocumentTabsStore.getState();
  const activeTab = tabs.find((t) => t.id === activeTabId);
  const liveByPage = new Map<number, Document>();
  for (const tab of tabs) {
    if (tab.id === activeTabId) continue;
    const doc = tab.session?.document;
    const id = findCalendarPageIdentity(doc);
    if (doc && id && isLinkedCalendarDoc(doc, record)) liveByPage.set(id.pageIndex, doc);
  }
  if (activeDoc && activeId?.calendarId === record.calendarId && !isDetachedCalendarCopy(activeDoc, activeTab, editor.savedProjectName)) {
    const activeLink = getProjectDocumentLink(activeDoc.id);
    if (!activeLink || activeLink.projectId === record.projectId) liveByPage.set(activeId.pageIndex, activeDoc);
  }
  const jobs: { pageIndex: number; tileId: string; resId: string }[] = [];
  const slots = entries.map((e) => {
    const tid = e.tileId?.kind === 'snapshot' ? e.tileId.tileDocumentId : null, h = tid ? headers.get(tid) : null, photo = h ? findCalendarPhotoLayer(h.document) : null;
    const liveDoc = liveByPage.get(e.pageIndex);
    const focus = liveDoc ? extractCalendarPhotoFocus(liveDoc, e.focus) : h ? extractCalendarPhotoFocus(h.document, e.focus) : e.focus;
    const resId = photo && tid ? h!.layerSourceResourceIds.get(photo.id) : undefined;
    if (tid && resId) jobs.push({ pageIndex: e.pageIndex, tileId: tid, resId });
    return { pageIndex: e.pageIndex, name: photo?.name ?? e.title, url: null as string | null, focus };
  });
  if (options?.onThumbnail && jobs.length) {
    const p = options.priorityPageIndex, ordered = p !== undefined ? [...jobs.filter((j) => j.pageIndex === p), ...jobs.filter((j) => j.pageIndex !== p)] : jobs;
    void (async () => {
      for (const j of ordered) {
        if (options.signal?.aborted) break;
        const px = await loadProjectDocumentSnapshotResource(j.tileId, j.resId).catch(() => null);
        const url = px && !options.signal?.aborted ? pixelsToLibraryThumbnail(px) : null;
        if (url) options.onThumbnail!(j.pageIndex, url);
      }
    })();
  }
  return slots;
}
