import { describe, expect, it } from 'vitest';

import { findScratch } from './healScratch';

const W = 420;
const H = 160;

/** Rows of block letters on a colored ground, and a pale scratch 8 px wide across them when `scratched`. */
function print(scratched: boolean) {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const letter = y % 40 < 24 && (x % 34 < 7 || (x % 34 < 22 && (y % 40 < 6 || (Math.floor(x / 34) % 2 === 0 && y % 40 > 17))));
    const color = letter ? [30, 32, 40] : [150, 40, 90];
    data.set([...color, 255], (y * W + x) * 4);
    if (scratched && x >= 40 && x < 380 && Math.abs(y - lineAt(x)) < 4) data.set([236, 232, 226, 255], (y * W + x) * 4);
  }
  return { width: W, height: H, data };
}
const lineAt = (x: number) => 60 + x * 0.1;
/** The hand wavers a few pixels around the scratch. */
const way = Array.from({ length: 24 }, (_, i) => ({ x: 30 + i * 15.6, y: lineAt(30 + i * 15.6) + Math.sin(i) * 3 }));

describe('findScratch', () => {
  it('finds the whole scratch and little else under a ring four times as wide', () => {
    const found = findScratch(print(true), way, 16)!;
    expect(found).not.toBeNull();
    const at = (x: number, y: number) => {
      const { rect, cover } = found;
      return x < rect.x || y < rect.y || x >= rect.x + rect.w || y >= rect.y + rect.h ? 0 : cover[(y - rect.y) * rect.w + x - rect.x]!;
    };
    for (let x = 42; x < 378; x += 1) for (let y = 0; y < H; y += 1) {
      const away = Math.abs(y - lineAt(x));
      if (away < 4) expect(at(x, y)).toBe(1);
      if (away > 12) expect(at(x, y)).toBe(0);
    }
  });

  it('finds nothing where the stroke runs over clean print, or is too short to show a line', () => {
    expect(findScratch(print(false), way, 16)).toBeNull();
    expect(findScratch(print(true), way.slice(5, 7), 16)).toBeNull();
  });

  it.each([[24, 0.5], [48, 0.3]])('finds nothing under a ring of %i px on a plain wall that darkens to one side', (radius, slope) => {
    const data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y += 1) data.fill(200 - y * slope, y * W * 4, (y + 1) * W * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    expect(findScratch({ width: W, height: H, data }, [80, 200, 340].map((x) => ({ x, y: 80 })), radius)).toBeNull();
  });

  it('leaves a rail to the brush when only its shine is a line, but not a fold in its soft shade', () => {
    const beside = (shade: (away: number) => number) => {
      const data = new Uint8Array(W * H * 4);
      for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
        const away = Math.abs(y - lineAt(x));
        data.set([...(away < 2 ? [240, 236, 228] : [170, 180, 185].map((tone) => tone - shade(away))), 255], (y * W + x) * 4);
      }
      return { width: W, height: H, data };
    };
    expect(findScratch(beside((away) => (away < 9 ? 100 : 0)), way, 16)).toBeNull();
    expect(findScratch(beside((away) => (away < 9 ? 22 : 0)), way, 16)).toBeNull();
    expect(findScratch(beside((away) => Math.max(0, 22 - away * 1.5)), way, 16)).not.toBeNull();
    expect(findScratch(beside(() => 0), way, 16)).not.toBeNull();
  });
});
