import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { findSpecks, type SpeckFind } from './findSpecks';
import { leastSpeckScore, USUAL_SPECK_AMOUNT } from './speckAmount';

const WIDTH = 2000, HEIGHT = 1300;

/** A picture that gets darker downwards, with film grain, `draw` laid over it, and what the slider's middle finds in it. */
function usualFinds(top: number, low: number, draw: (put: (x: number, y: number, tone: number, share: number) => void, random: () => number) => void): SpeckFind[] {
  const random = mulberry32(5), light = new Float32Array(WIDTH * HEIGHT);
  for (let p = 0; p < light.length; p += 1) light[p] = top + (low - top) * (p / light.length);
  draw((x, y, tone, share) => {
    const p = Math.round(y) * WIDTH + Math.round(x);
    if (p >= 0 && p < light.length) light[p] = light[p]! + (tone - light[p]!) * share;
  }, random);
  const data = new Uint8ClampedArray(light.length * 4);
  for (let p = 0; p < light.length; p += 1) data.fill(light[p]! + (random() - 0.5) * 7, p * 4, p * 4 + 3).fill(255, p * 4 + 3, p * 4 + 4);
  return findSpecks({ width: WIDTH, height: HEIGHT, data }).finds.filter(({ score }) => score >= leastSpeckScore(USUAL_SPECK_AMOUNT));
}

describe('Find Specks', () => {
  it('finds large and small dust and both hairs on a dusty scan', () => {
    const marks: { x: number; y: number }[] = [];
    const finds = usualFinds(205, 150, (put, random) => {
      for (let k = 0; k < 28; k += 1) {
        // Ragged flakes, 2 to 11 px across, one to each square of a loose grid.
        const x = 100 + (k % 7) * 290 + random() * 120, y = 100 + Math.floor(k / 7) * 330 + random() * 100, radius = 1.2 + (4.3 * k) / 27;
        const turn = random() * 6, bumps = 0.08 + random() * 0.14, flat = 0.7 + random() * 0.25;
        for (let v = -9; v <= 9; v += 1) for (let u = -9; u <= 9; u += 1) {
          const angle = Math.atan2(v, u) + turn, edge = radius * (1 + bumps * Math.sin(2 * angle) + bumps * Math.sin(3 * angle));
          put(x + u, y + v, 45 + random() * 20, Math.max(0, Math.min(1, edge - Math.hypot(u, v / flat) + 0.5)));
        }
        marks.push({ x, y });
      }
      for (const [x, y, bend] of [[420, 330, 0.006], [1300, 980, -0.009]] as const) {
        for (let step = 0, px = x, py = y, angle = 0.4; step < 170; step += 0.5, px += Math.cos(angle) / 2, py += Math.sin(angle) / 2, angle += bend / 2) {
          for (let side = -1.5; side <= 1.5; side += 0.5) put(px - Math.sin(angle) * side, py + Math.cos(angle) * side, 50, 0.7);
          if (step === 85) marks.push({ x: px, y: py });
        }
      }
    });
    const inside = (find: SpeckFind, { x, y }: { x: number; y: number }) => find.mask[(Math.round(y) - find.top) * find.width + Math.round(x) - find.left] === 1
      && x >= find.left && x < find.left + find.width;
    const missed = marks.filter((mark) => !finds.some((find) => inside(find, mark)));
    expect(missed.length).toBeLessThanOrEqual(marks.length / 10);
    expect(missed).not.toContain(marks.at(-1));
    expect(missed).not.toContain(marks.at(-2));
  });

  it('finds one lone pale scratch on skin, and nothing on the same skin without it', () => {
    const random = mulberry32(9), skin = (isScratched: boolean, skips: (along: number) => boolean = () => false) => {
      const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4).fill(255);
      for (let p = 0; p < WIDTH * HEIGHT; p += 1) {
        const x = p % WIDTH, y = (p - x) / WIDTH, away = Math.abs((y - 600) * 0.94 - (x - 900) * 0.34), along = (x - 900) * 0.94 + (y - 600) * 0.34;
        const share = isScratched && along > 0 && along < 130 && !skips(along) ? 0.75 * Math.max(0, Math.min(1, 2 - away)) : 0, grain = (random() - 0.5) * 6;
        [176, 122, 96].forEach((tone, c) => { data[p * 4 + c] = tone + (236 - tone) * share + grain; });
      }
      return findSpecks({ width: WIDTH, height: HEIGHT, data }).finds.filter(({ score }) => score >= leastSpeckScore(USUAL_SPECK_AMOUNT));
    };
    expect(skin(true)).toHaveLength(1);
    expect(skin(false)).toEqual([]);
    // One scratch that skips two pores is still one.
    expect(skin(true, (along) => (along > 40 && along < 45) || (along > 88 && along < 93))).toHaveLength(1);
  });

  it('leaves the stars of a night sky alone', () => {
    const finds = usualFinds(18, 48, (put, random) => {
      for (let k = 0; k < 260; k += 1) {
        const x = random() * WIDTH, y = random() * HEIGHT, size = 0.8 + random() * 1.4, strength = Math.min(1, 0.06 / (random() + 0.02));
        for (let v = -8; v <= 8; v += 1) for (let u = -8; u <= 8; u += 1) put(Math.floor(x) + u, y + v, 255, strength * Math.exp(-(u * u + v * v) / (2 * size * size)));
      }
    });
    expect(finds).toEqual([]);
  });

  it('finds a single black crumb on a plain backdrop, and leaves the same mark alone on a door', () => {
    const crumb = (framed: boolean) => usualFinds(236, 214, (put) => {
      for (let v = -7; v <= 7; v += 1) for (let u = -7; u <= 7; u += 1) put(1210 + u, 520 + v, 40, Math.max(0, Math.min(1, 4.5 - Math.hypot(u * 0.8 + v * 0.2, v))));
      if (!framed) return;
      for (let x = 700; x < 1500; x += 1) for (let side = 0; side < 8; side += 1) { put(x, 200 + side, 90, 1); put(x, 1000 + side, 90, 1); }
      for (let y = 200; y < 1000; y += 1) for (let side = 0; side < 8; side += 1) { put(700 + side, y, 90, 1); put(1500 + side, y, 90, 1); }
    });
    expect(crumb(false)).toHaveLength(1);
    expect(crumb(true)).toEqual([]);
  });
});
