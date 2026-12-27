import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultCalendarSpec, type CalendarProjectRecord, type CalendarSpec } from '@/lib/document/calendar/calendarLayout';
import type { DocumentTabTransitionObserver } from '@/lib/document/documentTabTransitionOutcome';
import { newPhotoFrameShapeId } from '@/lib/layer/photoFrame';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { calendarBackgroundShapeId } from '@/lib/shell/calendarState';
import type { Document } from '@/model/Document';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import {
  clearProjectDocumentLinks, getProjectDocumentLink, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink,
} from '@/ui/projects/projectDocumentLinkage';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';

const state = {
  project: null as LibraryProject | null,
  pickedDir: null as FileSystemDirectoryHandle | null,
  nextTile: 1,
  activeDocument: null as Document | null,
  dirty: false,
  buildCalls: [] as number[],
  onBuild: null as ((pageIndex: number) => void) | null,
};

vi.mock('@/lib/library/libraryDb', () => ({
  MAX_DOCUMENT_VERSIONS: 10,
  loadProjectStrict: vi.fn(async (id: string) => (state.project?.id === id ? state.project : null)),
  mutateProjectTileReferences: vi.fn(async (id: string, mutate: (p: LibraryProject) => LibraryProject | null) => {
    if (!state.project || state.project.id !== id) return { status: 'missing' };
    const next = mutate(state.project);
    if (!next) return { status: 'unchanged', project: state.project };
    state.project = next;
    return { status: 'changed', project: next };
  }),
}));

vi.mock('@/lib/library/projectDocuments', () => ({
  discardFreshProjectDocumentSnapshotV1: vi.fn(async () => undefined),
  loadProjectDocumentComposite: vi.fn(async () => ({ width: 1, height: 1, data: new Uint8Array([9, 8, 7, 255]) })),
  loadProjectDocumentSnapshotHeader: vi.fn(async () => null),
  loadProjectDocumentSnapshotHeaders: vi.fn(async () => new Map()),
  loadProjectDocumentSnapshotResource: vi.fn(async () => null),
  saveProjectDocumentSnapshotDetailed: vi.fn(async () => ({
    tileDocumentId: `tile-${state.nextTile++}`,
    estimatedBytes: 16,
    fidelity: 'editable' as const,
  })),
}));

vi.mock('@/lib/document/calendar/calendarDocument', async (orig) => {
  const actual = await orig<typeof import('@/lib/document/calendar/calendarDocument')>();
  return {
    ...actual,
    buildCalendarPageDocument: vi.fn(async ({ pageIndex }: { pageIndex: number }) => {
      state.buildCalls.push(pageIndex);
      state.onBuild?.(pageIndex);
      return {
        document: { id: `doc-${pageIndex}`, width: 10, height: 10, layers: [], revision: 1, dpi: 300 },
        layout: { title: `Page ${pageIndex}` },
        composite: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
        layerPixels: new Map(),
        maskPixels: new Map(),
      };
    }),
  };
});

vi.mock('@/lib/export/exportFormats', () => ({
  downloadBlob: vi.fn(),
  encodePixelsToBlob: vi.fn(async () => new Blob(['new-calendar-png'], { type: 'image/png' })),
}));

vi.mock('@/lib/platform/fsAccess', () => ({
  supportsDirectoryPicker: () => true,
  pickDirectory: vi.fn(async () => state.pickedDir),
}));

vi.mock('@/lib/library/thumbnailSizing', () => ({ pixelsToLibraryThumbnail: () => null }));
vi.mock('@/ui/projects/saveProjectEdit', () => ({ refreshProjectPhotoCache: vi.fn(), saveProjectEdit: vi.fn() }));
vi.mock('@/state/libraryStore', () => ({
  useLibraryStore: {
    getState: () => ({ hydrated: true, projects: state.project ? [state.project] : [], hydrateLibrary: async () => undefined }),
    setState: vi.fn(),
  },
}));
vi.mock('@/state/editorStore', () => ({
  useEditorStore: {
    getState: () => ({
      document: state.activeDocument,
      dirty: state.dirty,
      setHubOpen: vi.fn(),
      markDocumentSaved: vi.fn(() => { state.dirty = false; }),
    }),
    subscribe: () => () => undefined,
  },
}));

import { downloadBlob, encodePixelsToBlob } from '@/lib/export/exportFormats';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';

import { applyCalendarDesignToAllPages, exportCalendarPictures, loadCalendarProjectPreviewSlots, openCalendarPage, undoCalendarDesignChange } from './calendarProject';

function memoryFolder(initial: readonly (readonly [string, string])[]) {
  const entries = new Map<string, string>(initial);
  const directory = {
    name: 'calendar-out',
    async removeEntry(name: string) {
      if (!entries.delete(name)) throw new DOMException('Missing', 'NotFoundError');
    },
    async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
      if (!entries.has(name) && !options?.create) throw new DOMException('Missing', 'NotFoundError');
      if (!entries.has(name)) entries.set(name, '');
      return {
        getFile: async () => new File([entries.get(name) ?? ''], name),
        createWritable: async () => {
          let pending = '';
          return {
            write: async (file: Blob) => { pending = await file.text(); },
            close: async () => { entries.set(name, pending); },
            abort: async () => undefined,
          };
        },
      };
    },
  } as unknown as FileSystemDirectoryHandle;
  return { entries, directory };
}

function makeFixture(name: string, spec: CalendarSpec, pageIndex = 0): CalendarProjectRecord {
  state.project = {
    id: 'proj-1',
    name,
    createdAt: 1,
    updatedAt: 1,
    documents: [{
      id: 'ref-1',
      title: 'January 2027',
      width: 10,
      height: 10,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile-0', fidelity: 'editable' },
      addedAt: 1,
      revisionAtAdd: 1,
      storageBytes: 16,
    }],
  };
  return {
    calendarId: 'cal-1',
    projectId: 'proj-1',
    spec,
    pages: [{ pageIndex, refId: 'ref-1', title: 'January 2027', focus: { x: 0.5, y: 0.5 } }],
    updatedAt: 1,
  };
}

describe('calendarProject', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.project = null;
    state.pickedDir = null;
    state.nextTile = 1;
    vi.mocked(loadProjectDocumentComposite).mockImplementation(async () => ({ width: 1, height: 1, data: new Uint8Array([9, 8, 7, 255]) }));
    vi.mocked(encodePixelsToBlob).mockImplementation(async () => new Blob(['new-calendar-png'], { type: 'image/png' }));
    state.activeDocument = null;
    state.dirty = false;
    state.buildCalls = [];
    state.onBuild = null;
    vi.mocked(saveProjectEdit).mockReset();
    clearProjectDocumentLinks();
    useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false, transitioning: false, savedDocumentByTabId: new Map() });
  });

  it('keeps a custom project name across design apply and undo, while updating default titles', async () => {
    const baseSpec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'poster' };
    const nextSpec: CalendarSpec = { ...baseSpec, year: 2028, design: 'poster' };

    const renamedRecord = makeFixture("Grandma's calendar", baseSpec);
    const appliedRenamed = await applyCalendarDesignToAllPages({ record: renamedRecord, nextSpec, actions: null });
    expect(state.project?.name).toBe("Grandma's calendar");

    await undoCalendarDesignChange(appliedRenamed, null);
    expect(state.project?.name).toBe("Grandma's calendar");

    const defaultRecord = makeFixture('2027 Year Poster', baseSpec);
    const appliedDefault = await applyCalendarDesignToAllPages({ record: defaultRecord, nextSpec, actions: null });
    expect(state.project?.name).toBe('2028 Year Poster');

    await undoCalendarDesignChange(appliedDefault, null);
    expect(state.project?.name).toBe('2027 Year Poster');
  });

  it('keeps a photo that a person added to the calendar\'s project through a design change and its undo', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'poster' };
    const record = makeFixture('2027 Year Poster', spec);
    const added = { ...state.project!.documents[0]!, id: 'beach', title: 'Beach', source: { kind: 'snapshot' as const, tileDocumentId: 'tile-beach', fidelity: 'editable' as const } };
    state.project = { ...state.project!, documents: [...state.project!.documents, added] };
    const applied = await applyCalendarDesignToAllPages({ record, nextSpec: { ...spec, design: 'grid' }, actions: null });
    expect(applied.pages.length).toBeGreaterThan(1);
    expect(state.project?.documents).toHaveLength(applied.pages.length + 1);
    expect(state.project?.documents.at(-1)).toEqual(added);
    await undoCalendarDesignChange(applied, null);
    expect(state.project?.documents.map((d) => d.id)).toEqual(['ref-1', 'beach']);
  });

  it('keeps an existing file intact and writes a numbered copy when exporting pictures to a folder', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'poster' };
    const record = makeFixture("Grandma's calendar", spec, 1);
    const folder = memoryFolder([['01-january-2027.png', 'original-bytes']]);
    state.pickedDir = folder.directory;

    const result = await exportCalendarPictures({
      record,
      options: { format: 'png', destination: 'folder' },
      actions: null,
    });

    expect(result).toEqual({ count: 1, fileName: 'calendar-out' });
    expect(folder.entries.get('01-january-2027.png')).toBe('original-bytes');
    expect(folder.entries.get('01-january-2027 (2).png')).toBe('new-calendar-png');
  });

  it('refuses a missing page before writing any file to a folder', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'grid' };
    const record = makeFixture('2027 Calendar', spec, 0);
    const brokenRecord: CalendarProjectRecord = {
      ...record,
      pages: [
        record.pages[0]!,
        { pageIndex: 1, refId: 'missing-ref', title: 'February 2027', focus: { x: 0.5, y: 0.5 } },
      ],
    };
    const folder = memoryFolder([]);
    state.pickedDir = folder.directory;

    await expect(exportCalendarPictures({
      record: brokenRecord,
      options: { format: 'png', destination: 'folder' },
      actions: null,
    })).rejects.toThrow('Page "February 2027" is missing.');
    expect(folder.entries.size).toBe(0);
  });

  it('streams pictures into a valid ZIP one page at a time, suppresses download on failure or mid-encode cancel, and downloads single-page calendars directly', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'grid' };
    const singleRecord = makeFixture('2027 Calendar', spec, 0);
    const twoPageRecord: CalendarProjectRecord = {
      ...singleRecord,
      pages: [
        { pageIndex: 0, refId: 'ref-1', title: 'Cover — 2027', focus: { x: 0.5, y: 0.5 } },
        { pageIndex: 1, refId: 'ref-2', title: 'January 2027', focus: { x: 0.5, y: 0.5 } },
      ],
    };
    state.project = {
      ...state.project!,
      documents: [
        state.project!.documents[0]!,
        { ...state.project!.documents[0]!, id: 'ref-2', title: 'January 2027', source: { kind: 'snapshot', tileDocumentId: 'tile-1', fidelity: 'editable' } },
      ],
    };

    const events: string[] = [];
    const encodeResolvers: (() => void)[] = [];
    const encodeStarted: (() => void)[] = [];
    const startedPromises = [
      new Promise<void>((r) => { encodeStarted[0] = r; }),
      new Promise<void>((r) => { encodeStarted[1] = r; }),
    ];
    vi.mocked(loadProjectDocumentComposite).mockImplementation(async (tileId: string) => {
      events.push(`load:${tileId}`);
      return { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) };
    });
    vi.mocked(encodePixelsToBlob).mockImplementation(() => new Promise<Blob>((resolve) => {
      const idx = encodeResolvers.length;
      events.push(`encode-start:${idx}`);
      encodeStarted[idx]?.();
      encodeResolvers.push(() => {
        events.push(`encode-done:${idx}`);
        resolve(new Blob([`page-${idx}-png`], { type: 'image/png' }));
      });
    }));

    const zipPromise = exportCalendarPictures({
      record: twoPageRecord,
      options: { format: 'png', destination: 'zip' },
      actions: null,
    });
    await startedPromises[0];
    expect(events).toEqual(['load:tile-0', 'encode-start:0']);
    encodeResolvers[0]!();
    await startedPromises[1];
    expect(events).toEqual(['load:tile-0', 'encode-start:0', 'encode-done:0', 'load:tile-1', 'encode-start:1']);
    encodeResolvers[1]!();

    const zipRes = await zipPromise;
    expect(zipRes).toEqual({ count: 2, fileName: '2027-calendar-pictures.zip' });
    expect(encodePixelsToBlob).toHaveBeenCalledWith(expect.anything(), expect.anything(), true, undefined);
    const [zipBlob, zipName] = vi.mocked(downloadBlob).mock.calls[0]!;
    expect(zipName).toBe('2027-calendar-pictures.zip');
    const unzipped = unzipSync(new Uint8Array(await zipBlob.arrayBuffer()));
    expect(Object.keys(unzipped).sort()).toEqual(['00-cover-2027.png', '01-january-2027.png']);
    expect(new TextDecoder().decode(unzipped['00-cover-2027.png'])).toBe('page-0-png');
    expect(new TextDecoder().decode(unzipped['01-january-2027.png'])).toBe('page-1-png');

    // Mid-export load failure suppresses ZIP download completely.
    vi.mocked(downloadBlob).mockClear();
    vi.mocked(loadProjectDocumentComposite).mockImplementation(async (tileId: string) =>
      (tileId === 'tile-1' ? null : { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) }));
    vi.mocked(encodePixelsToBlob).mockResolvedValue(new Blob(['ok'], { type: 'image/png' }));
    await expect(exportCalendarPictures({
      record: twoPageRecord,
      options: { format: 'png', destination: 'zip' },
      actions: null,
    })).rejects.toThrow('Page "January 2027" could not be loaded.');
    expect(downloadBlob).not.toHaveBeenCalled();

    // Mid-encode cancel normalizes worker pool's plain Error('Export canceled.') to AbortError with no download.
    const ctrl = new AbortController();
    let onCancelEncodeStart!: () => void;
    const cancelEncodeStarted = new Promise<void>((r) => { onCancelEncodeStart = r; });
    vi.mocked(loadProjectDocumentComposite).mockResolvedValue({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) });
    vi.mocked(encodePixelsToBlob).mockImplementation((_px, _opts, _transfer, sig?: AbortSignal) => new Promise<Blob>((_resolve, reject) => {
      onCancelEncodeStart();
      sig?.addEventListener('abort', () => reject(new Error('Export canceled.')), { once: true });
    }));
    const canceledExport = exportCalendarPictures({
      record: twoPageRecord,
      options: { format: 'png', destination: 'zip' },
      actions: null,
      signal: ctrl.signal,
    });
    await cancelEncodeStarted;
    ctrl.abort();
    await expect(canceledExport).rejects.toSatisfy((e: unknown) => e instanceof DOMException && e.name === 'AbortError');
    expect(downloadBlob).not.toHaveBeenCalled();

    // Single-page calendar downloads the picture directly without wrapping in a ZIP.
    vi.mocked(encodePixelsToBlob).mockResolvedValue(new Blob(['single-poster'], { type: 'image/png' }));
    const singleRes = await exportCalendarPictures({
      record: singleRecord,
      options: { format: 'png', destination: 'zip' },
      actions: null,
    });
    expect(singleRes).toEqual({ count: 1, fileName: '2027-calendar.png' });
    const [singleBlob, singleName] = vi.mocked(downloadBlob).mock.calls[0]!;
    expect(singleName).toBe('2027-calendar.png');
    expect(await singleBlob.text()).toBe('single-poster');

    // Empty calendar refuses export instead of downloading an empty ZIP.
    vi.mocked(downloadBlob).mockClear();
    await expect(exportCalendarPictures({
      record: { ...singleRecord, pages: [] },
      options: { format: 'png', destination: 'zip' },
      actions: null,
    })).rejects.toThrow('Calendar has no pages to export.');
    expect(downloadBlob).not.toHaveBeenCalled();
  });

  function makePageDoc(calendarId: string, pageIndex: number, id: string, name: string, revision: number): Document {
    return {
      id,
      name,
      width: 10,
      height: 10,
      dpi: 300,
      revision,
      layers: [{ id: `bg-${pageIndex}`, name: 'Background', type: 'raster', vector: { shapes: [{ id: calendarBackgroundShapeId(calendarId, pageIndex) }] } }],
    } as unknown as Document;
  }

  function makeMultiPageFixture(spec: CalendarSpec) {
    const makeRef = (id: string, title: string, tile: string): LibraryDocumentRef => ({
      id,
      title,
      width: 10,
      height: 10,
      layerCount: 1,
      thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' },
      addedAt: 1,
      revisionAtAdd: 1,
      storageBytes: 16,
    });
    const janRef = makeRef('ref-jan', 'January 2027', 'tile-jan-0');
    const febRef = makeRef('ref-feb', 'February 2027', 'tile-feb-0');
    const marRef = makeRef('ref-mar', 'March 2027', 'tile-mar-0');
    state.project = {
      id: 'proj-1',
      name: '2027 Calendar',
      createdAt: 1,
      updatedAt: 1,
      documents: [janRef, febRef, marRef],
    };
    const record: CalendarProjectRecord = {
      calendarId: 'cal-1',
      projectId: 'proj-1',
      spec,
      pages: [
        { pageIndex: 1, refId: 'ref-jan', title: 'January 2027', focus: { x: 0.5, y: 0.5 } },
        { pageIndex: 2, refId: 'ref-feb', title: 'February 2027', focus: { x: 0.5, y: 0.5 } },
        { pageIndex: 3, refId: 'ref-mar', title: 'March 2027', focus: { x: 0.5, y: 0.5 } },
      ],
      updatedAt: 1,
    };
    const janDoc = makePageDoc('cal-1', 1, 'doc-jan', 'January 2027', 3);
    const febDoc = makePageDoc('cal-1', 2, 'doc-feb', 'February 2027', 2);
    const marDoc = makePageDoc('cal-1', 3, 'doc-mar', 'March 2027', 1);
    rememberProjectDocumentLink(janDoc.id, projectDocumentLink('proj-1', janRef, 1, 1));
    rememberProjectDocumentLink(febDoc.id, projectDocumentLink('proj-1', febRef, 1, 1));
    rememberProjectDocumentLink(marDoc.id, projectDocumentLink('proj-1', marRef, 1, 1));
    useDocumentTabsStore.setState({
      activeTabId: 'tab-feb',
      tabs: [
        { id: 'tab-jan', title: 'January 2027', kind: 'document', dirty: true, memoryBytes: 0, session: { document: janDoc, dirty: true } as never },
        { id: 'tab-feb', title: 'February 2027', kind: 'document', dirty: true, memoryBytes: 0, session: { document: febDoc, dirty: true } as never },
        { id: 'tab-mar', title: 'March 2027', kind: 'document', dirty: false, memoryBytes: 0, session: { document: marDoc, dirty: false } as never },
      ],
    });
    state.activeDocument = febDoc;
    state.dirty = true;
    return { record, janDoc, febDoc, marDoc };
  }

  it('saves an edited page in another tab before rebuilding pages, ignores unlinked duplicates, and closes stale tabs before opening the new one', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'poster' };
    const { record } = makeMultiPageFixture(spec);
    const dupDoc = makePageDoc('cal-1', 1, 'doc-jan-dup', 'January 2027 copy', 4);
    useDocumentTabsStore.setState((s) => ({
      tabs: [
        ...s.tabs,
        { id: 'tab-jan-dup', title: 'January 2027 copy', kind: 'document', origin: { kind: 'opened-file' }, dirty: true, memoryBytes: 0, session: { document: dupDoc, dirty: true, savedProjectName: 'January 2027 copy.gimpshop' } as never },
      ],
    }));
    const events: string[] = [];
    const progressLabels: string[] = [];
    const observedAtClose: { readonly tabId: string; readonly dirty: boolean; readonly sessionDirty: boolean; readonly linked: boolean }[] = [];

    vi.mocked(saveProjectEdit).mockImplementation(async (_projectId, ref, doc) => {
      events.push(`save:${ref.id}:rev${doc.revision}:builds${state.buildCalls.length}`);
      rememberProjectDocumentLink(doc.id, projectDocumentLink('proj-1', ref, doc.revision, 1), false);
      return ref;
    });

    const actions = {
      showToast: vi.fn(),
      switchDocumentTab: vi.fn(async (tabId: string) => {
        events.push(`switch:${tabId}`);
        const tab = useDocumentTabsStore.getState().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        useDocumentTabsStore.setState({ activeTabId: tabId });
        state.activeDocument = tab.session?.document ?? null;
        state.dirty = tab.dirty;
      }),
      closeDocumentTab: vi.fn(async (tabId: string) => {
        events.push(`close:${tabId}`);
        const prev = useDocumentTabsStore.getState();
        const closing = prev.tabs.find((t) => t.id === tabId);
        if (closing?.session?.document) {
          observedAtClose.push({
            tabId,
            dirty: closing.dirty,
            sessionDirty: closing.session.dirty,
            linked: getProjectDocumentLink(closing.session.document.id) !== undefined,
          });
        }
        const remaining = prev.tabs.filter((t) => t.id !== tabId);
        const nextActive = prev.activeTabId === tabId ? (remaining[0]?.id ?? null) : prev.activeTabId;
        useDocumentTabsStore.setState({ tabs: remaining, activeTabId: nextActive });
        state.activeDocument = remaining.find((t) => t.id === nextActive)?.session?.document ?? null;
      }),
      openLibrarySnapshotInTab: vi.fn(async (tileId: string, title: string) => {
        events.push(`open:${tileId}`);
        const nextDoc = makePageDoc('cal-1', 0, `doc-new-${tileId}`, title, 1);
        const nextTab = { id: `tab-new-${tileId}`, title, kind: 'document' as const, dirty: false, memoryBytes: 0, session: { document: nextDoc, dirty: false } as never };
        useDocumentTabsStore.setState((s) => ({ tabs: [...s.tabs, nextTab], activeTabId: nextTab.id }));
        state.activeDocument = nextDoc;
        state.dirty = false;
        return { opened: true as const, fidelity: 'editable' as const };
      }),
    } as unknown as CanvasActions;

    await applyCalendarDesignToAllPages({
      record,
      nextSpec: { ...spec, year: 2028 },
      actions,
      onProgress: (p) => { progressLabels.push(p.label); },
    });

    expect(events.slice(0, 4)).toEqual([
      'save:ref-feb:rev2:builds0',
      'switch:tab-jan',
      'save:ref-jan:rev3:builds0',
      'switch:tab-feb',
    ]);
    // Unedited March and unlinked duplicate were never switched to; stale linked tabs closed clean BEFORE replacing active tab.
    expect(events).not.toContain('switch:tab-mar');
    expect(events).not.toContain('switch:tab-jan-dup');
    expect(events).not.toContain('close:tab-jan-dup');
    expect(events.indexOf('close:tab-jan')).toBeLessThan(events.indexOf('close:tab-feb'));
    expect(events.indexOf('close:tab-mar')).toBeLessThan(events.indexOf('close:tab-feb'));
    expect(events.indexOf('close:tab-feb')).toBeLessThan(events.indexOf('open:tile-1'));
    expect(observedAtClose.filter((o) => o.tabId === 'tab-jan' || o.tabId === 'tab-mar')).toEqual([
      { tabId: 'tab-jan', dirty: false, sessionDirty: false, linked: false },
      { tabId: 'tab-mar', dirty: false, sessionDirty: false, linked: false },
    ]);
    expect(progressLabels[0]).toBe('Saving January 2027…');
    expect(useDocumentTabsStore.getState().tabs.map((t) => t.id)).toEqual(['tab-jan-dup', 'tab-new-tile-1']);
  });

  it('changes nothing, avoids double error toasts, and respects cancellation when saving another tab fails or aborts', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'poster' };
    const { record } = makeMultiPageFixture(spec);
    const snapshotBefore = structuredClone(state.project);

    vi.mocked(saveProjectEdit).mockImplementation(async (_projectId, ref, doc) => {
      if (ref.id === 'ref-jan') throw new Error('Version slots full.');
      rememberProjectDocumentLink(doc.id, projectDocumentLink('proj-1', ref, doc.revision, 1), false);
      return ref;
    });

    const closeDocumentTab = vi.fn();
    const showToast = vi.fn();
    const actions = {
      showToast,
      switchDocumentTab: vi.fn(async (tabId: string) => {
        const tab = useDocumentTabsStore.getState().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        useDocumentTabsStore.setState({ activeTabId: tabId });
        state.activeDocument = tab.session?.document ?? null;
        state.dirty = tab.dirty;
      }),
      closeDocumentTab,
      openLibrarySnapshotInTab: vi.fn(),
    } as unknown as CanvasActions;

    await expect(
      applyCalendarDesignToAllPages({ record, nextSpec: { ...spec, year: 2028 }, actions }),
    ).rejects.toThrow('January 2027 could not be saved, so the design was not changed. Open that page and try again.');

    expect(showToast).not.toHaveBeenCalled();
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-feb');
    expect(state.buildCalls).toEqual([]);
    expect(closeDocumentTab).not.toHaveBeenCalled();
    expect(state.project).toEqual(snapshotBefore);

    // Refused tab switch on export changes nothing and reports the export message.
    const refusingSwitchActions = {
      ...actions,
      switchDocumentTab: vi.fn(async () => undefined),
    } as unknown as CanvasActions;

    await expect(
      exportCalendarPictures({ record, options: { format: 'png', destination: 'zip' }, actions: refusingSwitchActions }),
    ).rejects.toThrow('January 2027 could not be saved, so nothing was exported. Open that page and try again.');

    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-feb');

    // Cancelling during a background switch skips saving that tab and does not yank focus if the user moved elsewhere.
    const ac = new AbortController();
    const savedOnAbort: string[] = [];
    vi.mocked(saveProjectEdit).mockImplementation(async (_projectId, ref, doc) => {
      savedOnAbort.push(ref.id);
      rememberProjectDocumentLink(doc.id, projectDocumentLink('proj-1', ref, doc.revision, 1), false);
      return ref;
    });
    const abortSwitchActions = {
      ...actions,
      switchDocumentTab: vi.fn(async (tabId: string) => {
        if (tabId === 'tab-jan') {
          ac.abort();
          useDocumentTabsStore.setState({ activeTabId: 'tab-mar' });
          state.activeDocument = useDocumentTabsStore.getState().tabs.find((t) => t.id === 'tab-mar')?.session?.document ?? null;
        }
      }),
    } as unknown as CanvasActions;

    await expect(
      applyCalendarDesignToAllPages({ record, nextSpec: { ...spec, year: 2028 }, actions: abortSwitchActions, signal: ac.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(savedOnAbort).not.toContain('ref-jan');
    expect(useDocumentTabsStore.getState().activeTabId).toBe('tab-mar');
  });

  it('saves an undo-and-re-edit in another tab even when the revision number matches the last save', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'poster' };
    const { record, janDoc } = makeMultiPageFixture(spec);
    const janRef = state.project!.documents.find((d) => d.id === 'ref-jan')!;
    const savedJan = { ...janDoc, revision: 2 };
    recordProjectDocumentCommit(savedJan, state.project!, janRef, 'capture');
    // Simulate Undo back to rev 1 followed by a different edit that reuses rev 2 (new Document identity).
    const divergentJan = { ...janDoc, revision: 2 };
    useDocumentTabsStore.setState((s) => ({
      tabs: s.tabs.map((t) => (t.id === 'tab-jan' ? { ...t, dirty: true, session: { document: divergentJan, dirty: true } as never } : t)),
    }));
    const savedDocs: Document[] = [];
    vi.mocked(saveProjectEdit).mockImplementation(async (_projectId, ref, doc) => {
      savedDocs.push(doc);
      recordProjectDocumentCommit(doc, state.project!, ref, 'capture');
      return ref;
    });
    const actions = {
      showToast: vi.fn(),
      switchDocumentTab: vi.fn(async (tabId: string) => {
        const tab = useDocumentTabsStore.getState().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        useDocumentTabsStore.setState({ activeTabId: tabId });
        state.activeDocument = tab.session?.document ?? null;
        state.dirty = tab.dirty;
      }),
      closeDocumentTab: vi.fn(),
      openLibrarySnapshotInTab: vi.fn(),
    } as unknown as CanvasActions;

    await exportCalendarPictures({ record, options: { format: 'png', destination: 'zip' }, actions });
    expect(savedDocs).toContain(divergentJan);
  });

  it('reads live reframed photo focus from linked background tabs and ignores unlinked duplicates', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'strip' };
    const { record } = makeMultiPageFixture(spec);
    const makeFramedDoc = (id: string, offsetX: number, offsetY: number): Document => ({
      id,
      name: 'January 2027',
      width: 200,
      height: 200,
      dpi: 300,
      revision: 2,
      layers: [
        { id: 'bg', name: 'Background', type: 'raster', vector: { shapes: [{ id: calendarBackgroundShapeId('cal-1', 1) }] } },
        {
          id: 'frame',
          name: 'Photo frame',
          type: 'raster',
          size: { w: 100, h: 100 },
          offset: { x: 0, y: 0 },
          vector: {
            shapes: [{
              id: newPhotoFrameShapeId(),
              path: shapePathFromRect('rect', { x: 0, y: 0, w: 100, h: 100 }),
              fill: createVectorFill({ color: '#ffffff' }),
              stroke: createVectorStroke({ enabled: false }),
            }],
          },
        },
        { id: 'photo', name: 'alpine.jpg', type: 'raster', clippingMask: true, size: { w: 200, h: 200 }, offset: { x: offsetX, y: offsetY } },
      ],
    } as unknown as Document);

    const linkedJan = makeFramedDoc('doc-jan', -25, -75); // focus (0.25, 0.75)
    const dupJan = makeFramedDoc('doc-jan-dup', -90, -10); // focus (0.9, 0.1), unlinked
    useDocumentTabsStore.setState((s) => ({
      tabs: [
        ...s.tabs.map((t) => (t.id === 'tab-jan' ? { ...t, session: { document: linkedJan, dirty: true } as never } : t)),
        { id: 'tab-jan-dup', title: 'January 2027 copy', kind: 'document', dirty: true, memoryBytes: 0, session: { document: dupJan, dirty: true } as never },
      ],
    }));

    const slots = await loadCalendarProjectPreviewSlots(record);
    const janSlot = slots.find((s) => s.pageIndex === 1);
    expect(janSlot?.focus).toEqual({ x: 0.25, y: 0.75 });
  });

  it('keeps a tab edited after save open, restores link and dirty on refusal, and retries busy close refusals', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'poster' };
    const { record, janDoc, marDoc } = makeMultiPageFixture(spec);
    const aprRef: LibraryDocumentRef = {
      id: 'ref-apr', title: 'April 2027', width: 10, height: 10, layerCount: 1, thumbnail: null,
      source: { kind: 'snapshot', tileDocumentId: 'tile-apr-0', fidelity: 'editable' }, addedAt: 1, revisionAtAdd: 1, storageBytes: 16,
    };
    state.project = { ...state.project!, documents: [...state.project!.documents, aprRef] };
    const aprDoc = makePageDoc('cal-1', 4, 'doc-apr', 'April 2027', 2);
    rememberProjectDocumentLink(aprDoc.id, projectDocumentLink('proj-1', aprRef, 1, 1));
    const recordWithApr: CalendarProjectRecord = {
      ...record,
      pages: [...record.pages, { pageIndex: 4, refId: 'ref-apr', title: 'April 2027', focus: { x: 0.5, y: 0.5 } }],
    };
    useDocumentTabsStore.setState((s) => ({
      tabs: [...s.tabs, { id: 'tab-apr', title: 'April 2027', kind: 'document', dirty: true, memoryBytes: 0, session: { document: aprDoc, dirty: true } as never }],
    }));

    // Simulate March being edited while pages are building after saveOpenPages already recorded it.
    state.onBuild = () => {
      const editedMar = { ...marDoc, revision: marDoc.revision + 1 };
      useDocumentTabsStore.setState((s) => ({
        tabs: s.tabs.map((t) => (t.id === 'tab-mar' ? { ...t, dirty: true, session: { document: editedMar, dirty: true } as never } : t)),
      }));
    };

    vi.mocked(saveProjectEdit).mockImplementation(async (_projectId, ref, doc) => {
      rememberProjectDocumentLink(doc.id, projectDocumentLink('proj-1', ref, doc.revision, 1), false);
      return ref;
    });

    let janCloseAttempts = 0;
    const actions = {
      showToast: vi.fn(),
      switchDocumentTab: vi.fn(async (tabId: string) => {
        const tab = useDocumentTabsStore.getState().tabs.find((t) => t.id === tabId);
        if (!tab) return;
        useDocumentTabsStore.setState({ activeTabId: tabId });
        state.activeDocument = tab.session?.document ?? null;
        state.dirty = tab.dirty;
      }),
      closeDocumentTab: vi.fn(async (tabId: string, observer?: DocumentTabTransitionObserver) => {
        if (tabId === 'tab-jan' && janCloseAttempts === 0) {
          janCloseAttempts += 1;
          observer?.({ phase: 'settled', outcome: { disposition: 'refused', code: 'busy' } });
          return;
        }
        if (tabId === 'tab-apr') {
          observer?.({ phase: 'settled', outcome: { disposition: 'refused', code: 'edit', reason: 'Busy' } });
          return;
        }
        if (tabId === 'tab-jan') janCloseAttempts += 1;
        const prev = useDocumentTabsStore.getState();
        const remaining = prev.tabs.filter((t) => t.id !== tabId);
        const nextActive = prev.activeTabId === tabId ? (remaining[0]?.id ?? null) : prev.activeTabId;
        useDocumentTabsStore.setState({ tabs: remaining, activeTabId: nextActive });
        state.activeDocument = remaining.find((t) => t.id === nextActive)?.session?.document ?? null;
      }),
      openLibrarySnapshotInTab: vi.fn(async (tileId: string, title: string) => {
        const nextDoc = makePageDoc('cal-1', 0, `doc-new-${tileId}`, title, 1);
        const nextTab = { id: `tab-new-${tileId}`, title, kind: 'document' as const, dirty: false, memoryBytes: 0, session: { document: nextDoc, dirty: false } as never };
        useDocumentTabsStore.setState((s) => ({ tabs: [...s.tabs, nextTab], activeTabId: nextTab.id }));
        state.activeDocument = nextDoc;
        state.dirty = false;
        return { opened: true as const, fidelity: 'editable' as const };
      }),
    } as unknown as CanvasActions;

    await applyCalendarDesignToAllPages({ record: recordWithApr, nextSpec: { ...spec, year: 2028 }, actions });

    expect(janCloseAttempts).toBe(2);
    expect(getProjectDocumentLink(janDoc.id)).toBeUndefined();
    const tabsAfter = useDocumentTabsStore.getState().tabs;
    expect(tabsAfter.map((t) => t.id)).toEqual(['tab-mar', 'tab-apr', 'tab-new-tile-1']);
    const aprAfter = tabsAfter.find((t) => t.id === 'tab-apr');
    expect(aprAfter?.dirty).toBe(true);
    expect(aprAfter?.session?.dirty).toBe(true);
    expect(getProjectDocumentLink(aprDoc.id)).toBeDefined();
    expect(getProjectDocumentLink(marDoc.id)).toBeDefined();
  });

  it('never overwrites, switches to, or closes an unlinked duplicated tab', async () => {
    const spec: CalendarSpec = { ...createDefaultCalendarSpec('en-US'), year: 2027, startMonth: 1, design: 'strip' };
    const { record } = makeMultiPageFixture(spec);
    const dupDoc = makePageDoc('cal-1', 1, 'doc-jan-dup', 'January 2027 copy', 4);
    useDocumentTabsStore.setState({
      activeTabId: 'tab-jan-dup',
      tabs: [
        { id: 'tab-jan-dup', title: 'January 2027 copy', kind: 'document', dirty: true, memoryBytes: 0, session: { document: dupDoc, dirty: true, savedProjectName: null } as never },
      ],
    });
    state.activeDocument = dupDoc;
    state.dirty = true;

    const actions = {
      showToast: vi.fn(),
      switchDocumentTab: vi.fn(),
      closeDocumentTab: vi.fn(),
      openLibrarySnapshotInTab: vi.fn(async (tileId: string, title: string) => {
        const nextDoc = makePageDoc('cal-1', 1, `doc-open-${tileId}`, title, 1);
        const nextTab = { id: `tab-open-${tileId}`, title, kind: 'document' as const, dirty: false, memoryBytes: 0, session: { document: nextDoc, dirty: false } as never };
        useDocumentTabsStore.setState((s) => ({ tabs: [...s.tabs, nextTab], activeTabId: nextTab.id }));
        state.activeDocument = nextDoc;
        state.dirty = false;
        return { opened: true as const, fidelity: 'editable' as const };
      }),
    } as unknown as CanvasActions;

    const updated = await applyCalendarDesignToAllPages({ record, nextSpec: { ...spec, year: 2028 }, actions });
    expect(saveProjectEdit).not.toHaveBeenCalled();
    expect(actions.closeDocumentTab).not.toHaveBeenCalled();
    expect(getProjectDocumentLink(dupDoc.id)).toBeUndefined();
    expect(useDocumentTabsStore.getState().tabs.map((t) => t.id)).toEqual(['tab-jan-dup']);

    // Clicking January in the calendar bar opens the real page instead of switching to the duplicate.
    await openCalendarPage(updated, 1, actions);
    expect(actions.switchDocumentTab).not.toHaveBeenCalled();
    expect(actions.openLibrarySnapshotInTab).toHaveBeenCalled();
    expect(useDocumentTabsStore.getState().tabs.map((t) => t.id)).toContain('tab-jan-dup');
  });
});
