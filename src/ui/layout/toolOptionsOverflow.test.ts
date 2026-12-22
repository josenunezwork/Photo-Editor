import { describe, expect, it } from 'vitest';

import { toolOptionsBarCopy } from './toolOptionsBarCopy';
import { movableOptionGroups, nextOverflow, TOOL_OPTIONS_OVERFLOW_ORDER, type ToolOptionsGroupId } from './toolOptionsOverflow';

const measure = (needed: number, available: number, widths: Partial<Record<ToolOptionsGroupId, number>> = {}, pinned: ToolOptionsGroupId[] = []) => ({
  available,
  gap: 8,
  isPinned: (id: ToolOptionsGroupId) => pinned.includes(id),
  moreWidth: 60,
  needed,
  widthOf: (id: ToolOptionsGroupId) => widths[id],
});

describe('tool options overflow order', () => {
  it('names each group once, so the rendered groups alone identify the family', () => {
    const all = Object.values(TOOL_OPTIONS_OVERFLOW_ORDER).flat();
    expect(new Set(all).size).toBe(all.length);
    for (const id of all) {
      expect(toolOptionsBarCopy.moreGroupLabels[id], id).toMatch(/\S/u);
    }
  });

  it('lets Subject and Background leave a selection bar whole, instead of being cut beside More', () => {
    expect(Object.values(TOOL_OPTIONS_OVERFLOW_ORDER).flat()).toContain('selection-subject');
    expect(toolOptionsBarCopy.moreGroupLabels['selection-subject']).toBe('Select');
  });

  it('lets the rarely changed paint settings leave first and keeps size in the bar', () => {
    expect(TOOL_OPTIONS_OVERFLOW_ORDER.paint.slice(0, 6)).toEqual([
      'paint-guide',
      'paint-pressure',
      'paint-source-guide',
      'paint-smoothing',
      'paint-spacing',
      'paint-symmetry',
    ]);
    // Opacity and hardness are the last to go; size and the tip never do.
    expect(TOOL_OPTIONS_OVERFLOW_ORDER.paint.slice(-2)).toEqual(['paint-opacity', 'paint-hardness']);
    expect(Object.values(TOOL_OPTIONS_OVERFLOW_ORDER).flat().some((id) => /size$|tip$/u.test(id) && id.startsWith('paint'))).toBe(false);
    // The words themselves and their size never leave the Text bar.
    expect(TOOL_OPTIONS_OVERFLOW_ORDER.text).not.toContain('text-content');
    expect(TOOL_OPTIONS_OVERFLOW_ORDER.text[0]).toBe('text-guide');
    expect(TOOL_OPTIONS_OVERFLOW_ORDER.text.slice(-2)).toEqual(['text-font', 'text-color']);
  });

  it('orders the rendered groups by the list, whatever order they render in', () => {
    expect(movableOptionGroups(new Set<ToolOptionsGroupId>(['paint-hardness', 'paint-flow', 'paint-smoothing']))).toEqual([
      'paint-smoothing',
      'paint-flow',
      'paint-hardness',
    ]);
  });
});

describe('nextOverflow', () => {
  const movable: ToolOptionsGroupId[] = ['paint-smoothing', 'paint-spacing', 'paint-flow'];

  it('moves the next group in the list out while the row is wider than the bar', () => {
    expect(nextOverflow(movable, [], measure(1000, 900))).toEqual(['paint-smoothing']);
    expect(nextOverflow(movable, ['paint-smoothing'], measure(1000, 900))).toEqual(['paint-smoothing', 'paint-spacing']);
    expect(nextOverflow(movable, movable, measure(1000, 900))).toEqual(movable);
  });

  it('skips the group a person is using', () => {
    expect(nextOverflow(movable, [], measure(1000, 900, {}, ['paint-smoothing']))).toEqual(['paint-spacing']);
  });

  it('brings the last group out back only when its measured width fits', () => {
    const out: ToolOptionsGroupId[] = ['paint-smoothing', 'paint-spacing'];
    expect(nextOverflow(movable, out, measure(700, 900, { 'paint-spacing': 150 }))).toEqual(['paint-smoothing']);
    expect(nextOverflow(movable, out, measure(800, 900, { 'paint-spacing': 150 }))).toEqual(out);
    // Never measured in the bar: stays out rather than guessing.
    expect(nextOverflow(movable, out, measure(100, 900))).toEqual(out);
  });

  it('counts the More button it removes when the last group comes back', () => {
    // 700 + 8 + 80 = 788 is wider than 760, but the 60 px More button goes too.
    expect(nextOverflow(movable, ['paint-smoothing'], measure(700, 760, { 'paint-smoothing': 80 }))).toEqual([]);
    expect(nextOverflow(movable, ['paint-smoothing'], measure(750, 760, { 'paint-smoothing': 80 }))).toEqual(['paint-smoothing']);
    // With two out, the More button stays, so it frees nothing.
    expect(nextOverflow(movable, ['paint-smoothing', 'paint-spacing'], measure(700, 760, { 'paint-spacing': 80 }))).toEqual(['paint-smoothing', 'paint-spacing']);
  });

  it('forgets a group that is no longer rendered', () => {
    expect(nextOverflow(['paint-flow'], ['paint-symmetry', 'paint-flow'], measure(100, 900))).toEqual(['paint-flow']);
  });
});
