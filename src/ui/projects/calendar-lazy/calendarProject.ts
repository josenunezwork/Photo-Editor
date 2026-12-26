/**
 * Calendar project persistence, cross-page design updates (with real WebGL2
 * compositing for adjusted/blended/masked photos, preserved Library versions,
 * parked month retention across Year Poster toggles, and one-click Undo),
 * safe page switching, print-shop PDF export, and pictures export.
 */

import { zipSync } from 'fflate';

import { downloadBlob, encodePixelsToBlob, type PixelBuffer } from '@/lib/export/exportFormats';
import {
  buildCalendarPageDocument,
  CALENDAR_PHOTO_MIN_LONG_EDGE,
  decodeFittedCalendarPhoto,
  detectCalendarPageCustomEdits,
  extractCalendarPhotoFocus,
  findCalendarPhotoLayer,
  type CalendarCompositeRenderer,
  type CalendarPagePhotoSource,
} from '@/lib/document/calendar/calendarDocument';
import { computeCalendarPageLayout } from '@/lib/document/calendar/calendarLayout';
import { formatCalendarYearSpan } from '@/lib/document/calendar/calendarLocale';
import { calendarPagePixels } from '@/lib/document/calendar/calendarPaper';
import {
  buildCalendarPrintPdfBytes,
  type CalendarPdfExportOptions,
} from '@/lib/document/calendar/calendarPdf';
import {
  calendarPageCount,
  type CalendarPageLink,
  type CalendarParkedPage,
  type CalendarPreviousDesignSnapshot,
  type CalendarProjectRecord,
  type CalendarSpec,
} from '@/lib/document/calendar/calendarTypes';
import {
  loadProjectStrict,
  MAX_DOCUMENT_VERSIONS,
  mutateProjectTileReferences,
} from '@/lib/library/libraryDb';
import {
  discardFreshProjectDocumentSnapshotV1,
  loadProjectDocumentComposite,
  loadProjectDocumentSnapshotHeader,
  loadProjectDocumentSnapshotHeaders,
  loadProjectDocumentSnapshotResource,
  saveProjectDocumentSnapshotDetailed,
  type SavedProjectDocumentSnapshot,
} from '@/lib/library/projectDocuments';
import { pixelsToLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryProject } from '@/lib/library/types';
import { pickDirectory, supportsDirectoryPicker } from '@/lib/platform/fsAccess';
import { bumpCalendarUiRevision, findCalendarPageIdentity } from '@/lib/shell/calendarState';
import { createId } from '@/model/Layer';
import type { Point } from '@/model/types';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  forgetProjectDocumentLink,
  getProjectDocumentLink,
  projectDocumentLink,
  rememberProjectDocumentLink,
} from '@/ui/projects/projectDocumentLinkage';
import { refreshProjectPhotoCache, saveProjectEdit } from '@/ui/projects/saveProjectEdit';

export type { CalendarPdfExportOptions } from '@/lib/document/calendar/calendarPdf';

/** `gimpshop:` prefix so Erase Local Data clears it alongside other device-local records. */
export const CALENDAR_PROJECTS_STORAGE_KEY = 'gimpshop:calendars:v1';

export interface CalendarBuildProgress {
  readonly completed: number;
  readonly total: number;
  readonly label: string;
}

export interface CalendarPhotoSlotInput {
  readonly name: string;
  readonly file?: File;
  readonly tabId?: string;
  readonly pixels?: PixelBuffer;
  /** Original page index when reordering existing pages during a design change. */
  readonly existingPageIndex?: number;
  readonly focus: Point;
}

function readCalendarStore(): CalendarProjectRecord[] {
  try {
    const raw = localStorage.getItem(CALENDAR_PROJECTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is CalendarProjectRecord =>
      typeof item === 'object' && item !== null
      && typeof (item as CalendarProjectRecord).calendarId === 'string'
      && typeof (item as CalendarProjectRecord).projectId === 'string'
      && typeof (item as CalendarProjectRecord).spec === 'object'
      && Array.isArray((item as CalendarProjectRecord).pages));
  } catch {
    return [];
  }
}

function writeCalendarStore(records: readonly CalendarProjectRecord[]): void {
  try {
    localStorage.setItem(CALENDAR_PROJECTS_STORAGE_KEY, JSON.stringify(records.slice(0, 48)));
  } catch {
    // Ignore storage quota / private-mode write refusal; the Library project itself still persists.
  }
}

export function loadCalendarRecord(calendarId: string): CalendarProjectRecord | null {
  return readCalendarStore().find((record) => record.calendarId === calendarId) ?? null;
}

export function saveCalendarRecord(record: CalendarProjectRecord): void {
  const existing = readCalendarStore().filter((item) => item.calendarId !== record.calendarId);
  writeCalendarStore([record, ...existing]);
  bumpCalendarUiRevision();
}

export function calendarProjectName(spec: CalendarSpec): string {
  const span = formatCalendarYearSpan(spec.year, spec.startMonth);
  return spec.design === 'poster' ? `${span} Year Poster` : `${span} Calendar`;
}

/**
 * Lazy offscreen WebGL2 Compositor session used only when a calendar page carries
 * photo adjustments, blend modes, layer styles, or masks that the plain CPU
 * compositor does not evaluate. Disposed in `finally` at the end of the batch.
 */
function createCalendarGpuCompositeSession(): {
  readonly render: CalendarCompositeRenderer;
  readonly dispose: () => void;
} {
  let compositor: import('@/engine/Compositor').Compositor | null = null;
  let unavailable = false;

  return {
    render: async ({ document: doc, layerPixels, maskPixels, signal }) => {
      if (unavailable || typeof document === 'undefined' || signal?.aborted) return null;
      if (!compositor) {
        try {
          const { Compositor } = await import('@/engine/Compositor');
          if (signal?.aborted) return null;
          compositor = new Compositor(document.createElement('canvas'));
        } catch {
          unavailable = true;
          return null;
        }
      }
      if (compositor.isContextLost()) {
        unavailable = true;
        return null;
      }

      const uploadedIds: string[] = [];
      try {
        for (const layer of doc.layers) {
          if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          if (layer.type !== 'raster') continue;
          const pixels = layerPixels.get(layer.id);
          if (!pixels) continue;
          const ok = await compositor.installLayerPixelsCheckedAsync(
            layer,
            pixels.width,
            pixels.height,
            pixels.data,
            { signal },
          );
          if (!ok) return null;
          uploadedIds.push(layer.id);

          if (layer.hasMask) {
            const maskBuf = maskPixels.get(layer.id);
            if (maskBuf) {
              // Snapshot mask resources store coverage in the red channel (see `snapshotRgbaToMask`).
              const alpha8 = new Uint8Array(maskBuf.width * maskBuf.height);
              for (let i = 0; i < alpha8.length; i += 1) {
                alpha8[i] = maskBuf.data[i * 4] ?? 255;
              }
              const maskOk = await compositor.installLayerMaskCheckedAsync(
                layer,
                maskBuf.width,
                maskBuf.height,
                alpha8,
                { signal },
              );
              if (!maskOk) return null;
            }
          }
        }

        const rendered = await compositor.readCompositePixelsSrgbAsync(doc, signal);
        if (!rendered) return null;
        return {
          width: rendered.width,
          height: rendered.height,
          data: new Uint8Array(rendered.data.buffer, rendered.data.byteOffset, rendered.data.byteLength),
        };
      } finally {
        for (const layerId of uploadedIds) {
          try { compositor.disposeLayerResource(layerId); } catch { /* Best-effort GPU cleanup. */ }
        }
      }
    },
    dispose: () => {
      try { compositor?.dispose(); } catch { /* Already disposed. */ }
      compositor = null;
    },
  };
}

/** Ensures the Library project is loaded from IndexedDB and present in `useLibraryStore`. */
async function resolveHydratedCalendarProject(projectId: string): Promise<LibraryProject | null> {
  if (!useLibraryStore.getState().hydrated) {
    await useLibraryStore.getState().hydrateLibrary().catch(() => undefined);
  }
  const fresh = await loadProjectStrict(projectId);
  if (fresh) {
    const cached = useLibraryStore.getState().projects.some((item) => item.id === fresh.id);
    if (cached) {
      refreshProjectPhotoCache(fresh);
    } else {
      useLibraryStore.setState((state) => ({
        projects: [fresh, ...state.projects.filter((item) => item.id !== fresh.id)],
      }));
    }
    return fresh;
  }
  return useLibraryStore.getState().projects.find((item) => item.id === projectId) ?? null;
}

function calendarDecodeFloor(spec: CalendarSpec): number {
  const px = calendarPagePixels(spec.paper, spec.orientation);
  return Math.max(CALENDAR_PHOTO_MIN_LONG_EDGE, Math.round(Math.max(px.width, px.height) * 0.92));
}

async function resolveSlotPhotoPixels(
  slot: CalendarPhotoSlotInput | null,
  frame: { readonly w: number; readonly h: number },
  minLongEdge: number,
  actions: CanvasActions | null,
  signal?: AbortSignal,
): Promise<CalendarPagePhotoSource | null> {
  if (!slot) return null;
  if (slot.pixels) {
    return { name: slot.name, pixels: slot.pixels, focus: slot.focus };
  }
  let file: Blob | undefined = slot.file;
  if (!file && slot.tabId && actions?.photoLayouts) {
    const read = await actions.photoLayouts.readPhotos([slot.tabId]);
    file = read.files[0];
  }
  if (!file) return null;
  const pixels = await decodeFittedCalendarPhoto(file, frame, signal, minLongEdge);
  if (!pixels) return null;
  return { name: slot.name, pixels, focus: slot.focus };
}

/**
 * Replaces the currently active calendar tab with `targetRef` by closing the old
 * tab *before* opening the updated snapshot so `assignDocumentTabLabels` never
 * appends a stale `(2)` suffix. Detaches the superseded tab's project link and
 * dirty flag first (its edits were already committed to the project) so closing
 * never triggers a false conflict banner or close-confirmation modal.
 */
async function replaceActiveCalendarTab(
  project: LibraryProject,
  targetRef: LibraryDocumentRef,
  actions: CanvasActions,
): Promise<boolean> {
  if (targetRef.source.kind !== 'snapshot') return false;
  const oldDoc = useEditorStore.getState().document;
  if (oldDoc) {
    forgetProjectDocumentLink(oldDoc.id);
    if (useEditorStore.getState().dirty) {
      useEditorStore.getState().markDocumentSaved(null);
    }
  }
  const oldTabId = useDocumentTabsStore.getState().activeTabId;
  if (oldTabId) {
    await actions.closeDocumentTab(oldTabId);
  }
  useEditorStore.getState().setHubOpen(false);
  const opened = await actions.openLibrarySnapshotInTab(targetRef.source.tileDocumentId, targetRef.title);
  if (!opened.opened) return false;
  const freshDoc = useEditorStore.getState().document;
  if (freshDoc) {
    rememberProjectDocumentLink(
      freshDoc.id,
      { ...projectDocumentLink(project.id, targetRef, freshDoc.revision, project.createdAt), projectName: project.name },
    );
  }
  return true;
}

/**
 * Appends `additions` to `existing` Library document versions while honoring
 * `MAX_DOCUMENT_VERSIONS` (evicting only the oldest unpinned, non-protected versions).
 */
function mergeRetainedVersions(
  existing: readonly LibraryDocumentVersion[] | undefined,
  additions: readonly LibraryDocumentVersion[],
  protectedTileIds: ReadonlySet<string>,
): LibraryDocumentVersion[] {
  const byTile = new Map<string, LibraryDocumentVersion>();
  for (const version of [...(existing ?? []), ...additions]) {
    if (!byTile.has(version.tileDocumentId)) {
      byTile.set(version.tileDocumentId, version);
    }
  }
  const combined = [...byTile.values()].sort(
    (a, b) => (a.savedAt - b.savedAt) || a.id.localeCompare(b.id),
  );
  const unpinned = combined.filter((v) => !v.pinned);
  const overflow = unpinned.length - MAX_DOCUMENT_VERSIONS;
  if (overflow <= 0) return combined;

  const dropIds = new Set<string>();
  for (const candidate of unpinned) {
    if (dropIds.size >= overflow) break;
    if (!protectedTileIds.has(candidate.tileDocumentId)) {
      dropIds.add(candidate.id);
    }
  }
  // If protected entries alone exceed the cap (impossible for 13 pages since cap is 20), drop oldest remaining.
  for (const candidate of unpinned) {
    if (dropIds.size >= overflow) break;
    dropIds.add(candidate.id);
  }
  return combined.filter((v) => v.pinned || !dropIds.has(v.id));
}

function archiveRefAsVersion(ref: LibraryDocumentRef, savedAt: number, versionId = createId('library-doc-version')): LibraryDocumentVersion | null {
  if (ref.source.kind !== 'snapshot') return null;
  return {
    id: versionId,
    tileDocumentId: ref.source.tileDocumentId,
    savedAt,
    estimatedBytes: ref.storageBytes ?? 0,
    revisionAtSave: ref.revisionAtAdd ?? 0,
    fidelity: ref.source.fidelity,
    title: ref.title,
    width: ref.width,
    height: ref.height,
    layerCount: ref.layerCount,
    ...(ref.sourceByteHash !== undefined ? { sourceByteHash: ref.sourceByteHash } : {}),
  };
}

/**
 * Creates a new 13-page (or 1-page Poster) Calendar Project in the local Library
 * with every page built from native live layers, then opens `openPageIndex` in the editor.
 */
export async function createCalendarProject(params: {
  readonly spec: CalendarSpec;
  readonly slots: readonly (CalendarPhotoSlotInput | null)[];
  readonly openPageIndex: number;
  readonly actions: CanvasActions | null;
  readonly onProgress?: (progress: CalendarBuildProgress) => void;
  readonly signal?: AbortSignal;
}): Promise<CalendarProjectRecord> {
  const { spec, slots, actions, onProgress, signal } = params;
  const calendarId = createId('cal').replace(/[^a-z0-9_-]/giu, '');
  const totalPages = calendarPageCount(spec.design);
  const minLongEdge = calendarDecodeFloor(spec);
  const now = Date.now();

  const savedSnapshots: SavedProjectDocumentSnapshot[] = [];
  const docRefs: LibraryDocumentRef[] = [];
  const pageLinks: CalendarPageLink[] = [];
  let committedProject = false;

  // Deduplicate decoding when the Cover reuses Month 1's photo (12-photo calendar).
  const decodedCache = new Map<string, PixelBuffer>();

  try {
    for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const previewLayout = computeCalendarPageLayout(spec, pageIndex);
      onProgress?.({ completed: pageIndex, total: totalPages, label: previewLayout.title });

      const slot = slots[pageIndex] ?? null;
      let photoSource: CalendarPagePhotoSource | null = null;
      if (slot) {
        const cacheKey = `${slot.name}:${(slot.file?.size ?? 0).toString()}:${slot.tabId ?? ''}:${minLongEdge.toString()}`;
        const cached = decodedCache.get(cacheKey);
        if (cached) {
          photoSource = { name: slot.name, pixels: cached, focus: slot.focus };
        } else {
          photoSource = await resolveSlotPhotoPixels(slot, previewLayout.photoFrame, minLongEdge, actions, signal);
          if (photoSource) decodedCache.set(cacheKey, photoSource.pixels);
        }
      }

      const built = await buildCalendarPageDocument({
        calendarId,
        spec,
        pageIndex,
        photo: photoSource,
        signal,
        onLayerProgress: totalPages === 1
          ? (done, total) => onProgress?.({ completed: done, total, label: previewLayout.title })
          : undefined,
      });

      const saved = await saveProjectDocumentSnapshotDetailed({
        document: built.document,
        fidelity: 'editable',
        composite: built.composite,
        readLayerPixels: (layer) => built.layerPixels.get(layer.id) ?? null,
        readMaskPixels: (layer) => built.maskPixels.get(layer.id) ?? null,
      });
      savedSnapshots.push(saved);

      const refId = createId('library-doc-ref');
      const thumbnail = pixelsToLibraryThumbnail(built.composite);

      docRefs.push({
        id: refId,
        title: built.layout.title,
        width: built.document.width,
        height: built.document.height,
        layerCount: built.document.layers.length,
        thumbnail,
        source: {
          kind: 'snapshot',
          tileDocumentId: saved.tileDocumentId,
          fidelity: 'editable',
        },
        addedAt: now + pageIndex,
        revisionAtAdd: built.document.revision,
        storageBytes: saved.estimatedBytes,
      });

      pageLinks.push({
        pageIndex,
        refId,
        title: built.layout.title,
        focus: slot?.focus ?? { x: 0.5, y: 0.5 },
      });

      onProgress?.({ completed: pageIndex + 1, total: totalPages, label: built.layout.title });
    }

    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

    const project = await useLibraryStore.getState().createProject(calendarProjectName(spec), docRefs);
    committedProject = true;

    const record: CalendarProjectRecord = {
      calendarId,
      projectId: project.id,
      spec,
      pages: pageLinks,
      updatedAt: Date.now(),
    };
    saveCalendarRecord(record);

    // Open the chosen page (Cover or previewed month) in the editor and link it to the project.
    const targetIdx = Math.max(0, Math.min(totalPages - 1, params.openPageIndex));
    const targetRef = project.documents[targetIdx] ?? project.documents[0];
    if (actions && targetRef && targetRef.source.kind === 'snapshot') {
      useEditorStore.getState().setHubOpen(false);
      const result = await actions.openLibrarySnapshotInTab(targetRef.source.tileDocumentId, targetRef.title);
      if (result.opened) {
        const openedDoc = useEditorStore.getState().document;
        if (openedDoc) {
          rememberProjectDocumentLink(
            openedDoc.id,
            { ...projectDocumentLink(project.id, targetRef, openedDoc.revision, project.createdAt), projectName: project.name },
          );
        }
      }
    }

    return record;
  } finally {
    if (!committedProject) {
      await Promise.allSettled(
        savedSnapshots.map((snapshot) =>
          discardFreshProjectDocumentSnapshotV1({ ...snapshot, fidelity: snapshot.fidelity ?? 'editable' }),
        ),
      );
    }
  }
}

/**
 * Re-applies an updated calendar design across EVERY page of the calendar project:
 * - Preserves each page's photo pixels, live in-canvas crop focus, adjustments, blend modes, styles, and masks
 * - Renders adjusted/blended/masked pages through the real WebGL2 Compositor so thumbnails & exports match
 * - Streams existing snapshots one page at a time to avoid holding 13 full-res documents in RAM simultaneously
 * - Archives prior heads into `LibraryDocumentRef.versions`, retains parked pages 1..12 across Year Poster toggles,
 *   and saves a one-click reversible `previousDesign` snapshot for Undo
 * - Replaces the active tab cleanly without leaving a `(2)` title suffix
 */
export async function applyCalendarDesignToAllPages(params: {
  readonly record: CalendarProjectRecord;
  readonly nextSpec: CalendarSpec;
  readonly slotOverrides?: readonly (CalendarPhotoSlotInput | null)[];
  readonly actions: CanvasActions | null;
  readonly onProgress?: (progress: CalendarBuildProgress) => void;
  readonly signal?: AbortSignal;
}): Promise<CalendarProjectRecord> {
  const { record, nextSpec, slotOverrides, actions, onProgress, signal } = params;

  // Save any unsaved edits on the currently open calendar page first; abort if saving fails.
  const savedActive = await saveActiveCalendarPageIfDirty(record, actions);
  if (!savedActive) {
    throw new Error('Could not save the current page before updating the calendar design.');
  }

  const project = await resolveHydratedCalendarProject(record.projectId);
  if (!project) throw new Error('The calendar project could not be found.');

  const totalPages = calendarPageCount(nextSpec.design);
  const minLongEdge = calendarDecodeFloor(nextSpec);

  // Build lightweight index of available source tile ids (active pages + parked month pages from Year Poster).
  const sourceTileByPageIndex = new Map<number, { readonly tileDocumentId: string; readonly fallbackFocus: Point; readonly refId: string }>();
  for (const parked of record.parkedPages ?? []) {
    sourceTileByPageIndex.set(parked.pageIndex, {
      tileDocumentId: parked.tileDocumentId,
      fallbackFocus: parked.focus,
      refId: parked.refId,
    });
  }
  for (const page of record.pages) {
    const ref = project.documents.find((doc) => doc.id === page.refId);
    if (ref?.source.kind === 'snapshot') {
      sourceTileByPageIndex.set(page.pageIndex, {
        tileDocumentId: ref.source.tileDocumentId,
        fallbackFocus: page.focus,
        refId: page.refId,
      });
    }
  }

  // Count how many output pages read each source page so we evict each loaded snapshot as soon as its last consumer finishes.
  const plannedSourceIndex = new Map<number, number>();
  const sourceConsumerCount = new Map<number, number>();
  for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
    const override = slotOverrides?.[pageIndex] ?? null;
    if (override && (override.file || override.tabId || override.pixels)) continue;
    const candidate = override?.existingPageIndex ?? pageIndex;
    const resolved = sourceTileByPageIndex.has(candidate)
      ? candidate
      : sourceTileByPageIndex.has(pageIndex)
        ? pageIndex
        : sourceTileByPageIndex.has(0)
          ? 0
          : -1;
    if (resolved >= 0) {
      plannedSourceIndex.set(pageIndex, resolved);
      sourceConsumerCount.set(resolved, (sourceConsumerCount.get(resolved) ?? 0) + 1);
    }
  }

  const loadedPhotoCache = new Map<number, CalendarPagePhotoSource | null>();
  const readPreservedPhoto = async (sourceIdx: number): Promise<CalendarPagePhotoSource | null> => {
    if (loadedPhotoCache.has(sourceIdx)) {
      return loadedPhotoCache.get(sourceIdx) ?? null;
    }
    const meta = sourceTileByPageIndex.get(sourceIdx);
    if (!meta) return null;
    // Read only the metadata header + the single photo (and optional mask) resource, skipping ~40 text/vector layers per page.
    const header = await loadProjectDocumentSnapshotHeader(meta.tileDocumentId);
    let extracted: CalendarPagePhotoSource | null = null;
    if (header) {
      const photoLayer = findCalendarPhotoLayer(header.document);
      if (photoLayer) {
        const srcResId = header.layerSourceResourceIds.get(photoLayer.id);
        const pixels = srcResId ? await loadProjectDocumentSnapshotResource(meta.tileDocumentId, srcResId) : null;
        if (pixels) {
          const liveFocus = extractCalendarPhotoFocus(header.document, meta.fallbackFocus);
          const maskResId = photoLayer.hasMask ? header.layerMaskResourceIds.get(photoLayer.id) : undefined;
          const maskPixels = maskResId
            ? (await loadProjectDocumentSnapshotResource(meta.tileDocumentId, maskResId)) ?? undefined
            : undefined;
          extracted = {
            name: photoLayer.name,
            pixels,
            focus: liveFocus,
            preservedStyle: {
              effects: photoLayer.effects,
              opacity: photoLayer.opacity,
              blendMode: photoLayer.blendMode,
              ...(photoLayer.styles && photoLayer.styles.length > 0 ? { styles: photoLayer.styles } : {}),
              ...(photoLayer.blendIf ? { blendIf: photoLayer.blendIf } : {}),
              ...(photoLayer.hasMask && maskPixels
                ? {
                    hasMask: true,
                    maskEnabled: photoLayer.maskEnabled,
                    maskLinked: photoLayer.maskLinked,
                    ...(photoLayer.maskProperties ? { maskProperties: { ...photoLayer.maskProperties } } : {}),
                    maskPixels,
                  }
                : {}),
            },
          };
        }
      }
    }
    loadedPhotoCache.set(sourceIdx, extracted);
    return extracted;
  };

  const gpuComposite = createCalendarGpuCompositeSession();
  const savedSnapshots: SavedProjectDocumentSnapshot[] = [];
  const builtPageRefs: {
    readonly pageIndex: number;
    readonly refId: string;
    readonly title: string;
    readonly width: number;
    readonly height: number;
    readonly layerCount: number;
    readonly thumbnail: string | null;
    readonly saved: SavedProjectDocumentSnapshot;
    readonly revision: number;
    readonly focus: Point;
  }[] = [];
  const now = Date.now();
  let committed = false;

  try {
    for (let pageIndex = 0; pageIndex < totalPages; pageIndex += 1) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const previewLayout = computeCalendarPageLayout(nextSpec, pageIndex);
      onProgress?.({ completed: pageIndex, total: totalPages, label: previewLayout.title });

      const override = slotOverrides?.[pageIndex] ?? null;
      let photoSource: CalendarPagePhotoSource | null = null;
      if (override && (override.file || override.tabId || override.pixels)) {
        photoSource = await resolveSlotPhotoPixels(override, previewLayout.photoFrame, minLongEdge, actions, signal);
      } else {
        const srcIdx = plannedSourceIndex.get(pageIndex);
        if (srcIdx !== undefined) {
          const preserved = await readPreservedPhoto(srcIdx);
          if (preserved) {
            photoSource = {
              ...preserved,
              focus: override?.focus ?? preserved.focus,
            };
          }
          const remaining = (sourceConsumerCount.get(srcIdx) ?? 1) - 1;
          sourceConsumerCount.set(srcIdx, remaining);
          if (remaining <= 0) loadedPhotoCache.delete(srcIdx);
        }
      }

      const built = await buildCalendarPageDocument({
        calendarId: record.calendarId,
        spec: nextSpec,
        pageIndex,
        photo: photoSource,
        signal,
        onLayerProgress: totalPages === 1
          ? (done, total) => onProgress?.({ completed: done, total, label: previewLayout.title })
          : undefined,
        renderComposite: gpuComposite.render,
      });

      const saved = await saveProjectDocumentSnapshotDetailed({
        document: built.document,
        fidelity: 'editable',
        composite: built.composite,
        readLayerPixels: (layer) => built.layerPixels.get(layer.id) ?? null,
        readMaskPixels: (layer) => built.maskPixels.get(layer.id) ?? null,
      });
      savedSnapshots.push(saved);

      const priorLink = record.pages.find((page) => page.pageIndex === pageIndex);
      const parkedLink = record.parkedPages?.find((page) => page.pageIndex === pageIndex);
      const refId = priorLink?.refId ?? parkedLink?.refId ?? createId('library-doc-ref');

      builtPageRefs.push({
        pageIndex,
        refId,
        title: built.layout.title,
        width: built.document.width,
        height: built.document.height,
        layerCount: built.document.layers.length,
        thumbnail: pixelsToLibraryThumbnail(built.composite),
        saved,
        revision: built.document.revision,
        focus: photoSource?.focus ?? { x: 0.5, y: 0.5 },
      });

      onProgress?.({ completed: pageIndex + 1, total: totalPages, label: built.layout.title });
    }

    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');

    // Detach the superseded active tab's project link BEFORE `mutateProjectTileReferences` commits
    // so `publishLibraryChangeOnCommit` never flashes a spurious "photo changed in project" conflict banner.
    const activeDoc = useEditorStore.getState().document;
    const activeIdentity = findCalendarPageIdentity(activeDoc);
    const shouldReplaceActive = Boolean(actions && activeDoc && activeIdentity?.calendarId === record.calendarId);
    const priorActiveLink = shouldReplaceActive && activeDoc ? getProjectDocumentLink(activeDoc.id) : undefined;
    if (shouldReplaceActive && activeDoc) {
      forgetProjectDocumentLink(activeDoc.id);
    }

    let nextParkedPages: CalendarParkedPage[] | undefined;
    let previousDesign: CalendarPreviousDesignSnapshot | undefined;

    let result: Awaited<ReturnType<typeof mutateProjectTileReferences>>;
    try {
      result = await mutateProjectTileReferences(
      project.id,
      (fresh) => {
        const freshById = new Map(fresh.documents.map((doc) => [doc.id, doc]));

        // Capture complete pre-change state for one-click Undo.
        const prevPageRefs = record.pages
          .map((link) => {
            const ref = freshById.get(link.refId);
            if (!ref || ref.source.kind !== 'snapshot') return null;
            return {
              pageIndex: link.pageIndex,
              refId: ref.id,
              tileDocumentId: ref.source.tileDocumentId,
              title: ref.title,
              width: ref.width,
              height: ref.height,
              layerCount: ref.layerCount,
              storageBytes: ref.storageBytes,
              revisionAtAdd: ref.revisionAtAdd,
            };
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

        previousDesign = prevPageRefs.length > 0
          ? {
              spec: record.spec,
              pages: record.pages,
              ...(record.parkedPages && record.parkedPages.length > 0 ? { parkedPages: record.parkedPages } : {}),
              pageRefs: prevPageRefs,
              savedAt: now,
            }
          : undefined;

        // When toggling from 13 pages -> 1-page Year Poster, park pages 1..12 in `documents[0].versions`
        // so tile-integrity keeps their pixels alive and switching back restores every month's photo.
        const parkedAdditions: LibraryDocumentVersion[] = [];
        const protectedTilesForPage0 = new Set<string>();

        if (totalPages === 1) {
          if (record.pages.length > 1) {
            const newlyParked: CalendarParkedPage[] = [];
            for (const link of record.pages) {
              if (link.pageIndex === 0) continue;
              const priorRef = freshById.get(link.refId);
              if (!priorRef || priorRef.source.kind !== 'snapshot') continue;
              const versionId = createId('library-doc-version');
              const archived = archiveRefAsVersion(priorRef, now + link.pageIndex, versionId);
              if (archived) {
                parkedAdditions.push(archived);
                protectedTilesForPage0.add(archived.tileDocumentId);
                newlyParked.push({
                  pageIndex: link.pageIndex,
                  refId: priorRef.id,
                  tileDocumentId: priorRef.source.tileDocumentId,
                  versionId,
                  title: priorRef.title,
                  focus: link.focus,
                });
              }
            }
            nextParkedPages = newlyParked.length > 0 ? newlyParked : undefined;
          } else if (record.parkedPages && record.parkedPages.length > 0) {
            // Stay in Year Poster: preserve existing parked months inside `documents[0].versions`.
            nextParkedPages = [...record.parkedPages];
            for (const parked of record.parkedPages) {
              protectedTilesForPage0.add(parked.tileDocumentId);
            }
          }
        } else {
          nextParkedPages = undefined;
        }

        const parkedByPageIndex = new Map((record.parkedPages ?? []).map((p) => [p.pageIndex, p]));
        const parkedTileIds = new Set((record.parkedPages ?? []).map((p) => p.tileDocumentId));
        const page0VersionsByTile = new Map(
          (fresh.documents[0]?.versions ?? []).map((v) => [v.tileDocumentId, v]),
        );

        const nextDocRefs: LibraryDocumentRef[] = builtPageRefs.map((entry) => {
          const priorRef = freshById.get(entry.refId);
          const additions: LibraryDocumentVersion[] = [];
          const protectedTiles = new Set<string>();

          const archivedHead = priorRef ? archiveRefAsVersion(priorRef, now, createId('library-doc-version')) : null;
          if (archivedHead) {
            additions.push(archivedHead);
            protectedTiles.add(archivedHead.tileDocumentId);
          }
          if (entry.pageIndex === 0) {
            additions.push(...parkedAdditions);
            for (const tileId of protectedTilesForPage0) protectedTiles.add(tileId);
          } else if (totalPages > 1) {
            // Re-attach this month's parked version from page 0 onto its own month ref so Cover stays clean.
            const parked = parkedByPageIndex.get(entry.pageIndex);
            const parkedVersion = parked ? page0VersionsByTile.get(parked.tileDocumentId) : undefined;
            if (parkedVersion) {
              additions.push(parkedVersion);
              protectedTiles.add(parkedVersion.tileDocumentId);
            }
          }

          // When restoring from 1-page Poster back to 13 pages, strip moved parked month versions from Cover.
          const baseVersions = entry.pageIndex === 0 && totalPages > 1 && parkedTileIds.size > 0
            ? (priorRef?.versions ?? []).filter((v) => !parkedTileIds.has(v.tileDocumentId))
            : priorRef?.versions;

          const versions = mergeRetainedVersions(baseVersions, additions, protectedTiles);
          return {
            ...(priorRef ?? {}),
            id: entry.refId,
            title: entry.title,
            width: entry.width,
            height: entry.height,
            layerCount: entry.layerCount,
            thumbnail: entry.thumbnail,
            source: {
              kind: 'snapshot' as const,
              tileDocumentId: entry.saved.tileDocumentId,
              fidelity: 'editable' as const,
            },
            addedAt: priorRef?.addedAt ?? (now + entry.pageIndex),
            revisionAtAdd: entry.revision,
            storageBytes: entry.saved.estimatedBytes,
            ...(versions.length > 0 ? { versions } : {}),
          };
        });

        return {
          ...fresh,
          name: calendarProjectName(nextSpec),
          updatedAt: Math.max(Date.now(), fresh.updatedAt + 1),
          documents: nextDocRefs,
        };
      },
      'project-replace',
      now,
    );
    } catch (error) {
      if (activeDoc && priorActiveLink) rememberProjectDocumentLink(activeDoc.id, priorActiveLink, false);
      throw error;
    }

    if (result.status !== 'changed') {
      if (activeDoc && priorActiveLink) rememberProjectDocumentLink(activeDoc.id, priorActiveLink, false);
      throw new Error('Could not update the calendar project.');
    }

    committed = true;
    if (shouldReplaceActive && useEditorStore.getState().dirty) {
      useEditorStore.getState().markDocumentSaved(null);
    }

    refreshProjectPhotoCache(result.project);

    const nextPageLinks: CalendarPageLink[] = builtPageRefs.map((entry) => ({
      pageIndex: entry.pageIndex,
      refId: entry.refId,
      title: entry.title,
      focus: entry.focus,
    }));

    const updatedRecord: CalendarProjectRecord = {
      calendarId: record.calendarId,
      projectId: result.project.id,
      spec: nextSpec,
      pages: nextPageLinks,
      ...(nextParkedPages ? { parkedPages: nextParkedPages } : {}),
      ...(previousDesign ? { previousDesign } : {}),
      updatedAt: Date.now(),
    };
    saveCalendarRecord(updatedRecord);

    // Reopen the active page cleanly (closing the old tab first so there is no `(2)` suffix).
    if (shouldReplaceActive && actions && activeIdentity) {
      const targetPageIndex = Math.min(activeIdentity.pageIndex, totalPages - 1);
      const targetRef = result.project.documents[targetPageIndex] ?? result.project.documents[0];
      if (targetRef) {
        await replaceActiveCalendarTab(result.project, targetRef, actions);
      }
    }

    return updatedRecord;
  } finally {
    gpuComposite.dispose();
    if (!committed) {
      await Promise.allSettled(
        savedSnapshots.map((snapshot) =>
          discardFreshProjectDocumentSnapshotV1({ ...snapshot, fidelity: snapshot.fidelity ?? 'editable' }),
        ),
      );
    }
  }
}

/**
 * Restores the exact project state captured right before the last
 * "Apply to all pages" (all prior page snapshots, edited text, extra layers,
 * masks, paint, and pages 1..12 if the person switched to Year Poster).
 */
export async function undoCalendarDesignChange(
  record: CalendarProjectRecord,
  actions: CanvasActions | null,
): Promise<CalendarProjectRecord | null> {
  const prev = record.previousDesign;
  if (!prev || prev.pageRefs.length === 0) return null;

  const project = await resolveHydratedCalendarProject(record.projectId);
  if (!project) throw new Error('The calendar project could not be found.');

  // Pre-build thumbnails from the archived composite tiles before entering the DB transaction.
  const thumbsByTileId = new Map<string, string | null>();
  for (const pageRef of prev.pageRefs) {
    const composite = await loadProjectDocumentComposite(pageRef.tileDocumentId);
    thumbsByTileId.set(pageRef.tileDocumentId, composite ? pixelsToLibraryThumbnail(composite) : null);
  }

  const activeDoc = useEditorStore.getState().document;
  const activeIdentity = findCalendarPageIdentity(activeDoc);
  const shouldReplaceActive = Boolean(actions && activeDoc && activeIdentity?.calendarId === record.calendarId);
  const priorActiveLink = shouldReplaceActive && activeDoc ? getProjectDocumentLink(activeDoc.id) : undefined;
  if (shouldReplaceActive && activeDoc) {
    forgetProjectDocumentLink(activeDoc.id);
  }

  const now = Date.now();
  let result: Awaited<ReturnType<typeof mutateProjectTileReferences>>;
  try {
    result = await mutateProjectTileReferences(
    project.id,
    (fresh) => {
      // Ensure every archived tile we are restoring is still owned by this project.
      const ownedTiles = new Set<string>();
      for (const doc of fresh.documents) {
        if (doc.source.kind === 'snapshot') ownedTiles.add(doc.source.tileDocumentId);
        for (const v of doc.versions ?? []) ownedTiles.add(v.tileDocumentId);
      }
      if (!prev.pageRefs.every((p) => ownedTiles.has(p.tileDocumentId))) {
        return null;
      }

      const freshById = new Map(fresh.documents.map((doc) => [doc.id, doc]));
      const restoredHeadTiles = new Set(prev.pageRefs.map((p) => p.tileDocumentId));
      const allVersionsByTile = new Map<string, LibraryDocumentVersion>();
      for (const doc of fresh.documents) {
        for (const v of doc.versions ?? []) {
          if (!allVersionsByTile.has(v.tileDocumentId)) allVersionsByTile.set(v.tileDocumentId, v);
        }
      }
      const restoredDocs: LibraryDocumentRef[] = prev.pageRefs.map((pageRef) => {
        const current = freshById.get(pageRef.refId);
        // Strip every restored page's live head tile from version lists so Cover does not duplicate months 1..12.
        const retainedVersions = (current?.versions ?? []).filter((v) => !restoredHeadTiles.has(v.tileDocumentId));
        // When restoring back into Year Poster, collect any parked month versions back onto page 0.
        const extraParked = pageRef.pageIndex === 0 && prev.parkedPages?.length
          ? prev.parkedPages
              .map((p) => allVersionsByTile.get(p.tileDocumentId))
              .filter((v): v is LibraryDocumentVersion => v !== undefined)
          : [];
        const protectedTiles = new Set(extraParked.map((v) => v.tileDocumentId));
        const mergedVersions = mergeRetainedVersions(retainedVersions, extraParked, protectedTiles);

        return {
          ...(current ?? {}),
          id: pageRef.refId,
          title: pageRef.title,
          width: pageRef.width,
          height: pageRef.height,
          layerCount: pageRef.layerCount,
          thumbnail: thumbsByTileId.get(pageRef.tileDocumentId) ?? current?.thumbnail ?? null,
          source: {
            kind: 'snapshot' as const,
            tileDocumentId: pageRef.tileDocumentId,
            fidelity: 'editable' as const,
          },
          addedAt: current?.addedAt ?? (now + pageRef.pageIndex),
          revisionAtAdd: pageRef.revisionAtAdd,
          storageBytes: pageRef.storageBytes,
          ...(mergedVersions.length > 0 ? { versions: mergedVersions } : {}),
        };
      });

      return {
        ...fresh,
        name: calendarProjectName(prev.spec),
        updatedAt: Math.max(Date.now(), fresh.updatedAt + 1),
        documents: restoredDocs,
      };
    },
    'project-replace',
    now,
  );
  } catch (error) {
    if (activeDoc && priorActiveLink) rememberProjectDocumentLink(activeDoc.id, priorActiveLink, false);
    throw error;
  }

  if (result.status !== 'changed') {
    if (activeDoc && priorActiveLink) rememberProjectDocumentLink(activeDoc.id, priorActiveLink, false);
    throw new Error('The previous calendar design could not be restored.');
  }

  if (shouldReplaceActive && useEditorStore.getState().dirty) {
    useEditorStore.getState().markDocumentSaved(null);
  }

  refreshProjectPhotoCache(result.project);
  const restoredRecord: CalendarProjectRecord = {
    calendarId: record.calendarId,
    projectId: result.project.id,
    spec: prev.spec,
    pages: prev.pages,
    ...(prev.parkedPages && prev.parkedPages.length > 0 ? { parkedPages: prev.parkedPages } : {}),
    updatedAt: Date.now(),
  };
  saveCalendarRecord(restoredRecord);

  if (shouldReplaceActive && actions && activeIdentity) {
    const targetPageIndex = Math.min(activeIdentity.pageIndex, restoredRecord.pages.length - 1);
    const targetRef = result.project.documents[targetPageIndex] ?? result.project.documents[0];
    if (targetRef) {
      await replaceActiveCalendarTab(result.project, targetRef, actions);
    }
  }

  return restoredRecord;
}

/**
 * Saves unsaved edits on the currently active calendar page back to the Library
 * project. Returns `true` if clean or saved, `false` if saving failed (and
 * surfaces the error so callers abort tab close / page switch instead of losing work).
 */
async function saveActiveCalendarPageIfDirty(
  record: CalendarProjectRecord,
  actions: CanvasActions | null,
): Promise<boolean> {
  if (!actions) return true;
  const activeDoc = useEditorStore.getState().document;
  const identity = findCalendarPageIdentity(activeDoc);
  if (!activeDoc || identity?.calendarId !== record.calendarId) return true;

  const existingLink = getProjectDocumentLink(activeDoc.id);
  if (existingLink?.revisionAtOpen !== undefined && existingLink.revisionAtOpen === activeDoc.revision) {
    return true;
  }

  const project = await resolveHydratedCalendarProject(record.projectId);
  if (!project) {
    actions.showToast('Could not save this page because the calendar project could not be loaded.', 'error');
    return false;
  }

  const pageLink = record.pages.find((page) => page.pageIndex === identity.pageIndex);
  const targetRefId = existingLink?.refId ?? pageLink?.refId;
  const ref = project.documents.find((item) => item.id === targetRefId)
    ?? project.documents[identity.pageIndex];
  if (!ref) {
    actions.showToast('Could not save this page because its saved entry is missing.', 'error');
    return false;
  }

  if (!existingLink) {
    rememberProjectDocumentLink(
      activeDoc.id,
      { ...projectDocumentLink(project.id, ref, activeDoc.revision - 1, project.createdAt), projectName: project.name },
    );
  }

  try {
    await saveProjectEdit(project.id, ref, activeDoc, actions, 'editable');
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not save changes to this calendar page.';
    actions.showToast(message, 'error');
    return false;
  }
}

/** Switches cleanly to any page of an active Calendar project, saving unsaved edits first. */
export async function openCalendarPage(
  record: CalendarProjectRecord,
  pageIndex: number,
  actions: CanvasActions | null,
): Promise<boolean> {
  if (!actions) return false;
  const activeDoc = useEditorStore.getState().document;
  const currentIdentity = findCalendarPageIdentity(activeDoc);
  if (currentIdentity?.calendarId === record.calendarId && currentIdentity.pageIndex === pageIndex) {
    return true;
  }

  // If that exact calendar page is already open in another tab, jump straight to it.
  const tabs = useDocumentTabsStore.getState().tabs;
  for (const tab of tabs) {
    const id = findCalendarPageIdentity(tab.session?.document);
    if (id?.calendarId === record.calendarId && id.pageIndex === pageIndex) {
      await actions.switchDocumentTab(tab.id);
      return true;
    }
  }

  // Never discard unsaved edits if saving fails.
  const saved = await saveActiveCalendarPageIfDirty(record, actions);
  if (!saved) return false;

  const project = await resolveHydratedCalendarProject(record.projectId);
  const pageLink = record.pages.find((page) => page.pageIndex === pageIndex);
  const ref = project?.documents.find((doc) => doc.id === pageLink?.refId) ?? project?.documents[pageIndex];
  if (!project || !ref || ref.source.kind !== 'snapshot') return false;

  const previousTabId = useDocumentTabsStore.getState().activeTabId;
  const previousWasSameCalendar = currentIdentity?.calendarId === record.calendarId;

  const result = await actions.openLibrarySnapshotInTab(ref.source.tileDocumentId, ref.title);
  if (!result.opened) return false;

  const openedDoc = useEditorStore.getState().document;
  if (openedDoc) {
    rememberProjectDocumentLink(
      openedDoc.id,
      { ...projectDocumentLink(project.id, ref, openedDoc.revision, project.createdAt), projectName: project.name },
    );
  }
  // Keep tabs tidy when paging through a 13-page calendar: close the previous saved calendar page tab.
  if (previousWasSameCalendar && previousTabId && previousTabId !== useDocumentTabsStore.getState().activeTabId) {
    await actions.closeDocumentTab(previousTabId);
  }
  return true;
}

/** Collects fresh full-resolution composite buffers for all pages in the calendar project. */
async function collectCalendarPageComposites(
  record: CalendarProjectRecord,
  actions: CanvasActions | null,
  onProgress?: (progress: CalendarBuildProgress) => void,
  signal?: AbortSignal,
): Promise<readonly { readonly pageIndex: number; readonly title: string; readonly dpi: number; readonly pixels: PixelBuffer; readonly foldLineY?: number }[]> {
  const saved = await saveActiveCalendarPageIfDirty(record, actions);
  if (!saved) {
    throw new Error('Could not save the current page before exporting.');
  }

  const project = await resolveHydratedCalendarProject(record.projectId);
  if (!project) throw new Error('The calendar project could not be found.');

  const results: { pageIndex: number; title: string; dpi: number; pixels: PixelBuffer; foldLineY?: number }[] = [];
  const total = record.pages.length;

  for (let i = 0; i < total; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const link = record.pages[i]!;
    onProgress?.({ completed: i, total, label: link.title });

    const layout = computeCalendarPageLayout(record.spec, link.pageIndex);
    const ref = project.documents.find((doc) => doc.id === link.refId) ?? project.documents[i];
    if (!ref || ref.source.kind !== 'snapshot') {
      throw new Error(`Page "${link.title}" is missing its saved artwork.`);
    }
    const [header, composite] = await Promise.all([
      loadProjectDocumentSnapshotHeader(ref.source.tileDocumentId),
      loadProjectDocumentComposite(ref.source.tileDocumentId),
    ]);
    if (!composite) throw new Error(`Page "${link.title}" could not be loaded.`);

    results.push({
      pageIndex: link.pageIndex,
      title: link.title,
      dpi: header?.document.dpi || layout.dpi,
      pixels: composite,
      ...(layout.foldLineY !== undefined ? { foldLineY: layout.foldLineY } : {}),
    });
  }
  return results;
}

export async function exportCalendarPdf(params: {
  readonly record: CalendarProjectRecord;
  readonly options: CalendarPdfExportOptions;
  readonly actions: CanvasActions | null;
  readonly onProgress?: (progress: CalendarBuildProgress) => void;
  readonly signal?: AbortSignal;
}): Promise<{ readonly fileName: string; readonly bytes: number; readonly pageCount: number }> {
  const { record, options, actions, onProgress, signal } = params;
  const pages = await collectCalendarPageComposites(record, actions, onProgress, signal);
  const firstLayout = computeCalendarPageLayout(record.spec, record.pages[0]?.pageIndex ?? 0);
  const pdfBytes = await buildCalendarPrintPdfBytes({
    pages,
    options: {
      ...options,
      targetWidth: firstLayout.width,
      targetHeight: firstLayout.height,
      paperColor: record.spec.colors.paper,
    },
    onProgress,
    signal,
  });
  const span = formatCalendarYearSpan(record.spec.year, record.spec.startMonth);
  const fileName = `${span}-calendar-print.pdf`;
  downloadBlob(new Blob([pdfBytes.slice()], { type: 'application/pdf' }), fileName);
  return { fileName, bytes: pdfBytes.byteLength, pageCount: pages.length };
}

function safePageFileSlug(pageIndex: number, title: string, ext: string): string {
  const prefix = pageIndex.toString().padStart(2, '0');
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/gu, '-').replace(/^-|-$/gu, '') || 'page';
  return `${prefix}-${slug}.${ext}`;
}

export interface CalendarPicturesExportOptions {
  readonly format: 'png' | 'jpeg';
  readonly quality?: number;
  readonly destination: 'zip' | 'folder';
}

export async function exportCalendarPictures(params: {
  readonly record: CalendarProjectRecord;
  readonly options: CalendarPicturesExportOptions;
  readonly actions: CanvasActions | null;
  readonly onProgress?: (progress: CalendarBuildProgress) => void;
  readonly signal?: AbortSignal;
}): Promise<{ readonly count: number; readonly fileName: string }> {
  const { record, options, actions, onProgress, signal } = params;
  const ext = options.format === 'jpeg' ? 'jpg' : 'png';
  const span = formatCalendarYearSpan(record.spec.year, record.spec.startMonth);

  let directoryHandle: FileSystemDirectoryHandle | null = null;
  if (options.destination === 'folder' && supportsDirectoryPicker()) {
    directoryHandle = await pickDirectory();
    if (!directoryHandle) throw new DOMException('Cancelled', 'AbortError');
  }

  const pages = await collectCalendarPageComposites(record, actions, onProgress, signal);
  const files: Record<string, Uint8Array> = {};

  for (let i = 0; i < pages.length; i += 1) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const page = pages[i]!;
    onProgress?.({ completed: i, total: pages.length, label: `Saving ${page.title}` });
    const blob = await encodePixelsToBlob(page.pixels, {
      format: options.format,
      quality: options.quality ?? 0.92,
      resolution: page.dpi,
    }, false, signal);
    const name = safePageFileSlug(page.pageIndex, page.title, ext);

    if (directoryHandle) {
      const fileHandle = await directoryHandle.getFileHandle(name, { create: true });
      if (!fileHandle.createWritable) throw new Error('This browser cannot write directly to folders.');
      const writable = await fileHandle.createWritable();
      try {
        await writable.write(blob);
      } finally {
        await writable.close();
      }
    } else if (pages.length === 1) {
      const singleName = `${span}-calendar.${ext}`;
      downloadBlob(blob, singleName);
      onProgress?.({ completed: 1, total: 1, label: singleName });
      return { count: 1, fileName: singleName };
    } else {
      files[name] = new Uint8Array(await blob.arrayBuffer());
    }
  }

  if (directoryHandle) {
    onProgress?.({ completed: pages.length, total: pages.length, label: 'Saved to folder' });
    return { count: pages.length, fileName: directoryHandle.name };
  }

  const archiveBytes = zipSync(files, { level: 0 });
  const zipName = `${span}-calendar-pictures.zip`;
  downloadBlob(new Blob([archiveBytes.slice()], { type: 'application/zip' }), zipName);
  onProgress?.({ completed: pages.length, total: pages.length, label: zipName });
  return { count: pages.length, fileName: zipName };
}

export interface LoadedCalendarEditState {
  readonly slots: readonly {
    readonly pageIndex: number;
    readonly name: string;
    readonly url: string | null;
    readonly focus: Point;
  }[];
  /** Page indices whose saved document carries edited text, added layers, paint, or non-photo masks. */
  readonly customEditedPageCount: number;
}

/**
 * Loads existing page metadata, live in-canvas focal points, parked month pages,
 * and custom-edit indicators from a saved Calendar project in one fast IndexedDB
 * header batch (~5 ms), then streams downsampled photo thumbnails via
 * `onThumbnail` (active page first, bounded concurrency, abortable on close).
 */
export async function loadCalendarProjectPreviewSlots(
  record: CalendarProjectRecord,
  options?: {
    readonly priorityPageIndex?: number;
    readonly signal?: AbortSignal;
    readonly onThumbnail?: (pageIndex: number, url: string) => void;
  },
): Promise<LoadedCalendarEditState> {
  const project = await resolveHydratedCalendarProject(record.projectId);
  if (!project || options?.signal?.aborted) return { slots: [], customEditedPageCount: 0 };

  const tileIds: string[] = [];
  for (const link of record.pages) {
    const ref = project.documents.find((doc) => doc.id === link.refId);
    if (ref?.source.kind === 'snapshot') tileIds.push(ref.source.tileDocumentId);
  }
  for (const parked of record.parkedPages ?? []) {
    tileIds.push(parked.tileDocumentId);
  }
  const headersByTile = await loadProjectDocumentSnapshotHeaders(tileIds);
  if (options?.signal?.aborted) return { slots: [], customEditedPageCount: 0 };

  const slots: { pageIndex: number; name: string; url: string | null; focus: Point }[] = [];
  const thumbJobs: { readonly pageIndex: number; readonly tileDocumentId: string; readonly resourceId: string }[] = [];
  let customEditedPageCount = 0;

  const inspectHeader = (
    pageIndex: number,
    tileDocumentId: string,
    fallbackTitle: string,
    fallbackFocus: Point,
    checkCustomEdits: boolean,
  ) => {
    let name = fallbackTitle;
    let focus = fallbackFocus;
    const header = headersByTile.get(tileDocumentId) ?? null;
    if (header) {
      if (checkCustomEdits && detectCalendarPageCustomEdits(header.document, record.spec, pageIndex)) {
        customEditedPageCount += 1;
      }
      const photoLayer = findCalendarPhotoLayer(header.document);
      if (photoLayer) {
        name = photoLayer.name;
        focus = extractCalendarPhotoFocus(header.document, fallbackFocus);
        const srcResId = header.layerSourceResourceIds.get(photoLayer.id);
        if (srcResId) {
          thumbJobs.push({ pageIndex, tileDocumentId, resourceId: srcResId });
        }
      }
    }
    slots.push({ pageIndex, name, url: null, focus });
  };

  const activeDoc = useEditorStore.getState().document;
  const activeIdentity = findCalendarPageIdentity(activeDoc);

  for (const link of record.pages) {
    const ref = project.documents.find((doc) => doc.id === link.refId);
    const isLiveActivePage = Boolean(
      activeDoc && activeIdentity?.calendarId === record.calendarId && activeIdentity.pageIndex === link.pageIndex,
    );
    if (ref?.source.kind === 'snapshot') {
      inspectHeader(link.pageIndex, ref.source.tileDocumentId, link.title, link.focus, !isLiveActivePage);
    } else {
      slots.push({ pageIndex: link.pageIndex, name: link.title, url: null, focus: link.focus });
    }
    if (isLiveActivePage && activeDoc) {
      if (detectCalendarPageCustomEdits(activeDoc, record.spec, link.pageIndex)) {
        customEditedPageCount += 1;
      }
      const lastSlot = slots[slots.length - 1];
      if (lastSlot && lastSlot.pageIndex === link.pageIndex) {
        lastSlot.focus = extractCalendarPhotoFocus(activeDoc, lastSlot.focus);
      }
    }
  }

  for (const parked of record.parkedPages ?? []) {
    if (slots.some((entry) => entry.pageIndex === parked.pageIndex)) continue;
    inspectHeader(parked.pageIndex, parked.tileDocumentId, parked.title, parked.focus, false);
  }

  // Stream photo thumbnails asynchronously (active page first, concurrency 2) so Design… opens immediately.
  if (options?.onThumbnail && thumbJobs.length > 0) {
    const priority = options.priorityPageIndex;
    const ordered = priority !== undefined
      ? [
          ...thumbJobs.filter((j) => j.pageIndex === priority),
          ...thumbJobs.filter((j) => j.pageIndex !== priority),
        ]
      : thumbJobs;
    const signal = options.signal;
    const onThumbnail = options.onThumbnail;
    let cursor = 0;
    const runWorker = async () => {
      while (cursor < ordered.length && !signal?.aborted) {
        const job = ordered[cursor]!;
        cursor += 1;
        const pixels = await loadProjectDocumentSnapshotResource(job.tileDocumentId, job.resourceId).catch(() => null);
        if (signal?.aborted || !pixels) continue;
        const url = pixelsToLibraryThumbnail(pixels);
        if (url && !signal?.aborted) onThumbnail(job.pageIndex, url);
      }
    };
    void Promise.all([runWorker(), runWorker()]);
  }

  return { slots, customEditedPageCount };
}
