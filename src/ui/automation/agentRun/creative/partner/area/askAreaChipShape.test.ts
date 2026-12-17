import { describe, expect, it } from 'vitest';
import { askAreaChipShape } from './askAreaChipShape';

/** The sub-paths of a silhouette as polygons through the points its curves pass (each `Q`'s end and the start). */
function rings(path: string): Array<Array<[number, number]>> {
  return path.split('Z').filter(Boolean).map((sub) => {
    expect(sub).toMatch(/^M[\d.]+ [\d.]+(Q[\d.]+ [\d.]+ [\d.]+ [\d.]+)+$/u);
    const numbers = (sub.match(/[\d.]+/gu) ?? []).map(Number);
    const points: Array<[number, number]> = [[numbers[0]!, numbers[1]!]];
    for (let i = 2; i + 3 < numbers.length; i += 4) points.push([numbers[i + 2]!, numbers[i + 3]!]);
    return points;
  });
}

function bounds(points: ReadonlyArray<[number, number]>) {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
}

/** Even-odd: inside when a ray to the right crosses the rings an odd number of times. */
function inside(all: ReadonlyArray<ReadonlyArray<[number, number]>>, x: number, y: number): boolean {
  let crossings = 0;
  for (const ring of all) {
    for (let i = 0; i < ring.length; i += 1) {
      const [ax, ay] = ring[i]!;
      const [bx, by] = ring[(i + 1) % ring.length]!;
      if ((ay > y) !== (by > y) && x < ax + ((y - ay) / (by - ay)) * (bx - ax)) crossings += 1;
    }
  }
  return crossings % 2 === 1;
}

function maskOf(width: number, height: number, isInside: (x: number, y: number) => boolean): Float32Array {
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) mask[y * width + x] = isInside(x, y) ? 1 : 0;
  return mask;
}

describe('askAreaChipShape', () => {
  it('traces a disc as one smooth ring that fills the box, wherever it sits in the photo', () => {
    const mask = maskOf(400, 300, (x, y) => Math.hypot(x - 290, y - 110) <= 60);
    const path = askAreaChipShape(mask, 400, 300) ?? '';
    // Curves only: no pixel rows.
    expect(path).not.toMatch(/[hvHVL]/u);
    const all = rings(path);
    expect(all).toHaveLength(1);
    // A few dozen points, not hundreds.
    expect(all[0]!.length).toBeGreaterThan(8);
    expect(all[0]!.length).toBeLessThan(64);
    const box = bounds(all[0]!);
    // The outline and its 0.75-unit round stroke stay inside the 12-unit box, and fill it.
    for (const edge of [box.left, box.top]) { expect(edge).toBeGreaterThanOrEqual(0.375); expect(edge).toBeLessThan(1.5); }
    for (const edge of [box.right, box.bottom]) { expect(edge).toBeLessThanOrEqual(11.625); expect(edge).toBeGreaterThan(10.5); }
    expect(inside(all, 6, 6)).toBe(true);
    for (const [x, y] of [[1.2, 1.2], [10.8, 1.2], [1.2, 10.8], [10.8, 10.8]] as const) expect(inside(all, x, y)).toBe(false);
    // Round: every point sits about one radius from the centre.
    for (const [x, y] of all[0]!) expect(Math.abs(Math.hypot(x - 6, y - 6) - 5.2)).toBeLessThan(0.5);
  });

  it('keeps a thin bar thin and centred', () => {
    const mask = maskOf(240, 240, (x, y) => x >= 20 && x < 220 && y >= 100 && y < 116);
    const all = rings(askAreaChipShape(mask, 240, 240) ?? '');
    expect(all).toHaveLength(1);
    const box = bounds(all[0]!);
    expect(box.right - box.left).toBeGreaterThan(9.5);
    expect(box.bottom - box.top).toBeLessThan(1.5);
    expect((box.top + box.bottom) / 2).toBeCloseTo(6, 0);
  });

  it('reads feathered values: only the half-or-more core is drawn', () => {
    const mask = new Float32Array(48 * 48).fill(0.4);
    for (let y = 12; y < 36; y += 1) for (let x = 12; x < 24; x += 1) mask[y * 48 + x] = 0.6;
    const all = rings(askAreaChipShape(mask, 48, 48) ?? '');
    const box = bounds(all.flat());
    // The core is twice as tall as wide; the 0.4 surround is not part of the shape.
    expect(box.bottom - box.top).toBeGreaterThan(9.5);
    expect(box.right - box.left).toBeLessThan(6);
  });

  it('keeps a second stroke as its own piece, cuts a hole as a sub-path, and leaves out a speck', () => {
    const two = maskOf(400, 300, (x, y) => Math.hypot(x - 260, y - 180) <= 80 || (x >= 20 && x < 110 && y >= 20 && y < 50));
    expect(rings(askAreaChipShape(two, 400, 300) ?? '')).toHaveLength(2);
    const ring = maskOf(300, 300, (x, y) => { const r = Math.hypot(x - 150, y - 150); return r < 120 && r > 60; });
    const holed = rings(askAreaChipShape(ring, 300, 300) ?? '');
    expect(holed).toHaveLength(2);
    expect(inside(holed, 6, 6)).toBe(false);
    expect(inside(holed, 2.5, 6)).toBe(true);
    // A 6 px speck beside a 200 px disc is under a quarter of a unit at chip size: noise, not shape.
    const speck = maskOf(400, 300, (x, y) => Math.hypot(x - 250, y - 150) <= 100 || (x >= 20 && x < 26 && y >= 20 && y < 26));
    expect(rings(askAreaChipShape(speck, 400, 300) ?? '')).toHaveLength(1);
  });

  it('strides a large mask and still finds the mark', () => {
    const mask = maskOf(2000, 1500, (x, y) => x >= 1000 && y < 750);
    const all = rings(askAreaChipShape(mask, 2000, 1500) ?? '');
    expect(all).toHaveLength(1);
    expect(inside(all, 6, 6)).toBe(true);
  });

  it('gives null for an empty mask', () => {
    expect(askAreaChipShape(new Float32Array(64), 8, 8)).toBeNull();
  });

  it('gives null when the length does not match the size', () => {
    expect(askAreaChipShape(new Float32Array(64).fill(1), 8, 9)).toBeNull();
    expect(askAreaChipShape(new Float32Array(0), 0, 0)).toBeNull();
  });
});
