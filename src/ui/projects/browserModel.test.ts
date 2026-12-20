import { describe, expect, it, vi } from 'vitest';

import { projectMetadataBytes } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

vi.mock('@/lib/library/libraryDb', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return {
    ...actual,
    projectMetadataBytes: vi.fn(actual.projectMetadataBytes),
  };
});

import {
  documentCamera,
  documentCapturedAt,
  documentFlag,
  documentOrientation,
  documentRating,
  filterDocumentsByCull,
  filterProjects,
  filterProjectsByColor,
  projectLocalStorageBytes,
  orderCullDocuments,
  pickCoverThumbnails,
  sortDocuments,
  sortProjects,
} from './browserModel';

function makeDoc(
  overrides: Partial<LibraryDocumentRef> & { rating?: number; flag?: 'pick' | 'reject' } = {},
): LibraryDocumentRef {
  return {
    id: 'doc-' + Math.random().toString(36).slice(2),
    title: 'Doc',
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
    addedAt: 0,
    ...overrides,
  } as LibraryDocumentRef;
}

function makeProject(overrides: Partial<LibraryProject> = {}): LibraryProject {
  return {
    id: 'proj-' + Math.random().toString(36).slice(2),
    name: 'Project',
    createdAt: 0,
    updatedAt: 0,
    documents: [],
    ...overrides,
  };
}

describe('sortProjects', () => {
  it('orders newest-updated first by default', () => {
    const a = makeProject({ id: 'a', updatedAt: 100 });
    const b = makeProject({ id: 'b', updatedAt: 300 });
    const c = makeProject({ id: 'c', updatedAt: 200 });

    expect(sortProjects([a, b, c]).map((project) => project.id)).toEqual(['b', 'c', 'a']);
  });

  it('orders newest-created first for the created order', () => {
    const a = makeProject({ id: 'a', createdAt: 10, updatedAt: 999 });
    const b = makeProject({ id: 'b', createdAt: 30, updatedAt: 1 });
    const c = makeProject({ id: 'c', createdAt: 20, updatedAt: 500 });

    expect(sortProjects([a, b, c], 'created').map((project) => project.id)).toEqual(['b', 'c', 'a']);
  });

  it('orders A→Z case-insensitively for the name order', () => {
    const projects = [
      makeProject({ id: 'a', name: 'banana' }),
      makeProject({ id: 'b', name: 'Apple' }),
      makeProject({ id: 'c', name: 'cherry' }),
    ];

    expect(sortProjects(projects, 'name').map((project) => project.id)).toEqual(['b', 'a', 'c']);
  });

  it('orders known local footprints before legacy records with unknown snapshot sizes', () => {
    const small = makeProject({ id: 'small', name: 'x', documents: [makeDoc({ storageBytes: 10 })] });
    const big = makeProject({ id: 'big', name: 'x', documents: [makeDoc({ storageBytes: 5_000 })] });
    const legacy = makeProject({ id: 'legacy', name: 'x', documents: [makeDoc()] });

    expect(sortProjects([small, legacy, big], 'size').map((project) => project.id)).toEqual([
      'big',
      'small',
      'legacy',
    ]);
    expect(projectLocalStorageBytes(legacy)).toBeNull();
  });

  it('includes retained version tiles while treating handle and placeholder heads as known zero bytes', () => {
    const retained = makeProject({
      id: 'retained',
      documents: [makeDoc({
        storageBytes: 100 * 1024 * 1024,
        versions: Array.from({ length: 5 }, (_, index) => ({
          id: `v${index}`,
          tileDocumentId: `tile-v${index}`,
          savedAt: index,
          estimatedBytes: 100 * 1024 * 1024,
          revisionAtSave: index,
        })),
      })],
    });
    const handle = makeProject({ id: 'handle', documents: [makeDoc({ source: { kind: 'handle', handle: {} as FileSystemFileHandle } })] });
    const placeholder = makeProject({ id: 'placeholder', documents: [makeDoc({ source: { kind: 'placeholder', reason: 'remote-pending' } })] });

    expect(projectLocalStorageBytes(retained)).toBeGreaterThan(600 * 1024 * 1024 - 1);
    expect(projectLocalStorageBytes(handle)).not.toBeNull();
    expect(projectLocalStorageBytes(placeholder)).not.toBeNull();
    expect(sortProjects([handle, retained, placeholder], 'size')[0]?.id).toBe('retained');
  });

  it('counts a shared snapshot head and retained version tile once', () => {
    const sharedTile = makeProject({
      id: 'shared-tile',
      documents: [makeDoc({
        storageBytes: 100,
        source: { kind: 'snapshot', tileDocumentId: 'preserved-tile' },
        versions: [{ id: 'v1', tileDocumentId: 'preserved-tile', savedAt: 1, estimatedBytes: 100, revisionAtSave: 1 }],
      })],
    });
    const separateTile = makeProject({
      id: 'separate-tile',
      documents: [makeDoc({ storageBytes: 150, source: { kind: 'snapshot', tileDocumentId: 'other-tile' } })],
    });
    const inconsistentAlias = makeProject({
      documents: [makeDoc({
        storageBytes: 100,
        source: { kind: 'snapshot', tileDocumentId: 'preserved-tile' },
        versions: [{ id: 'v1', tileDocumentId: 'preserved-tile', savedAt: 1, estimatedBytes: 101, revisionAtSave: 1 }],
      })],
    });

    expect(projectLocalStorageBytes(sharedTile)! - projectMetadataBytes(sharedTile)).toBe(100);
    expect(projectLocalStorageBytes(separateTile)! - projectMetadataBytes(separateTile)).toBe(150);
    expect(projectLocalStorageBytes(inconsistentAlias)).toBeNull();
  });

  it('treats a zero-byte legacy retained version as unknown', () => {
    const legacyVersion = makeProject({
      documents: [makeDoc({
        storageBytes: 100,
        source: { kind: 'snapshot', tileDocumentId: 'current-tile' },
        versions: [{ id: 'v1', tileDocumentId: 'legacy-tile', savedAt: 1, estimatedBytes: 0, revisionAtSave: 1 }],
      })],
    });

    expect(projectLocalStorageBytes(legacyVersion)).toBeNull();
  });

  it('computes metadata bytes once per project across 60 projects and preserves null/legacy tie-breaks', () => {
    const known = Array.from({ length: 60 }, (_, index) =>
      makeProject({
        id: `p-${index.toString().padStart(2, '0')}`,
        name: `Project ${index.toString().padStart(2, '0')}`,
        updatedAt: 1_000 + index,
        documents: [makeDoc({ id: `d-${index.toString().padStart(2, '0')}`, storageBytes: ((index * 17) % 60 + 1) * 1_000 })],
      }),
    );

    vi.mocked(projectMetadataBytes).mockClear();
    const sorted = sortProjects(known, 'size');
    expect(projectMetadataBytes).toHaveBeenCalledTimes(60);

    const expected = [...known].sort((a, b) => {
      const aBytes = projectLocalStorageBytes(a)!;
      const bBytes = projectLocalStorageBytes(b)!;
      return bBytes - aBytes || b.updatedAt - a.updatedAt;
    });
    expect(sorted.map((project) => project.id)).toEqual(expected.map((project) => project.id));

    const tieOlder = makeProject({
      id: 'tie-a',
      name: 'Same',
      updatedAt: 100,
      documents: [makeDoc({ id: 'doc-tie', storageBytes: 5_000 })],
    });
    const tieNewer = makeProject({
      id: 'tie-b',
      name: 'Same',
      updatedAt: 200,
      documents: [makeDoc({ id: 'doc-tie', storageBytes: 5_000 })],
    });
    const legacyOlder = makeProject({ id: 'legacy-old', updatedAt: 50, documents: [makeDoc()] });
    const legacyNewer = makeProject({ id: 'legacy-new', updatedAt: 500, documents: [makeDoc()] });

    vi.mocked(projectMetadataBytes).mockClear();
    expect(
      sortProjects([legacyOlder, tieOlder, legacyNewer, tieNewer], 'size').map((project) => project.id),
    ).toEqual(['tie-b', 'tie-a', 'legacy-new', 'legacy-old']);
    expect(projectMetadataBytes).toHaveBeenCalledTimes(2);
  });

  it('orders waiting projects by status rank for needs-you, breaking ties by newest updatedAt', () => {
    const idleNew = makeProject({ id: 'idle-new', updatedAt: 900 });
    const idleOld = makeProject({ id: 'idle-old', updatedAt: 100 });
    const stale = makeProject({ id: 'stale', updatedAt: 800 });
    const newPhotos = makeProject({ id: 'new-photos', updatedAt: 700 });
    const reviewOld = makeProject({ id: 'review-old', updatedAt: 200 });
    const reviewNew = makeProject({ id: 'review-new', updatedAt: 600 });
    const stopped = makeProject({ id: 'stopped', updatedAt: 300 });
    const running = makeProject({ id: 'running', updatedAt: 50 });
    const ranks = new Map<string, number>([
      ['running', 0],
      ['stopped', 1],
      ['review-old', 2],
      ['review-new', 2],
      ['new-photos', 3],
      ['stale', 4],
    ]);
    const input = [idleOld, stale, reviewOld, idleNew, newPhotos, stopped, reviewNew, running];
    const before = input.map((project) => project.id);

    expect(sortProjects(input, 'needs-you', ranks).map((project) => project.id)).toEqual([
      'running',
      'stopped',
      'review-new',
      'review-old',
      'new-photos',
      'stale',
      'idle-new',
      'idle-old',
    ]);
    expect(sortProjects(input, 'needs-you').map((project) => project.id)).toEqual([
      'idle-new',
      'stale',
      'new-photos',
      'review-new',
      'stopped',
      'review-old',
      'idle-old',
      'running',
    ]);
    expect(input.map((project) => project.id)).toEqual(before);
  });

  it('does not mutate its input', () => {
    const input = [makeProject({ id: 'a', updatedAt: 1 }), makeProject({ id: 'b', updatedAt: 2 })];
    const before = input.map((project) => project.id);
    expect(sortProjects(input, 'updated').map((project) => project.id)).toEqual(['b', 'a']);
    expect(input.map((project) => project.id)).toEqual(before);
  });
});

describe('filterProjectsByColor', () => {
  const projects = [
    makeProject({ id: 'a', colorTag: 'red' }),
    makeProject({ id: 'b', colorTag: 'blue' }),
    makeProject({ id: 'c' }),
    makeProject({ id: 'd', colorTag: 'red' }),
  ];

  it('returns a copy of every project for an empty set', () => {
    const result = filterProjectsByColor(projects, new Set());
    expect(result.map((project) => project.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(result).not.toBe(projects);
  });

  it('keeps only projects whose color tag is in the set', () => {
    expect(filterProjectsByColor(projects, new Set(['red'])).map((project) => project.id)).toEqual(['a', 'd']);
  });

  it('ORs multiple selected colors and excludes untagged projects', () => {
    expect(filterProjectsByColor(projects, new Set(['red', 'blue'])).map((project) => project.id)).toEqual([
      'a',
      'b',
      'd',
    ]);
  });

  it('composes (AND) with the name filter', () => {
    const named = [
      makeProject({ id: 'a', name: 'Beach', colorTag: 'red' }),
      makeProject({ id: 'b', name: 'Beach', colorTag: 'blue' }),
      makeProject({ id: 'c', name: 'Studio', colorTag: 'red' }),
    ];
    const composed = filterProjectsByColor(filterProjects(named, 'beach'), new Set(['red']));
    expect(composed.map((project) => project.id)).toEqual(['a']);
  });
});

describe('filterProjects', () => {
  const projects = [
    makeProject({ id: 'a', name: 'Beach photos' }),
    makeProject({ id: 'b', name: 'Product shots' }),
    makeProject({ id: 'c', name: 'Family beach trip' }),
  ];

  it('returns a copy of every project for an empty query', () => {
    const result = filterProjects(projects, '   ');
    expect(result).toHaveLength(3);
    expect(result).not.toBe(projects);
  });

  it('matches name substrings case-insensitively', () => {
    expect(filterProjects(projects, 'BEACH').map((project) => project.id)).toEqual(['a', 'c']);
  });

  it('returns empty when nothing matches', () => {
    expect(filterProjects(projects, 'zzz')).toEqual([]);
  });
});

describe('pickCoverThumbnails', () => {
  it('leaves the cover empty when no stored preview is usable', () => {
    expect(pickCoverThumbnails([])).toEqual([]);
    expect(pickCoverThumbnails([
      makeDoc(),
      makeDoc({ thumbnail: 'https://example.invalid/preview.jpg' }),
    ])).toEqual([]);
  });

  it('takes only the newest four usable previews, with stable ties and no mutation', () => {
    const thumbnail = 'data:image/webp;base64,AA==';
    const oldest = makeDoc({ addedAt: 1, thumbnail });
    const older = makeDoc({ addedAt: 2, thumbnail });
    const tiedFirst = makeDoc({ addedAt: 3, thumbnail });
    const tiedSecond = makeDoc({ addedAt: 3, thumbnail });
    const newest = makeDoc({ addedAt: 5, thumbnail });
    const missing = makeDoc({ addedAt: 6 });
    const unsafe = makeDoc({ addedAt: 7, thumbnail: 'https://example.invalid/preview.jpg' });
    const documents = [older, tiedFirst, missing, oldest, unsafe, tiedSecond, newest];
    expect(pickCoverThumbnails(Object.freeze(documents))).toEqual([newest, tiedFirst, tiedSecond, older]);
  });
});

describe('documentRating', () => {
  it('returns the integer rating for valid 1–5 values', () => {
    expect(documentRating(makeDoc({ rating: 1 }))).toBe(1);
    expect(documentRating(makeDoc({ rating: 5 }))).toBe(5);
    expect(documentRating(makeDoc({ rating: 3.9 }))).toBe(3);
  });

  it('returns null for missing / out-of-range / non-finite ratings', () => {
    expect(documentRating(makeDoc())).toBeNull();
    expect(documentRating(makeDoc({ rating: 0 }))).toBeNull();
    expect(documentRating(makeDoc({ rating: 6 }))).toBeNull();
    expect(documentRating(makeDoc({ rating: Number.NaN }))).toBeNull();
  });
});

describe('documentFlag', () => {
  it('returns pick / reject / null', () => {
    expect(documentFlag(makeDoc({ flag: 'pick' }))).toBe('pick');
    expect(documentFlag(makeDoc({ flag: 'reject' }))).toBe('reject');
    expect(documentFlag(makeDoc())).toBeNull();
  });
});

describe('documentCapturedAt', () => {
  it('returns the stored capture time and null for absent / invalid values', () => {
    expect(documentCapturedAt(makeDoc({ capture: { capturedAt: 1_700_000_000_000 } }))).toBe(1_700_000_000_000);
    expect(documentCapturedAt(makeDoc())).toBeNull();
    expect(documentCapturedAt(makeDoc({ capture: {} }))).toBeNull();
    expect(documentCapturedAt(makeDoc({ capture: { capturedAt: Number.NaN } }))).toBeNull();
  });
});

describe('documentCamera', () => {
  it('joins make and model, and drops a make the model already repeats', () => {
    expect(documentCamera(makeDoc({ capture: { make: 'FUJIFILM', model: 'X-T5' } }))).toBe('FUJIFILM X-T5');
    expect(documentCamera(makeDoc({ capture: { make: 'NIKON CORPORATION', model: 'NIKON D750' } }))).toBe('NIKON D750');
  });

  it('falls back to whichever half is present and returns null for neither', () => {
    expect(documentCamera(makeDoc({ capture: { make: 'Canon' } }))).toBe('Canon');
    expect(documentCamera(makeDoc({ capture: { model: 'EOS R6' } }))).toBe('EOS R6');
    expect(documentCamera(makeDoc({ capture: {} }))).toBeNull();
    expect(documentCamera(makeDoc())).toBeNull();
  });
});

describe('documentOrientation', () => {
  it('accepts 1–8 and rejects everything else', () => {
    expect(documentOrientation(makeDoc({ capture: { orientation: 6 } }))).toBe(6);
    expect(documentOrientation(makeDoc({ capture: { orientation: 0 } }))).toBeNull();
    expect(documentOrientation(makeDoc({ capture: { orientation: 9 } }))).toBeNull();
    expect(documentOrientation(makeDoc({ capture: { orientation: 2.5 } }))).toBeNull();
    expect(documentOrientation(makeDoc())).toBeNull();
  });
});

describe('sortDocuments', () => {
  it('orders most-recently-added first for the added order', () => {
    const docs = [
      makeDoc({ id: 'a', addedAt: 10 }),
      makeDoc({ id: 'b', addedAt: 30 }),
      makeDoc({ id: 'c', addedAt: 20 }),
    ];
    expect(sortDocuments(docs, 'added').map((doc) => doc.id)).toEqual(['b', 'c', 'a']);
  });

  it('orders highest-rating first with unrated last for the rating order', () => {
    const docs = [
      makeDoc({ id: 'unrated', addedAt: 100 }),
      makeDoc({ id: 'three', addedAt: 10, rating: 3 }),
      makeDoc({ id: 'five', addedAt: 20, rating: 5 }),
      makeDoc({ id: 'one', addedAt: 30, rating: 1 }),
    ];
    expect(sortDocuments(docs, 'rating').map((doc) => doc.id)).toEqual(['five', 'three', 'one', 'unrated']);
  });

  it('breaks rating ties by newest addedAt', () => {
    const docs = [
      makeDoc({ id: 'older', addedAt: 5, rating: 4 }),
      makeDoc({ id: 'newer', addedAt: 50, rating: 4 }),
    ];
    expect(sortDocuments(docs, 'rating').map((doc) => doc.id)).toEqual(['newer', 'older']);
  });

  it('orders A→Z case-insensitively for the title order, ties by newest addedAt', () => {
    const docs = [
      makeDoc({ id: 'a', title: 'banana', addedAt: 1 }),
      makeDoc({ id: 'b', title: 'Apple', addedAt: 1 }),
      makeDoc({ id: 'c1', title: 'Cherry', addedAt: 10 }),
      makeDoc({ id: 'c2', title: 'cherry', addedAt: 40 }),
    ];
    expect(sortDocuments(docs, 'title').map((doc) => doc.id)).toEqual(['b', 'a', 'c2', 'c1']);
  });

  it('orders numbered titles naturally (Photo 2 before Photo 10, SKU-9 before SKU-10) with addedAt tie-breaks', () => {
    const photos = [
      makeDoc({ id: 'p100', title: 'Photo 100', addedAt: 1 }),
      makeDoc({ id: 'p2', title: 'Photo 2', addedAt: 2 }),
      makeDoc({ id: 'p10', title: 'Photo 10', addedAt: 3 }),
      makeDoc({ id: 'p1', title: 'Photo 1', addedAt: 4 }),
    ];
    expect(sortDocuments(photos, 'title').map((doc) => doc.id)).toEqual(['p1', 'p2', 'p10', 'p100']);

    const skus = [
      makeDoc({ id: 's10', title: 'SKU-10', addedAt: 5 }),
      makeDoc({ id: 's9-old', title: 'sku-9', addedAt: 10 }),
      makeDoc({ id: 's9-new', title: 'SKU-9', addedAt: 25 }),
      makeDoc({ id: 's2', title: 'SKU-2', addedAt: 1 }),
    ];
    expect(sortDocuments(skus, 'title').map((doc) => doc.id)).toEqual(['s2', 's9-new', 's9-old', 's10']);
  });

  it('orders oldest-capture-first with undated documents last for the capture order', () => {
    const docs = [
      makeDoc({ id: 'undated', addedAt: 100 }),
      makeDoc({ id: 'noon', addedAt: 10, capture: { capturedAt: 1_200 } }),
      makeDoc({ id: 'dawn', addedAt: 20, capture: { capturedAt: 600 } }),
      makeDoc({ id: 'dusk', addedAt: 30, capture: { capturedAt: 1_800 } }),
    ];
    expect(sortDocuments(docs, 'capture').map((doc) => doc.id)).toEqual(['dawn', 'noon', 'dusk', 'undated']);
  });

  it('breaks capture ties by newest addedAt, including among undated documents', () => {
    const sameSecond = [
      makeDoc({ id: 'older', addedAt: 5, capture: { capturedAt: 900 } }),
      makeDoc({ id: 'newer', addedAt: 50, capture: { capturedAt: 900 } }),
    ];
    expect(sortDocuments(sameSecond, 'capture').map((doc) => doc.id)).toEqual(['newer', 'older']);

    const undated = [makeDoc({ id: 'first', addedAt: 5 }), makeDoc({ id: 'second', addedAt: 50 })];
    expect(sortDocuments(undated, 'capture').map((doc) => doc.id)).toEqual(['second', 'first']);
  });

  it('does not mutate its input', () => {
    const input = [makeDoc({ id: 'a', addedAt: 1 }), makeDoc({ id: 'b', addedAt: 2 })];
    const before = input.map((doc) => doc.id);
    sortDocuments(input, 'rating');
    sortDocuments(input, 'capture');
    expect(input.map((doc) => doc.id)).toEqual(before);
  });
});

describe('filterDocumentsByCull', () => {
  const docs = [
    makeDoc({ id: 'pick1', flag: 'pick', rating: 5 }),
    makeDoc({ id: 'reject1', flag: 'reject', rating: 1 }),
    makeDoc({ id: 'rated3', rating: 3 }),
    makeDoc({ id: 'unrated' }),
  ];
  const grid = [
    makeDoc({ id: 'pick5', flag: 'pick', rating: 5 }),
    makeDoc({ id: 'reject2', flag: 'reject', rating: 2 }),
    makeDoc({ id: 'plain3', rating: 3 }),
    makeDoc({ id: 'plain1', rating: 1 }),
    makeDoc({ id: 'unrated' }),
  ];

  it('returns a copy of every document for all', () => {
    const result = filterDocumentsByCull(docs, 'all');
    expect(result).toHaveLength(4);
    expect(result).not.toBe(docs);
  });

  it('keeps only picks / rejects', () => {
    expect(filterDocumentsByCull(grid, 'picks').map((doc) => doc.id)).toEqual(['pick5']);
    expect(filterDocumentsByCull(grid, 'rejects').map((doc) => doc.id)).toEqual(['reject2']);
  });

  it('keeps documents rated at least N stars (Lightroom ≥ semantics)', () => {
    expect(filterDocumentsByCull(grid, 3).map((doc) => doc.id)).toEqual(['pick5', 'plain3']);
    expect(filterDocumentsByCull(grid, 1).map((doc) => doc.id)).toEqual(['pick5', 'reject2', 'plain3', 'plain1']);
    expect(filterDocumentsByCull(grid, 5).map((doc) => doc.id)).toEqual(['pick5']);
  });
});

describe('orderCullDocuments', () => {
  const a = makeDoc({ id: 'a' });
  const b = makeDoc({ id: 'b' });
  const c = makeDoc({ id: 'c' });
  const documents = [a, b, c];

  it('walks the ids in the order the grid gave them, not project order', () => {
    expect(orderCullDocuments(documents, ['c', 'a', 'b']).map((doc) => doc.id)).toEqual(['c', 'a', 'b']);
  });

  it('keeps only the narrowed set when the grid was filtered', () => {
    expect(orderCullDocuments(documents, ['c', 'a']).map((doc) => doc.id)).toEqual(['c', 'a']);
  });

  it('drops an id whose document was removed while cull was open', () => {
    expect(orderCullDocuments([a, c], ['c', 'b', 'a']).map((doc) => doc.id)).toEqual(['c', 'a']);
    expect(orderCullDocuments([], ['c', 'b', 'a'])).toEqual([]);
  });

  it('returns every document for an empty id list', () => {
    const result = orderCullDocuments(documents, []);
    expect(result.map((doc) => doc.id)).toEqual(['a', 'b', 'c']);
    expect(result).not.toBe(documents);
  });

  it('resolves an id to the live ref rather than a stale copy', () => {
    const rated = makeDoc({ id: 'a', rating: 4 });
    expect(orderCullDocuments([rated], ['a'])[0]).toBe(rated);
  });
});
