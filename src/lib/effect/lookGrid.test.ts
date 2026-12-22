import { describe, expect, it } from 'vitest';

import { groupLooks, nextLookIndex } from './lookGrid';

describe('look groups', () => {
  it('lists each look once: favorites, then saved, then built-in', () => {
    const groups = groupLooks([{ id: 'vivid' }, { id: 'sepia' }], [{ id: 'mine' }, { id: 'yours' }], new Set(['sepia', 'yours', 'gone']));
    expect(groups.map(group => [group.id, group.presets.map(preset => preset.id)])).toEqual([
      ['favorites', ['yours', 'sepia']], ['saved', ['mine']], ['built-in', ['vivid']],
    ]);
    expect(groupLooks([{ id: 'vivid' }], [], new Set()).map(group => group.id)).toEqual(['built-in']);
  });
});

describe('look grid keys', () => {
  // 0 1 / 2   then   3 4 / 5 6 / 7
  const sizes = [3, 5];
  it.each([
    [0, 'ArrowRight', 1], [0, 'ArrowLeft', 0], [7, 'ArrowRight', 7], [2, 'ArrowRight', 3],
    [0, 'ArrowDown', 2], [1, 'ArrowDown', 2], [2, 'ArrowDown', 3], [6, 'ArrowDown', 7], [7, 'ArrowDown', 7],
    [4, 'ArrowUp', 2], [3, 'ArrowUp', 2], [5, 'ArrowUp', 3], [0, 'ArrowUp', null], [1, 'ArrowUp', null],
    [4, 'Home', 0], [0, 'End', 7],
  ] as const)('from %i, %s goes to %s', (from, key, to) => {
    expect(nextLookIndex(sizes, from, key)).toBe(to);
  });
});
