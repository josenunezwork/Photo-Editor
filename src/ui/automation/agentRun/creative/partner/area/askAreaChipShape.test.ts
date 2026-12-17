import { describe, expect, it } from 'vitest';
import { askAreaChipShape } from './askAreaChipShape';

/** Cells the path fills, as `x,y` of each unit square, so a test reads the drawn shape and not its spelling. */
function filledCells(path: string): Set<string> {
  const cells = new Set<string>();
  for (const match of path.matchAll(/M([\d.]+) ([\d.]+)h(\d+)v1h-(\d+)z/gu)) {
    const [, x, y, n, back] = match;
    expect(n).toBe(back);
    for (let i = 0; i < Number(n); i += 1) cells.add(`${Number(x) + i},${Number(y)}`);
  }
  return cells;
}

function maskOf(width: number, height: number, inside: (x: number, y: number) => boolean): Float32Array {
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) mask[y * width + x] = inside(x, y) ? 1 : 0;
  return mask;
}

describe('askAreaChipShape', () => {
  it('draws a disc as a full-width shape with empty corners, wherever it sits in the photo', () => {
    const mask = maskOf(400, 300, (x, y) => Math.hypot(x - 290, y - 110) <= 60);
    const path = askAreaChipShape(mask, 400, 300);
    expect(path).not.toBeNull();
    const cells = filledCells(path ?? '');
    expect(cells.has('0,0')).toBe(false);
    expect(cells.has('11,0')).toBe(false);
    expect(cells.has('0,11')).toBe(false);
    expect(cells.has('11,11')).toBe(false);
    expect(cells.has('5,5')).toBe(true);
    expect(cells.has('0,6')).toBe(true);
    expect(cells.has('11,5')).toBe(true);
    expect(cells.has('6,0')).toBe(true);
    expect(cells.has('6,11')).toBe(true);
    expect(cells.size).toBeGreaterThan(90);
    expect(cells.size).toBeLessThan(130);
  });

  it('keeps a thin bar thin and centred', () => {
    const mask = maskOf(240, 240, (x, y) => x >= 20 && x < 220 && y >= 100 && y < 116);
    const path = askAreaChipShape(mask, 240, 240);
    expect(path).toBe('M0 5.5h12v1h-12z');
  });

  it('reads feathered values: only the half-or-more core is drawn', () => {
    const mask = new Float32Array(24 * 24).fill(0.4);
    for (let y = 6; y < 18; y += 1) for (let x = 6; x < 18; x += 1) mask[y * 24 + x] = 0.6;
    expect(filledCells(askAreaChipShape(mask, 24, 24) ?? '').size).toBe(144);
  });

  it('strides a large mask and still finds the mark', () => {
    const mask = maskOf(2000, 1500, (x, y) => x >= 1000 && y < 750);
    expect(filledCells(askAreaChipShape(mask, 2000, 1500) ?? '').size).toBeGreaterThan(100);
  });

  it('gives null for an empty mask', () => {
    expect(askAreaChipShape(new Float32Array(64), 8, 8)).toBeNull();
  });

  it('gives null when the length does not match the size', () => {
    expect(askAreaChipShape(new Float32Array(64).fill(1), 8, 9)).toBeNull();
    expect(askAreaChipShape(new Float32Array(0), 0, 0)).toBeNull();
  });
});
