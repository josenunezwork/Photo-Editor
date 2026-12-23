import { describe, expect, it } from 'vitest';
import { holdReason, pairedInterval, refuseHeldOut, shareInterval } from './realPhotoScoreboard';

const photos = (count: number, value: (i: number) => number, cluster: (i: number) => string = String) =>
  Array.from({ length: count }, (_, i) => ({ cluster: cluster(i), value: value(i) }));

describe('real photo scoreboard intervals', () => {
  it('gives the Wilson 90% interval for separate products', () => {
    const half = shareInterval(photos(100, i => i % 2))!;
    expect(half.share).toBe(0.5);
    expect(half.low).toBeCloseTo(0.4184, 3);
    expect(half.high).toBeCloseTo(0.5816, 3);
  });

  it('does not count two photos of one product as two pieces of evidence', () => {
    const apart = shareInterval(photos(100, i => Number(i < 50)))!;
    const twins = shareInterval(photos(100, i => Number(i < 50), i => String(i >> 1)))!;
    expect(twins.share).toBe(apart.share);
    expect(twins.high - twins.low).toBeGreaterThan(1.35 * (apart.high - apart.low));
  });

  it('keeps an honest bound when nothing failed', () => {
    const { share, low, high } = shareInterval(photos(20, () => 1))!;
    expect(share).toBe(1);
    expect(high).toBeCloseTo(1, 9);
    expect(low).toBeCloseTo(0.881, 3);
    expect(shareInterval([])).toBeNull();
  });

  it('pairs the same photos of two runs', () => {
    const rows = photos(200, i => i).map(({ cluster }, i) => ({ cluster, before: Number(i >= 20), after: Number(i >= 8) }));
    const result = pairedInterval(rows)!;
    expect(result.difference).toBeCloseTo(0.06, 6);
    expect(result.low).toBeCloseTo(0.0323, 3);
    expect(result.detectable).toBeCloseTo(0.0419, 3);
    const unchanged = pairedInterval(rows.map(row => ({ ...row, after: row.before })))!;
    expect(unchanged.difference).toBe(0);
    expect([unchanged.low, unchanged.high]).toEqual([-unchanged.high, expect.closeTo(0.0149, 3)]);
    expect(unchanged.detectable).toBeCloseTo(0.0225, 3);
  });

  it('refuses every spelling of a held-out path', () => {
    for (const path of ['/a/heldout/b.jpg', '/a/held-out', '/a/hold_out/x', '/a/Holdout-fixtures/x', 'full-HELD out']) expect(() => refuseHeldOut(path)).toThrow('held-out');
    expect(refuseHeldOut('/a/held/out.jpg')).toBe('/a/held/out.jpg');
  });

  it('names the person check for a photo that only it held, not what Prepare said before Method made the picture', () => {
    const held = { reasons: ['room-scene:lifestyle-source'], prepareReasons: ['overlay-text'], methodReasons: [] };
    expect(holdReason({ ...held, personCheck: { verdict: 'person' } })).toBe('room-scene');
    expect(holdReason({ prepareReasons: ['overlay-text'], methodReasons: ['margin-text: 0.4'] })).toBe('margin-text');
  });
});
