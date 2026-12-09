import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { compositeDetailTransferPatch } from './detailTransfer';
import type { PartAtlas, PixelRect, Raster, Rgb, Source } from './layerProgramTypes';
import { renderStudioShadowPatch } from './studioShadowRaster';

const SIZE = 160;
/** Product alpha on the three anti-aliased rows under its base. */
const EDGE_RAMP = [191, 128, 64];
const SWEEP: Rgb = [232, 232, 232];

/**
 * A product with a 3 px anti-aliased lower edge on a flat light sweep, composited in linear light
 * from a known foreground and backdrop so the edge pixels have a known truth.
 */
function scene(foreground: Rgb, busyGap = false) {
  const product = new Uint8Array(SIZE * SIZE);
  const raster: Raster = { width: SIZE, height: SIZE, data: new Uint8Array(SIZE * SIZE * 4) };
  const left = Math.round(SIZE * 0.25), right = Math.round(SIZE * 0.75);
  const top = Math.round(SIZE * 0.2), base = Math.round(SIZE * 0.6);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const inside = x >= left && x < right;
      const a = !inside || y < top ? 0 : y < base ? 255 : EDGE_RAMP[y - base] ?? 0;
      product[i] = a;
      for (let c = 0; c < 3; c++) {
        const k = a / 255;
        // Dark pinstripes across the base and the floor under it: the backdrop at the edge is not the sweep.
        const back = busyGap && y >= base && y < base + 5 && (y - base) % 2 === 1 ? 40 : SWEEP[c]!;
        raster.data[i * 4 + c] = encodeLinear(k * SRGB8_TO_LINEAR[foreground[c]!]! + (1 - k) * SRGB8_TO_LINEAR[back]!);
      }
      raster.data[i * 4 + 3] = 255;
    }
  }
  return { raster, product };
}

function crop(mask: Uint8Array, roi: PixelRect) {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) out.set(mask.subarray((roi.y + y) * SIZE + roi.x, (roi.y + y) * SIZE + roi.x + roi.width), y * roi.width);
  return out;
}

function atlasFor(product: Uint8Array): PartAtlas {
  const size = { width: SIZE, height: SIZE };
  return {
    workingSize: size, nativeSize: size,
    isReliable: ref => 'part' in ref && ref.part === 'product',
    listParts: () => ['product'], listPicks: () => [],
    getMask: (ref, _grid, roi) => !('part' in ref) || ref.part !== 'product' ? null : roi ? crop(product, roi) : product,
  };
}

const source = { op: 'studio-shadow', params: { light: 'top-front', strength: 1 } } as Extract<Source, { op: string }>;

/** Renders the shadow and composites it the way the preview route does. */
function shade(raster: Raster, product: Uint8Array) {
  const roi = { x: 0, y: 0, width: SIZE, height: SIZE };
  const allowed = product.map(a => 255 - a);
  const { patch, alpha } = renderStudioShadowPatch(source, { ...raster, roi, data: raster.data.slice() }, allowed, raster,
    atlasFor(product), 'working');
  return compositeDetailTransferPatch({ destination: raster, roi, alpha, patch, detail: 'none' }).raster;
}

/** Edge-pixel error against truth: the known foreground over the shadowed sweep. */
function edgeError(foreground: Rgb) {
  const { raster, product } = scene(foreground);
  const out = shade(raster, product);
  // The same matte over a sweep-coloured product: every pixel is backdrop, so its output is the shadowed sweep.
  const plain = scene(SWEEP);
  const sweepOut = shade(plain.raster, plain.product);
  let edges = 0, signed = 0, worst = 0, darker = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    const a = product[i]!;
    if (a === 0 || a === 255 || sweepOut.data[i * 4] === plain.raster.data[i * 4]) continue;
    edges++;
    const k = a / 255;
    for (let c = 0; c < 3; c++) {
      const b = SRGB8_TO_LINEAR[SWEEP[c]!]!;
      // sweepOut = k*B + (1-k)*B*shade, so truth = k*F + sweepOut - k*B in linear light.
      const truth = encodeLinear(k * SRGB8_TO_LINEAR[foreground[c]!]! + SRGB8_TO_LINEAR[sweepOut.data[i * 4 + c]!]! - k * b);
      const diff = out.data[i * 4 + c]! - truth;
      signed += diff;
      worst = Math.max(worst, Math.abs(diff));
      if (diff < 0) darker++;
    }
  }
  return { edges, worst, meanSigned: signed / (edges * 3), darker, raster, product, out };
}

/** Digest of every pixel that is not a matte edge (product interior and floor). */
function nonEdgeDigest(product: Uint8Array, out: Raster) {
  const hash = createHash('sha256');
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (product[i]! > 0 && product[i]! < 255) continue;
    hash.update(out.data.subarray(i * 4, i * 4 + 4));
  }
  return hash.digest('hex');
}

function digest(product: Uint8Array, out: Raster, edgesOnly: boolean | null) {
  const hash = createHash('sha256');
  for (let i = 0; i < SIZE * SIZE; i++) {
    const edge = product[i]! > 0 && product[i]! < 255;
    if (edgesOnly !== null && edge !== edgesOnly) continue;
    hash.update(out.data.subarray(i * 4, i * 4 + 4));
  }
  return hash.digest('hex');
}

/** Edge pixels the shadow wrote. */
function edgeWrites(product: Uint8Array, before: Raster, after: Raster) {
  let count = 0;
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (product[i]! > 0 && product[i]! < 255 && after.data[i * 4] !== before.data[i * 4]) count++;
  }
  return count;
}

const DARK: Rgb = [60, 62, 70];
/** Recorded from main (9a29657167) before this change. */
const MAIN = {
  lightAll: '6cdefaf995b06893978233a0a42c1d8fc9a0b7c0d6a5185023b5e030aca34988',
  darkNonEdge: 'b8d68c232bf7f9e134abccfffd123b31be9f51c66254b7bbcb9529227fbefc0d',
  busyAll: '4651943f88bd13005d40dc2d50422c93d137ca87640ec914610787faedf12f5e',
};

describe('studio shadow under a dark product edge', () => {
  it('shades the backdrop share of dark-product edge pixels to within 2 levels of truth', () => {
    const dark = edgeError(DARK);
    const reached = edgeWrites(dark.product, dark.raster, dark.out);
    console.info('[studioShadow.darkEdge] dark', { edges: dark.edges, reached, worst: dark.worst, meanSigned: dark.meanSigned });
    // Main skipped these pixels at the colour gate: 0 writes, up to 72 levels lighter than truth.
    expect(reached).toBeGreaterThan(200);
    expect(dark.worst).toBeLessThanOrEqual(2);
    expect(Math.abs(dark.meanSigned)).toBeLessThan(0.5);
  });

  it('keeps the light product, and the dark product off the edge, byte-identical to main', () => {
    const light = edgeError([248, 248, 248]);
    const dark = edgeError(DARK);
    console.info('[studioShadow.darkEdge] digests', { lightAll: digest(light.product, light.out, null), darkNonEdge: digest(dark.product, dark.out, false) });
    expect(digest(light.product, light.out, null)).toBe(MAIN.lightAll);
    expect(digest(dark.product, dark.out, false)).toBe(MAIN.darkNonEdge);
  });

  it('leaves a dark edge unshaded when the floor under it is not the sweep', () => {
    const busy = scene(DARK, true);
    const out = shade(busy.raster, busy.product);
    console.info('[studioShadow.darkEdge] busy', { busyAll: digest(busy.product, out, null), writes: edgeWrites(busy.product, busy.raster, out) });
    expect(edgeWrites(busy.product, busy.raster, out)).toBe(0);
    expect(digest(busy.product, out, null)).toBe(MAIN.busyAll);
  });
});
