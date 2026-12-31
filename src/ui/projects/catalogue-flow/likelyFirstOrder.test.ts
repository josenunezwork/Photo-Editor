import { describe, expect, it } from 'vitest';
import { glanceAtPixels, likelyFirstOrder, type RunPhoto } from './likelyFirstOrder';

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

  it('puts likely photos first, light ones before heavy and no two of one series, and keeps every photo once', () => {
    const photos: RunPhoto[] = [];
    // Series of ten near-equal shots: 0 and 1 are busy, 2 is plain but too small, 3 to 5 are plain; odd shots are heavy.
    for (let series = 0; series < 6; series++) for (let shot = 0; shot < 10; shot++) photos.push({ id: `${series}-${shot}`,
      glance: { plain: series < 2 ? 0.1 : 0.9 + shot / 1000, traits: [series, shot / 1000] }, pixels: shot % 2 ? 12e6 : 3e6, roomy: series !== 2 });
    photos.push({ id: 'unread', glance: null, pixels: 1, roomy: true });
    const ids = photos.map(photo => photo.id), order = likelyFirstOrder(photos);
    expect(new Set(order.slice(0, 3).map(id => id[0]))).toEqual(new Set(['3', '4', '5']));
    expect(order.slice(0, 15).every(id => /^[345]-[02468]$/.test(id))).toBe(true);
    expect(order.slice(15, 30)).toEqual(ids.filter(id => /^[345]-[13579]$/.test(id)));
    expect(order.slice(30)).toEqual(ids.filter(id => !/^[345]/.test(id)));
  });

  it('takes the plain ones when too few are roomy, and leaves the order alone when nothing is known', () => {
    const one = (id: string, plain: number | null): RunPhoto => ({ id, glance: plain === null ? null : { plain, traits: [0] }, pixels: 1, roomy: false });
    expect(likelyFirstOrder([one('b', 0.1), one('a', 0.9)])).toEqual(['a', 'b']);
    expect(likelyFirstOrder([one('b', null), one('a', null)])).toEqual(['b', 'a']);
  });
});
