import { describe, expect, it } from 'vitest';
import { keepStrands, strandColors } from './softStrands';

const SIDE = 640, WALL = [205, 180, 150], DARK = [40, 28, 24];

/** A dark ball before a calm wall, with or without single hairs round it, the hairs' true shares, and a mask that holds the ball alone. */
function drawn(hairs: number) {
  const data = new Uint8Array(SIDE * SIDE * 4), share = new Float32Array(SIDE * SIDE), mask = new Uint8Array(SIDE * SIDE), ball = 170;
  for (let i = 0; i < share.length; i += 1) if (Math.hypot(i % SIDE - 320, Math.floor(i / SIDE) - 320) < ball) { share[i] = 1; mask[i] = 255; }
  for (let k = 0; k < hairs; k += 1) for (let far = ball - 2; far < ball + 11; far += 0.25) {
    const turn = k / hairs * Math.PI * 2 + Math.sin(k * 7) * 0.02 + (far - ball) * 0.0012 * Math.sin(k), x = 320 + Math.cos(turn) * far, y = 320 + Math.sin(turn) * far;
    for (let yy = Math.floor(y); yy <= Math.floor(y) + 1; yy += 1) for (let xx = Math.floor(x); xx <= Math.floor(x) + 1; xx += 1) { const i = yy * SIDE + xx; share[i] = Math.max(share[i]!, (1 - Math.abs(xx - x)) * (1 - Math.abs(yy - y))); }
  }
  for (let i = 0; i < share.length; i += 1) for (let c = 0; c < 4; c += 1) {
    const grain = ((i * 7919) % 5) - 2;
    data[i * 4 + c] = c === 3 ? 255 : Math.round((((WALL[c]! / 255) ** 2.2 * (1 - share[i]!) + (DARK[c]! / 255) ** 2.2 * share[i]!) ** (1 / 2.2)) * 255 + grain);
  }
  return { mask, photo: { width: SIDE, height: SIDE, data }, share };
}

describe('single hairs at the edge of a cut-out', () => {
  it('brings hairs back in their own color', () => {
    const { mask, photo, share } = drawn(110), kept = keepStrands(mask, photo);
    const miss = (of: Uint8Array) => { let sum = 0; for (let i = 0; i < share.length; i += 1) sum += Math.abs(of[i]! / 255 - share[i]!); return sum; };
    expect(miss(kept)).toBeLessThan(miss(mask) * 0.25);
    const colors = strandColors(kept, photo)!;
    let seen = 0, red = 0;
    colors.at.forEach((at, k) => { if (share[at]! > 0.3 && share[at]! < 0.7 && colors.much[k]! > 0.9) { seen += 1; red += colors.rgb[k * 3]!; } });
    expect(seen).toBeGreaterThan(100);
    // The wall is 0.61 in linear light, the hair 0.02.
    expect(red / seen).toBeLessThan(0.1);
  });

  it('reads the same hairs in a part of the photo that says how large the whole is', () => {
    const { mask, photo } = drawn(110), from = 100, side = 439, part = new Uint8Array(side * side), data = new Uint8Array(side * side * 4), whole = keepStrands(mask, photo), same = new Uint8Array(side * side);
    for (let y = 0; y < side; y += 1) for (let x = 0; x < side; x += 1) {
      const i = (y + from) * SIDE + x + from, to = y * side + x;
      part[to] = mask[i]!; same[to] = whole[i]!; data.set(photo.data.subarray(i * 4, i * 4 + 4), to * 4);
    }
    expect(keepStrands(part, { width: side, height: side, data, long: SIDE })).toEqual(same);
    expect(keepStrands(part, { width: side, height: side, data })).not.toEqual(same);
  });

  it('reads more boldly only where the people model saw hair, so that a dotted dress or a beard stays whole', () => {
    const { mask, photo } = drawn(110), map = (hair: number) => ({ width: 1, height: 1, data: Uint8Array.of(hair) });
    expect(keepStrands(mask, photo, map(255))).not.toBe(mask);
    expect(keepStrands(mask, photo, map(0))).toBe(mask);
  });

  it('bites no pale straw out of a woven rim that no model called hair', () => {
    const { mask, photo } = drawn(110), straw: number[] = [];
    for (let i = 0; i < mask.length; i += 1) {
      const x = i % SIDE - 320, y = Math.floor(i / SIDE) - 320, deep = 170 - Math.hypot(x, y);
      if (deep < 5 || deep > 9 || Math.floor((Math.atan2(y, x) + Math.PI) * 20) % 2 === 1) continue;
      straw.push(i);
      for (let c = 0; c < 3; c += 1) photo.data[i * 4 + c] = Math.round(DARK[c]! * 0.4 + WALL[c]! * 0.6);
    }
    const kept = keepStrands(mask, photo);
    expect(kept).not.toBe(mask);
    expect(straw.filter((i) => kept[i]! < 200).length).toBeLessThan(straw.length * 0.02);
  });

  it('leaves a thing without hair as it is', () => {
    const { mask, photo } = drawn(0);
    expect(keepStrands(mask, photo)).toBe(mask);
    expect(strandColors(mask, photo)).toBeNull();
  });
});
