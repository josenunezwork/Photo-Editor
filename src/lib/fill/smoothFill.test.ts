import { expect, it } from 'vitest';

import { FILL_HOLE, FILL_KNOWN } from './fillRoles';
import { fillSmooth } from './smoothFill';

it('gives the filling grain as strong as the ground has, also where that is wider than a pixel', () => {
  const width = 260, height = 220, isHole = (x: number, y: number): boolean => x >= 100 && x < 160 && y >= 80 && y < 140;
  let seed = 9;
  const next = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  for (const wide of [0, 2]) {
    const own = Float32Array.from({ length: width * height }, next), data = new Uint8ClampedArray(width * height * 4), roles = new Uint8Array(width * height);
    for (let p = 0; p < roles.length; p += 1) {
      const x = p % width, y = Math.floor(p / width);
      let sum = 0;
      for (let v = -wide; v <= wide; v += 1) for (let u = -wide; u <= wide; u += 1) sum += own[Math.min(height - 1, Math.max(0, y + v)) * width + Math.min(width - 1, Math.max(0, x + u))]!;
      const light = 170 + sum * 9 / (2 * wide + 1);
      data.set([light, light, light, 255], p * 4); roles[p] = isHole(x, y) ? FILL_HOLE : FILL_KNOWN;
    }
    const made = fillSmooth({ data, height, width }, roles)!, spread = (of: Uint8ClampedArray, x0: number, y0: number): number => { let sum = 0, squares = 0; for (let y = y0; y < y0 + 50; y += 1) for (let x = x0; x < x0 + 50; x += 1) { const one = of[(y * width + x) * 4]!; sum += one; squares += one * one; } return Math.sqrt(squares / 2500 - (sum / 2500) ** 2); };
    expect(spread(made, 105, 85) / spread(data, 20, 20)).toBeGreaterThan(0.8);
  }
});
