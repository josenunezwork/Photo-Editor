import { describe, expect, it } from 'vitest';

import type { ProjectColorTag } from '@/lib/library/types';

import { PROJECT_COLOR_HEX } from './projectColor';

/** Every member of the {@link ProjectColorTag} union, in swatch-row order. */
const ALL_TAGS: ProjectColorTag[] = ['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'gray'];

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
