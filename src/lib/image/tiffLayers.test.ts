import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeCanvas, writePsd } from 'ag-psd';
import { beforeAll, describe, expect, it } from 'vitest';

import { decodeTiff } from './tiffDecoder';
import { photoshopImageSourceData, psdLayerInfo, writeTiff } from '@/../scripts/bench/compat/writers';
import { findTiffPhotoshopLayerBlock, MAX_LAYERED_TIFF_FILE_BYTES, readTiffPhotoshopLayers, readTiffPhotoshopLayersFromFile, tiffHasPhotoshopLayerTag, tiffHoldsPhotoshopLayers, wrapLayerInfoAsPsd, layersMatchComposite } from './tiffLayers';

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
    expect(parsed.fidelity).toBe('full');
    expect(parsed.warnings).toEqual([]);
  });

  it('a flat TIFF has no layer block and is left to the flat path', async () => {
    expect(findTiffPhotoshopLayerBlock(flat)).toBeNull();
    expect(await tiffHasPhotoshopLayerTag(new Blob([flat]))).toBe(false);
    expect(await readTiffPhotoshopLayers(flat, 'flat')).toBeNull();
    expect(await tiffHasPhotoshopLayerTag(new Blob([layered]))).toBe(true);
  });

  it('the file entry reads only TIFFs with the tag, within the size bound', async () => {
    const result = await readTiffPhotoshopLayersFromFile(new Blob([layered]), 'poster');
    expect(result?.parsed.document.layers.map((layer) => layer.name)).toEqual(['Chart', 'Hidden red']);
    expect(await readTiffPhotoshopLayersFromFile(new Blob([flat]), 'flat')).toBeNull();
    expect(await readTiffPhotoshopLayersFromFile(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])]), 'png')).toBeNull();
    expect(await readTiffPhotoshopLayersFromFile(new Blob([]), 'empty')).toBeNull();
    // Above the PSD reader's own file ceiling: flat, and the bytes are never read.
    let reads = 0;
    const huge = { size: MAX_LAYERED_TIFF_FILE_BYTES + 1, slice: () => { reads += 1; return new Blob([layered]); }, arrayBuffer: async () => { reads += 1; return layered.buffer; } } as unknown as Blob;
    expect(await readTiffPhotoshopLayersFromFile(huge, 'huge')).toBeNull();
    expect(reads).toBe(0);
    // A read that fails mid-way is a doubt, not a throw.
    const failing = { size: layered.length, slice: () => { throw new Error('gone'); } } as unknown as Blob;
    expect(await readTiffPhotoshopLayersFromFile(failing, 'gone')).toBeNull();
    // A run saves what it reads, so for it the file must not pass for one picture.
    await expect(tiffHoldsPhotoshopLayers(failing)).rejects.toThrow('gone');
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

  // A tool that re-renders the first image (resize, crop, recolour) may copy tag 37724 through untouched.
  describe('the layers must describe the first image', () => {
    const solid = (width: number, height: number, rgba: readonly number[]) => {
      const data = new Uint8ClampedArray(width * height * 4);
      for (let index = 0; index < width * height; index += 1) data.set(rgba, index * 4);
      return { width, height, data, colorSpace: 'srgb' } as ImageData;
    };
    /** A big-endian RGBA TIFF whose first image is `flat` and whose tag 37724 holds `children`. */
    const layeredTiff = (width: number, height: number, flat: readonly number[], children: unknown[], psdWidth = width, psdHeight = height) => {
      const psd = writePsd({ width: psdWidth, height: psdHeight, imageData: solid(psdWidth, psdHeight, [0, 0, 0, 255]), children } as never, { generateThumbnail: false });
      const samples = new Uint8Array(solid(width, height, flat).data);
      return writeTiff({ width, height, bitsPerSample: 8, photometric: 2, samplesPerPixel: 4, extraAlpha: 1, samples, compression: 8, bigEndian: true, imageSourceData: photoshopImageSourceData(psdLayerInfo(new Uint8Array(psd))) } as never);
    };
    const base = (rgba: readonly number[], extra: Record<string, unknown> = {}) => ({ name: 'Base', top: 0, left: 0, imageData: solid(60, 40, rgba), ...extra });

    it('stale layers from a larger original fall back', async () => {
      const bytes = layeredTiff(60, 40, [0, 0, 255, 255], [{ name: 'Old', top: 0, left: 0, imageData: solid(240, 160, [0, 255, 0, 255]) }], 240, 160);
      expect(await readTiffPhotoshopLayers(bytes, 'x')).toBeNull();
    });

    it('same-size layers that do not composite to the first image fall back', async () => {
      expect(await readTiffPhotoshopLayers(layeredTiff(60, 40, [0, 0, 255, 255], [base([0, 255, 0, 255])]), 'x')).toBeNull();
    });

    it('layers that composite to the first image are kept, opacity and offsets included', async () => {
      // Red at 50% over blue: Photoshop's flattened pixel is (128, 0, 127).
      const children = [base([0, 0, 255, 255]), { name: 'Half', top: 10, left: 20, opacity: 128 / 255, imageData: solid(20, 10, [255, 0, 0, 255]) }];
      const psd = writePsd({ width: 60, height: 40, imageData: solid(60, 40, [0, 0, 0, 255]), children } as never, { generateThumbnail: false });
      const flat = new Uint8Array(solid(60, 40, [0, 0, 255, 255]).data);
      for (let y = 10; y < 20; y += 1) for (let x = 20; x < 40; x += 1) flat.set([128, 0, 127, 255], (y * 60 + x) * 4);
      const bytes = writeTiff({ width: 60, height: 40, bitsPerSample: 8, photometric: 2, samplesPerPixel: 4, extraAlpha: 1, samples: flat, compression: 8, bigEndian: true, imageSourceData: photoshopImageSourceData(psdLayerInfo(new Uint8Array(psd))) } as never);
      const result = await readTiffPhotoshopLayers(bytes, 'x');
      expect(result?.parsed.document.layers.map((layer) => layer.name)).toEqual(['Base', 'Half']);
    });

    it('the file entry every open surface uses keeps the same guarantees', async () => {
      const read = (bytes: Uint8Array) => readTiffPhotoshopLayersFromFile(new Blob([new Uint8Array(bytes)]), 'x');
      // Within 3 levels of the first image: kept. 4 levels off: flat.
      expect(await read(layeredTiff(60, 40, [0, 0, 252, 255], [base([0, 0, 255, 255])]))).not.toBeNull();
      expect(await read(layeredTiff(60, 40, [0, 0, 251, 255], [base([0, 0, 255, 255])]))).toBeNull();
      // Stale layers (a re-rendered first image) and a lossy reader warning: flat.
      expect(await read(layeredTiff(60, 40, [0, 0, 255, 255], [base([0, 255, 0, 255])]))).toBeNull();
      expect(await read(layeredTiff(60, 40, [10, 20, 30, 255], [base([10, 20, 30, 255]), { name: 'Invert', adjustment: { type: 'invert' } }]))).toBeNull();
    });

    it('a layer stack the reader cannot represent (a lossy warning) falls back', async () => {
      const stacks: Record<string, unknown[]> = {
        adjustment: [base([10, 20, 30, 255]), { name: 'Invert', adjustment: { type: 'invert' } }],
        fill: [base([10, 20, 30, 255]), base([200, 20, 30, 255], { name: 'Top', fillOpacity: 0 })],
        satin: [base([10, 20, 30, 255], { effects: { satin: { enabled: true, size: { units: 'Pixels', value: 5 }, distance: { units: 'Pixels', value: 5 }, color: { r: 255, g: 0, b: 0 }, opacity: 1, angle: 10, blendMode: 'multiply' } } })],
      };
      for (const [name, children] of Object.entries(stacks)) {
        expect([name, await readTiffPhotoshopLayers(layeredTiff(60, 40, [10, 20, 30, 255], children), 'x')]).toEqual([name, null]);
      }
    });
  });

  it('the document is named exactly as given, as the flat path names it', async () => {
    const result = await readTiffPhotoshopLayers(layered, 'shelf (2) #3.final.psd');
    expect(result?.parsed.document.name).toBe('shelf (2) #3.final.psd');
  });
});

describe('tiffLayersDepth', () => {
  type Doc = Parameters<typeof layersMatchComposite>[0];

  const base = { blendMode: 'normal', hasMask: false, clipToBelow: false, effects: [], styles: [], quad: null, rotation: 0, blendIf: null, opacity: 1, offset: { x: 0, y: 0 }, size: { w: 1, h: 1 } };

  function stack(groupCount: number, parentOfLeaf: string | null | 'missing'): Doc {
    const layers: unknown[] = [];
    for (let i = 0; i < groupCount; i += 1) {
      layers.push({ ...base, id: `g${i}`, type: 'group', blendMode: 'pass-through', visible: true, parentId: i === 0 ? null : `g${i - 1}` });
    }
    const parentId = parentOfLeaf === 'missing' ? 'nope' : parentOfLeaf === null && groupCount > 0 ? `g${groupCount - 1}` : parentOfLeaf;
    layers.push({ ...base, id: 'leaf', type: 'raster', visible: true, parentId });
    // The leaf is green; the first image is empty, so a visible leaf must make the match fail.
    return { document: { layers }, layerAssets: { leaf: { width: 1, height: 1, data: new Uint8Array([0, 255, 0, 255]) } } } as unknown as Doc;
  }

  const red = { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) };

  describe('layersMatchComposite ancestor walk limits', () => {
    it.each([10, 200, 300])('a visible green layer in %i nested groups does not match an empty image', (depth) => {
      expect(layersMatchComposite(stack(depth, null), red)).toBe(false);
    });
    it('an unknown parentId is a doubt, not a hidden layer', () => {
      expect(layersMatchComposite(stack(0, 'missing'), red)).toBe(false);
    });
  });
});
