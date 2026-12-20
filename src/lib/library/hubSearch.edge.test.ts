import { describe, expect, it } from 'vitest';

import { searchLibrary, searchLibraryPage } from './hubSearch';
import type { LibraryDocumentRef, LibraryProject } from './types';
import { filterProjectsByColor, projectLocalStorageBytes, sortProjects } from '@/ui/projects/browserModel';

function makeDoc(overrides: Partial<LibraryDocumentRef> & { id: string; title: string }): LibraryDocumentRef {
  return {
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1_000,
    source: { kind: 'placeholder', reason: 'remote-pending' },
    ...overrides,
  };
}

function makeProject(overrides: Partial<LibraryProject> & { id: string; name: string }): LibraryProject {
  return {
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [],
    ...overrides,
  };
}

describe('hubSearch edge cases and odd characters', () => {
  // Defect: src/lib/command/commandPaletteCore.ts:126-176 computes highlight indices against text.toLowerCase()
  // without mapping back to original UTF-16 indices; Turkish 'İ' expands to 'i\u0307' (+1 unit), shifting ranges.
  it.fails('keeps highlight ranges aligned with original title indices when toLowerCase expands UTF-16 length (Turkish İ)', () => {
    const title = 'İstanbul Shoot';
    const projects = [makeProject({ id: 'tr', name: title })];

    const results = searchLibrary(projects, 'Shoot');

    expect(results).toHaveLength(1);
    const ranges = results[0]!.titleRanges;
    expect(ranges.length).toBeGreaterThan(0);
    const highlighted = ranges.map(([start, end]) => title.slice(start, end)).join('');
    expect(highlighted).toBe('Shoot');
    for (const [start, end] of ranges) {
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeLessThanOrEqual(title.length);
    }
  });

  it('matches names containing regex metacharacters, brackets, quotes and emoji literally', () => {
    const projects = [
      makeProject({ id: 'rx', name: 'SKU [A+B].*(1)? $100 ^final$' }),
      makeProject({ id: 'em', name: '📸 Studio — Day #1' }),
    ];

    expect(searchLibrary(projects, '[A+B].*(1)?').map((r) => r.kind === 'project' ? r.projectId : null)).toEqual(['rx']);
    expect(searchLibrary(projects, '$100 ^final$').map((r) => r.kind === 'project' ? r.projectId : null)).toEqual(['rx']);
    expect(searchLibrary(projects, '📸').map((r) => r.kind === 'project' ? r.projectId : null)).toEqual(['em']);
  });

  it('excludes deleted projects even when also archived, and finds archived projects by name/notes while hiding their documents', () => {
    const projects = [
      makeProject({
        id: 'archived',
        name: 'Winter Archive',
        notes: 'Contains rare velvet jacket notes',
        archivedAt: 3_000,
        documents: [makeDoc({ id: 'd-arch', title: 'Hidden Archived Photo' })],
      }),
      makeProject({
        id: 'archived-then-deleted',
        name: 'Winter Trashed',
        archivedAt: 3_000,
        deletedAt: 4_000,
        documents: [makeDoc({ id: 'd-del', title: 'Trashed Photo' })],
      }),
    ];

    const byName = searchLibrary(projects, 'Winter');
    expect(byName).toHaveLength(1);
    expect(byName[0]).toMatchObject({ kind: 'project', projectId: 'archived', archived: true });

    const byNotes = searchLibrary(projects, 'velvet');
    expect(byNotes).toHaveLength(1);
    expect(byNotes[0]).toMatchObject({ kind: 'project', projectId: 'archived', archived: true });

    expect(searchLibrary(projects, 'Hidden Archived Photo')).toEqual([]);
    expect(searchLibrary(projects, 'Trashed Photo')).toEqual([]);
  });

  it('handles empty, single, and limit-below-page-size searches cleanly', () => {
    expect(searchLibraryPage([], 'anything')).toEqual({
      results: [],
      total: 0,
      kindTotals: { project: 0, document: 0, recent: 0 },
    });

    const one = [makeProject({ id: 'only', name: 'Solo' })];
    const page = searchLibraryPage(one, 'solo', [], 'all', 1);
    expect(page.total).toBe(1);
    expect(page.results).toHaveLength(1);
  });
});

describe('project sort and filter edge cases', () => {
  it('handles empty and single-project lists across every sort order', () => {
    for (const order of ['needs-you', 'updated', 'name', 'created', 'size'] as const) {
      expect(sortProjects([], order)).toEqual([]);
      const one = [makeProject({ id: 'one', name: 'Only' })];
      expect(sortProjects(one, order).map((p) => p.id)).toEqual(['one']);
    }
  });

  it('treats desktop folder-linked projects as known metadata-only size ahead of unknown legacy snapshot projects', () => {
    const folderLinked = makeProject({
      id: 'folder-proj',
      name: 'Folder',
      updatedAt: 100,
      documents: [makeDoc({
        id: 'f1',
        title: 'ring.jpg',
        source: { kind: 'folder', grantId: '0123456789abcdef0123456789abcdef', path: 'ring.jpg' },
      })],
    });
    const zeroSizeSnapshot = makeProject({
      id: 'zero-snap',
      name: 'Zero',
      updatedAt: 999,
      documents: [makeDoc({
        id: 'z1',
        title: 'zero.jpg',
        source: { kind: 'snapshot', tileDocumentId: 'tile-zero' },
        storageBytes: 0,
      })],
    });

    expect(projectLocalStorageBytes(folderLinked)).toBeGreaterThan(0);
    expect(projectLocalStorageBytes(zeroSizeSnapshot)).toBeNull();
    expect(sortProjects([zeroSizeSnapshot, folderLinked], 'size').map((p) => p.id)).toEqual([
      'folder-proj',
      'zero-snap',
    ]);
  });

  it('filters out all untagged projects when any color tag is active and keeps order deterministic', () => {
    const projects = [
      makeProject({ id: 'a', name: 'A' }),
      makeProject({ id: 'b', name: 'B', colorTag: 'green' }),
    ];
    expect(filterProjectsByColor(projects, new Set(['red']))).toEqual([]);
    expect(filterProjectsByColor(projects, new Set(['green'])).map((p) => p.id)).toEqual(['b']);
  });
});
