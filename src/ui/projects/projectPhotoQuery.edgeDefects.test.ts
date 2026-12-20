// @vitest-environment jsdom
/**
 * Behaviour and defect-exposing tests for project photo filters, counts,
 * boundary dimensions, odd characters, view-state reload persistence, and
 * marks/ratings/flags/groupings surviving full IndexedDB reload.
 */
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import { markedProject } from '@/lib/library/projectReviewMarks';
import { undoneProject } from '@/lib/library/projectChangeUndo';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useLibraryStore } from '@/state/libraryStore';
import { documentRating, projectCardDocumentSummary, sortDocuments } from './browserModel';
import { cullTally, cullTallySummary } from './cullModeCopy';
import { activeNonTitleFilterCount } from './ProjectPhotoFilterBar';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { projectPhotoFilterSummary, projectPhotoQueryEmptyMessage, projectPhotoShownCount } from './projectPhotoQueryCopy';
import {
  EMPTY_PROJECT_PHOTO_QUERY,
  filterProjectPhotos,
  projectPhotoDateError,
  projectPhotoQueryActive,
  type ProjectPhotoQuery,
} from './projectPhotoQueryModel';
import { useProjectPhotoQuery } from './useProjectPhotoQuery';

vi.mock('@/lib/library/projectDocuments', () => ({
  deleteProjectDocumentSnapshot: vi.fn(async () => {}),
  reconcileProjectDocumentTileIntegrity: vi.fn(async () => ({
    report: { referencedTileIds: [], missingReferencedTileIds: [], orphanTileIds: [], corruptMaintenanceRecords: 0 },
    deletedTileIds: [],
  })),
}));

function makeRef(id: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title: `Photo ${id}`,
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 100,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...extra,
  };
}

function query(patch: Partial<ProjectPhotoQuery> = {}): ProjectPhotoQuery {
  return { ...EMPTY_PROJECT_PHOTO_QUERY, ...patch };
}

const initialLibrary = useLibraryStore.getState();

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useLibraryStore.setState(initialLibrary);
  localStorage.clear();
});

describe('project photo filter reload defects', () => {
  it.fails(
    'DEFECT (projectGridViewState.ts:51-67): transient fromInvalid/toInvalid date typing state must not survive reload and hide all photos with blank date fields',
    () => {
      const docs = [makeRef('a', { title: 'Alpha' }), makeRef('b', { title: 'Beta' })];

      // User starts typing an incomplete/invalid date in <input type="date">: value is "" and validity.valid is false.
      const first = renderHook(() => useProjectPhotoQuery('proj-date-reload', docs, 'added'));
      act(() => {
        first.result.current.change({ from: '', fromInvalid: true });
      });
      expect(first.result.current.dateError).toBe('invalid');
      expect(first.result.current.visibleDocuments).toEqual([]);
      first.unmount();

      // Reload / reopen the project: the date input is blank (from === ''), so transient fromInvalid must NOT remain stuck hiding every photo.
      const reloaded = renderHook(() => useProjectPhotoQuery('proj-date-reload', docs, 'added'));
      expect(reloaded.result.current.query.from).toBe('');
      expect(reloaded.result.current.dateError).toBeNull();
      expect(reloaded.result.current.visibleDocuments).toHaveLength(2);
    },
  );
});

describe('filters, counts, boundaries, and odd characters', () => {
  it('applies exact size and shape boundaries including zero, negative, NaN, and very large dimensions', () => {
    const refs = [
      makeRef('zero', { width: 0, height: 1000 }),
      makeRef('nan', { width: Number.NaN, height: 1000 }),
      makeRef('499', { width: 499, height: 2000 }),
      makeRef('500', { width: 500, height: 500 }),
      makeRef('999', { width: 2000, height: 999 }),
      makeRef('1000', { width: 1000, height: 1000 }),
      makeRef('huge', { width: 100_000, height: 80_000 }),
    ];

    expect(filterProjectPhotos(refs, query({ size: 'under-500' })).map((r) => r.id)).toEqual(['499']);
    expect(filterProjectPhotos(refs, query({ size: 'under-1000' })).map((r) => r.id)).toEqual(['499', '500', '999']);
    expect(filterProjectPhotos(refs, query({ size: '1000-or-larger' })).map((r) => r.id)).toEqual(['1000', 'huge']);

    expect(filterProjectPhotos(refs, query({ shape: 'square' })).map((r) => r.id)).toEqual(['500', '1000']);
    expect(filterProjectPhotos(refs, query({ shape: 'wide' })).map((r) => r.id)).toEqual(['999', 'huge']);
    expect(filterProjectPhotos(refs, query({ shape: 'tall' })).map((r) => r.id)).toEqual(['499']);
    // Unfiltered query still shows all photos without dropping zero/NaN dimensions.
    expect(filterProjectPhotos(refs, query())).toHaveLength(refs.length);
  });

  it('matches odd characters, Unicode, quotes, regex metacharacters, and trims whitespace without throwing', () => {
    const special = makeRef('special', {
      title: 'Café (Pro) [2x] $100+ *foo*? "quoted" \\ slash/name 🏷️',
      product: { sku: 'SKU-[A+B].1', handle: 'cafe-pro-2x', title: 'Résumé — Ümlaut' },
      capture: { make: 'Canon', model: 'EOS R5 (Mark II)' },
    });
    const plain = makeRef('plain', { title: 'plain.jpg' });

    for (const needle of ['[2x]', '$100+', '*foo*?', '\\ slash/', '🏷️', 'café', 'SKU-[A+B].1', 'résumé', '  (pro)  ']) {
      expect(filterProjectPhotos([special, plain], query({ title: needle })).map((r) => r.id)).toEqual(['special']);
    }
    expect(filterProjectPhotos([special, plain], query({ camera: 'camera:Canon EOS R5 (Mark II)' })).map((r) => r.id)).toEqual(['special']);
    expect(projectPhotoFilterSummary(query({ title: '  [2x]  ', camera: 'camera:Canon EOS R5 (Mark II)' }))).toBe(
      'Title contains “[2x]” · Camera: “Canon EOS R5 (Mark II)”',
    );
    expect(projectPhotoQueryEmptyMessage(query({ title: '  [nope]+  ' }), true)).toBe('No photos match “[nope]+”.');
  });

  it('counts active non-title filters, shown counts, card summaries, and cull tallies consistently across empty, one, and many photos', () => {
    expect(activeNonTitleFilterCount(query())).toBe(0);
    expect(activeNonTitleFilterCount(query({ title: 'only title' }))).toBe(0);
    // Both From and To count as one combined date filter.
    expect(activeNonTitleFilterCount(query({ from: '2026-01-01', to: '2026-12-31' }))).toBe(1);
    expect(activeNonTitleFilterCount(query({
      flag: 'pick',
      rating: 4,
      size: 'under-1000',
      shape: 'square',
      lookState: 'kept',
      camera: 'unknown',
      capture: 'known',
      from: '2026-01-01',
      source: 'snapshot',
      structure: 'editable',
      versions: 'recorded',
    }))).toBe(11);

    expect(projectPhotoShownCount(0, 0)).toBe('');
    expect(projectPhotoShownCount(5, 5)).toBe('');
    expect(projectPhotoShownCount(0, 5)).toBe('0 of 5 shown');
    expect(projectPhotoShownCount(1, 5)).toBe('1 of 5 shown');

    expect(projectCardDocumentSummary([])).toEqual({ allPhotos: false, rejects: 0, unflagged: 0 });
    expect(projectCardDocumentSummary([makeRef('a', { title: 'a.jpg', flag: 'reject' })])).toEqual({
      allPhotos: true,
      rejects: 1,
      unflagged: 0,
    });
    expect(projectCardDocumentSummary([
      makeRef('a', { title: 'a.jpg', flag: 'pick' }),
      makeRef('b', { title: 'b.psd', layerCount: 3 }),
      makeRef('c', { title: 'c.png', flag: 'reject' }),
    ])).toEqual({ allPhotos: false, rejects: 1, unflagged: 1 });

    expect(cullTally([])).toEqual({ picks: 0, rejects: 0, unflagged: 0 });
    expect(cullTallySummary(cullTally(['reject']))).toBe('1 reject');
    expect(cullTallySummary(cullTally([null]))).toBe('1 unflagged');
  });

  it('sorts ratings with unrated last and handles empty/single lists without mutating inputs', () => {
    const empty: LibraryDocumentRef[] = [];
    expect(sortDocuments(empty, 'rating')).toEqual([]);

    const refs = [
      makeRef('unrated-new', { addedAt: 500 }),
      makeRef('r3-old', { rating: 3, addedAt: 100 }),
      makeRef('r5', { rating: 5, addedAt: 50 }),
      makeRef('r3-new', { rating: 3, addedAt: 300 }),
      makeRef('unrated-old', { addedAt: 10 }),
    ];
    const snapshot = structuredClone(refs);
    expect(sortDocuments(refs, 'rating').map((r) => r.id)).toEqual([
      'r5',
      'r3-new',
      'r3-old',
      'unrated-new',
      'unrated-old',
    ]);
    expect(refs).toEqual(snapshot);
    expect(documentRating(makeRef('bad-zero', { rating: 0 }))).toBeNull();
    expect(documentRating(makeRef('bad-six', { rating: 6 }))).toBeNull();
  });

  it('clamps title length to 512 chars in useProjectPhotoQuery and rejects invalid date strings cleanly', () => {
    const hook = renderHook(() => useProjectPhotoQuery('proj-clamp', [], 'added'));
    act(() => { hook.result.current.change({ title: 'x'.repeat(700) }); });
    expect(hook.result.current.query.title).toHaveLength(512);
    expect(projectPhotoDateError(query({ from: '2026-02-29' }))).toBe('invalid');
    expect(projectPhotoDateError(query({ from: '2024-02-29', to: '2024-02-29' }))).toBeNull();
    expect(projectPhotoQueryActive(query({ title: '   ' }))).toBe(false);
  });

  it('persists ratings, flags, batch marks, productFamily overrides, and Undo across a full store reload from IndexedDB', async () => {
    const project: LibraryProject = await saveProject({
      id: 'proj-reload-marks',
      name: 'Reload Test',
      createdAt: 10,
      updatedAt: 10,
      documents: [
        makeRef('p1', { title: 'Café #1.jpg' }),
        makeRef('p2', { title: 'Box [2].jpg' }),
        makeRef('p3', { title: 'Plain.jpg' }),
      ],
    });
    useLibraryStore.setState({ hydrated: true, projects: [project] });
    const store = useLibraryStore.getState();

    // Apply single rating, batch flag, and productFamily override.
    await store.setDocumentRating(project.id, 'p1', 5);
    const batch = await store.setDocumentsMark(project.id, ['p1', 'p2'], { field: 'flag', value: 'pick' });
    expect(batch.receipt?.changes).toHaveLength(2);
    const familyRes = await store.setDocumentsProductFamily(project.id, [
      { refId: 'p2', productFamily: { kind: 'family', id: 'manual:grp', label: 'Group A' } },
      { refId: 'p3', productFamily: { kind: 'loose' } },
    ]);
    expect(familyRes.receipt?.changes).toHaveLength(2);

    // Undo the productFamily override on p2/p3, then re-apply only on p3 so both undo & persisted marks are verified across reload.
    const undone = await store.undoProjectChange(familyRes.receipt!);
    expect(undone).toEqual({ status: 'done', restored: 2, changedSince: 0, missing: 0 });
    await store.setDocumentProductFamily(project.id, 'p3', { kind: 'loose' });

    // Reject invalid rating values without corrupting stored marks.
    await expect(store.setDocumentRating(project.id, 'p1', 6)).rejects.toThrow();
    await expect(store.setDocumentRating(project.id, 'p1', 0)).rejects.toThrow();

    // Save grid view filters and verify they survive reload alongside marks.
    writeProjectGridView(project.id, {
      query: query({ flag: 'pick', rating: 4 }),
      sort: 'rating',
      groupByProduct: true,
    });

    // Simulate full browser reload: wipe in-memory Zustand state and hydrate fresh from IndexedDB.
    useLibraryStore.setState({ hydrated: false, projects: [] });
    await useLibraryStore.getState().hydrateLibrary();

    const reloaded = useLibraryStore.getState().projects.find((p) => p.id === project.id)!;
    const direct = (await loadProjectStrict(project.id))!;
    expect(reloaded.documents).toEqual(direct.documents);
    expect(reloaded.documents.map((d) => ({
      id: d.id,
      rating: d.rating ?? null,
      flag: d.flag ?? null,
      productFamily: d.productFamily ?? null,
    }))).toEqual([
      { id: 'p1', rating: 5, flag: 'pick', productFamily: null },
      { id: 'p2', rating: null, flag: 'pick', productFamily: null },
      { id: 'p3', rating: null, flag: null, productFamily: { kind: 'loose' } },
    ]);

    const view = readProjectGridView(project.id);
    expect(view.query.flag).toBe('pick');
    expect(view.query.rating).toBe(4);
    expect(view.sort).toBe('rating');
    expect(view.groupByProduct).toBe(true);

    // Pure markedProject + undoneProject no-op and partial-missing cases.
    expect(markedProject(reloaded, ['p1', 'p2'], { field: 'flag', value: 'pick' })).toBeNull();
    const removedP2 = { ...reloaded, documents: reloaded.documents.filter((d) => d.id !== 'p2') };
    const partialUndo = undoneProject(removedP2, batch.receipt!);
    expect(partialUndo.outcome).toEqual({ status: 'done', restored: 1, changedSince: 0, missing: 1 });
    expect(partialUndo.project?.documents.find((d) => d.id === 'p1')?.flag).toBeUndefined();
  });
});
