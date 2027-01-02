import { expect, it } from 'vitest';

import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { evened } from './maskEven';
import { apartFrom, type Size } from './maskPixels';

const PLAIN_HALF = 128;
const PLAIN_RAMP = 1.6;
const PLAIN_NONE = 16_000;
const SOFT_VALUES = [0, 1, 63, 127, 128, 191, 254, 255] as const;
const ODD_SIZES: readonly (readonly [number, number])[] = [[1, 1], [1, 17], [17, 1], [3, 5], [13, 9], [37, 53], [65, 49]];
const PX_VALUES = [1, 2, 3, 5, 7] as const;

function plainNearestSet(is: ArrayLike<number>, { height, width }: Size, most = Infinity) {
  const dx = new Int16Array(width * height).fill(PLAIN_NONE), dy = new Int16Array(width * height).fill(PLAIN_NONE);
  for (let p = 0; p < dx.length; p += 1) if (is[p]) { dx[p] = 0; dy[p] = 0; }
  const cap = (most + 3) ** 2;
  const sweep = (from: number, to: number, on: 1 | -1): void => {
    for (let y = from; y !== to; y += on) {
      const row = y * width, hasRow = y !== from;
      for (let x = on > 0 ? 0 : width - 1; x !== (on > 0 ? width : -1); x += on) {
        const p = row + x;
        if (is[p]) continue;
        let a = dx[p]!, b = dy[p]!, best = a * a + b * b;
        if (on > 0 ? x > 0 : x < width - 1) {
          const q = p - on, u = dx[q]! - on, v = dy[q]!, d = u * u + v * v;
          if (d < best && dx[q] !== PLAIN_NONE) { best = d; a = u; b = v; }
        }
        if (hasRow) {
          const up = p - on * width;
          for (let s = -1; s <= 1; s += 1) {
            if (x + s < 0 || x + s >= width) continue;
            const q = up + s;
            if (dx[q] === PLAIN_NONE) continue;
            const u = dx[q]! + s, v = dy[q]! - on, d = u * u + v * v;
            if (d < best) { best = d; a = u; b = v; }
          }
        }
        if (best <= cap) { dx[p] = a; dy[p] = b; }
      }
      for (let x = on > 0 ? width - 1 : 0; x !== (on > 0 ? -1 : width); x -= on) {
        const p = row + x, q = p + on;
        if (is[p] || (on > 0 ? x === width - 1 : x === 0) || dx[q] === PLAIN_NONE) continue;
        const u = dx[q]! + on, v = dy[q]!;
        if (u * u + v * v < dx[p]! * dx[p]! + dy[p]! * dy[p]!) { dx[p] = u; dy[p] = v; }
      }
    }
  };
  sweep(0, height, 1);
  sweep(height - 1, -1, -1);
  return { dx, dy, far: (p: number) => (dx[p] === PLAIN_NONE ? Infinity : dx[p]! * dx[p]! + dy[p]! * dy[p]!) };
}

function plainWithoutThin(cover: Uint8Array, size: Size, px: number): Uint8Array {
  const { height, width } = size, body = new Uint8Array(cover.length), half = px / 2;
  for (let p = 0; p < body.length; p += 1) body[p] = cover[p]! >= PLAIN_HALF ? 1 : 0;
  const bare = body.map((is) => 1 - is), clear = plainNearestSet(bare, size, half + 2), core = new Uint8Array(body.length);
  for (let p = 0; p < core.length; p += 1) if (body[p]) core[p] = clear.far(p) > (half + 0.5) ** 2 ? 1 : 0;
  const near = plainNearestSet(core, size, px + 1), off = new Uint8Array(body.length), least = (half + 1) ** 2;
  for (let p = 0; p < off.length; p += 1) if (body[p] && near.far(p) > least) off[p] = 1;
  const { components, labels } = labelComponents(off, width, height, 8), drop = new Uint8Array(components.length + 1);
  for (let p = 0; p < off.length; p += 1) if (off[p] && near.far(p) > px * px) drop[labels[p]!] = 1;
  if (!drop.some(Boolean)) return cover;
  const out = new Uint8Array(cover.length);
  for (let p = 0; p < out.length; p += 1) if (cover[p] && (!off[p] || !drop[labels[p]!])) out[p] = cover[p]!;
  return out;
}

function plainEvened(cover: Uint8Array, size: Size, px: number): Uint8Array {
  const { height, width } = size, body = new Uint8Array(cover.length), sigma = Math.max(0.7, px / 2);
  for (let p = 0; p < body.length; p += 1) body[p] = cover[p]! >= PLAIN_HALF ? 255 : 0;
  const wide = plainWithoutThin(body, size, Math.max(2, Math.round(px * 1.5)));
  const reach = Math.ceil(sigma * 3);
  const weights = Float32Array.from({ length: reach * 2 + 1 }, (_, n) => Math.exp(-((n - reach) ** 2) / (2 * sigma * sigma)));
  const all = weights.reduce((sum, one) => sum + one, 0);
  for (let n = 0; n < weights.length; n += 1) weights[n] = weights[n]! / all;
  const across = new Float32Array(cover.length), smooth = new Float32Array(cover.length);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0, row = y * width; x < width; x += 1, p += 1) {
    let sum = 0;
    for (let n = -reach; n <= reach; n += 1) if (wide[row + Math.min(width - 1, Math.max(0, x + n))]) sum += weights[n + reach]!;
    across[p] = sum;
  }
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    let sum = 0;
    for (let n = -reach; n <= reach; n += 1) sum = Math.fround(sum + across[Math.min(height - 1, Math.max(0, y + n)) * width + x]! * weights[n + reach]!);
    smooth[p] = sum;
  }
  const steep = sigma * Math.sqrt(2 * Math.PI) / PLAIN_RAMP, out = new Uint8Array(cover.length);
  for (let p = 0; p < out.length; p += 1) {
    const soft = Math.round(255 * Math.min(1, Math.max(0, 0.5 + (smooth[p]! - 0.5) * steep)));
    out[p] = body[p] && !wide[p] ? Math.max(soft, cover[p]!) : soft;
  }
  return out;
}

function drawnMasks(width: number, height: number): Uint8Array[] {
  const make = (at: (x: number, y: number) => number): Uint8Array => Uint8Array.from({ length: width * height }, (_, p) => at(p % width, Math.floor(p / width)));
  const cx = width / 2, cy = height / 2, radius = Math.max(1, Math.min(width, height) * 0.35);
  const masks = [
    new Uint8Array(width * height),
    new Uint8Array(width * height).fill(255),
    make((x, y) => (x === 0 && y === 0 ? 255 : 0)),
    make((x, y) => (x === width - 1 && y === height - 1 ? 255 : 0)),
    make((x, y) => (x === Math.floor(cx) && y === Math.floor(cy) ? 255 : 0)),
    make((x, y) => ((x + y) % 2 === 0 ? 255 : 0)),
    make((x, y) => (x < Math.floor(width / 2) + Math.floor(y / Math.max(1, Math.floor(height / 5))) * 2 ? 255 : 0)),
    make((x, y) => (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= radius ? 255 : 0)),
    make((x, y) => (x < Math.max(1, Math.floor(width * 0.35)) || y >= height - Math.max(1, Math.floor(height * 0.35)) ? 255 : 0)),
    make((x, y) => (x < Math.max(1, Math.floor(width * 0.25)) || y < Math.max(1, Math.floor(height * 0.25)) || y >= height - Math.max(1, Math.floor(height * 0.25)) ? 255 : 0)),
    make((x, y) => {
      const inBody = x >= Math.floor(width * 0.15) && x < Math.floor(width * 0.45) && y >= Math.floor(height * 0.2) && y < Math.floor(height * 0.8);
      const attached = y >= Math.floor(cy) && y < Math.floor(cy) + 2 && x >= Math.floor(width * 0.4) && x < Math.floor(width * 0.85);
      const detached = x >= Math.floor(width * 0.6) && x < Math.floor(width * 0.6) + 1 && y >= 0 && y < Math.floor(height * 0.35);
      const detachedThick = y >= height - 3 && y < height && x >= Math.floor(width * 0.55) && x < width;
      return inBody || attached || detached || detachedThick ? 255 : 0;
    }),
    make((x, y) => (x === 0 || y === 0 || x === width - 1 || y === height - 1 ? 255 : 0)),
    make((x, y) => SOFT_VALUES[(x * 7 + y * 13) % SOFT_VALUES.length]!),
    make((x, y) => {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= radius - 2) return 255;
      if (d <= radius + 2) return SOFT_VALUES[(x + y) % SOFT_VALUES.length]!;
      return x === Math.floor(cx) && y < height ? 191 : 0;
    }),
  ];
  return masks;
}

const size = { width: 80, height: 60 }, cover = (isIn: (x: number, y: number) => boolean) => Uint8Array.from({ length: 80 * 60 }, (_, p) => (isIn(p % 80, Math.floor(p / 80)) ? 255 : 0));
it('takes steps out of a leaning rim, keeps where it runs, and leaves a wire alone', () => {
  // A side that leans, once with steps of three pixels, as a careless mask has them.
  const rim = (y: number) => 40 + y * 0.25, stepped = cover((x, y) => x < 40 + Math.floor(y / 12) * 3), smooth = evened(stepped, size, 5);
  const at = (from: Uint8Array, y: number) => { let sum = 0; for (let x = 0; x < 80; x += 1) sum += from[y * 80 + x]!; return sum / 255; };
  const off = (from: Uint8Array) => { let most = 0; for (let y = 12; y < 48; y += 1) most = Math.max(most, Math.abs(at(from, y) - at(from, y - 1))); return most; };
  expect(off(stepped)).toBe(3);
  expect(off(smooth)).toBeLessThan(0.7);
  for (let y = 12; y < 48; y += 1) expect(Math.abs(at(smooth, y) - rim(y))).toBeLessThan(3);
  const straight = cover((x) => x < 40), wire = cover((x) => x < 20 || (x >= 50 && x < 52));
  expect(at(evened(straight, size, 5), 30)).toBeCloseTo(40, 1);
  expect(evened(wire, size, 5)[30 * 80 + 50]).toBe(255);
});
it('knows how near a mask lies, whatever the width of the picture', () => {
  for (const [width, height, by] of [[13, 9, 2], [16, 11, 1], [7, 23, 5], [30, 5, 40]] as const) {
    const is = Uint8Array.from({ length: width * height }, (_, p) => Number((p * 7919) % 31 === 0)), near = (p: number): boolean => is.some((one, q) => one === 1 && Math.abs(q % width - p % width) <= by && Math.abs(Math.floor(q / width) - Math.floor(p / width)) <= by);
    expect([...apartFrom(is, { width, height }, by)]).toEqual(Array.from(is, (_, p) => Number(!near(p))));
  }
});
it('matches the full-grid reference byte-for-byte across odd sizes, drawn shapes, soft values and radii', () => {
  for (const [width, height] of ODD_SIZES) {
    const at = { width, height };
    const masks = drawnMasks(width, height);
    for (const mask of masks) {
      const before = mask.slice();
      for (const px of PX_VALUES) {
        const actual = evened(mask, at, px);
        const expected = plainEvened(mask, at, px);
        expect(actual).toEqual(expected);
        expect(mask).toEqual(before);
      }
    }
  }
});
