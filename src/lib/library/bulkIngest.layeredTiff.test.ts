import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initializeCanvas } from 'ag-psd';
import { beforeAll, describe, expect, it } from 'vitest';

import { writeLayeredPsd } from '@/../scripts/bench/compat/writers';
import { decodeTiff } from '@/lib/image/tiffDecoder';
import { classifyFileName, readHandleMeta, readSnapshot } from './bulkIngestRead';

// The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
const fixture = (name: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/compat', name)));
const layeredBytes = fixture('tiff-photoshop-layers.tif');
const flatBytes = fixture('tiff-rgba8-lzw.tif');

// Node has no ImageData; the browser's own createImageData plays this part in the app.
beforeAll(() => {
  // The flat TIFF path hands its pixels over as ImageData.
  globalThis.ImageData ??= class {
    readonly colorSpace = 'srgb';
    constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
  } as unknown as typeof ImageData;
  initializeCanvas(
    () => {
      throw new Error('Unexpected canvas request.');
    },
    (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), height, width } as ImageData),
  );
});

describe('project import of a TIFF with Photoshop layers', () => {
  it('stores the layers, with the TIFF first image as the composite (no-handle surface)', async () => {
    const file = new File([layeredBytes], 'poster.tif', { type: 'image/tiff' });
    expect(classifyFileName(file.name)).toBe('raster');
    const snap = await readSnapshot(file, 'raster');
    expect(snap.title).toBe('poster');
    expect(snap.document.layers.map((layer) => layer.name)).toEqual(['Chart', 'Hidden red']);
    const decoded = decodeTiff(layeredBytes);
    expect(snap.composite).toEqual({ width: decoded.width, height: decoded.height, data: decoded.data });
    for (const layer of snap.document.layers) expect(snap.readLayerPixels(layer)?.width).toBe(decoded.width);
  });

  it('a linked file records the layers the editor opens (handle surface), with the flat size and thumbnail', async () => {
    // The editor's File > Open routes this TIFF to its layers (useDocumentIO.layeredTiff.test.tsx), so
    // the handle row counts them as a linked PSD's row does; the thumbnail is the flat first image.
    const meta = await readHandleMeta(new File([layeredBytes], 'poster.tif'), 'raster');
    expect(meta).toMatchObject({ title: 'poster', width: 240, height: 160, layerCount: 2 });
    const snap = await readSnapshot(new File([layeredBytes], 'poster.tif'), 'raster');
    expect(meta.layerCount).toBe(snap.document.layers.length);
    // The thumbnail is the flat path's: the same first image with its layer block damaged (so it reads
    // flat, as main read every linked TIFF) gives the same size and pixels.
    const damaged = layeredBytes.slice();
    damaged.set([0x4d, 0x49, 0x42, 0x38], Buffer.from(damaged).indexOf('8BIMLayr', 0, 'latin1'));
    const flatMeta = await readHandleMeta(new File([damaged], 'poster.tif'), 'raster');
    expect(flatMeta.layerCount).toBe(1);
    expect(meta.thumbnailSource).toEqual(flatMeta.thumbnailSource);
    expect(meta.thumbnailSource).not.toBeNull();
  });

  it('the stored document is named after the title, as the flat path names it', async () => {
    const snap = await readSnapshot(new File([layeredBytes], 'shelf (2) #3.final.psd.tif'), 'raster');
    expect(snap.document.layers).toHaveLength(2);
    expect(snap.document.name).toBe(snap.title);
  });

  it('a damaged layer block imports the flat image as before', async () => {
    const bytes = layeredBytes.slice();
    const at = Buffer.from(bytes).indexOf('8BIMLayr', 0, 'latin1');
    bytes.set([0x4d, 0x49, 0x42, 0x38], at);
    const snap = await readSnapshot(new File([bytes], 'poster.tif'), 'raster');
    expect(snap.document.layers).toHaveLength(1);
    expect(snap.composite).toMatchObject({ width: 240, height: 160 });
    expect((await readHandleMeta(new File([bytes], 'poster.tif'), 'raster')).layerCount).toBe(1);
  });

  it('a flat TIFF ingests as one layer exactly as before', async () => {
    // The record shape main writes today: one raster layer named after the file, the decoded pixels.
    const snap = await readSnapshot(new File([flatBytes], 'scan.tif'), 'raster');
    const decoded = decodeTiff(flatBytes);
    expect(snap.document.layers).toHaveLength(1);
    expect(snap.document.layers[0]).toMatchObject({ name: 'scan', type: 'raster' });
    expect(snap.composite?.width).toBe(decoded.width);
    expect(Buffer.from(snap.composite!.data.buffer, snap.composite!.data.byteOffset, snap.composite!.data.byteLength).equals(Buffer.from(decoded.data))).toBe(true);
    expect((await readHandleMeta(new File([flatBytes], 'scan.tif'), 'raster')).layerCount).toBe(1);
  });
});

it.each([
  ['a CMYK Photoshop file as its finished picture', 4, [90, 80, 70, 255], [250, 90, 40, 255], ['Picture'], [90, 80, 70, 255]],
  ['an RGB Photoshop file with its layers', 3, [90, 80, 70], [250, 90, 40], ['Ground'], [250, 90, 40, 255]],
] as const)('copies %s into a project', async (_what, mode, picture, ground, names, pixel) => {
  const bytes = writeLayeredPsd({
    width: 1, height: 1, depth: 8, mode, picture: picture.map((value) => [value]),
    layers: [{ name: 'Ground', left: 0, top: 0, width: 1, height: 1, planes: [...ground, 255].map((value) => [value]) }],
  });
  const snap = await readSnapshot(new File([new Uint8Array(bytes)], 'print.psd'), 'photoshop');
  expect(snap.document.layers.map(({ name }) => name)).toEqual(names);
  expect(Array.from(snap.readLayerPixels(snap.document.layers[0]!)!.data)).toEqual(pixel);
  expect(Array.from(snap.composite!.data)).toEqual([90, 80, 70, 255]);
});
