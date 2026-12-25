import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { MAX_ARCHIVE_COMPRESSED_BYTES, MAX_ARCHIVE_ENTRIES } from '@/lib/platform/archiveLimits';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { createDocument } from '@/model/Document';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createLayerStyle,
  createRasterLayer,
  createSmartObjectContent,
  createTextContent,
  layerSourceSize,
} from '@/model/Layer';
import { createFullSelection } from '@/model/Selection';
import type { BlendMode } from '@/model/types';
import {
  createFlattenedOpenRasterArchive,
  createOpenRasterArchive,
  createOpenRasterThumbnailPixels,
  FLATTENED_OPEN_RASTER_CAPABILITY_REPORT,
  isOpenRasterFile,
  OPEN_RASTER_MIME_TYPE,
  openRasterDownloadName,
  openRasterWarningSummary,
  parseOpenRasterArchive,
  parseOpenRasterFile,
} from './openRaster';
import { readOpenRasterPngInfo } from './openRasterPngInfo';

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;

function fakePng(
  width: number,
  height: number,
  options: { bitDepth?: number; colorType?: number; interlace?: number } = {},
): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set(PNG_SIGNATURE, 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([73, 72, 68, 82], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = options.bitDepth ?? 8;
  bytes[25] = options.colorType ?? 6;
  bytes[26] = 0;
  bytes[27] = 0;
  bytes[28] = options.interlace ?? 0;
  return bytes;
}

function pixels(width: number, height: number, seed = 0): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < data.length; index += 1) {
    data[index] = (seed + index) % 256;
  }

  return { width, height, data };
}

function encoder(input: { width: number; height: number }): Promise<Uint8Array> {
  return Promise.resolve(fakePng(input.width, input.height));
}

function archiveFromXml(
  xml: string,
  assets: Record<string, Uint8Array> = {},
  options: {
    merged?: Uint8Array;
    mimetypeFirst?: boolean;
    thumbnail?: Uint8Array;
  } = {},
): Uint8Array {
  const required: Zippable = {};
  const mime: Zippable[string] = [strToU8(OPEN_RASTER_MIME_TYPE), { level: 0 }];

  if (options.mimetypeFirst !== false) {
    required.mimetype = mime;
  }

  required['stack.xml'] = strToU8(xml);

  if (options.mimetypeFirst === false) {
    required.mimetype = mime;
  }

  for (const [path, bytes] of Object.entries(assets)) {
    required[path] = [bytes, { level: 0 }];
  }

  required['mergedimage.png'] = [options.merged ?? fakePng(100, 80), { level: 0 }];
  required['Thumbnails/thumbnail.png'] = [options.thumbnail ?? fakePng(100, 80), { level: 0 }];
  return zipSync(required, { level: 6, mtime: new Date('2000-01-01T00:00:00.000Z') });
}

function firstZipEntry(archive: Uint8Array): { method: number; name: string } {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  const nameLength = view.getUint16(26, true);

  return {
    method: view.getUint16(8, true),
    name: strFromU8(archive.subarray(30, 30 + nameLength)),
  };
}

function warningCodes(warnings: Array<{ code: string }>): string[] {
  return warnings.map((warning) => warning.code);
}

describe('OpenRaster archive safety', () => {
  it('rejects oversized File metadata before allocating its ArrayBuffer', async () => {
    const arrayBuffer = vi.fn<() => Promise<ArrayBuffer>>();
    const file = {
      arrayBuffer,
      name: 'oversized.ora',
      size: MAX_ARCHIVE_COMPRESSED_BYTES + 1,
    } as unknown as File;

    await expect(parseOpenRasterFile(file)).rejects.toMatchObject({
      actual: MAX_ARCHIVE_COMPRESSED_BYTES + 1,
      code: 'compressed-file-limit',
      limit: MAX_ARCHIVE_COMPRESSED_BYTES,
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it('rejects PNG decode bombs from layer, merged, and thumbnail headers before bitmap decode', () => {
    const oversizedWidth = 16_384;
    const oversizedHeight = 8_193;
    const oversizedPng = fakePng(oversizedWidth, oversizedHeight);
    const layerXml = '<image version="0.0.6" w="100" h="80"><stack><layer src="data/bomb.png" /></stack></image>';

    expect(() => parseOpenRasterArchive(archiveFromXml(layerXml, {
      'data/bomb.png': oversizedPng,
    }))).toThrow(/data\/bomb\.png.*Maximum supported is 512 MB/);

    const oversizedCanvasXml = `<image version="0.0.6" w="${oversizedWidth.toString()}" h="${oversizedHeight.toString()}"><stack /></image>`;
    expect(() => parseOpenRasterArchive(archiveFromXml(oversizedCanvasXml, {}, {
      merged: oversizedPng,
      thumbnail: fakePng(1, 1),
    }))).toThrow(/mergedimage\.png.*Maximum supported is 512 MB/);

    const smallCanvasXml = '<image version="0.0.6" w="100" h="80"><stack /></image>';
    expect(() => parseOpenRasterArchive(archiveFromXml(smallCanvasXml, {}, {
      thumbnail: oversizedPng,
    }))).toThrow(/Thumbnails\/thumbnail\.png.*Maximum supported is 512 MB/);
  });

  it('preserves archive limit errors raised while inspecting the ZIP directory', () => {
    const entries: Zippable = {
      mimetype: [strToU8(OPEN_RASTER_MIME_TYPE), { level: 0 }],
    };

    for (let index = 0; index < MAX_ARCHIVE_ENTRIES; index += 1) {
      entries[`padding/${index.toString()}`] = new Uint8Array();
    }

    const archive = zipSync(entries, { level: 0 });

    expect(() => parseOpenRasterArchive(archive)).toThrow(expect.objectContaining({
      actual: MAX_ARCHIVE_ENTRIES + 1,
      code: 'entry-count-limit',
      limit: MAX_ARCHIVE_ENTRIES,
    }));
  });

  it('rejects malformed ZIP framing before or during decompression', () => {
    expect(() => parseOpenRasterArchive(new Uint8Array(29))).toThrow('too small');
    expect(() => parseOpenRasterArchive(new Uint8Array(30))).toThrow('does not begin with a ZIP local file header');

    const truncatedEntry = new Uint8Array(30);
    const truncatedView = new DataView(truncatedEntry.buffer);
    truncatedView.setUint32(0, 0x04034b50, true);
    truncatedView.setUint16(26, 1, true);
    expect(() => parseOpenRasterArchive(truncatedEntry)).toThrow('first ZIP entry is truncated');

    const valid = archiveFromXml('<image version="0.0.6" w="100" h="80"><stack /></image>');
    expect(() => parseOpenRasterArchive(valid.subarray(0, valid.byteLength - 22))).toThrow('Unable to read OpenRaster ZIP archive');
  });

  it('refuses deeply nested stacks and excessive XML elements while opening valid nested stacks', () => {
    const nestedXml = (depth: number) => `<image version="0.0.6" w="100" h="80"><stack>${'<stack>'.repeat(depth)}${'</stack>'.repeat(depth)}</stack></image>`;

    const validParsed = parseOpenRasterArchive(archiveFromXml(nestedXml(10)));
    expect(validParsed.document.layers.length).toBe(10);

    expect(() => parseOpenRasterArchive(archiveFromXml(nestedXml(65)))).toThrow(/maximum depth of 64/);
    expect(() => parseOpenRasterArchive(archiveFromXml(nestedXml(100)))).toThrow(/maximum depth of 64/);

    const tooManyElements = `<image version="0.0.6" w="100" h="80"><stack>${'<note />'.repeat(16_384)}</stack></image>`;
    expect(() => parseOpenRasterArchive(archiveFromXml(tooManyElements))).toThrow(/maximum of 16384 XML elements/);
  });

  it('rejects .ora archives with duplicate entries, overlapping offsets, or bad CRC-32', () => {
    const findCentralRecords = (bytes: Uint8Array): number[] => {
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const out: number[] = [];
      for (let at = 0; at + 4 <= bytes.byteLength; at += 1) {
        if (view.getUint32(at, true) === 0x02014b50) out.push(at);
      }
      return out;
    };

    const xml = '<image version="0.0.6" w="100" h="80"><stack /></image>';
    const valid = archiveFromXml(xml);

    // 1. Duplicate stack.xml entry.
    const dup = zipSync({
      mimetype: [strToU8(OPEN_RASTER_MIME_TYPE), { level: 0 }],
      'stack.xml': strToU8(xml),
      'stack.xmX': strToU8(xml),
      'mergedimage.png': [fakePng(100, 80), { level: 0 }],
      'Thumbnails/thumbnail.png': [fakePng(100, 80), { level: 0 }],
    });
    const dupView = new DataView(dup.buffer);
    const aliasRecord = findCentralRecords(dup).find(
      (at) => strFromU8(dup.subarray(at + 46, at + 46 + dupView.getUint16(at + 28, true))) === 'stack.xmX',
    )!;
    dup.set(strToU8('stack.xml'), aliasRecord + 46);
    expect(() => parseOpenRasterArchive(dup)).toThrow(/contains the entry "stack\.xml" twice/);

    // 2. Overlapping central-directory offsets.
    const overlap = valid.slice();
    const overlapRecords = findCentralRecords(overlap);
    new DataView(overlap.buffer).setUint32(overlapRecords[1]! + 42, 0, true);
    expect(() => parseOpenRasterArchive(overlap)).toThrow(/Unable to read OpenRaster ZIP archive/);

    // 3. Corrupted CRC-32.
    const badCrc = valid.slice();
    const crcRecords = findCentralRecords(badCrc);
    const crcView = new DataView(badCrc.buffer);
    crcView.setUint32(crcRecords[0]! + 16, (crcView.getUint32(crcRecords[0]! + 16, true) ^ 1) >>> 0, true);
    expect(() => parseOpenRasterArchive(badCrc)).toThrow(/Unable to read OpenRaster ZIP archive/);
  });
});

describe('OpenRaster export', () => {
  it('writes the stored mimetype first plus stack, editable PNGs, merged image, and thumbnail', async () => {
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom & base', width: 80, height: 60 });
    const group = createGroupLayer({ id: 'group', name: 'Top <group>', width: 80, height: 60 });
    const groupBottom = createRasterLayer({ id: 'group-bottom', name: 'Group bottom', width: 30, height: 20, parentId: group.id });
    const groupTop = createRasterLayer({
      id: 'group-top',
      name: 'Group top',
      width: 20,
      height: 10,
      offset: { x: -4, y: 7 },
      opacity: 0.625,
      blendMode: 'multiply',
      parentId: group.id,
    });
    const document = createDocument({
      dpi: 144,
      height: 60,
      layers: [bottom, group, groupBottom, groupTop],
      name: 'Nested stack',
      width: 80,
    });
    const result = await createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: (layer) => pixels(layer.size.w, layer.size.h, layer.id.length),
      readMergedPixels: () => pixels(80, 60, 9),
    });

    expect(firstZipEntry(result.archive)).toEqual({ name: 'mimetype', method: 0 });
    const files = unzipSync(result.archive);
    expect(strFromU8(files.mimetype)).toBe('image/openraster');
    expect(Object.keys(files)).toEqual([
      'mimetype',
      'stack.xml',
      'data/layer0001.png',
      'data/layer0002.png',
      'data/layer0003.png',
      'mergedimage.png',
      'Thumbnails/thumbnail.png',
    ]);
    expect(readOpenRasterPngInfo(files['mergedimage.png'])).toMatchObject({ width: 80, height: 60 });
    expect(readOpenRasterPngInfo(files['Thumbnails/thumbnail.png'])).toMatchObject({ width: 80, height: 60 });
    expect(result.stackXml).toContain('<image version="0.0.6" w="80" h="60" xres="144" yres="144">');
    expect(result.stackXml).toContain('name="Bottom &amp; base"');
    expect(result.stackXml).toContain('name="Top &lt;group&gt;"');
    expect(result.stackXml.indexOf('Top &lt;group&gt;')).toBeLessThan(result.stackXml.indexOf('Bottom &amp; base'));
    expect(result.stackXml.indexOf('Group top')).toBeLessThan(result.stackXml.indexOf('Group bottom'));
    expect(result.stackXml).toContain('x="-4" y="7" opacity="0.625" visibility="visible" composite-op="svg:multiply"');
    expect(result.stackXml).toContain('isolation="auto"');
    expect(result).toMatchObject({ baselineCompatible: true, fidelity: 'full', warnings: [] });

    const parsed = parseOpenRasterArchive(result.archive, { documentName: 'Imported nested stack' });
    expect(parsed.root.children.map((node) => node.name)).toEqual(['Top <group>', 'Bottom & base']);
    expect(parsed.root.children[0]?.kind).toBe('stack');
    expect(parsed.root.children[0]?.kind === 'stack' ? parsed.root.children[0].children.map((node) => node.name) : []).toEqual([
      'Group top',
      'Group bottom',
    ]);
    expect(parsed.document.layers.map((layer) => layer.name)).toEqual([
      'Bottom & base',
      'Top <group>',
      'Group bottom',
      'Group top',
    ]);
    expect(parsed.document).toMatchObject({ name: 'Imported nested stack', width: 80, height: 60, dpi: 144 });
    expect(Object.values(parsed.layerAssets)).toEqual([
      'data/layer0003.png',
      'data/layer0002.png',
      'data/layer0001.png',
    ]);
  });

  it('warns that a perspective quad is not exported, while mergedimage.png stays correct', async () => {
    const plain = createRasterLayer({ id: 'plain', name: 'Plain', width: 20, height: 10 });
    const warped = {
      ...createRasterLayer({ id: 'warped', name: 'Warped', width: 20, height: 10 }),
      quad: { corners: [{ x: 4, y: 0 }, { x: 16, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }] },
    };
    const document = createDocument({ height: 10, layers: [plain, warped as never], name: 'Perspective source', width: 20 });
    const result = await createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: () => pixels(20, 10),
      readMergedPixels: () => pixels(20, 10),
    });
    const perspective = result.warnings.filter((warning) => warning.code === 'perspective-not-exported');

    expect(result.fidelity).toBe('lossy');
    // Exactly one warning: the quad-less layer must not raise it.
    expect(perspective).toHaveLength(1);
    expect(perspective[0]).toMatchObject({ severity: 'lossy', path: 'warped' });
    expect(unzipSync(result.archive)['mergedimage.png']).toBeDefined();
  });

  describe('state the baseline drops is reported, never fidelity full', () => {
    async function exportDocument(document: ReturnType<typeof createDocument>) {
      return createOpenRasterArchive({
        document,
        encodePng: encoder,
        readLayerPixels: () => pixels(4, 4),
        readMergedPixels: () => pixels(4, 4),
      });
    }

    it('keeps a plain document at warnings: [] and fidelity full', async () => {
      const layer = createRasterLayer({ id: 'plain', name: 'Plain', width: 4, height: 4 });
      const result = await exportDocument(createDocument({ height: 4, layers: [layer], name: 'Plain', width: 4 }));

      expect(result.warnings).toEqual([]);
      expect(result.fidelity).toBe('full');
    });

    it('warns when a layer carries a non-default Blend If', async () => {
      const layer = {
        ...createRasterLayer({ id: 'blended', name: 'Blended', width: 4, height: 4 }),
        blendIf: {
          channel: 'gray' as const,
          thisLayer: { blackFull: 40, blackFade: 80, whiteFade: 255, whiteFull: 255 },
          underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
        },
      };
      const result = await exportDocument(createDocument({ height: 4, layers: [layer], name: 'Blend If', width: 4 }));
      const matches = result.warnings.filter((warning) => warning.code === 'blend-if-not-exported');

      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({ severity: 'lossy', path: 'blended' });
      expect(result.fidelity).toBe('lossy');
    });

    it('warns when a Smart Object layer is rasterized', async () => {
      const layer = {
        ...createRasterLayer({ id: 'smart', name: 'Smart', width: 4, height: 4 }),
        smartObject: createSmartObjectContent('Placed artwork'),
      };
      const result = await exportDocument(createDocument({ height: 4, layers: [layer], name: 'Smart Object', width: 4 }));
      const matches = result.warnings.filter((warning) => warning.code === 'smart-object-rasterized-on-export');

      expect(matches).toHaveLength(1);
      expect(matches[0]).toMatchObject({ severity: 'lossy', path: 'smart' });
      expect(result.fidelity).toBe('lossy');
    });

    it('warns when the document carries annotations', async () => {
      const layer = createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 4 });
      const result = await exportDocument(createDocument({
        annotations: [{ id: 'note', x: 1, y: 1, text: 'Check edge', createdAt: 0 }],
        height: 4,
        layers: [layer],
        name: 'Annotated',
        width: 4,
      }));

      expect(warningCodes(result.warnings)).toEqual(['annotations-not-exported']);
      expect(result.warnings[0]?.severity).toBe('lossy');
      expect(result.fidelity).toBe('lossy');
    });

    it('warns when the document carries layout frames', async () => {
      const layer = createRasterLayer({ id: 'base', name: 'Base', width: 4, height: 4 });
      const inset = { top: 0, right: 0, bottom: 0, left: 0 };
      const result = await exportDocument(createDocument({
        height: 4,
        layers: [layer],
        layoutFrames: [{
          id: 'frame', name: 'Square', x: 0, y: 0, width: 4, height: 4, columns: 1, gutter: 0, margin: inset, safeArea: inset, visible: true,
        }],
        name: 'Framed',
        width: 4,
      }));

      expect(warningCodes(result.warnings)).toEqual(['layout-frames-not-exported']);
      expect(result.warnings[0]?.severity).toBe('lossy');
      expect(result.fidelity).toBe('lossy');
    });
  });

  it('returns explicit loss warnings for semantics the baseline cannot preserve', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 20, height: 10 });
    const styled = createRasterLayer({
      id: 'styled',
      name: 'Styled text',
      width: 20,
      height: 10,
      hasMask: true,
      rotation: 12.5,
      clipToBelow: true,
      blendMode: 'exclusion',
      sourceSize: { w: 10, h: 5 },
    });
    styled.effects = [createAdjustmentNode('brightness-contrast')];
    styled.styles = [createLayerStyle('drop-shadow')];
    styled.text = createTextContent(20, 10);
    const group = createGroupLayer({ id: 'grade-group', name: 'Grade group', width: 20, height: 10 });
    const adjustment = createAdjustmentLayer({
      id: 'adjustment',
      name: 'Live grade',
      width: 20,
      height: 10,
      effects: [createAdjustmentNode('curves')],
      adjustmentScope: 'group',
      parentId: group.id,
    });
    const source = createDocument({
      guides: [{ id: 'guide', orientation: 'vertical', position: 5 }],
      height: 10,
      layers: [base, styled, group, adjustment],
      name: 'Lossy source',
      width: 20,
    });
    const document = { ...source, selection: createFullSelection(20, 10) };
    const result = await createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: (layer) => {
        const sourceSize = layerSourceSize(layer);
        return pixels(sourceSize.w, sourceSize.h);
      },
      readMergedPixels: () => pixels(20, 10),
    });
    const codes = warningCodes(result.warnings);

    expect(codes).toEqual(expect.arrayContaining([
      'selection-not-exported',
      'guides-not-exported',
      'effects-not-editable',
      'styles-not-editable',
      'mask-not-editable',
      'rotation-not-exported',
      'scale-not-exported',
      'clipping-not-exported',
      'editable-text-rasterized',
      'blend-mode-fallback',
      'adjustment-layer-omitted',
      'adjustment-scope-not-exported',
    ]));
    expect(result.fidelity).toBe('lossy');
    expect(result.baselineCompatible).toBe(true);
    expect(result.stackXml).not.toContain('Live grade');
    expect(unzipSync(result.archive)['mergedimage.png']).toBeDefined();
  });

  it('throws rather than producing an archive without a canvas-sized merged image', async () => {
    const layer = createRasterLayer({ name: 'Layer', width: 10, height: 10 });
    const document = createDocument({ name: 'Missing merge', width: 10, height: 10, layers: [layer] });

    await expect(createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: () => pixels(10, 10),
      readMergedPixels: () => null,
    })).rejects.toThrow('requires a merged document readback');

    await expect(createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: () => pixels(10, 10),
      readMergedPixels: () => pixels(9, 10),
    })).rejects.toThrow('dimensions must match');
  });

  it('maps Addition to svg:plus but reports the Porter-Duff approximation', async () => {
    const layer = createRasterLayer({ name: 'Added light', width: 2, height: 2, blendMode: 'addition' });
    const document = createDocument({ name: 'Addition', width: 2, height: 2, layers: [layer] });
    const result = await createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: () => pixels(2, 2),
      readMergedPixels: () => pixels(2, 2),
    });

    expect(result.stackXml).toContain('composite-op="svg:plus"');
    expect(warningCodes(result.warnings)).toEqual(['addition-blend-approximated']);
    expect(result).toMatchObject({ baselineCompatible: true, fidelity: 'lossy' });
  });

  it('maps the Erase structural mode to svg:dst-out with no fidelity loss', async () => {
    const layer = createRasterLayer({ name: 'Eraser', width: 2, height: 2, blendMode: 'erase' });
    const document = createDocument({ name: 'Erase', width: 2, height: 2, layers: [layer] });
    const result = await createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: () => pixels(2, 2),
      readMergedPixels: () => pixels(2, 2),
    });

    expect(result.stackXml).toContain('composite-op="svg:dst-out"');
    expect(warningCodes(result.warnings)).toEqual([]);
    expect(result).toMatchObject({ baselineCompatible: true, fidelity: 'full' });
  });

  it('imports svg:dst-out back to the Erase structural mode', () => {
    const xml = '<image version="0.0.6" w="4" h="4"><stack>'
      + '<layer name="Eraser" src="data/e.png" composite-op="svg:dst-out" />'
      + '</stack></image>';
    const parsed = parseOpenRasterArchive(archiveFromXml(xml, { 'data/e.png': fakePng(2, 2) }));

    expect(parsed.root.children[0]).toMatchObject({ name: 'Eraser', blendMode: 'erase' });
    expect(warningCodes(parsed.warnings)).not.toContain('unsupported-composite-op');
  });

  it.each(['color-erase', 'merge', 'split', 'anti-erase'] as const)(
    'exports the unsupported %s mode via the normal-with-warning fallback (no faithful ORA op)',
    async (blendMode) => {
      const layer = createRasterLayer({ name: 'Structural', width: 2, height: 2, blendMode });
      const document = createDocument({ name: 'Structural', width: 2, height: 2, layers: [layer] });
      const result = await createOpenRasterArchive({
        document,
        encodePng: encoder,
        readLayerPixels: () => pixels(2, 2),
        readMergedPixels: () => pixels(2, 2),
      });

      expect(result.stackXml).toContain('composite-op="svg:src-over"');
      expect(warningCodes(result.warnings)).toEqual(['blend-mode-fallback']);
      expect(result).toMatchObject({ baselineCompatible: true, fidelity: 'lossy' });
    },
  );

  it('rejects injected encoders that violate mandatory merged or thumbnail PNG profiles', async () => {
    const layer = createRasterLayer({ name: 'Layer', width: 400, height: 200 });
    const document = createDocument({ name: 'Profile checks', width: 400, height: 200, layers: [layer] });

    await expect(createOpenRasterArchive({
      document,
      encodePng: async (input) => fakePng(input.width, input.height, { bitDepth: 4 }),
      readLayerPixels: () => pixels(400, 200),
      readMergedPixels: () => pixels(400, 200),
    })).rejects.toThrow('merged image must use 8 or 16 bits');

    let call = 0;
    await expect(createOpenRasterArchive({
      document,
      encodePng: async (input) => {
        call += 1;
        return fakePng(input.width, input.height, call === 3 ? { interlace: 1 } : {});
      },
      readLayerPixels: () => pixels(400, 200),
      readMergedPixels: () => pixels(400, 200),
    })).rejects.toThrow('thumbnail must be a non-interlaced 8-bit PNG');
  });

  it('normalizes malformed hierarchy metadata and explicitly reports legacy and geometric approximations', async () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 });
    const isolated = createGroupLayer({
      blendMode: 'multiply',
      height: 2,
      id: 'isolated',
      name: 'Hidden isolated group',
      visible: false,
      width: 2,
    });
    const legacy = createRasterLayer({
      blendMode: 'legacy-multiply',
      height: 2,
      id: 'legacy',
      name: 'Legacy child',
      offset: { x: 1.5, y: Number.NaN },
      parentId: isolated.id,
      visible: false,
      width: 2,
    });
    const unsupportedLegacy = createRasterLayer({
      blendMode: 'legacy-divide',
      height: 2,
      id: 'legacy-divide',
      name: 'Unsupported legacy',
      width: 2,
    });
    const missingParent = createRasterLayer({
      height: 2,
      id: 'orphan',
      name: 'Orphan',
      parentId: 'missing-group',
      width: 2,
    });
    const rasterParent = createRasterLayer({
      height: 2,
      id: 'raster-child',
      name: 'Raster child',
      parentId: base.id,
      width: 2,
    });
    const cycleA = createGroupLayer({ id: 'cycle-a', name: 'Cycle A', width: 2, height: 2, parentId: 'cycle-b' });
    const cycleB = createGroupLayer({ id: 'cycle-b', name: 'Cycle B', width: 2, height: 2, parentId: 'cycle-a' });
    // Build the document raw (bypassing createDocument's parentage sanitizer) so the
    // malformed hierarchy reaches the OpenRaster export guard, which is under test here.
    const document = {
      ...createDocument({ dpi: 72.5, height: 2, layers: [], name: 'Recovery export', width: 2 }),
      layers: [base, isolated, legacy, unsupportedLegacy, missingParent, rasterParent, cycleA, cycleB],
      activeLayerId: base.id,
    };
    const result = await createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: () => pixels(2, 2),
      readMergedPixels: () => pixels(2, 2),
    });
    const codes = warningCodes(result.warnings);

    expect(result.stackXml).toContain('name="Hidden isolated group" opacity="1" visibility="hidden" composite-op="svg:multiply" isolation="isolate"');
    expect(result.stackXml).toContain('name="Legacy child" src="data/');
    expect(result.stackXml).toContain('x="2" y="0" opacity="1" visibility="hidden" composite-op="svg:multiply"');
    expect(codes.filter((code) => code === 'invalid-layer-parent')).toHaveLength(4);
    expect(codes).toEqual(expect.arrayContaining([
      'dpi-rounded',
      'legacy-blend-approximated',
      'blend-mode-fallback',
      'offset-rounded',
    ]));
  });

  it('rejects unavailable layer readbacks, malformed pixel buffers, and wrong encoder dimensions', async () => {
    const layer = createRasterLayer({ name: 'Layer', width: 2, height: 2 });
    const document = createDocument({ height: 2, layers: [layer], name: 'Readback checks', width: 2 });
    const common = { document, readMergedPixels: () => pixels(2, 2) };

    await expect(createOpenRasterArchive({
      ...common,
      encodePng: encoder,
      readLayerPixels: () => null,
    })).rejects.toThrow('Unable to read pixels');

    await expect(createOpenRasterArchive({
      ...common,
      encodePng: encoder,
      readLayerPixels: () => ({ width: 2, height: 2, data: new Uint8Array(15) }),
    })).rejects.toThrow('pixel buffer size does not match');

    await expect(createOpenRasterArchive({
      ...common,
      encodePng: async (input) => fakePng(input.width + 1, input.height),
      readLayerPixels: () => pixels(2, 2),
    })).rejects.toThrow('encoder returned 3 × 2 instead of 2 × 2');
  });
});

describe('flattened OpenRaster export', () => {
  it('reuses the merged PNG as one full-canvas raster layer in a baseline archive', async () => {
    const document = createDocument({
      dpi: 144,
      height: 60,
      layers: [
        createRasterLayer({ id: 'bottom', name: 'Bottom', width: 80, height: 60 }),
        createRasterLayer({ id: 'top', name: 'Top', width: 40, height: 30 }),
      ],
      name: 'Faithful composite',
      width: 80,
    });
    const encodePng = vi.fn(encoder);
    const result = await createFlattenedOpenRasterArchive({
      document,
      encodePng,
      mergedPixels: pixels(80, 60, 17),
    });
    const files = unzipSync(result.archive);

    expect(firstZipEntry(result.archive)).toEqual({ name: 'mimetype', method: 0 });
    expect(Object.keys(files)).toEqual([
      'mimetype',
      'stack.xml',
      'data/flattened.png',
      'mergedimage.png',
      'Thumbnails/thumbnail.png',
    ]);
    expect(files['data/flattened.png']).toEqual(files['mergedimage.png']);
    expect(encodePng).toHaveBeenCalledTimes(2);
    expect(result.stackXml).toContain('<image version="0.0.6" w="80" h="60" xres="144" yres="144">');
    expect(result.stackXml).toContain(
      '<layer name="Faithful composite (Flattened appearance)" src="data/flattened.png" x="0" y="0" opacity="1" visibility="visible" composite-op="svg:src-over" />',
    );
    expect(result.stackXml.match(/<layer /g)).toHaveLength(1);
    expect(result).toMatchObject({
      baselineCompatible: true,
      capabilities: FLATTENED_OPEN_RASTER_CAPABILITY_REPORT,
      fidelity: 'lossy',
      fileName: 'Faithful composite.ora',
      flattenedLayerName: 'Faithful composite (Flattened appearance)',
      mode: 'flattened',
    });
    expect(result.warnings).toEqual([
      expect.objectContaining({
        baselineViolation: false,
        code: 'flattened-editability-sacrificed',
        severity: 'lossy',
      }),
    ]);

    const parsed = parseOpenRasterArchive(result.archive);
    expect(parsed.baselineCompatible).toBe(true);
    expect(parsed.root.children).toEqual([
      expect.objectContaining({
        height: 60,
        kind: 'layer',
        name: 'Faithful composite (Flattened appearance)',
        width: 80,
        x: 0,
        y: 0,
      }),
    ]);
  });

  it('accepts a merged readback callback and publishes safe filename metadata', async () => {
    const document = createDocument({
      height: 12,
      name: '../private/<Poster>:*?".ora',
      width: 16,
    });
    const readMergedPixels = vi.fn(() => pixels(16, 12));
    const result = await createFlattenedOpenRasterArchive({
      document,
      encodePng: encoder,
      readMergedPixels,
    });

    expect(readMergedPixels).toHaveBeenCalledTimes(1);
    expect(result.fileName).toBe('Poster.ora');
    expect(result.flattenedLayerName).toBe('Poster (Flattened appearance)');
    expect(result.stackXml).not.toContain('../private');
    expect(result.stackXml).toContain('name="Poster (Flattened appearance)"');
    expect(result.capabilities).toBe(FLATTENED_OPEN_RASTER_CAPABILITY_REPORT);
    expect(result.capabilities).toMatchObject({
      appearance: 'merged-document-pixels',
      editability: 'single-raster-layer',
      mode: 'flattened',
    });
    expect(result.capabilities.summary).toContain('intentionally sacrificing source editability');
    expect(result.capabilities.sacrifices).toContain('Editable layer and group structure');
  });

  it('rejects absent or incorrectly sized merged readbacks', async () => {
    const document = createDocument({ height: 10, name: 'Invalid readback', width: 20 });

    await expect(createFlattenedOpenRasterArchive({
      document,
      encodePng: encoder,
      readMergedPixels: () => null,
    })).rejects.toThrow('requires a merged document readback');

    await expect(createFlattenedOpenRasterArchive({
      document,
      encodePng: encoder,
      mergedPixels: pixels(19, 10),
    })).rejects.toThrow('dimensions must match');
  });

  it('rounds fractional resolution, accepts 16-bit merged PNGs, and enforces flattened PNG profiles', async () => {
    const document = createDocument({ dpi: 96.25, height: 10, name: 'Profile checks', width: 20 });
    let calls = 0;
    const accepted = await createFlattenedOpenRasterArchive({
      document,
      encodePng: async (input) => {
        calls += 1;
        return fakePng(input.width, input.height, { bitDepth: calls === 1 ? 16 : 8 });
      },
      mergedPixels: pixels(20, 10),
    });

    expect(warningCodes(accepted.warnings)).toEqual(['flattened-editability-sacrificed', 'dpi-rounded']);
    expect(accepted.stackXml).toContain('xres="96" yres="96"');

    await expect(createFlattenedOpenRasterArchive({
      document,
      encodePng: async (input) => fakePng(input.width, input.height, { bitDepth: 4 }),
      mergedPixels: pixels(20, 10),
    })).rejects.toThrow('merged image must use 8 or 16 bits');

    calls = 0;
    await expect(createFlattenedOpenRasterArchive({
      document,
      encodePng: async (input) => {
        calls += 1;
        return fakePng(input.width, input.height, calls === 2 ? { bitDepth: 16 } : {});
      },
      mergedPixels: pixels(20, 10),
    })).rejects.toThrow('thumbnail must be a non-interlaced 8-bit PNG');
  });
});

describe('OpenRaster import', () => {
  it('parses dimensions, asymmetric DPI, nested topmost order, group isolation, layer attributes, and PNG sizes', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<image version="0.0.6" w="100" h="80" xres="300" yres="150">
  <stack>
    <stack name="Top &amp; Group" opacity="0.5" visibility="hidden" isolation="auto">
      <layer name="Upper" src="data/upper.png" x="-2" y="3" opacity="0.25" composite-op="svg:multiply" />
    </stack>
    <layer name="Bottom" src="data/bottom.png" composite-op="svg:screen" />
  </stack>
</image>`;
    const parsed = parseOpenRasterArchive(archiveFromXml(xml, {
      'data/upper.png': fakePng(10, 20),
      'data/bottom.png': fakePng(100, 80),
    }));
    const top = parsed.root.children[0];

    expect(parsed).toMatchObject({
      baselineCompatible: true,
      version: '0.0.6',
      xResolution: 300,
      yResolution: 150,
      fidelity: 'lossy',
    });
    expect(top).toMatchObject({
      kind: 'stack',
      name: 'Top & Group',
      opacity: 0.5,
      visible: false,
      isolation: 'auto',
      blendMode: 'pass-through',
    });
    expect(top?.kind === 'stack' ? top.children[0] : null).toMatchObject({
      kind: 'layer',
      name: 'Upper',
      x: -2,
      y: 3,
      opacity: 0.25,
      blendMode: 'multiply',
      width: 10,
      height: 20,
    });
    expect(parsed.root.children[1]).toMatchObject({ name: 'Bottom', blendMode: 'screen' });
    expect(parsed.document.layers.map((layer) => ({ name: layer.name, parentId: layer.parentId }))).toEqual([
      { name: 'Bottom', parentId: null },
      { name: 'Top & Group', parentId: null },
      { name: 'Upper', parentId: 'ora-stack-2' },
    ]);
    expect(parsed.document).toMatchObject({ width: 100, height: 80, dpi: 300 });
    expect(warningCodes(parsed.warnings)).toContain('non-square-resolution');
  });

  it('maps every common OpenRaster SVG blending operation', () => {
    const mappings: Array<[string, BlendMode]> = [
      ['svg:src-over', 'normal'],
      ['svg:multiply', 'multiply'],
      ['svg:screen', 'screen'],
      ['svg:overlay', 'overlay'],
      ['svg:darken', 'darken'],
      ['svg:lighten', 'lighten'],
      ['svg:color-dodge', 'color-dodge'],
      ['svg:color-burn', 'color-burn'],
      ['svg:hard-light', 'hard-light'],
      ['svg:soft-light', 'soft-light'],
      ['svg:difference', 'difference'],
      ['svg:color', 'color'],
      ['svg:luminosity', 'luminosity'],
      ['svg:hue', 'hue'],
      ['svg:saturation', 'saturation'],
      ['svg:plus', 'addition'],
    ];
    const layers = mappings.map(([compositeOp], index) => (
      `<layer name="Layer ${index.toString()}" src="data/shared.png" composite-op="${compositeOp}" />`
    )).join('');
    const xml = `<image version="0.0.6" w="100" h="80"><stack>${layers}</stack></image>`;
    const parsed = parseOpenRasterArchive(archiveFromXml(xml, { 'data/shared.png': fakePng(2, 3) }));

    expect(parsed.root.children.map((node) => node.blendMode)).toEqual(mappings.map((entry) => entry[1]));
    expect(warningCodes(parsed.warnings)).toEqual(['plus-composite-approximated']);
    expect(parsed).toMatchObject({ baselineCompatible: true, fidelity: 'lossy' });
  });

  it('keeps importing while surfacing compatibility and lossy fallbacks', () => {
    const xml = `<image version="0.0.5" w="100" h="80" xres="72" yres="72">
      <stack>
        <filter name="Unsupported filter" />
        <layer name="Odd layer" src="DATA/LAYER.PNG" opacity="2" visibility="maybe" composite-op="svg:dst-in" />
      </stack>
    </image>`;
    const archive = archiveFromXml(xml, {
      'DATA/LAYER.PNG': fakePng(5, 6),
      'data/unused.png': fakePng(1, 1),
    }, {
      merged: fakePng(90, 70, { bitDepth: 4, interlace: 1 }),
      mimetypeFirst: false,
      thumbnail: fakePng(300, 10, { bitDepth: 16, interlace: 1 }),
    });
    const parsed = parseOpenRasterArchive(archive);
    const codes = warningCodes(parsed.warnings);

    expect(codes).toEqual(expect.arrayContaining([
      'mimetype-not-first',
      'version-compatibility',
      'unsupported-stack-element',
      'nonconventional-layer-path',
      'unsupported-composite-op',
      'opacity-clamped',
      'invalid-visibility',
      'merged-size-mismatch',
      'thumbnail-too-large',
      'thumbnail-png-profile',
      'merged-png-profile',
      'unreferenced-data-asset',
    ]));
    expect(parsed.root.children[0]).toMatchObject({ opacity: 1, visible: true, blendMode: 'normal' });
    expect(parsed).toMatchObject({ baselineCompatible: false, fidelity: 'lossy' });
  });

  it('rejects missing mandatory files, unsafe paths, and XML entity declarations', () => {
    const validXml = '<image version="0.0.6" w="100" h="80"><stack /></image>';
    const withoutThumbnail = unzipSync(archiveFromXml(validXml));
    delete withoutThumbnail['Thumbnails/thumbnail.png'];

    expect(() => parseOpenRasterArchive(zipSync(withoutThumbnail))).toThrow('Thumbnails/thumbnail.png');

    const unsafeXml = '<image version="0.0.6" w="100" h="80"><stack><layer src="data/../evil.png" /></stack></image>';
    expect(() => parseOpenRasterArchive(archiveFromXml(unsafeXml, { 'data/../evil.png': fakePng(1, 1) }))).toThrow('Unsafe OpenRaster asset path');

    const entityXml = '<!DOCTYPE image [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><image version="0.0.6" w="1" h="1"><stack /></image>';
    expect(() => parseOpenRasterArchive(archiveFromXml(entityXml, {}, {
      merged: fakePng(1, 1),
      thumbnail: fakePng(1, 1),
    }))).toThrow('may not contain DTD or entity declarations');
  });

  it('imports namespaced metadata defensively while retaining an unsupported source in the parsed tree', () => {
    const xml = `<?xml version="1.0"?>
<ora:image version="0.0.6" w="100" h="80" yres="96">
  <metadata />
  <ora:stack name="Ignored root" opacity="0.2" visibility="hidden" composite-op="svg:multiply" isolation="auto" x="4" y="5">
    <stack name="&lt;&gt;&quot;&apos;&#65;&#x42;" x="2" isolation="unexpected" opacity="NaN" composite-op="svg:dst-in">
      <layer src="data/vector.svg" x="1.5" y="9007199254740993" />
    </stack>
  </ora:stack>
</ora:image>`;
    const parsed = parseOpenRasterArchive(archiveFromXml(xml, {
      'data/vector.svg': strToU8('<svg />'),
    }));
    const group = parsed.root.children[0];
    const vector = group?.kind === 'stack' ? group.children[0] : null;
    const codes = warningCodes(parsed.warnings);

    expect(parsed).toMatchObject({ xResolution: 96, yResolution: 96, baselineCompatible: false, fidelity: 'lossy' });
    expect(group).toMatchObject({
      blendMode: 'normal',
      isolation: 'isolate',
      kind: 'stack',
      name: '<>"\'AB',
      opacity: 1,
      visible: true,
    });
    expect(vector).toMatchObject({
      height: null,
      kind: 'layer',
      name: 'vector.svg',
      width: null,
      x: 0,
      y: 0,
    });
    expect(parsed.document.layers).toHaveLength(1);
    expect(parsed.document).toMatchObject({ activeLayerId: 'ora-stack-1' });
    expect(codes.filter((code) => code === 'root-stack-attribute')).toHaveLength(7);
    expect(codes).toEqual(expect.arrayContaining([
      'unsupported-image-element',
      'incomplete-resolution',
      'deprecated-stack-offset',
      'invalid-isolation',
      'unsupported-composite-op',
      'invalid-opacity',
      'unsupported-layer-source',
      'nonconventional-layer-path',
      'invalid-integer-attribute',
      'unsafe-integer-attribute',
      'layer-omitted-from-document',
    ]));
  });

  it('accepts ArrayBuffer input, default resolution, and an empty editable stack', () => {
    const archive = archiveFromXml('<image version="0.0.6" w="100" h="80"><stack /></image>');
    const buffer = archive.slice().buffer as ArrayBuffer;
    const parsed = parseOpenRasterArchive(buffer);

    expect(parsed).toMatchObject({ xResolution: 72, yResolution: 72 });
    expect(parsed.document).toMatchObject({ activeLayerId: null, dpi: 72, name: 'OpenRaster document' });
    expect(parsed.document.layers).toEqual([]);
  });

  it('honors the compressed-mimetype warning without rejecting an otherwise readable archive', () => {
    const archive = archiveFromXml('<image version="0.0.6" w="100" h="80"><stack /></image>');
    archive[8] = 8;
    archive[9] = 0;

    const parsed = parseOpenRasterArchive(archive);

    expect(warningCodes(parsed.warnings)).toContain('mimetype-compressed');
    expect(parsed.baselineCompatible).toBe(false);
  });

  it('rejects wrong mimetypes, invalid roots, root-stack cardinality, and invalid required numbers', () => {
    const validXml = '<image version="0.0.6" w="100" h="80"><stack /></image>';
    const wrongMimeFiles = unzipSync(archiveFromXml(validXml));
    wrongMimeFiles.mimetype = strToU8('application/octet-stream');
    expect(() => parseOpenRasterArchive(zipSync(wrongMimeFiles))).toThrow('mimetype must be exactly');

    const invalidXmlCases: Array<[string, string]> = [
      ['<document version="0.0.6" w="100" h="80"><stack /></document>', 'image root element'],
      ['<image version="0.0.6" w="100" h="80" />', 'exactly one root stack'],
      ['<image version="0.0.6" w="100" h="80"><stack /><stack /></image>', 'exactly one root stack'],
      ['<image w="100" h="80"><stack /></image>', 'missing required attribute "version"'],
      ['<image version="" w="100" h="80"><stack /></image>', 'missing required attribute "version"'],
      ['<image version="0.0.6" w="ten" h="80"><stack /></image>', 'image w must be a positive integer'],
      ['<image version="0.0.6" w="100" h="0"><stack /></image>', 'image h must be a positive safe integer'],
      ['<image version="0.0.6" w="9007199254740992" h="80"><stack /></image>', 'image w must be a positive safe integer'],
    ];

    for (const [xml, message] of invalidXmlCases) {
      expect(() => parseOpenRasterArchive(archiveFromXml(xml))).toThrow(message);
    }
  });

  it('rejects missing layer assets and every unsafe path shape', () => {
    const missing = '<image version="0.0.6" w="100" h="80"><stack><layer src="data/missing.png" /></stack></image>';
    expect(() => parseOpenRasterArchive(archiveFromXml(missing))).toThrow('is missing from the archive');

    for (const path of ['/data/layer.png', 'data\\layer.png', 'data//layer.png']) {
      const xml = `<image version="0.0.6" w="100" h="80"><stack><layer src="${path}" /></stack></image>`;
      expect(() => parseOpenRasterArchive(archiveFromXml(xml, { [path]: fakePng(1, 1) }))).toThrow('Unsafe OpenRaster asset path');
    }
  });

  it('rejects malformed XML framing, tags, attributes, and entities', () => {
    const malformed: Array<[string, string]> = [
      ['<!-- no close <image version="0.0.6" w="100" h="80"><stack /></image>', 'unterminated comment'],
      ['<?no close <image version="0.0.6" w="100" h="80"><stack /></image>', 'unterminated processing instruction'],
      ['<![CDATA[ no close <image version="0.0.6" w="100" h="80"><stack /></image>', 'unterminated CDATA section'],
      ['<image version="0.0.6" w="100" h="80"><stack></image>', 'mismatched closing tag'],
      ['<image version="0.0.6" w="100" h="80"><!NOTATION x><stack /></image>', 'Unsupported OpenRaster XML declaration'],
      ['<image version="0.0.6" w="100" h="80"><stack>', 'unclosed <stack>'],
      ['<image version="0.0.6" w="100" h="80"><stack /></image><extra />', 'exactly one XML root element'],
      ['plain text only', 'exactly one XML root element'],
      ['<image version="0.0.6" w="100" h="80"><stack /', 'unterminated tag'],
      ['<image version "0.0.6" w="100" h="80"><stack /></image>', 'attribute "version" is missing'],
      ['<image version=0.0.6 w="100" h="80"><stack /></image>', 'attribute "version" must use quotes'],
      ['<image version="0.0.6" version="0.0.6" w="100" h="80"><stack /></image>', 'repeats attribute "version"'],
      ['<1image version="0.0.6" w="100" h="80"><stack /></1image>', 'Invalid OpenRaster XML name'],
      ['<image 1version="0.0.6" w="100" h="80"><stack /></image>', 'Invalid OpenRaster XML name'],
      ['<image version="0.0.6" w="100" h="80"><stack name="&unknown;" /></image>', 'Unsupported OpenRaster XML entity'],
      ['<image version="0.0.6" w="100" h="80"><stack name="&#xD800;" /></image>', 'Unsupported OpenRaster XML entity'],
      ['<image version="0.0.6" w="100" h="80"><stack name="&#1114112;" /></image>', 'Unsupported OpenRaster XML entity'],
      ['<image version="0.0.6" w="100" h="80"><stack name="&#-1;" /></image>', 'Unsupported OpenRaster XML entity'],
    ];

    for (const [xml, message] of malformed) {
      expect(() => parseOpenRasterArchive(archiveFromXml(xml))).toThrow(message);
    }
  });
});

describe('OpenRaster PNG and thumbnail helpers', () => {
  it('reads PNG IHDR dimensions and rejects malformed headers', () => {
    expect(readOpenRasterPngInfo(fakePng(321, 123, { bitDepth: 16, interlace: 1 }), 'fixture')).toEqual({
      bitDepth: 16,
      colorType: 6,
      height: 123,
      interlace: 1,
      width: 321,
    });
    expect(() => readOpenRasterPngInfo(new Uint8Array([1, 2, 3]), 'fixture')).toThrow('not a valid PNG');
  });

  it('creates the largest non-upscaled thumbnail that fits within 256px', () => {
    const wide = createOpenRasterThumbnailPixels(pixels(400, 200, 11));
    expect(wide).toMatchObject({ width: 256, height: 128 });
    expect(wide.data).toHaveLength(256 * 128 * 4);

    const small = pixels(40, 20, 7);
    const copy = createOpenRasterThumbnailPixels(small);
    expect(copy).toEqual(small);
    expect(copy.data).not.toBe(small.data);
    expect(() => createOpenRasterThumbnailPixels(small, 0)).toThrow('positive integer');
  });

  it('distinguishes signature, IHDR, and zero-dimension failures', () => {
    const wrongSignature = fakePng(1, 1);
    wrongSignature[0] = 0;
    expect(() => readOpenRasterPngInfo(wrongSignature, 'signature')).toThrow('not a valid PNG');

    const wrongLength = fakePng(1, 1);
    new DataView(wrongLength.buffer).setUint32(8, 12, false);
    expect(() => readOpenRasterPngInfo(wrongLength, 'length')).toThrow('missing its PNG IHDR header');

    const wrongName = fakePng(1, 1);
    wrongName[12] = 88;
    expect(() => readOpenRasterPngInfo(wrongName, 'name')).toThrow('missing its PNG IHDR header');
    expect(() => readOpenRasterPngInfo(fakePng(0, 1), 'width')).toThrow('invalid zero-sized PNG dimensions');
    expect(() => readOpenRasterPngInfo(fakePng(1, 0), 'height')).toThrow('invalid zero-sized PNG dimensions');
  });

  it('rejects non-integral thumbnail bounds and malformed source buffers', () => {
    expect(() => createOpenRasterThumbnailPixels(pixels(2, 2), 1.5)).toThrow('positive integer');
    expect(() => createOpenRasterThumbnailPixels({
      width: 2,
      height: 2,
      data: new Uint8Array(15),
    })).toThrow('pixel buffer size does not match');
  });
});

describe('OpenRaster file handoff helpers', () => {
  it('recognizes extension and MIME type and builds safe download names', () => {
    expect(isOpenRasterFile(new File([], 'poster.ORA'))).toBe(true);
    expect(isOpenRasterFile(new File([], 'poster.bin', { type: OPEN_RASTER_MIME_TYPE }))).toBe(true);
    expect(isOpenRasterFile(new File([], 'poster.png', { type: 'image/png' }))).toBe(false);
    expect(openRasterDownloadName({ name: 'Launch / Poster.ora' })).toBe('Launch _ Poster.ora');
    expect(openRasterDownloadName({ name: '  ' })).toBe('Untitled.ora');
  });

  it('names an OpenRaster download by the same rules as a project download', () => {
    // A space left in front of a stripped `.ora` used to survive into the name.
    expect(openRasterDownloadName({ name: 'Poster .ora' })).toBe('Poster.ora');
    expect(openRasterDownloadName({ name: '.ora' })).toBe('Untitled.ora');
  });

  it('leads a warning summary with the most consequential warning, not with a count', () => {
    // E4-6 — the toast said what the warnings were counted as and never what
    // any of them said. `path` is a layer id on export and an XML coordinate on
    // import, so it never prefixes the sentence; the export messages already
    // quote the layer by name.
    expect(openRasterWarningSummary([])).toBeNull();
    expect(openRasterWarningSummary([
      { baselineViolation: true, code: 'version', message: 'New version.', severity: 'compatibility' },
      { baselineViolation: false, code: 'text', message: 'Layer “Title” was rasterized.', path: 'title', severity: 'lossy' },
      { baselineViolation: false, code: 'guide', message: 'Guide omitted.', severity: 'lossy' },
    ])).toBe('Layer “Title” was rasterized. · +2 more');

    expect(openRasterWarningSummary([
      { baselineViolation: false, code: 'text', message: 'Text rasterized.', severity: 'lossy' },
    ])).toBe('Text rasterized.');
    expect(openRasterWarningSummary([
      { baselineViolation: true, code: 'a', message: 'A.', severity: 'compatibility' },
      { baselineViolation: true, code: 'b', message: 'B.', severity: 'compatibility' },
    ])).toBe('A. · +1 more');
  });

  it('caps a very long warning summary with a Unicode ellipsis and keeps the count', () => {
    const long = 'Layer “Warped composite” uses a perspective transform that OpenRaster baseline '
      + 'cannot preserve as an editable transform, so the layer was written as flattened pixels '
      + 'at its current on-canvas position.';
    const summary = openRasterWarningSummary([
      { baselineViolation: false, code: 'a', message: long, path: 'warped', severity: 'lossy' },
      { baselineViolation: true, code: 'b', message: 'B.', severity: 'compatibility' },
    ]);

    expect(summary?.length).toBeLessThanOrEqual(160);
    expect(summary?.endsWith('… · +1 more')).toBe(true);
    expect(summary?.includes('...')).toBe(false);
    expect(summary?.includes('warped')).toBe(false);
  });

  it('loads files with untrusted size metadata and applies the default imported name', async () => {
    const archive = archiveFromXml('<image version="0.0.6" w="100" h="80"><stack /></image>');
    const file = {
      arrayBuffer: vi.fn(async () => archive.slice().buffer as ArrayBuffer),
      name: '.ora',
      size: Number.NaN,
    } as unknown as File;

    const parsed = await parseOpenRasterFile(file);

    expect(parsed.document.name).toBe('OpenRaster document');
    expect(file.arrayBuffer).toHaveBeenCalledTimes(1);
  });
});

describe('OpenRaster vector layer export', () => {
  async function exportWithVectorLayer(vector: unknown) {
    const layer = {
      ...createRasterLayer({ id: 'shape', name: 'Blue shape', width: 20, height: 10 }),
      vector,
    };
    const document = createDocument({ height: 10, layers: [layer as never], name: 'Vector source', width: 20 });

    return createOpenRasterArchive({
      document,
      encodePng: encoder,
      readLayerPixels: () => pixels(20, 10),
      readMergedPixels: () => pixels(20, 10),
    });
  }

  const VECTOR = {
    shapes: [{
      id: 'shape-1',
      path: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }] }] },
      fill: { color: '#3b82f6', alpha: 1, enabled: true },
      stroke: { color: '#ffffff', alpha: 1, width: 2, enabled: false },
    }],
  };

  it('warns that a vector layer is exported as raster pixels, naming the layer', async () => {
    const result = await exportWithVectorLayer(VECTOR);
    const warning = result.warnings.find((entry) => entry.code === 'vector-rasterized-on-export');

    expect(warning).toMatchObject({ severity: 'lossy', path: 'shape' });
    expect(warning?.message).toContain('Blue shape');
    expect(result.fidelity).toBe('lossy');
    // Rasterized vector geometry is a fidelity loss, not a baseline violation.
    expect(result.baselineCompatible).toBe(true);
  });

  it('does not warn for a plain raster layer', async () => {
    const result = await exportWithVectorLayer(undefined);

    expect(warningCodes(result.warnings)).not.toContain('vector-rasterized-on-export');
  });
});

describe('OpenRaster worker-pooled exact PNG export', () => {
  it('encodes ORA layer, merged, and thumbnail PNGs in parallel through exportEncodePool with exactPng: true and bit-identical bytes', async () => {
    const { encodeRgba8Png } = await import('@/lib/export/pngWriter');
    const dispatched: Array<{ exactPng?: boolean; transfer?: Transferable[] }> = [];
    let activeCount = 0;
    let maxConcurrent = 0;
    class PoolFakeWorker {
      onmessage: ((event: { data: { id: number; blob: Blob } }) => void) | null = null;
      onerror: (() => void) | null = null;
      terminate = vi.fn();
      postMessage = vi.fn((request: { id: number; exactPng?: boolean; pixels: { width: number; height: number; data: Uint8Array } }, transfer?: Transferable[]) => {
        dispatched.push({ exactPng: request.exactPng, transfer });
        activeCount += 1;
        maxConcurrent = Math.max(maxConcurrent, activeCount);
        const bytes = encodeRgba8Png(request.pixels);
        setTimeout(() => {
          activeCount -= 1;
          this.onmessage?.({ data: { id: request.id, blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }) } });
        }, 0);
      });
    }
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
    vi.stubGlobal('Worker', PoolFakeWorker);
    let disposePool: (() => void) | undefined;
    try {
      vi.resetModules();
      const { exportEncodePool } = await import('@/lib/export/encoderWorker');
      disposePool = () => exportEncodePool().dispose();
      const { createOpenRasterArchive: createOraInWorker } = await import('./openRaster');
      const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 2, height: 1 });
      const top = createRasterLayer({ id: 'top', name: 'Top', width: 2, height: 1 });
      const doc = createDocument({ height: 1, layers: [bottom, top], name: 'Worker ORA', width: 2 });
      const lowAlpha = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 1, 10, 20, 30, 255]) };
      const topPixels = { width: 2, height: 1, data: new Uint8Array([40, 50, 60, 2, 70, 80, 90, 255]) };

      const result = await createOraInWorker({
        document: doc,
        readLayerPixels: (layer) => (layer.id === 'bottom' ? lowAlpha : topPixels),
        readMergedPixels: () => lowAlpha,
      });

      // 2 layers + mergedimage.png + Thumbnails/thumbnail.png = 4 parallel worker encodes.
      expect(dispatched).toHaveLength(4);
      expect(dispatched.every((call) => call.exactPng === true && (call.transfer?.length ?? 0) === 0)).toBe(true);
      expect(maxConcurrent).toBeGreaterThanOrEqual(2);
      expect(lowAlpha.data.byteLength).toBe(8);

      const files = unzipSync(result.archive);
      expect(files['data/layer0001.png']).toEqual(encodeRgba8Png(topPixels));
      expect(files['data/layer0002.png']).toEqual(encodeRgba8Png(lowAlpha));
      expect(files['mergedimage.png']).toEqual(encodeRgba8Png(lowAlpha));
    } finally {
      disposePool?.();
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
