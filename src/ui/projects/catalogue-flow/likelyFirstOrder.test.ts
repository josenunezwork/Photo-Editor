import { describe, expect, it } from 'vitest';
import { FIRST_PICKS, glanceAtPixels, likelyFirstOrder, type PhotoGlance } from './likelyFirstOrder';

const picture = (paint: (x: number, y: number) => number, size = 16) => {
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) data.fill(paint(x, y), (y * size + x) * 4, (y * size + x) * 4 + 3);
  return { width: size, height: size, data };
};

describe('likelyFirstOrder', () => {
  it('reads a plain edge as plain whatever stands in the middle, and a striped edge as not', () => {
    expect(glanceAtPixels(picture((x, y) => x > 5 && x < 11 && y > 5 && y < 11 ? 10 : 230))!.plain).toBeCloseTo(1);
    expect(glanceAtPixels(picture(x => x % 2 ? 0 : 255))!.plain).toBe(0);
  });

  it('puts likely photos first, no two of one series while another is left, and keeps every photo once', () => {
    const glances = new Map<string, PhotoGlance>();
    const ids: string[] = [];
    // Series of ten near-equal shots: 0 and 1 are busy, 2 is plain but too small, 3 to 5 are plain.
    for (let series = 0; series < 6; series++) for (let shot = 0; shot < 10; shot++) {
      const id = `${series}-${shot}`;
      ids.push(id);
      glances.set(id, { plain: series < 2 ? 0.1 : 0.9 + shot / 1000, traits: [series, shot / 1000] });
    }
    ids.push('unread');
    const order = likelyFirstOrder(ids, glances, id => !id.startsWith('2'));
    expect(new Set(order.slice(0, 3).map(id => id[0]))).toEqual(new Set(['3', '4', '5']));
    expect(order.slice(0, 30).every(id => /^[345]/.test(id))).toBe(true);
    expect(order.slice(30)).toEqual(ids.filter(id => !/^[345]/.test(id)));
    expect(order.slice(FIRST_PICKS, 30)).toEqual(ids.filter(id => order.slice(FIRST_PICKS, 30).includes(id)));
    expect([...order].sort()).toEqual([...ids].sort());
  });

  it('leaves the order alone when nothing is known', () => {
    expect(likelyFirstOrder(['b', 'a'], new Map())).toEqual(['b', 'a']);
  });
});
