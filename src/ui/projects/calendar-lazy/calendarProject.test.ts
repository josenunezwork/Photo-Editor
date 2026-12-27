import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDefaultCalendarSpec, type CalendarProjectRecord, type CalendarSpec } from '@/lib/document/calendar/calendarLayout';
import type { LibraryProject } from '@/lib/library/types';

const state = {
  project: null as LibraryProject | null,
  pickedDir: null as FileSystemDirectoryHandle | null,
  nextTile: 1,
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
    buildCalendarPageDocument: vi.fn(async ({ pageIndex }: { pageIndex: number }) => ({
      document: { id: `doc-${pageIndex}`, width: 10, height: 10, layers: [], revision: 1, dpi: 300 },
      layout: { title: `Page ${pageIndex}` },
      composite: { width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) },
      layerPixels: new Map(),
      maskPixels: new Map(),
    })),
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
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => ({ document: null }) } }));

import { downloadBlob, encodePixelsToBlob } from '@/lib/export/exportFormats';
import { loadProjectDocumentComposite } from '@/lib/library/projectDocuments';

import { applyCalendarDesignToAllPages, exportCalendarPictures, undoCalendarDesignChange } from './calendarProject';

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
});
