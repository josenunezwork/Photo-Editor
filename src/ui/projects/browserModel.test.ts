import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import {
  documentFlag,
  documentRating,
  filterDocumentsByCull,
  filterProjects,
  filterProjectsByColor,
  pickCoverThumbnail,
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

  it('orders largest-metadata first for the size order', () => {
    // Longer notes → more serialized JSON bytes → larger metadataBytes.
    const small = makeProject({ id: 'small', name: 'x', notes: 'a' });
    const big = makeProject({ id: 'big', name: 'x', notes: 'a'.repeat(5_000) });
    const medium = makeProject({ id: 'medium', name: 'x', notes: 'a'.repeat(100) });

    expect(sortProjects([small, big, medium], 'size').map((project) => project.id)).toEqual([
      'big',
      'medium',
      'small',
    ]);
  });

  it('does not mutate its input', () => {
    const input = [makeProject({ id: 'a', updatedAt: 1 }), makeProject({ id: 'b', updatedAt: 2 })];
    const before = input.map((project) => project.id);
    sortProjects(input, 'name');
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

describe('pickCoverThumbnail', () => {
  it('returns null for an empty project', () => {
    expect(pickCoverThumbnail(makeProject())).toBeNull();
  });

  it('returns null when no document has a thumbnail', () => {
    const project = makeProject({
      documents: [makeDoc({ addedAt: 1 }), makeDoc({ addedAt: 2 })],
    });
    expect(pickCoverThumbnail(project)).toBeNull();
  });

  it('picks the most-recently-added document that has a thumbnail', () => {
    const project = makeProject({
      documents: [
        makeDoc({ addedAt: 10, thumbnail: 'data:old' }),
        makeDoc({ addedAt: 30, thumbnail: null }),
        makeDoc({ addedAt: 20, thumbnail: 'data:new' }),
      ],
    });
    expect(pickCoverThumbnail(project)).toBe('data:new');
  });

  it('does not depend on document array order', () => {
    const newest = makeDoc({ addedAt: 50, thumbnail: 'data:newest' });
    const older = makeDoc({ addedAt: 5, thumbnail: 'data:older' });
    expect(pickCoverThumbnail(makeProject({ documents: [newest, older] }))).toBe('data:newest');
    expect(pickCoverThumbnail(makeProject({ documents: [older, newest] }))).toBe('data:newest');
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

  it('does not mutate its input', () => {
    const input = [makeDoc({ id: 'a', addedAt: 1 }), makeDoc({ id: 'b', addedAt: 2 })];
    const before = input.map((doc) => doc.id);
    sortDocuments(input, 'rating');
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
