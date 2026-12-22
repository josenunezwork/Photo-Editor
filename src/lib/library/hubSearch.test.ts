import { describe, expect, it } from 'vitest';

import { hubSearchResultGroup, searchLibrary, searchLibraryPage, type HubSearchKind } from './hubSearch';
import type { RecentFileEntry } from '@/lib/recent/recent';
import type { LibraryDocumentRef, LibraryProject } from './types';

function doc(overrides: Partial<LibraryDocumentRef> & { title: string }): LibraryDocumentRef {
  return {
    id: `ref-${overrides.title}`,
    width: 100,
    height: 100,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'placeholder', reason: 'remote-pending' },
    addedAt: 1_000,
    ...overrides,
  };
}

function project(overrides: Partial<LibraryProject> & { id: string; name: string }): LibraryProject {
  return {
    createdAt: 1_000,
    updatedAt: 2_000,
    documents: [],
    ...overrides,
  };
}

function recent(name: string, kind: RecentFileEntry['kind'], timestamp: number): RecentFileEntry {
  return { id: `${kind}:${name}`, name, kind, timestamp };
}

describe('searchLibrary', () => {
  it('returns [] for empty or whitespace queries', () => {
    const projects = [project({ id: 'p1', name: 'Sunset' })];
    expect(searchLibrary(projects, '')).toEqual([]);
    expect(searchLibrary(projects, '   ')).toEqual([]);
  });

  it('ranks project-name > document-title > notes matches', () => {
    const projects = [
      project({ id: 'p-notes', name: 'Unrelated', notes: 'a beach shot at dawn' }),
      project({ id: 'p-doc', name: 'Nothing', documents: [doc({ title: 'beach walk' })] }),
      project({ id: 'p-name', name: 'Beach day' }),
    ];

    const results = searchLibrary(projects, 'beach');

    expect(results.map((r) => ({ kind: r.kind, projectId: r.kind === 'recent' ? null : r.projectId }))).toEqual([
      { kind: 'project', projectId: 'p-name' },
      { kind: 'document', projectId: 'p-doc' },
      { kind: 'project', projectId: 'p-notes' },
    ]);
    // Scores must strictly descend across tiers.
    expect(results[0].score).toBeGreaterThan(results[1].score);
    expect(results[1].score).toBeGreaterThan(results[2].score);
  });

  it('prefers a name hit over a notes hit within the same project (one row)', () => {
    const projects = [project({ id: 'p1', name: 'Beach', notes: 'beach beach beach' })];
    const results = searchLibrary(projects, 'beach');

    expect(results).toHaveLength(1);
    expect(results[0].kind).toBe('project');
    expect(results[0].titleRanges).toEqual([[0, 5]]);
    expect(results[0].snippet).toBeUndefined();
  });

  it('extracts a ±40-char notes snippet and rebases ranges to it', () => {
    const prefix = 'x'.repeat(100);
    const notes = `${prefix}TARGET tail`;
    const projects = [project({ id: 'p1', name: 'Unrelated', notes })];

    const results = searchLibrary(projects, 'target');

    expect(results).toHaveLength(1);
    const [{ snippet, snippetRanges }] = results;
    expect(snippet).toBeDefined();
    // The window starts 40 chars before the first matched char (index 100).
    expect(snippet).toBe(notes.slice(60, 140));
    expect(snippetRanges).toEqual([[40, 46]]);
    // The rebased range points at "TARGET" inside the snippet.
    const [start, end] = snippetRanges![0];
    expect(snippet!.slice(start, end)).toBe('TARGET');
  });

  it('breaks score ties by owning updatedAt descending', () => {
    const projects = [
      project({ id: 'older', name: 'Sunset', updatedAt: 1_000 }),
      project({ id: 'newer', name: 'Sunset', updatedAt: 5_000 }),
    ];

    const results = searchLibrary(projects, 'Sunset');

    expect(results.map((r) => r.kind === 'recent' ? null : r.projectId)).toEqual(['newer', 'older']);
  });

  it('caps results at 20', () => {
    const projects = Array.from({ length: 30 }, (_, i) =>
      project({ id: `p${i}`, name: `Sunset ${i}` }),
    );

    expect(searchLibrary(projects, 'sunset')).toHaveLength(20);
  });

  it('is case-insensitive and matches unicode content', () => {
    const projects = [
      project({ id: 'p1', name: 'CAFÉ Münchën', documents: [doc({ title: 'Ölgemälde' })] }),
    ];

    expect(searchLibrary(projects, 'café').map((r) => r.kind === 'recent' ? null : r.projectId)).toContain('p1');
    expect(searchLibrary(projects, 'CAFÉ')).toHaveLength(1);
    expect(searchLibrary(projects, 'ölgemälde').some((r) => r.kind === 'document')).toBe(true);
  });

  it('surfaces the owning project name on document rows', () => {
    const projects = [
      project({ id: 'p1', name: 'Holiday', documents: [doc({ title: 'palm tree' })] }),
    ];

    const [result] = searchLibrary(projects, 'palm');
    if (result?.kind !== 'document') throw new Error('Expected document result');
    expect(result.refId).toBe('ref-palm tree');
    expect(result.projectName).toBe('Holiday');
  });

  it('finds recent entries by name or file type without collapsing same-name contexts', () => {
    const entries = [recent('Beach.psd', 'image', 3_000), recent('Beach.psd', 'project', 2_000)];
    const results = searchLibrary([], 'beach', entries);
    expect(results.map((result) => result.kind)).toEqual(['recent', 'recent']);
    expect(results.map((result) => result.kind === 'recent' ? result.recentKind : null)).toEqual(['image', 'project']);
    expect(results.map((result) => result.kind === 'recent' ? result.recentEntry.id : null)).toEqual(['image:Beach.psd', 'project:Beach.psd']);
    expect(searchLibrary([], 'project', entries).map((result) => result.kind === 'recent' ? result.recentEntry.id : null)).toEqual(['project:Beach.psd']);
  });

  it('ranks recents below project and document title hits and applies the shared cap deterministically', () => {
    const projects = [project({ id: 'project', name: 'Sunset', documents: [doc({ title: 'Sunset edit' })] })];
    const entries = Array.from({ length: 24 }, (_, index) => recent(`Sunset ${index}`, 'image', index));
    const results = searchLibrary(projects, 'sunset', entries);
    expect(results).toHaveLength(20);
    expect(results.slice(0, 2).map((result) => result.kind)).toEqual(['project', 'document']);
    expect(results.slice(2).every((result) => result.kind === 'recent')).toBe(true);
    expect(results[2]?.score).toBeGreaterThanOrEqual(results[3]?.score ?? 0);
    expect(searchLibrary(projects, 'sunset', entries).map((result) => result.title)).toEqual(results.map((result) => result.title));
  });
});

describe('searchLibrary recent kind matching', () => {
  it('does not match a recent row on a mid-word substring of its kind', () => {
    const entries: RecentFileEntry[] = [{ id: 'export:final.webp', name: 'final.webp', kind: 'export', timestamp: 1 }];
    expect(searchLibrary([], 'port', entries)).toEqual([]);
  });

  it('lists a recent for its kind only on the whole kind word, and says so', () => {
    const entries = [recent('Q1.zz', 'export', 2), recent('Q2.zz', 'image', 1)];
    for (const prefix of ['e', 'ex', 'exp', 'expor', 'i', 'im', 'imag', 'proj']) {
      expect(searchLibrary([], prefix, entries)).toEqual([]);
    }
    const [byKind] = searchLibrary([], 'Export', entries);
    expect(byKind).toMatchObject({ kind: 'recent', recentKind: 'export', kindOnly: true, titleRanges: [] });
    expect(searchLibrary([], 'image', entries).map((result) => result.title)).toEqual(['Q2.zz']);
  });

  it('keeps name matches unchanged and unflagged when the name also matches', () => {
    const entries = [recent('export draft.webp', 'export', 2), recent('expo.png', 'image', 1)];
    const results = searchLibrary([], 'exp', entries);
    expect(results.map((result) => result.title).sort()).toEqual(['expo.png', 'export draft.webp']);
    expect(results.some((result) => result.kind === 'recent' && result.kindOnly)).toBe(false);
    const [both] = searchLibrary([], 'export', entries);
    expect(both).toMatchObject({ title: 'export draft.webp', titleRanges: [[0, 6]] });
    expect(both?.kind === 'recent' && both.kindOnly).toBeFalsy();
  });
});

describe('searchLibrary notes-only projects', () => {
  it('marks a project found only through its notes, and not one found by name', () => {
    const results = searchLibrary([
      project({ id: 'by-notes', name: 'Unrelated', notes: 'harbor shoot' }),
      project({ id: 'by-name', name: 'Harbor', notes: 'harbor harbor' }),
    ], 'harbor');
    expect(results.map((result) => [result.kind === 'project' ? result.projectId : null, result.kind === 'project' ? result.notesOnly : null]))
      .toEqual([['by-name', undefined], ['by-notes', true]]);
  });
});

describe('searchLibraryPage', () => {
  it('reports the full match total alongside the capped page', () => {
    const projects = Array.from({ length: 30 }, (_, i) =>
      project({ id: `p${i}`, name: `Sunset ${i}` }),
    );

    const page = searchLibraryPage(projects, 'sunset');
    expect(page.results).toHaveLength(20);
    expect(page.total).toBe(30);
  });

  it('keeps searchLibrary byte-identical to the page it caps', () => {
    const projects = Array.from({ length: 30 }, (_, i) =>
      project({ id: `p${i}`, name: `Sunset ${i}` }),
    );
    expect(searchLibrary(projects, 'sunset')).toEqual(searchLibraryPage(projects, 'sunset').results);

    const entries = [recent('Beach.psd', 'image', 3_000), recent('Beach.psd', 'project', 2_000)];
    expect(searchLibrary([], 'beach', entries)).toEqual(
      searchLibraryPage([], 'beach', entries).results,
    );
  });

  it('reports a total equal to the page when nothing was cut', () => {
    const projects = Array.from({ length: 3 }, (_, i) =>
      project({ id: `p${i}`, name: `Sunset ${i}` }),
    );

    const page = searchLibraryPage(projects, 'sunset');
    expect(page.total).toBe(3);
    expect(page.total).toBe(page.results.length);
  });

  it('returns a zero total for an empty query', () => {
    const projects = [project({ id: 'p1', name: 'Sunset' })];
    expect(searchLibraryPage(projects, '')).toEqual({ results: [], total: 0, kindTotals: { project: 0, document: 0, recent: 0, notes: 0 } });
    expect(searchLibraryPage(projects, '   ')).toEqual({ results: [], total: 0, kindTotals: { project: 0, document: 0, recent: 0, notes: 0 } });
  });

  it('filters the complete ranked corpus before applying the page cap', () => {
    const projects = Array.from({ length: 25 }, (_, index) => project({
      id: `p${index}`,
      name: `Sunset project ${index}`,
      documents: [doc({ id: `d${index}`, title: `Sunset document ${index}` })],
    }));

    const page = searchLibraryPage(projects, 'sunset', [], 'document');
    expect(page.results).toHaveLength(20);
    expect(page.results.every((result) => result.kind === 'document')).toBe(true);
    expect(page.total).toBe(25);
    expect(page.kindTotals).toEqual({ project: 25, document: 25, recent: 0, notes: 0 });
  });

  it('returns a larger requested page without changing the full match total', () => {
    const projects = Array.from({ length: 45 }, (_, index) => project({
      id: `p${index}`,
      name: `Sunset ${index}`,
    }));

    const page = searchLibraryPage(projects, 'sunset', [], 'project', 40);

    expect(page.results).toHaveLength(40);
    expect(page.total).toBe(45);
  });

  it('matches documents by stored SKU, product handle, or product title in hub search', () => {
    const projects = [
      project({
        id: 'cat-1',
        name: 'Shop Catalogue',
        documents: [
          doc({
            id: 'd-locker',
            title: 'IMG_0042',
            product: {
              sku: '61362GY-A',
              handle: 'standard-metal-locker',
              title: 'Standard Metal Locker Gray',
            },
          }),
          doc({ id: 'd-other', title: 'IMG_0099' }),
        ],
      }),
    ];

    const bySku = searchLibrary(projects, '61362GY');
    expect(bySku).toHaveLength(1);
    expect(bySku[0]).toMatchObject({
      kind: 'document',
      projectId: 'cat-1',
      refId: 'd-locker',
      title: 'IMG_0042',
    });
    expect(bySku[0]?.snippet).toContain('61362GY-A');
  });
});

describe('searchLibraryPage group totals', () => {
  const projects = [
    ...Array.from({ length: 25 }, (_, i) => project({ id: `n${i}`, name: `Client ${i}`, notes: 'harbor reshoot', updatedAt: 9_000 })),
    project({ id: 'h', name: 'Harbor', documents: [doc({ title: 'Harbor front' }), doc({ title: 'Harbor back' })] }),
  ];
  const entries = [recent('harbor.png', 'image', 1)];

  it('counts for every kind exactly the rows its group holds, and the kinds add up to All', () => {
    const page = searchLibraryPage(projects, 'harbor', entries);
    expect(page.kindTotals).toEqual({ project: 1, document: 2, recent: 1, notes: 25 });
    expect(page.total).toBe(29);
    for (const kind of ['project', 'document', 'recent', 'notes'] satisfies HubSearchKind[]) {
      const narrowed = searchLibraryPage(projects, 'harbor', entries, kind, 100);
      expect(narrowed.results).toHaveLength(page.kindTotals[kind]);
      expect(narrowed.results.every((result) => hubSearchResultGroup(result) === kind)).toBe(true);
    }
  });

  it('cuts the page in the order the groups are listed, so notes never push out a name hit', () => {
    const { results } = searchLibraryPage(projects, 'harbor', entries);
    expect(results.slice(0, 4).map(hubSearchResultGroup)).toEqual(['project', 'document', 'document', 'recent']);
    expect(results.slice(4).every((result) => hubSearchResultGroup(result) === 'notes')).toBe(true);
  });
});

describe('searchLibrary as a person types', () => {
  const titles = (projects: LibraryProject[], query: string, entries: RecentFileEntry[] = []) =>
    searchLibrary(projects, query, entries).map((result) => result.title);

  it('finds the words in any order and as prefixes, highlighting each', () => {
    const projects = [project({ id: 'p', name: 'Red metal lockers', documents: [doc({ title: 'front_harbor.jpg' })] })];
    const [hit] = searchLibrary(projects, 'lock red');
    expect(hit).toMatchObject({ title: 'Red metal lockers', titleRanges: [[0, 3], [10, 14]] });
    expect(titles(projects, 'harbor fr')).toEqual(['front_harbor.jpg']);
    expect(titles(projects, 'lock blue')).toEqual([]);
    expect(titles(projects, 'ockers red')).toEqual([]);
  });

  it('ranks the whole name first, then the words in the order typed', () => {
    expect(titles([
      project({ id: 'a', name: 'Lockers summer', updatedAt: 9_000 }),
      project({ id: 'b', name: 'Summer lockers 2025', updatedAt: 8_000 }),
      project({ id: 'c', name: 'Summer lockers', updatedAt: 1_000 }),
    ], 'summer lockers')).toEqual(['Summer lockers', 'Summer lockers 2025', 'Lockers summer']);
  });

  it('lists a project in use before an equal archived one', () => {
    expect(titles([
      project({ id: 'old', name: 'Winter 25', updatedAt: 9_000, archivedAt: 9_000 }),
      project({ id: 'now', name: 'Winter catalogue', updatedAt: 1_000 }),
    ], 'winter')).toEqual(['Winter catalogue', 'Winter 25']);
  });

  it('finds notes by the text typed, not by initials scattered through the prose', () => {
    const projects = [project({ id: 'p', name: 'Zed', notes: 'Call about returns.\nReshoot the lockers' })];
    expect(titles(projects, 'car')).toEqual([]);
    expect(titles(projects, 'returns. reshoot')).toEqual(['Zed']);
    const [hit] = searchLibrary(projects, 'lockers reshoot');
    expect(hit!.snippetRanges!.map(([start, end]) => hit!.snippet!.slice(start, end))).toEqual(['Reshoot', 'lockers']);
  });

  it('finds names typed without their accents or the spaces macOS puts in them', () => {
    const decomposed = 'Cafe\u0301 menu';
    const [hit] = searchLibrary([project({ id: 'p', name: decomposed })], 'caf\u00e9');
    expect(hit!.titleRanges.map(([start, end]) => decomposed.slice(start, end))).toEqual(['Cafe\u0301']);
    expect(titles([project({ id: 'p', name: 'Caf\u00e9 menu' })], 'cafe menu')).toEqual(['Caf\u00e9 menu']);
    expect(titles([], '3.04 PM', [recent('Shot 3.04\u202fPM.png', 'image', 1)])).toHaveLength(1);
  });

  const library = [
    project({ id: 'h', name: 'Harbor', documents: [doc({ title: 'IMG_1' })] }),
    project({ id: 'z', name: 'Zed', notes: 'a project for later', documents: [doc({ title: 'Harbor front' })] }),
    project({ id: 'arch', name: 'Old', archivedAt: 1, documents: [doc({ title: 'Hidden' })] }),
  ];

  it('treats a kind word beside other words as naming the kind', () => {
    expect(titles(library, 'harbor project')).toEqual(['Harbor']);
    expect(titles(library, 'harbor photos')).toEqual(['Harbor front', 'IMG_1']);
    expect(titles([], 'final export', [recent('final.webp', 'export', 1), recent('final.png', 'image', 2)])).toEqual(['final.webp']);
  });

  it('lists the whole kind for its word alone, once per project, unless something is so named', () => {
    expect(titles(library, 'photos')).toEqual(['IMG_1', 'Harbor front']);
    expect(searchLibraryPage(library, 'project').kindTotals).toEqual({ project: 3, document: 0, recent: 0, notes: 0 });
    expect(titles(library, 'project').at(-1)).toBe('Old');
    expect(titles(library, 'phot')).toEqual([]);
    const named = [...library, project({ id: 'x', name: 'Big', documents: [doc({ title: 'Project shot' })] })];
    expect(titles(named, 'project')).toEqual(['Project shot', 'Zed']);
    expect(titles([], 'photo', [recent('a.png', 'image', 1), recent('b.webp', 'export', 2)])).toEqual(['a.png']);
  });
});
