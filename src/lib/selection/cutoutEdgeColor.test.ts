import { describe, expect, it } from 'vitest';

import { srgbToLinearChannel } from '@/lib/color/color';
import { documentSelectionToSource, sourceSelectionToDocument } from '@/lib/layer/layerTransform';
import { createSelectionFromMask } from '@/model/Selection';

import { cutoutEdge, cutoutEdgeTiles, type CutoutEdgeJob } from './cutoutEdgeColor';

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

  it('keeps a pale stitch inside the thing that the finder was not quite sure of', () => {
    const from = photo([0.35, 0.8]), stitch = 30 * SIDE + 25, pale = [140, 128, 118, 255];
    from.rgba.set(pale, stitch * 4);
    from.kept[stitch] = 200;
    expect([...cutoutEdgeTiles(from)[0]!.pixels.subarray(stitch * 4, stitch * 4 + 4)]).toEqual(pale);
  });

  it('decontaminates a wide soft fur band in linear light without leaving a pale rim', () => {
    const w = 80, h = 80;
    const rgba = new Uint8Array(w * h * 4), kept = new Uint8Array(w * h);
    const fur = [44, 34, 30], ground = [244, 242, 238];
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const at = y * w + x;
        // 12-px wide soft alpha ramp from x = 24 (0.0) to x = 36 (1.0)
        const alpha = x < 24 ? 0 : x >= 36 ? 1 : (x - 24) / 12;
        kept[at] = Math.round(alpha * 255);
        for (let c = 0; c < 3; c += 1) {
          rgba[at * 4 + c] = code(linear(ground[c]!) * (1 - alpha) + linear(fur[c]!) * alpha);
        }
        rgba[at * 4 + 3] = 255;
      }
    }
    const [tile] = cutoutEdgeTiles({ width: w, height: h, rgba, kept });
    expect(tile).toBeDefined();
    // Mid-band soft fur pixels (alpha ~ 0.33..0.75) should move close to true dark fur, removing the white rim.
    for (const x of [28, 30, 32]) {
      const at = (40 * w + x) * 4;
      for (let c = 0; c < 3; c += 1) {
        expect(Math.abs(tile!.pixels[at + c]! - fur[c]!)).toBeLessThan(18);
      }
    }
  });
});

it('gives a worker, which gets a copy of the job, the same squares for a selection and for a mask', () => {
  const { height, kept, rgba, width } = photo([0.35, 0.8]), picture = { width, height, data: rgba };
  const worker = (job: CutoutEdgeJob) => cutoutEdge(structuredClone(job));
  const mask = { width, height, data: Uint8Array.from(rgba, (_, at) => kept[at >> 2]!) };
  expect(worker({ photo: picture, kept: { mask } })).toEqual(cutoutEdgeTiles({ width, height, rgba, kept }));

  // Larger than its own pixels and turned, so that the selection's edge falls between them.
  const layer = { offset: { x: 12, y: 7 }, rotation: 0.3, size: { w: 97, h: 97 }, sourceSize: { w: width, h: height } };
  const subject = sourceSelectionToDocument(createSelectionFromMask(width, height, Float32Array.from(kept, (value) => value / 255)), layer, { width: 130, height: 120 });
  const held = Uint8Array.from(documentSelectionToSource(subject, layer).data, (value) => Math.round(value * 255));
  expect(held.some((value) => value > 0 && value < 255)).toBe(true);
  const [square, ...others] = cutoutEdgeTiles({ width, height, rgba, kept: held });
  expect(others).toEqual([]);
  expect(worker({ photo: picture, kept: { subject, layer } })).toEqual([square]);
  // On a layer of its own only what is held shows.
  const pixels = square!.pixels.map((value, at) => at % 4 === 3 ? Math.round(value * held[at >> 2]! / 255) : value);
  expect(worker({ photo: picture, kept: { subject, layer }, alone: true })).toEqual([{ rect: square!.rect, pixels }]);
});
