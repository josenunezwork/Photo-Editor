import { describe, expect, it } from 'vitest';

import type { LibraryProject, ProjectColorTag } from '@/lib/library/types';

import { PROJECT_COLOR_TAGS } from '@/model/projectColorTags';

import { PROJECT_COLOR_HEX, usedProjectColorTags } from './projectColor';

/**
 * The canonical list. Comparing the hex map's keys against it is what keeps the
 * UI-owned map and the model-owned list equal, since `src/lib` consumers of the
 * list may not import this bucket (the layering block in `eslint.config.js`).
 */
const ALL_TAGS: readonly ProjectColorTag[] = PROJECT_COLOR_TAGS;

/** Minimal `LibraryProject` factory — only the fields these helpers read. */
function project(id: string, colorTag?: ProjectColorTag): LibraryProject {
  return { id, name: id, createdAt: 0, updatedAt: 0, documents: [], colorTag };
}

describe('PROJECT_COLOR_HEX', () => {
  it('maps every ProjectColorTag to a distinct #rrggbb hex', () => {
    expect(Object.keys(PROJECT_COLOR_HEX).sort()).toEqual([...ALL_TAGS].sort());

    for (const tag of ALL_TAGS) {
      expect(PROJECT_COLOR_HEX[tag]).toMatch(/^#[0-9a-f]{6}$/);
    }

    const hexes = ALL_TAGS.map((tag) => PROJECT_COLOR_HEX[tag]);
    expect(new Set(hexes).size).toBe(ALL_TAGS.length);
  });

  it('preserves the canonical swatch-row ordering', () => {
    expect(Object.keys(PROJECT_COLOR_HEX)).toEqual(ALL_TAGS);
  });
});

describe('usedProjectColorTags', () => {
  it('returns no tags for an empty grid or a grid with no tagged projects', () => {
    expect(usedProjectColorTags([])).toEqual([]);
    expect(usedProjectColorTags([project('a'), project('b')])).toEqual([]);
  });

  it('returns only the tags actually in use, deduplicated', () => {
    const projects = [project('a', 'blue'), project('b', 'red'), project('c', 'blue')];
    expect(usedProjectColorTags(projects)).toEqual(['red', 'blue']);
  });

  it('returns used tags in canonical swatch-row order, not project order', () => {
    const projects = [project('a', 'gray'), project('b', 'red'), project('c', 'green')];
    expect(usedProjectColorTags(projects)).toEqual(['red', 'green', 'gray']);
  });

  it('does not mutate the input array', () => {
    const projects = [project('a', 'blue')];
    const snapshot = [...projects];
    usedProjectColorTags(projects);
    expect(projects).toEqual(snapshot);
  });
});
