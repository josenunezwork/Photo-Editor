import { describe, expect, it } from 'vitest';
import * as connected from './connectedComponents';
import type { LabelledMask, MaskComponent } from './connectedComponents';

/** main's labelComponents before the interior fast path, kept verbatim as the oracle. */
function oracleLabelComponents(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8 = 8): LabelledMask {
  const labels = new Int32Array(mask.length), stack: number[] = [], components: MaskComponent[] = [];
  let next = 0;
  for (let start = 0; start < mask.length; start += 1) {
    if (!mask[start] || labels[start]) continue;
    next += 1; labels[start] = next; stack.push(start);
    let count = 0, minX = width, minY = height, maxX = -1, maxY = -1, touchesFrame = false;
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      count += 1;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) touchesFrame = true;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if ((dx === 0 && dy === 0) || (connectivity === 4 && dx !== 0 && dy !== 0)) continue;
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (mask[j] && !labels[j]) { labels[j] = next; stack.push(j); }
        }
      }
    }
    components.push({ id: next, pixels: count, box: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, touchesFrame });
  }
  return { labels, components };
}

function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function randomMask(width: number, height: number, density: number, seed: number): Uint8Array {
  const rand = seeded(seed), mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i += 1) mask[i] = rand() < density ? 1 : 0;
  return mask;
}

function expectSame(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8): void {
  const got = connected.labelComponents(mask, width, height, connectivity), want = oracleLabelComponents(mask, width, height, connectivity);
  expect(Buffer.from(got.labels.buffer).equals(Buffer.from(want.labels.buffer))).toBe(true);
  expect(got.components).toEqual(want.components);
}

const interiorCount = (): number => {
  const read = (connected as Record<string, unknown>).labelComponentsInteriorPixelCount;
  expect(typeof read).toBe('function');
  return (read as () => number)();
};

describe('labelComponents interior fast path', () => {
  it('matches the oracle on seeded random masks at three densities, both connectivities', () => {
    for (const connectivity of [4, 8] as const) {
      for (const density of [0.1, 0.5, 0.9]) {
        for (let seed = 1; seed <= 4; seed += 1) {
          const width = 17 + seed * 13, height = 11 + seed * 7;
          expectSame(randomMask(width, height, density, seed * 97 + density * 1000), width, height, connectivity);
        }
      }
    }
  });

  it('matches the oracle on full, empty, 1xN, Nx1, 2x2 and frame-touching masks', () => {
    for (const connectivity of [4, 8] as const) {
      expectSame(new Uint8Array(40 * 30).fill(1), 40, 30, connectivity);
      expectSame(new Uint8Array(40 * 30), 40, 30, connectivity);
      expectSame(randomMask(1, 50, 0.6, 3), 1, 50, connectivity);
      expectSame(randomMask(50, 1, 0.6, 4), 50, 1, connectivity);
      expectSame(new Uint8Array(50).fill(1), 1, 50, connectivity);
      expectSame(new Uint8Array(4).fill(1), 2, 2, connectivity);
      expectSame(Uint8Array.from([1, 0, 0, 1]), 2, 2, connectivity);
      const width = 30, height = 20, mask = new Uint8Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const leftBlob = x < 6 && y > 4 && y < 12, cornerBlob = x > 22 && y > 14, inner = x > 10 && x < 18 && y > 6 && y < 13;
          const diagonal = x === y + 3 && x > 18 && x < 24;
          if (leftBlob || cornerBlob || inner || diagonal) mask[y * width + x] = 1;
        }
      }
      expectSame(mask, width, height, connectivity);
    }
  });

  it('takes the interior path for every non-frame pixel', () => {
    for (const connectivity of [4, 8] as const) {
      const before = interiorCount();
      connected.labelComponents(new Uint8Array(40 * 30).fill(1), 40, 30, connectivity);
      expect(interiorCount() - before).toBe(38 * 28);
    }
  });
});
