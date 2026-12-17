import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { PartAtlas, PixelRect, Raster, Rgb, Source } from './layerProgramTypes';
import { renderStudioShadowPatch } from './studioShadowRaster';
import { SourceUnavailableError } from './sources/types';

const SIZE = 200;
const SWEEP: Rgb = [232, 232, 232];
const DARK: Rgb = [20, 20, 22];
const LIGHT: Rgb = [180, 172, 160];
const LEFT = 50, RIGHT = 150, TOP = 50, BASE = 130;

/** Vertical Gaussian blur of every column, edge rows clamped. */
function blurColumns(values: Float64Array, sigma: number) {
  const radius = Math.ceil(4 * sigma);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, k) => Math.exp(-0.5 * ((k - radius) / sigma) ** 2));
  const sum = kernel.reduce((a, b) => a + b, 0);
  const out = new Float64Array(values.length);
  for (let x = 0; x < SIZE; x++) {
    for (let y = 0; y < SIZE; y++) {
      let acc = 0;
      for (let k = -radius; k <= radius; k++) acc += kernel[k + radius]! * values[Math.max(0, Math.min(SIZE - 1, y + k)) * SIZE + x]!;
      out[y * SIZE + x] = acc / sum;
    }
  }
  return out;
}

/**
 * A box product whose sharp base touches the floor at row BASE, on a flat sweep. With `sigma`, the whole scene,
 * matte included, is defocused vertically by a known Gaussian in linear light, as an out-of-focus base is.
 */
function scene(foreground: Rgb, sigma: number) {
  let cover = new Float64Array(SIZE * SIZE);
  for (let y = TOP; y < BASE; y++) for (let x = LEFT; x < RIGHT; x++) cover[y * SIZE + x] = 1;
  const channels = [0, 1, 2].map(c => {
    const f = SRGB8_TO_LINEAR[foreground[c]!]!, b = SRGB8_TO_LINEAR[SWEEP[c]!]!;
    return cover.map(k => k * f + (1 - k) * b);
  });
  const lin = sigma ? channels.map(channel => blurColumns(channel, sigma)) : channels;
  if (sigma) cover = blurColumns(cover, sigma);
  const product = new Uint8Array(SIZE * SIZE);
  const raster: Raster = { width: SIZE, height: SIZE, data: new Uint8Array(SIZE * SIZE * 4) };
  for (let i = 0; i < SIZE * SIZE; i++) {
    product[i] = Math.round(255 * Math.min(1, Math.max(0, cover[i]!)));
    for (let c = 0; c < 3; c++) raster.data[i * 4 + c] = encodeLinear(lin[c]![i]!);
    raster.data[i * 4 + 3] = 255;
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

function render(foreground: Rgb, sigma: number) {
  const { raster, product } = scene(foreground, sigma);
  const roi = { x: 0, y: 0, width: SIZE, height: SIZE };
  const allowed = product.map(a => 255 - a);
  const result = renderStudioShadowPatch(source, { ...raster, roi, data: raster.data.slice() }, allowed, raster,
    atlasFor(product), 'working');
  return { ...result, raster, product };
}

const digest = (result: { patch: { data: Uint8Array }; alpha: Uint8Array }) =>
  createHash('sha256').update(result.patch.data).update(result.alpha).digest('hex').slice(0, 16);

describe('studio shadow on an out-of-focus product base', () => {
  it('samples the floor below a wide defocus ramp instead of refusing a dark product on it', () => {
    let result: ReturnType<typeof render> | null = null;
    try {
      result = render(DARK, 8);
    } catch (error) {
      expect(error).not.toBeInstanceOf(SourceUnavailableError);
      throw error;
    }
    const { patch, alpha, raster, product } = result;
    // The ramp still holds product coverage 2 sigma below the base; floor samples there mix in the dark product.
    expect(product[(BASE + 16) * SIZE + 100]).toBeGreaterThan(0);
    // The shadow reaches the clear floor under the base, and no fully covered product pixel is written.
    let floorWrites = 0, productWrites = 0;
    for (let i = 0; i < SIZE * SIZE; i++) {
      if (!alpha[i] || patch.data[i * 4] === raster.data[i * 4]) continue;
      if (product[i] === 255) productWrites++;
      else if (!product[i] && Math.floor(i / SIZE) > BASE) floorWrites++;
    }
    expect(productWrites).toBe(0);
    expect(floorWrites).toBeGreaterThan(200);
  });

  it('leaves sharp and slightly soft bases byte-identical to main', () => {
    expect({
      sharpDark: digest(render(DARK, 0)),
      sharpLight: digest(render(LIGHT, 0)),
      softLight: digest(render(LIGHT, 1)),
    }).toMatchInlineSnapshot(`
      {
        "sharpDark": "7d6732d394bc7796",
        "sharpLight": "30926abbf43cf8b9",
        "softLight": "bebb965105552161",
      }
    `);
  });
});
