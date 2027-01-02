import { expect, it } from 'vitest';

import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { apartFrom, grown, nearestSet, nearestWithin, softened, withoutThin, type Size } from './maskPixels';

const PLAIN_HALF = 128;
const PLAIN_NONE = 16_000;
const SOFT_VALUES = [0, 1, 63, 127, 128, 191, 254, 255] as const;
const ODD_SIZES: readonly (readonly [number, number])[] = [[1, 1], [1, 17], [17, 1], [3, 5], [13, 9], [37, 53], [65, 49]];
const PX_VALUES = [1, 2, 3, 5, 7] as const;

function plainNearestSet(is: ArrayLike<number>, { height, width }: Size, most = Infinity, skips: Uint8Array | null = null) {
  const dx = new Int16Array(width * height).fill(PLAIN_NONE), dy = new Int16Array(width * height).fill(PLAIN_NONE);
  for (let p = 0; p < dx.length; p += 1) if (is[p]) { dx[p] = 0; dy[p] = 0; }
  const cap = (most + 3) ** 2;
  const sweep = (from: number, to: number, on: 1 | -1): void => {
    for (let y = from; y !== to; y += on) {
      const row = y * width, hasRow = y !== from;
      for (let x = on > 0 ? 0 : width - 1; x !== (on > 0 ? width : -1); x += on) {
        const p = row + x;
        if (is[p] || skips?.[p]) continue;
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
        if (is[p] || skips?.[p] || (on > 0 ? x === width - 1 : x === 0) || dx[q] === PLAIN_NONE) continue;
        const u = dx[q]! + on, v = dy[q]!;
        if (u * u + v * v < dx[p]! * dx[p]! + dy[p]! * dy[p]!) { dx[p] = u; dy[p] = v; }
      }
    }
  };
  sweep(0, height, 1);
  sweep(height - 1, -1, -1);
  return { dx, dy, far: (p: number) => (dx[p] === PLAIN_NONE ? Infinity : dx[p]! * dx[p]! + dy[p]! * dy[p]!) };
}

function plainKeeping(cover: Uint8Array, size: Size, isKept: (p: number) => boolean): Uint8Array {
  const out = new Uint8Array(cover.length);
  if (!cover.some((one) => one > 0 && one < PLAIN_HALF)) {
    for (let p = 0; p < out.length; p += 1) if (cover[p] && isKept(p)) out[p] = cover[p]!;
    return out;
  }
  const body = Uint8Array.from(cover, (one) => (one >= PLAIN_HALF ? 1 : 0));
  const near = plainNearestSet(body, size);
  for (let p = 0; p < out.length; p += 1) if (cover[p] && near.dx[p] !== PLAIN_NONE && isKept(p + near.dy[p]! * size.width + near.dx[p]!)) out[p] = cover[p]!;
  return out;
}

function plainWithoutThin(cover: Uint8Array, size: Size, px: number): Uint8Array {
  const { height, width } = size, body = Uint8Array.from(cover, (one) => (one >= PLAIN_HALF ? 1 : 0)), half = px / 2;
  const bare = body.map((is) => 1 - is), clear = plainNearestSet(bare, size, half + 2), core = new Uint8Array(body.length);
  for (let p = 0; p < core.length; p += 1) if (body[p]) core[p] = clear.far(p) > (half + 0.5) ** 2 ? 1 : 0;
  const near = plainNearestSet(core, size, px + 1), off = new Uint8Array(body.length), least = (half + 1) ** 2;
  for (let p = 0; p < off.length; p += 1) if (body[p] && near.far(p) > least) off[p] = 1;
  const { components, labels } = labelComponents(off, width, height, 8), drop = new Uint8Array(components.length + 1);
  for (let p = 0; p < off.length; p += 1) if (off[p] && near.far(p) > px * px) drop[labels[p]!] = 1;
  return drop.some(Boolean) ? plainKeeping(cover, size, (p) => !off[p] || !drop[labels[p]!]) : cover;
}

function drawnMasks(width: number, height: number): Uint8Array[] {
  const make = (at: (x: number, y: number) => number): Uint8Array => Uint8Array.from({ length: width * height }, (_, p) => at(p % width, Math.floor(p / width)));
  const cx = width / 2, cy = height / 2, radius = Math.max(1, Math.min(width, height) * 0.35);
  return [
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
      const wire1 = y === Math.floor(cy) && x >= Math.floor(width * 0.4) && x < Math.floor(width * 0.85);
      const wire2 = x >= Math.floor(width * 0.65) && x < Math.floor(width * 0.65) + 2 && y >= 0 && y < Math.floor(height * 0.35);
      const wire3 = y >= height - 3 && y < height && x >= Math.floor(width * 0.5) && x < width;
      return inBody || wire1 || wire2 || wire3 ? 255 : 0;
    }),
    make((x, y) => (x === 0 || y === 0 || x === width - 1 || y === height - 1 ? 255 : 0)),
    make((x, y) => [1, 63, 127][(x * 5 + y * 11) % 3]!),
    make((x, y) => SOFT_VALUES[(x * 7 + y * 13) % SOFT_VALUES.length]!),
    make((x, y) => {
      const inBody = x >= Math.floor(width * 0.2) && x < Math.floor(width * 0.6) && y >= Math.floor(height * 0.2) && y < Math.floor(height * 0.75);
      const wire = y === Math.floor(cy) && x >= Math.floor(width * 0.6) && x < width;
      if (inBody) return 255;
      if (wire) return 128;
      if (Math.abs(y - Math.floor(cy)) <= 2 && x >= Math.floor(width * 0.6) && x < width) return 63;
      if (x >= Math.floor(width * 0.2) - 1 && x <= Math.floor(width * 0.6) && y >= Math.floor(height * 0.2) - 1 && y <= Math.floor(height * 0.75)) return 127;
      return (x + y) % 11 === 0 ? 1 : 0;
    }),
  ];
}

const size = { width: 200, height: 160 };
const coverOf = (at: (x: number, y: number) => number): Uint8Array => Uint8Array.from({ length: size.width * size.height }, (_, p) => at(p % size.width, Math.floor(p / size.width)));

it('lays one closed rim around fur, with no half-clear clouds and no ground between the strands', () => {
  // A body, and strands of half-clear hair that hang from it.
  const fur = coverOf((x, y) => (x < 40 || x > 160 || y < 30 ? 0 : y < 80 ? 255 : y < 100 + (x * 7) % 13 && x % 9 < 2 ? 140 + (x * 5) % 40 : 0)), wide = grown(fur, size, 12);
  for (let x = 50; x < 150; x += 1) for (let y = 80; y < 102; y += 1) expect(wide[y * size.width + x]).toBe(255);
  // One edge a column, not cloud behind cloud.
  for (let x = 50; x < 150; x += 1) { let last = 255; for (let y = 80; y < size.height; y += 1) { const now = wide[y * size.width + x]!; expect(now).toBeLessThanOrEqual(last); last = now; } expect(last).toBe(0); }
});

it('moves a soft, even rim outward as soft as it was', () => {
  const soft = softened(coverOf((x, y) => (x >= 60 && x < 140 && y >= 40 && y < 120 ? 255 : 0)), size, 12), wide = grown(soft, size, 10);
  for (let x = 40; x < 60; x += 1) expect(Math.abs(wide[80 * size.width + x]! - soft[80 * size.width + x + 10]!)).toBeLessThanOrEqual(6);
});

it('finds the same nearest pixel as the walk through everything, up to the distance asked for, and tells of nothing nearer where it did not look', () => {
  let now = 41;
  const next = (to: number): number => (now = (now * 48271) % 0x7fffffff) % to;
  for (const [width, height] of [[1, 1], [1, 90], [90, 1], [37, 120], [121, 64]] as const) for (const many of [0, 1, 2, 9, 200]) for (const most of [0.7, 4, 12.3]) {
    const is = new Uint8Array(width * height), at = { width, height };
    for (let n = 0; n < many; n += 1) is[next(is.length)] = 1;
    const all = nearestSet(is, at, most), some = nearestWithin(is, at, most), facts = ({ dx, dy, far }: typeof all): number[][] => [...is.keys()].map((p) => (far(p) > most ** 2 ? [] : [dx[p]!, dy[p]!]));
    expect(facts(some)).toEqual(facts(all));
    for (let p = 0; p < is.length; p += 1) if (some.isFar[p]) expect(all.far(p)).toBeGreaterThan(most ** 2);
  }
});

it('matches baseline nearestSet bit-for-bit on odd sizes, drawn masks, skips and distance caps', () => {
  for (const [width, height] of ODD_SIZES) {
    const at = { width, height };
    for (const mask of drawnMasks(width, height)) {
      const binary = Uint8Array.from(mask, (one) => (one ? 1 : 0));
      for (const most of [Infinity, 0.7, 1, 2, 3, 5, 7, 12.3]) {
        const skips = Number.isFinite(most) ? apartFrom(binary, at, Math.ceil(most) + 5) : null;
        for (const useSkips of skips ? [null, skips] : [null]) {
          const actual = nearestSet(mask, at, most, useSkips);
          const expected = plainNearestSet(mask, at, most, useSkips);
          expect(actual.dx).toEqual(expected.dx);
          expect(actual.dy).toEqual(expected.dy);
          let bad = -1;
          for (let p = 0; p < mask.length; p += 1) if (actual.far(p) !== expected.far(p)) { bad = p; break; }
          expect(bad).toBe(-1);
        }
      }
    }
  }
});

it('matches baseline withoutThin byte-for-byte across odd sizes, drawn shapes, soft values and thicknesses', () => {
  for (const [width, height] of ODD_SIZES) {
    const at = { width, height };
    for (const mask of drawnMasks(width, height)) {
      const before = mask.slice();
      for (const px of PX_VALUES) {
        const actual = withoutThin(mask, at, px);
        const expected = plainWithoutThin(mask, at, px);
        expect(actual).toEqual(expected);
        expect(mask).toEqual(before);
      }
    }
  }
});
