import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeCanvas } from 'ag-psd';
import { beforeAll, describe, expect, it } from 'vitest';

import { decodeTiff } from './tiffDecoder';
import { findTiffPhotoshopLayerBlock, readTiffPhotoshopLayers, tiffHasPhotoshopLayerTag, wrapLayerInfoAsPsd } from './tiffLayers';

// The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
// Node has no ImageData; the browser's own createImageData plays this part in the app.
beforeAll(() => {
  initializeCanvas(
    () => {
      throw new Error('Unexpected canvas request.');
    },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});

const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/compat', name)));
const layered = fixture('tiff-photoshop-layers.tif');
const flat = fixture('tiff-rgba8-lzw.tif');

/** Where the '8BIM' block header of the fixture's 'Layr' block starts in the file. */
function layrBlockAt(bytes: Uint8Array): number {
  const block = findTiffPhotoshopLayerBlock(bytes);
  if (!block) throw new Error('fixture has no layer block');
  return block.layerInfo.byteOffset - bytes.byteOffset - 12;
}

describe('Photoshop layers in a TIFF (tag 37724)', () => {
  it('reads the layers and keeps the TIFF first image as the composite', async () => {
    const result = await readTiffPhotoshopLayers(layered, 'layers');
    expect(result).not.toBeNull();
    const { parsed, composite } = result!;
    expect(parsed.document.layers.map((layer) => [layer.name, layer.visible])).toEqual([['Chart', true], ['Hidden red', false]]);
    expect(parsed.document.name).toBe('layers');
    const decoded = decodeTiff(layered);
    expect(composite).toEqual({ width: decoded.width, height: decoded.height, data: decoded.data });
    expect(parsed.compositeAsset).toBe(composite);
    // The visible chart layer carries the same pixels as the flattened image.
    const chart = parsed.layerAssets[parsed.document.layers[0]!.id]!;
    expect(chart.width).toBe(decoded.width);
    expect(Buffer.from(chart.data).equals(Buffer.from(decoded.data))).toBe(true);
  });

  it('a flat TIFF has no layer block and is left to the flat path', async () => {
    expect(findTiffPhotoshopLayerBlock(flat)).toBeNull();
    expect(await tiffHasPhotoshopLayerTag(new Blob([flat]))).toBe(false);
    expect(await readTiffPhotoshopLayers(flat, 'flat')).toBeNull();
    expect(await tiffHasPhotoshopLayerTag(new Blob([layered]))).toBe(true);
  });

  it('a block length past the tag falls back', async () => {
    const bytes = layered.slice();
    new DataView(bytes.buffer).setUint32(layrBlockAt(bytes) + 8, 0x7fff_ffff, false);
    expect(findTiffPhotoshopLayerBlock(bytes)).toBeNull();
    expect(await readTiffPhotoshopLayers(bytes, 'x')).toBeNull();
  });

  it('little-endian block signatures fall back', async () => {
    const bytes = layered.slice();
    bytes.set([0x4d, 0x49, 0x42, 0x38], layrBlockAt(bytes)); // 'MIB8'
    expect(await readTiffPhotoshopLayers(bytes, 'x')).toBeNull();
  });

  it('a tag whose data lies past the end of the file falls back', async () => {
    const bytes = layered.slice(0, layrBlockAt(layered) + 40);
    expect(findTiffPhotoshopLayerBlock(bytes)).toBeNull();
    expect(await readTiffPhotoshopLayers(bytes, 'x')).toBeNull();
  });

  it('corrupt layer records fall back instead of throwing', async () => {
    const bytes = layered.slice();
    const info = layrBlockAt(bytes) + 12;
    // Layer count 2 stays, the first record's bounds become absurd.
    new DataView(bytes.buffer).setInt32(info + 2, -0x7fff_0000, false);
    new DataView(bytes.buffer).setInt32(info + 10, 0x7fff_0000, false);
    expect(await readTiffPhotoshopLayers(bytes, 'x')).toBeNull();
  });

  it('random damage inside the layer block never throws', async () => {
    const start = layrBlockAt(layered);
    const block = findTiffPhotoshopLayerBlock(layered)!;
    let seed = 12345;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31);
    let layeredResults = 0;
    for (let round = 0; round < 60; round += 1) {
      const bytes = layered.slice();
      for (let flip = 0; flip < 4; flip += 1) bytes[start + 12 + (next() % Math.min(400, block.layerInfo.length))] = next() & 0xff;
      const result = await readTiffPhotoshopLayers(bytes, 'x');
      if (result) {
        layeredResults += 1;
        expect(result.parsed.document.layers.length).toBeGreaterThan(0);
      }
    }
    // Reaching here means no round threw; some damage (names, padding) still reads.
    expect(layeredResults).toBeGreaterThanOrEqual(0);
  });

  it('variants the reader does not support fall back (a non-RGB photometric here)', async () => {
    expect(findTiffPhotoshopLayerBlock(layered)).toMatchObject({ bitsPerSample: 8, photometric: 2, orientation: 1 });
    const bytes = layered.slice();
    const view = new DataView(bytes.buffer);
    const ifd = view.getUint32(4, false);
    for (let index = 0; index < view.getUint16(ifd, false); index += 1) {
      const at = ifd + 2 + index * 12;
      if (view.getUint16(at, false) === 262) view.setUint16(at + 8, 1, false);
    }
    expect(findTiffPhotoshopLayerBlock(bytes)?.photometric).toBe(1);
    expect(await readTiffPhotoshopLayers(bytes, 'x')).toBeNull();
  });

  it('the stand-in composite is bounded by the validated dimensions', () => {
    expect(() => wrapLayerInfoAsPsd(new Uint8Array(4), 0, 1)).toThrow(RangeError);
    expect(() => wrapLayerInfoAsPsd(new Uint8Array(4), 40_000, 1)).toThrow(RangeError);
    // 3 channels x (2-byte count + 2 bytes per 128-pixel run) per row, plus fixed headers.
    expect(wrapLayerInfoAsPsd(new Uint8Array(4), 256, 2).length).toBe(26 + 16 + 4 + 4 + 2 + 6 * 2 + 6 * 4);
  });
});
