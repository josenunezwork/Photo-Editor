import { describe, expect, it } from 'vitest';

import { srgbToLinearChannel } from '@/lib/color/color';

import { cutoutEdgeTiles } from './cutoutEdgeColor';

const SIDE = 60, WALL = [226, 220, 208], THING = [58, 40, 32];
const linear = (code: number) => srgbToLinearChannel(code / 255);
const code = (value: number) => Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));

/** A thing right of x = 20 on a pale wall; `shares` is how much of each column from there on is the thing's. */
function photo(shares: readonly number[], trim = 0) {
  const rgba = new Uint8Array(SIDE * SIDE * 4), kept = new Uint8Array(SIDE * SIDE);
  for (let at = 0; at < kept.length; at += 1) {
    const column = at % SIDE - 20, share = column < 0 ? 0 : column < trim ? 0 : shares[column - trim] ?? 1;
    kept[at] = column < 0 ? 0 : 255;
    for (let channel = 0; channel < 3; channel += 1) {
      rgba[at * 4 + channel] = code(linear(WALL[channel]!) * (1 - share) + linear(THING[channel]!) * share);
    }
    rgba[at * 4 + 3] = 255;
  }
  return { width: SIDE, height: SIDE, rgba, kept };
}

describe('cutoutEdgeTiles', () => {
  it('takes the pale wall out of a dark edge, and touches nothing outside the edge', () => {
    const from = photo([0.35, 0.8]), [tile, ...others] = cutoutEdgeTiles(from);
    expect(others).toEqual([]);
    expect(tile!.rect).toEqual({ x: 0, y: 0, w: SIDE, h: SIDE });
    const row = 30 * SIDE;
    for (const at of [row + 20, row + 21]) {
      for (let channel = 0; channel < 3; channel += 1) expect(Math.abs(tile!.pixels[at * 4 + channel]! - THING[channel]!)).toBeLessThan(12);
    }
    for (let at = 0; at < from.kept.length; at += 1) {
      if (at % SIDE >= 20 && at % SIDE < 25) continue;
      expect(tile!.pixels.subarray(at * 4, at * 4 + 4)).toEqual(from.rgba.subarray(at * 4, at * 4 + 4));
    }
  });

  it('leaves a thing alone whose own rim is as pale as the wall', () => {
    expect(cutoutEdgeTiles(photo([], 6))).toEqual([]);
  });
});
