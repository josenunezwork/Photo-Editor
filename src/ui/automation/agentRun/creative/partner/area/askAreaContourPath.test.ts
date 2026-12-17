import { describe, expect, it } from 'vitest';
import { askAreaContourPaths, askAreaContourRings, cachedAskAreaContourRings } from './askAreaContourPath';

function maskOf(width: number, height: number, inside: (x: number, y: number) => boolean): Float32Array {
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (inside(x, y)) mask[y * width + x] = 1;
  return mask;
}

function bounds(points: Float64Array) {
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (let i = 0; i < points.length; i += 2) {
    minX = Math.min(minX, points[i]!); maxX = Math.max(maxX, points[i]!);
    minY = Math.min(minY, points[i + 1]!); maxY = Math.max(maxY, points[i + 1]!);
  }
  return { minX, minY, maxX, maxY };
}

function firstPoint(d: string): [number, number] {
  const match = /^M([-\d.]+) ([-\d.]+)/.exec(d)!;
  return [Number(match[1]), Number(match[2])];
}

describe('askAreaContourPaths', () => {
  it('traces a square as one closed ring on its pixel edges', () => {
    const mask = maskOf(40, 30, (x, y) => x >= 10 && x < 30 && y >= 5 && y < 25);
    const paths = askAreaContourPaths(mask, 40, 30);
    expect(paths).toHaveLength(1);
    expect(paths[0]!.d.startsWith('M')).toBe(true);
    expect(paths[0]!.d.endsWith('Z')).toBe(true);
    const ring = askAreaContourRings(mask, 40, 30)[0]!;
    const box = bounds(ring.points);
    // The edge runs on the pixel boundary, within the simplification's tolerance; the corners are rounded off.
    expect(Math.abs(box.minX - 10)).toBeLessThan(0.3);
    expect(Math.abs(box.maxX - 30)).toBeLessThan(0.3);
    expect(Math.abs(box.minY - 5)).toBeLessThan(0.3);
    expect(Math.abs(box.maxY - 25)).toBeLessThan(0.3);
    expect(paths[0]!.length).toBeGreaterThan(60);
    expect(paths[0]!.length).toBeLessThanOrEqual(80);
  });

  it('traces a ring with a hole as an outer and an inner ring', () => {
    const mask = maskOf(60, 60, (x, y) => {
      const r = Math.hypot(x + 0.5 - 30, y + 0.5 - 30);
      return r <= 24 && r >= 10;
    });
    const rings = askAreaContourRings(mask, 60, 60);
    expect(rings).toHaveLength(2);
    const [small, large] = [...rings].sort((a, b) => a.length - b.length);
    expect(large!.length / (2 * Math.PI)).toBeCloseTo(24, 0);
    expect(small!.length / (2 * Math.PI)).toBeCloseTo(10, 0);
  });

  it('traces two separate blobs as two rings, and drops speckle', () => {
    const mask = maskOf(80, 40, (x, y) => (x >= 5 && x < 25 && y >= 5 && y < 30) || (x >= 50 && x < 70 && y >= 10 && y < 35)
      || (x === 40 && y === 2));
    const rings = askAreaContourRings(mask, 80, 40);
    expect(rings).toHaveLength(2);
    const lefts = rings.map((ring) => bounds(ring.points).minX).sort((a, b) => a - b);
    expect(Math.abs(lefts[0]! - 5)).toBeLessThan(0.3);
    expect(Math.abs(lefts[1]! - 50)).toBeLessThan(0.3);
  });

  it('has no ring for an empty mask, or for a mask that does not match its size', () => {
    expect(askAreaContourPaths(new Float32Array(20 * 20), 20, 20)).toEqual([]);
    expect(askAreaContourPaths(new Float32Array(10), 20, 20)).toEqual([]);
  });

  it('starts each ring at its vertex nearest the clicked point', () => {
    const mask = maskOf(40, 40, (x, y) => x >= 8 && x < 32 && y >= 8 && y < 32);
    const nearBottomRight = firstPoint(askAreaContourPaths(mask, 40, 40, undefined, { from: { x: 31, y: 33 } })[0]!.d);
    const nearTopLeft = firstPoint(askAreaContourPaths(mask, 40, 40, undefined, { from: { x: 7, y: 9 } })[0]!.d);
    expect(nearBottomRight[0]).toBeGreaterThan(24);
    expect(nearBottomRight[1]).toBeGreaterThan(24);
    expect(nearTopLeft[0]).toBeLessThan(16);
    expect(nearTopLeft[1]).toBeLessThan(16);
  });

  it('traces a large mask on a reduced grid in document units, keeping the edge sub-cell exact, once per mask', () => {
    const width = 3000;
    const height = 2000;
    // A half-plane edge at x = 1001, which falls between the reduced grid's cells.
    const mask = maskOf(width, height, (x, y) => x >= 1001 && x < 2600 && y >= 400 && y < 1600);
    expect(cachedAskAreaContourRings(mask, width, height)).toBeNull();
    const rings = askAreaContourRings(mask, width, height);
    expect(cachedAskAreaContourRings(mask, width, height)).toBe(rings);
    expect(rings).toHaveLength(1);
    const box = bounds(rings[0]!.points);
    // One grid cell is about 3.9 document pixels; the edge stays within the simplification's 0.6 cell of the truth.
    expect(Math.abs(box.minX - 1001)).toBeLessThan(2.5);
    expect(Math.abs(box.maxX - 2600)).toBeLessThan(2.5);
    // A display-size wash maps onto its photo's document units.
    const docRings = askAreaContourRings(mask, width, height, undefined, width * 2, height * 2);
    expect(bounds(docRings[0]!.points).minX).toBeCloseTo(box.minX * 2, 0);
  });
});
