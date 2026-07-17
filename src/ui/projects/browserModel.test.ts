import { describe, expect, it } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';

import { filterProjects, pickCoverThumbnail, sortProjects } from './browserModel';

function makeDoc(overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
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
  };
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
  it('orders newest-updated first', () => {
    const a = makeProject({ id: 'a', updatedAt: 100 });
    const b = makeProject({ id: 'b', updatedAt: 300 });
    const c = makeProject({ id: 'c', updatedAt: 200 });

    expect(sortProjects([a, b, c]).map((project) => project.id)).toEqual(['b', 'c', 'a']);
  });

  it('does not mutate its input', () => {
    const input = [makeProject({ id: 'a', updatedAt: 1 }), makeProject({ id: 'b', updatedAt: 2 })];
    const before = input.map((project) => project.id);
    sortProjects(input);
    expect(input.map((project) => project.id)).toEqual(before);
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
