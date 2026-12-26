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
    state.project = null;
    state.pickedDir = null;
    state.nextTile = 1;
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
});
