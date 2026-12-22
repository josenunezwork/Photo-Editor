/** The DNG forms camera files use, and the finished rendering the app opens, on generated files. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gainMapOpcode, writeDngVariant, type DngTag, type DngVariant } from './rawDngVariants.testFixture';
import { RAW_WASM_SOURCE_PATH, decodeRawImage, type RawDecodeOptions } from './rawImageDecode';

const wasm = new Uint8Array(readFileSync(new URL(`../../../${RAW_WASM_SOURCE_PATH}`, import.meta.url)));
const decode = (bytes: Uint8Array, options: Partial<RawDecodeOptions> = {}) => decodeRawImage(bytes, { maxPixels: 64_000_000, wasm, ...options });
const pixel = (image: { width: number; data: Uint8Array }, x: number, y: number) => Array.from(image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 3));

/** Every bit used, rows and columns told apart. */
const busy = (x: number, y: number, plane = 0) => (Math.imul(x * 131 + y * 977 + plane * 53, 40_503) >>> 7) & 0xffff;
const base: DngVariant = { width: 46, height: 34, sensor: busy };
const flat = (value: number, extra: Partial<DngVariant> = {}) => writeDngVariant({ width: 24, height: 24, sensor: () => value, ...extra });

describe('DNG forms that hold the same picture', () => {
  it('reads lossless JPEG tiles with every predictor, one or two components', async () => {
    const plain = await decode(writeDngVariant(base));
    for (let predictor = 1; predictor <= 7; predictor += 1) {
      for (const components of [1, 2] as const) {
        // 32x16 tiles overhang the right and bottom edges.
        const image = await decode(writeDngVariant({ ...base, tile: [32, 16], ljpeg: { predictor, components } }));
        expect(image, `predictor ${String(predictor)}, ${String(components)} components`).toEqual(plain);
      }
    }
  });

  it('reads either byte order', async () => {
    expect(await decode(writeDngVariant({ ...base, bigEndian: true }))).toEqual(await decode(writeDngVariant(base)));
    expect(await decode(writeDngVariant({ ...base, bigEndian: true, tile: [16, 16], ljpeg: { predictor: 6 } }))).toEqual(await decode(writeDngVariant(base)));
  });

  it('reads samples packed in 10, 12 and 14 bits', async () => {
    for (const bits of [10, 12, 14]) {
      const sensor = (x: number, y: number) => busy(x, y) >> (16 - bits);
      const white: DngTag = [50_717, 'long', [(1 << bits) - 1]];
      expect(await decode(writeDngVariant({ ...base, sensor, bits, tags: [white] })), `${String(bits)} bits`)
        .toEqual(await decode(writeDngVariant({ ...base, sensor, tags: [white] })));
    }
  });

  it('applies the linearization table', async () => {
    const table = Array.from({ length: 256 }, (_, i) => i * i);
    const stored = (x: number, y: number) => busy(x, y) & 255;
    expect(await decode(writeDngVariant({ ...base, sensor: stored, bits: 8, tags: [[50_712, 'short', table], [50_717, 'long', [65_025]]] })))
      .toEqual(await decode(writeDngVariant({ ...base, sensor: (x, y) => Math.round(table[stored(x, y)]! / 65_025 * 65_535) })));
  });

  it('applies a lens-shading gain map to the positions it names', async () => {
    // Red sites only, brighter to the right: a two-point map over the width.
    const opcode = gainMapOpcode([0, 0, 24, 24], [1, 2], [1, 3]);
    const image = await decode(flat(9_000, { tags: [[51_009, 'undefined', opcode]] }), { rendering: 'plain' });
    const [left, right] = [pixel(image, 2, 12), pixel(image, 20, 12)];
    expect(right[0]! - left[0]!).toBeGreaterThan(40);
    expect(right.slice(1)).toEqual(left.slice(1));
  });
});

describe('framing', () => {
  it('shows the default crop of the active area, not the masked and border pixels around it', async () => {
    // Bright border; the picture is the 20x12 rectangle at (6 + 3, 4 + 2).
    const inside = (x: number, y: number) => x >= 9 && x < 29 && y >= 6 && y < 18;
    const image = await decode(writeDngVariant({
      width: 40, height: 28, sensor: (x, y) => inside(x, y) ? 3_000 : 60_000,
      tags: [[50_829, 'long', [4, 6, 26, 38]], [50_719, 'long', [3, 2]], [50_720, 'long', [20, 12]]],
    }));
    expect([image.width, image.height]).toEqual([20, 12]);
    expect(Math.max(...pixel(image, 10, 6))).toBeLessThan(120);
  });
});

describe('the finished rendering', () => {
  it('shows blown highlights white and keeps greys grey, whatever the white balance', async () => {
    for (const demosaic of ['bilinear', 'rcd'] as const) {
      expect(pixel(await decode(flat(65_535), { demosaic }), 12, 12), demosaic).toEqual([255, 255, 255]);
      // Two blown channels and one just under: still no tint.
      const nearly = await decode(flat(0, { sensor: (x, y) => (y & 1) === 0 && (x & 1) === 0 ? 40_000 : 65_535 }), { demosaic });
      expect(pixel(nearly, 12, 12), demosaic).toEqual([255, 255, 255]);
      const grey = await decode(flat(0, { sensor: (x, y) => 20_000 * ((x & 1) !== (y & 1) ? 1 : (y & 1) === 0 ? 0.5 : 0.8) }), { demosaic });
      const [r, g, b] = pixel(grey, 12, 12) as [number, number, number];
      expect(Math.max(r, g, b) - Math.min(r, g, b), demosaic).toBeLessThanOrEqual(1);
    }
  });

  it('brightens the middle, holds black and white, and follows the baseline exposure', async () => {
    const at = async (value: number, stops = 0, rendering: 'photo' | 'plain' = 'photo') =>
      pixel(await decode(flat(value, { tags: [[50_730, 'srational', [stops]], [50_728, 'rational', [1, 1, 1]]] }), { rendering }), 12, 12)[1]!;
    expect(await at(0)).toBe(0);
    expect(await at(65_535, 1)).toBe(255);
    const mid = 0.18 * 65_535;
    expect(await at(mid)).toBeGreaterThan(await at(mid, 0, 'plain') + 15);
    expect(await at(mid, 1)).toBeGreaterThan(await at(mid) + 25);
    expect(await at(mid, -1)).toBeLessThan(await at(mid) - 25);
    // Exposure never blows what the sensor held.
    expect(await at(0.8 * 65_535, 1.5)).toBeLessThan(255);
  });

  it('develops a monochrome sensor as grey, ignoring colour tags', async () => {
    const image = await decode(writeDngVariant({ ...base, tags: [[262, 'short', [34_892]]], without: [33_421, 33_422] }));
    for (let at = 0; at < image.data.length; at += 4) {
      if (image.data[at] !== image.data[at + 1] || image.data[at] !== image.data[at + 2]) throw new Error(`tint at ${String(at / 4)}`);
    }
    expect(new Set(image.data).size).toBeGreaterThan(50);
  });

  it('opens a file with no colour matrix or white balance', async () => {
    const image = await decode(flat(20_000, { without: [50_721, 50_728] }));
    expect(pixel(image, 12, 12)).toEqual(pixel(image, 13, 13));
  });
});

describe('files that do not open', () => {
  it('says a sound DNG of an unread kind is unsupported, not damaged', async () => {
    for (const tag of [[259, 'short', [34_892]], [259, 'short', [52_546]], [339, 'short', [3]], [262, 'short', [2]]] as DngTag[]) {
      await expect(decode(flat(9_000, { tags: [tag] })), String(tag)).rejects.toMatchObject({ name: 'RawImageDecodeError', code: 'unsupported' });
    }
  });

  it('says a file cut short is damaged, in every compression', async () => {
    for (const form of [{}, { bits: 12 }, { tile: [16, 16], ljpeg: { predictor: 1 } }] as Partial<DngVariant>[]) {
      const bytes = writeDngVariant({ ...base, ...form });
      for (const kept of [0.2, 0.6, 0.97]) {
        await expect(decode(bytes.slice(0, Math.floor(bytes.length * kept)))).rejects.toMatchObject({ code: 'damaged' });
      }
    }
  });

  it('refuses a size over the limit before reading any pixels', async () => {
    const bytes = writeDngVariant({ ...base, tags: [[256, 'long', [60_000]], [257, 'long', [60_000]]] });
    await expect(decode(bytes)).rejects.toMatchObject({ code: 'too-large' });
  });

  it('answers a corrupted header with a refusal or a picture, then decodes the next file', async () => {
    const good = writeDngVariant({ ...base, tile: [16, 16], ljpeg: { predictor: 1 } });
    const expected = await decode(good);
    let seed = 7;
    const next = (limit: number) => { seed = Math.imul(seed, 48_271) >>> 0; return seed % limit; };
    for (let round = 0; round < 150; round += 1) {
      const bytes = good.slice();
      for (let i = 0; i < 3; i += 1) bytes[8 + next(700)] = next(256);
      const outcome = await decode(bytes).then(() => 'opened', (error: unknown) => (error as Error).name);
      expect(['opened', 'RawImageDecodeError']).toContain(outcome);
    }
    expect(await decode(good)).toEqual(expected);
  });
});
