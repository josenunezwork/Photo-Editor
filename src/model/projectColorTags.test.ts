import { describe, expect, it } from 'vitest';

import type { ProjectColorTag } from '@/lib/library/types';
import { PROJECT_COLOR_TAGS, PROJECT_COLOR_TAG_SET } from '@/model/projectColorTags';

/**
 * A total record over the union: adding a member to `ProjectColorTag` without
 * adding it here is a type error, so the union can never grow past the list
 * silently. The values are the swatch-row order the list must also have.
 */
const EVERY_TAG_IN_SWATCH_ORDER: Record<ProjectColorTag, number> = {
  red: 0,
  orange: 1,
  yellow: 2,
  green: 3,
  blue: 4,
  purple: 5,
  pink: 6,
  gray: 7,
};

describe('the canonical project color-tag list', () => {
  it('names every member of the ProjectColorTag union, in swatch-row order', () => {
    const expected = Object.entries(EVERY_TAG_IN_SWATCH_ORDER)
      .sort(([, a], [, b]) => a - b)
      .map(([tag]) => tag);
    expect([...PROJECT_COLOR_TAGS]).toEqual(expected);
  });

  it('has no duplicate, so the set and the list agree', () => {
    expect(PROJECT_COLOR_TAG_SET.size).toBe(PROJECT_COLOR_TAGS.length);
    for (const tag of PROJECT_COLOR_TAGS) expect(PROJECT_COLOR_TAG_SET.has(tag)).toBe(true);
  });
});
