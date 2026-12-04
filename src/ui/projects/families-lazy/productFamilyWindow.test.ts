import { describe, expect, it } from 'vitest';
import { buildProductFamilyLayout, selectProductFamilyRows, productFamilyRevealOffset } from './productFamilyWindow';

const photos = (count: number, prefix = '') => Array.from({ length: count }, (_, i) => ({ id: `${prefix}${i}` }));
const section = (count: number, id = 'a', top = 40, width = 1024) => ({ id, photos: photos(count, id), top, width, tileHeight: 184, gap: 8 });

describe('product family row window', () => {
  it('wraps at the exact width boundary and resets wrapping for every section', () => {
    const layout = buildProductFamilyLayout([section(7), section(2, 'b', 500), section(0, 'loose', 800)], 168);
    expect(layout.rows.map(row => [row.sectionId, row.start, row.end, row.top])).toEqual([
      ['a', 0, 5, 40], ['a', 5, 7, 232], ['b', 0, 2, 500],
    ]);
    expect(buildProductFamilyLayout([section(7, 'a', 0, 1048)], 168).rows[0]!.end).toBe(6);
    expect(layout.heights.get('a')).toBe(376);
    expect(layout.heights.get('loose')).toBe(0);
  });
  it('unions visible rows and noncontiguous pins without duplicates in projection order', () => {
    const layout = buildProductFamilyLayout([section(1000)], 168);
    const rows = selectProductFamilyRows(layout, { top: 600, height: 600 }, ['a0', 'a999', 'a999']);
    expect(rows[0]!.start).toBe(0);
    expect(rows.at(-1)!.end).toBe(1000);
    expect(new Set(rows).size).toBe(rows.length);
    expect(rows.reduce((n, row) => n + row.end - row.start, 0)).toBeLessThanOrEqual(80);
  });
  it.each([0, 1, 96, 97, 1000])('bounds the unmeasured bootstrap with %i photos and keeps pins', count => {
    const layout = buildProductFamilyLayout([section(count, 'a', 0, 0)], 168);
    const rows = selectProductFamilyRows(layout, null, ['a999']);
    expect(rows.reduce((n, row) => n + row.end - row.start, 0)).toBe(Math.min(96, count));
    if (count === 1000) expect(rows.at(-1)!.end).toBe(1000);
  });
  it('retains all occurrences of ambiguous pinned IDs and ignores removed IDs', () => {
    const layout = buildProductFamilyLayout([section(1), { ...section(1, 'b', 5000), photos: [{ id: 'a0' }] }], 168);
    expect(selectProductFamilyRows(layout, { top: 2000, height: 10 }, ['a0', 'missing'])).toHaveLength(2);
  });
  it('computes nearest, center, start and end against the usable viewport and clamps at zero', () => {
    const row = { top: 1000, height: 184 };
    const viewport = { top: 100, height: 608 };
    expect(productFamilyRevealOffset(row, viewport, 'nearest')).toBe(576);
    expect(productFamilyRevealOffset(row, viewport, 'center')).toBe(788);
    expect(productFamilyRevealOffset(row, viewport, 'start')).toBe(1000);
    expect(productFamilyRevealOffset(row, viewport, 'end')).toBe(576);
    expect(productFamilyRevealOffset({ top: 2, height: 10 }, viewport, 'center')).toBe(0);
    expect(productFamilyRevealOffset({ top: 200, height: 184 }, viewport, 'nearest')).toBe(100);
  });
});
