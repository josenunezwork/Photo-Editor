import jpeg from 'jpeg-js';
import { describe, expect, it } from 'vitest';
import { measureProductTilt } from './productTilt';

type Shape = 'box' | 'doors' | 'round' | 'ellipse' | 'blob';
type Options = { shadow?: boolean; noise?: number; jpegQuality?: number; width?: number; height?: number };

function random(seed: number) {
  let state = (seed * 2654435761) >>> 0 || 1;
  return () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) / 4294967296; };
}

/** A product on a white sweep, the whole scene turned clockwise on screen by `degrees`. */
function scene(shape: Shape, degrees: number, seed: number, { shadow = true, noise = 2.5, jpegQuality, width = 320, height = 240 }: Options = {}) {
  const rand = random(seed + 17);
  const base = Math.min(width, height);
  const pw = base * (0.45 + 0.25 * rand()) * (shape === 'round' ? 1 : 1 + 0.25 * rand());
  const ph = shape === 'round' ? pw : base * (0.45 + 0.3 * rand());
  const cx = width / 2 + (rand() - 0.5) * base * 0.12, cy = height / 2 + (rand() - 0.5) * base * 0.1;
  const tone = 50 + 120 * rand(), doors = 2 + Math.floor(rand() * 4);
  const lobes = 3 + Math.floor(rand() * 3), phase = rand() * 6.28;
  const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const product = (x: number, y: number): number => {
    const dx = x - cx, dy = y - cy;
    if (shape === 'box' || shape === 'doors') {
      if (Math.abs(dx) > pw / 2 || Math.abs(dy) > ph / 2) return -1;
      const col = (dx + pw / 2) / (pw / doors);
      if (shape === 'doors' && Math.abs(col - Math.round(col)) * (pw / doors) < 0.8 && Math.abs(dy) < ph / 2 - 4) return tone * 0.5;
      return tone + 10 * Math.sin((dx + dy) * 0.3);
    }
    let r = Math.hypot(dx / (pw / 2), dy / (ph / 2));
    if (shape === 'blob') r /= 1 + 0.12 * Math.sin(lobes * Math.atan2(dy, dx) + phase);
    return r <= 1 ? tone + 25 * (1 - r) : -1;
  };
  const backdrop = (x: number, y: number) => {
    const sx = (x - cx) / (pw * 0.6), sy = (y - (cy + ph / 2 + base * 0.02)) / (base * 0.05);
    return 250 - 6 * (y / height) - (shadow ? 45 * Math.exp(-(sx * sx + sy * sy)) : 0);
  };
  const data = new Uint8Array(width * height * 4);
  const grain = random(seed + 99);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) {
        const ox = x + (i + 0.5) / 3 - width / 2, oy = y + (j + 0.5) / 3 - height / 2;
        const sx = ox * cos + oy * sin + width / 2, sy = -ox * sin + oy * cos + height / 2;
        const value = product(sx, sy);
        sum += value >= 0 ? value : backdrop(sx, sy);
      }
      const v = Math.max(0, Math.min(255, Math.round(sum / 9 + noise * 2 * (grain() + grain() + grain() - 1.5))));
      const o = (y * width + x) * 4;
      data[o] = v; data[o + 1] = v; data[o + 2] = Math.min(255, v + 3); data[o + 3] = 255;
    }
  }
  if (jpegQuality === undefined) return { width, height, data };
  const decoded = jpeg.decode(jpeg.encode({ width, height, data }, jpegQuality).data, { useTArray: true, formatAsRGBA: true });
  return { width, height, data: new Uint8Array(decoded.data) };
}

describe('measureProductTilt', () => {
  it.each([0.5, 1, 2, 3, 5])('recovers a planted %s degree turn within 0.3 degrees, both ways, with and without door lines', planted => {
    let seed = Math.round(planted * 10);
    for (const sign of [1, -1]) {
      for (const shape of ['box', 'doors'] as const) {
        for (const options of [{}, { jpegQuality: 70 }, { width: 240, height: 320, noise: 4 }] satisfies Options[]) {
          const tilt = measureProductTilt(scene(shape, sign * planted, seed++, options));
          expect(tilt, `${shape} ${sign * planted} ${JSON.stringify(options)}`).not.toBeNull();
          expect(Math.abs(tilt!.degrees - sign * planted)).toBeLessThanOrEqual(0.3);
          expect(tilt!.confidence).toBeGreaterThanOrEqual(0.7);
        }
      }
    }
  });

  it('reads 40 level products as level (none over 0.7 degrees)', () => {
    const readings = Array.from({ length: 40 }, (_, k) => measureProductTilt(scene(k % 2 ? 'doors' : 'box', 0, 300 + k,
      { jpegQuality: k % 3 ? 80 : undefined, shadow: k % 4 !== 0, width: k % 5 ? 320 : 240, height: k % 5 ? 240 : 320 })));
    expect(readings.filter(tilt => tilt !== null && Math.abs(tilt.degrees) > 0.7)).toEqual([]);
    expect(readings.filter(tilt => tilt === null).length).toBeLessThanOrEqual(2);
  });

  it('returns null for round, oval and organic products, turned or not', () => {
    const found: { shape: Shape; degrees: number; seed: number; tilt: unknown }[] = [];
    for (const shape of ['round', 'ellipse', 'blob'] as const) {
      for (const degrees of [0, 1, 3, -2]) {
        for (let k = 0; k < 4; k++) {
          const seed = 500 + found.length + k * 7 + degrees * 31 + shape.length * 101;
          const tilt = measureProductTilt(scene(shape, degrees, seed, { jpegQuality: 75 }));
          if (tilt) found.push({ shape, degrees, seed, tilt });
        }
      }
    }
    expect(found).toEqual([]);
  });

  it('treats a lean past 8 degrees as a pose, not a tilt', () => {
    for (const degrees of [9, -10, 12, -15]) {
      expect(measureProductTilt(scene('box', degrees, 700 + degrees))).toBeNull();
      expect(measureProductTilt(scene('doors', degrees, 800 + degrees, { jpegQuality: 80 }))).toBeNull();
    }
  });

  it('returns null for a plain backdrop and for photos too small to measure', () => {
    const blank = { width: 320, height: 240, data: new Uint8Array(320 * 240 * 4).fill(250) };
    expect(measureProductTilt(blank)).toBeNull();
    expect(measureProductTilt(scene('box', 2, 9, { width: 40, height: 40 }))).toBeNull();
  });
});
