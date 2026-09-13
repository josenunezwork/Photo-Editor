import { describe, expect, it } from 'vitest';

import { reconcileProjectColorFilter } from './ProjectsSection';

describe('reconcileProjectColorFilter', () => {
  it('retains selections that still exist and removes only stale color metadata', () => {
    const selected = new Set(['red', 'blue'] as const);
    expect([...reconcileProjectColorFilter(selected, ['blue', 'green'])]).toEqual(['blue']);
  });

  it('clears the filter when its final tag disappears so the grid cannot become unrecoverable', () => {
    expect([...reconcileProjectColorFilter(new Set(['red']), [])]).toEqual([]);
  });
});
