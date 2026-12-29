import { describe, expect, it } from 'vitest';

import type { BrandKitV1 } from './brandKitStore';
import { mergeBrandKits, type BrandKitPart, type PartRelation } from './mergeBrandKits';

const base: BrandKitV1 = { schema: 'gimpshop-brand-kit-v1', id: 'bk-00000000', name: 'Clay House', createdAt: 1, updatedAt: 1, swatches: ['#111111'] };
const where = (given: Partial<Record<BrandKitPart, PartRelation>>) => (part: BrandKitPart): PartRelation => given[part] ?? 'both';

describe('a brand kit changed on two computers', () => {
  it('keeps the colors and font of one and the name of the other', () => {
    const ours = { ...base, updatedAt: 5, swatches: ['#111111', '#222222', '#333333'], fonts: { heading: 'Georgia' } };
    const theirs = { ...base, updatedAt: 9, name: 'Clay House Ltd' };
    expect(mergeBrandKits(ours, theirs, where({ name: 'newer', swatches: 'older', heading: 'older' }))).toEqual({
      kit: { ...ours, name: 'Clay House Ltd', updatedAt: 9 }, changed: ['name'], left: [], leftParts: [],
    });
    // Without a known past, colors are put together, a font only one has is taken, and the other name is said.
    const blind = mergeBrandKits(theirs, ours, where({}));
    expect(blind).toMatchObject({ kit: { name: 'Clay House Ltd', swatches: ['#111111', '#222222', '#333333'], fonts: { heading: 'Georgia' } }, leftParts: ['name'] });
    expect(blind.left[0]).toContain('Clay House');
  });

  it('names colors for which there is no room', () => {
    const many = (from: number) => Array.from({ length: 5 }, (_, index) => `#00000${(from + index).toString()}`);
    const merged = mergeBrandKits({ ...base, swatches: many(0) }, { ...base, swatches: many(4) }, where({}));
    expect(merged.kit.swatches).toHaveLength(8);
    expect(merged.left[0]).toContain('#000008');
  });
});
