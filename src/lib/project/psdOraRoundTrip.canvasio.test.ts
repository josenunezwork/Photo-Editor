import { initializeCanvas } from 'ag-psd';
import { beforeAll, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';

import type { ReadbackPixels } from '@/engine/Compositor';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';

import {
  createOpenRasterArchive,
  OPEN_RASTER_MIME_TYPE,
  parseOpenRasterArchive,
} from './openRaster';
import {
  createPhotoshopDocument,
  parsePhotoshopBuffer,
} from './photoshop';

beforeAll(() => {
  initializeCanvas(
    () => {
      throw new Error('Unexpected canvas request in raw-image-data PSD test.');
    },
    (width, height) => ({
      colorSpace: 'srgb',
      data: new Uint8ClampedArray(width * height * 4),
      height,
      width,
    } as ImageData),
  );
});

function solidPixels(width: number, height: number, rgba: readonly [number, number, number, number]): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = rgba[0];
    data[i + 1] = rgba[1];
    data[i + 2] = rgba[2];
    data[i + 3] = rgba[3];
  }
  return { width, height, data };
}

function patternedMask(width: number, height: number): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = ((x + y) % 2 === 0) ? 200 : 40;
      const offset = (y * width + x) * 4;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('PSD round-trip edge cases and defects', () => {
  it.fails('PSD export warns as lossy when a masked layer carries non-default maskProperties (inverted, feather, density, offset)', () => {
    // Defect: src/lib/project/photoshop.ts:2613-2636 writes raw mask pixels at (left, top) without
    // reading layer.maskProperties (inverted, feather, density, offset) and emits no warning,
    // returning fidelity: "full" even though an inverted/shifted/feathered mask opens visually wrong.
    const layer: Layer = {
      ...createRasterLayer({ id: 'l-mask', name: 'Masked', width: 8, height: 8, hasMask: true, maskEnabled: true }),
      maskProperties: { inverted: true, feather: 12, density: 0.5, offset: { x: 4, y: 2 } },
    };
    const doc = createDocument({ id: 'doc-mask-props', name: 'Mask Props', width: 8, height: 8, layers: [layer] });
    const exported = createPhotoshopDocument({
      document: doc,
      readLayerPixels: () => solidPixels(8, 8, [120, 80, 40, 255]),
      readMaskPixels: () => patternedMask(8, 8),
      readMergedPixels: () => solidPixels(8, 8, [120, 80, 40, 255]),
    });

    expect(exported.fidelity).toBe('lossy');
    expect(exported.warnings.some((warning) => warning.severity === 'lossy' && warning.layerId === layer.id)).toBe(true);
  });

  it('PSD round-trips empty groups, nested groups, zero opacity, and negative offsets with masks', () => {
    const emptyGroup = createGroupLayer({
      id: 'g-empty',
      name: 'Empty Folder',
      width: 16,
      height: 16,
      collapsed: true,
      opacity: 0,
      visible: false,
    });
    const outer = createGroupLayer({
      id: 'g-outer',
      name: 'Outer',
      width: 16,
      height: 16,
      blendMode: 'pass-through',
      opacity: 0.75,
    });
    const inner = createGroupLayer({
      id: 'g-inner',
      name: 'Inner',
      width: 16,
      height: 16,
      blendMode: 'multiply',
      parentId: outer.id,
    });
    const maskedOffset = createRasterLayer({
      id: 'l-neg',
      name: 'Shifted Masked',
      width: 6,
      height: 6,
      offset: { x: -3, y: -2 },
      opacity: 0,
      hasMask: true,
      maskEnabled: false,
      parentId: inner.id,
    });
    const doc = createDocument({
      id: 'doc-psd-struct',
      name: 'Structure',
      width: 16,
      height: 16,
      dpi: 300,
      layers: [emptyGroup, outer, inner, maskedOffset],
      activeLayerId: maskedOffset.id,
    });

    const firstExport = createPhotoshopDocument({
      document: doc,
      readLayerPixels: () => solidPixels(6, 6, [10, 200, 50, 255]),
      readMaskPixels: () => patternedMask(6, 6),
      readMergedPixels: () => solidPixels(16, 16, [0, 0, 0, 255]),
    });
    const firstParsed = parsePhotoshopBuffer(firstExport.data, { documentName: 'Structure' });

    const byName = new Map(firstParsed.document.layers.map((layer) => [layer.name, layer]));
    expect(byName.get('Empty Folder')).toMatchObject({ type: 'group', collapsed: true, opacity: 0, visible: false });
    expect(byName.get('Outer')).toMatchObject({ type: 'group', blendMode: 'pass-through' });
    expect(byName.get('Inner')).toMatchObject({ type: 'group', blendMode: 'multiply', parentId: byName.get('Outer')!.id });

    const importedMasked = byName.get('Shifted Masked')!;
    expect(importedMasked).toMatchObject({
      type: 'raster',
      offset: { x: -3, y: -2 },
      opacity: 0,
      hasMask: true,
      maskEnabled: false,
      parentId: byName.get('Inner')!.id,
    });
    const importedMask = firstParsed.maskAssets[importedMasked.id]!;
    expect(importedMask.width).toBe(6);
    expect(importedMask.height).toBe(6);
    // Patterned mask values must survive negative-offset rebasing intact.
    expect(Math.round(importedMask.data[0]! * 255)).toBe(200);
    expect(Math.round(importedMask.data[1]! * 255)).toBe(40);

    // Second round-trip after the first keeps structure, offsets, and DPI stable.
    const secondExport = createPhotoshopDocument({
      document: firstParsed.document,
      readLayerPixels: (layer) => firstParsed.layerAssets[layer.id] ?? null,
      readMaskPixels: (layer) => {
        const mask = firstParsed.maskAssets[layer.id];
        if (!mask) return null;
        const rgba = new Uint8Array(mask.width * mask.height * 4);
        for (let i = 0; i < mask.data.length; i += 1) {
          const byte = Math.round(mask.data[i]! * 255);
          rgba[i * 4] = byte;
          rgba[i * 4 + 1] = byte;
          rgba[i * 4 + 2] = byte;
          rgba[i * 4 + 3] = 255;
        }
        return { width: mask.width, height: mask.height, data: rgba };
      },
      readMergedPixels: () => firstParsed.compositeAsset,
    });
    const secondParsed = parsePhotoshopBuffer(secondExport.data, { documentName: 'Structure' });
    expect(secondParsed.document.dpi).toBe(300);
    expect(secondParsed.document.layers.map((l) => [l.name, l.type, l.opacity, l.offset])).toEqual(
      firstParsed.document.layers.map((l) => [l.name, l.type, l.opacity, l.offset]),
    );
  });

  it('PSD round-trips a uniform all-white and uniform all-black layer mask without losing hasMask', () => {
    const whiteMasked = createRasterLayer({ id: 'l-white', name: 'White Mask', width: 4, height: 4, hasMask: true });
    const blackMasked = createRasterLayer({ id: 'l-black', name: 'Black Mask', width: 4, height: 4, hasMask: true });
    const doc = createDocument({ id: 'doc-uniform-mask', name: 'Uniform Masks', width: 4, height: 4, layers: [whiteMasked, blackMasked] });

    const exported = createPhotoshopDocument({
      document: doc,
      readLayerPixels: () => solidPixels(4, 4, [255, 100, 50, 255]),
      readMaskPixels: (layer) => layer.id === 'l-white'
        ? solidPixels(4, 4, [255, 255, 255, 255])
        : solidPixels(4, 4, [0, 0, 0, 255]),
      readMergedPixels: () => solidPixels(4, 4, [255, 100, 50, 255]),
    });
    const parsed = parsePhotoshopBuffer(exported.data);
    const whiteOut = parsed.document.layers.find((l) => l.name === 'White Mask')!;
    const blackOut = parsed.document.layers.find((l) => l.name === 'Black Mask')!;
    expect(whiteOut.hasMask).toBe(true);
    expect(blackOut.hasMask).toBe(true);
    expect(Math.round(parsed.maskAssets[whiteOut.id]!.data[0]! * 255)).toBe(255);
    expect(Math.round(parsed.maskAssets[blackOut.id]!.data[0]! * 255)).toBe(0);
  });

  it('PSD round-trips gradient-overlay and bevel-emboss styles cleanly without spurious parameter warnings', () => {
    const styled: Layer = {
      ...createRasterLayer({ id: 'l-styled', name: 'Styled', width: 8, height: 8 }),
      styles: [
        {
          id: 's-grad',
          type: 'gradient-overlay',
          enabled: true,
          params: { color1: '#ff0000', color2: '#0000ff', angle: 45, opacity: 0.8 },
        },
        {
          id: 's-bevel',
          type: 'bevel-emboss',
          enabled: true,
          params: { highlightColor: '#ffffff', shadowColor: '#112233', angle: 120, size: 6, depth: 1.5, opacity: 0.7 },
        },
        {
          id: 's-stroke',
          type: 'stroke',
          enabled: true,
          params: { color: '#00ff00', opacity: 0.9, width: 4, placement: 'inside' },
        },
      ],
    };
    const doc = createDocument({ id: 'doc-styles', name: 'Styles', width: 8, height: 8, layers: [styled] });
    const exported = createPhotoshopDocument({
      document: doc,
      readLayerPixels: () => solidPixels(8, 8, [200, 200, 200, 255]),
      readMergedPixels: () => solidPixels(8, 8, [200, 200, 200, 255]),
    });
    const parsed = parsePhotoshopBuffer(exported.data);
    const layer = parsed.document.layers[0]!;
    expect(layer.styles.map((s) => s.type)).toEqual(['gradient-overlay', 'stroke', 'bevel-emboss']);
    const grad = layer.styles.find((s) => s.type === 'gradient-overlay')!;
    expect(grad.params).toMatchObject({ color1: '#ff0000', color2: '#0000ff', angle: 45 });
    const stroke = layer.styles.find((s) => s.type === 'stroke')!;
    expect(stroke.params).toMatchObject({ color: '#00ff00', width: 4, placement: 'inside' });
    const bevel = layer.styles.find((s) => s.type === 'bevel-emboss')!;
    expect(bevel.params).toMatchObject({ highlightColor: '#ffffff', shadowColor: '#112233', angle: 120, size: 6, depth: 1.5 });
    expect(parsed.warnings.filter((w) => w.code === 'effect-parameters-not-imported')).toEqual([]);
  });

  it('PSD round-trips with RLE compression enabled and preserves Blend If bands across gray and RGB channels', () => {
    const grayBlend: Layer = createRasterLayer({
      id: 'l-gray-bi',
      name: 'Gray BlendIf',
      width: 4,
      height: 4,
      blendIf: {
        channel: 'gray',
        thisLayer: { blackFull: 12, blackFade: 32, whiteFade: 210, whiteFull: 244 },
        underlying: { blackFull: 0, blackFade: 20, whiteFade: 230, whiteFull: 255 },
      },
    });
    const blueBlend: Layer = createRasterLayer({
      id: 'l-blue-bi',
      name: 'Blue BlendIf',
      width: 4,
      height: 4,
      blendIf: {
        channel: 'blue',
        thisLayer: { blackFull: 5, blackFade: 15, whiteFade: 200, whiteFull: 250 },
        underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
      },
    });
    const doc = createDocument({
      id: 'doc-rle-bi',
      name: 'RLE BlendIf',
      width: 4,
      height: 4,
      layers: [grayBlend, blueBlend],
    });
    const exported = createPhotoshopDocument({
      compress: true,
      document: doc,
      readLayerPixels: () => solidPixels(4, 4, [60, 120, 180, 255]),
      readMergedPixels: () => solidPixels(4, 4, [60, 120, 180, 255]),
    });
    const parsed = parsePhotoshopBuffer(exported.data);
    expect(parsed.document.layers[0]!.blendIf).toEqual(grayBlend.blendIf);
    expect(parsed.document.layers[1]!.blendIf).toEqual(blueBlend.blendIf);
  });
});

describe('OpenRaster (.ora) round-trip edge cases and defects', () => {
  it.fails('parseOpenRasterArchive rejects malformed numeric XML entities with trailing garbage or illegal NUL (&#0;)', () => {
    // Defect: src/lib/project/openRaster.ts:1471-1488 uses Number.parseInt without full-string
    // validation and allows code point 0 (illegal in XML 1.0), so "&#65abc;" decodes to "A"
    // and "&#0;" decodes to "\0".
    const png = encodeRgba8Png(solidPixels(2, 2, [10, 20, 30, 255]));
    const makeOra = (layerNameXml: string) => zipSync({
      mimetype: [strToU8(OPEN_RASTER_MIME_TYPE), { level: 0 }],
      'stack.xml': strToU8(
        `<?xml version="1.0" encoding="UTF-8"?>\n`
        + `<image version="0.0.6" w="2" h="2" xres="72" yres="72"><stack>`
        + `<layer name="${layerNameXml}" src="data/layer0001.png" x="0" y="0" opacity="1" visibility="visible" composite-op="svg:src-over" />`
        + `</stack></image>`,
      ),
      'data/layer0001.png': [png, { level: 0 }],
      'mergedimage.png': [png, { level: 0 }],
      'Thumbnails/thumbnail.png': [png, { level: 0 }],
    });

    expect(() => parseOpenRasterArchive(makeOra('Bad &#65abc; Entity'))).toThrow();
    expect(() => parseOpenRasterArchive(makeOra('Null &#0; Char'))).toThrow();
  });

  it.fails('createOpenRasterArchive escapes XML control/whitespace characters so stack.xml stays valid XML 1.0', async () => {
    // Defect: src/lib/project/openRaster.ts:1271-1278 escapes only & < > " ', leaving raw NUL
    // and C0 control characters (illegal in XML 1.0) and raw newlines/tabs (normalized to space
    // by standard XML 1.0 attribute parsers) unescaped in stack.xml.
    const layer = createRasterLayer({ id: 'l-ctrl', name: 'Bad\u0000Name\nLine2', width: 2, height: 2 });
    const doc = createDocument({ id: 'doc-ora-ctrl', name: 'Control', width: 2, height: 2, layers: [layer] });
    const exported = await createOpenRasterArchive({
      document: doc,
      readLayerPixels: () => solidPixels(2, 2, [10, 20, 30, 255]),
      readMergedPixels: () => solidPixels(2, 2, [10, 20, 30, 255]),
    });

    expect(exported.stackXml).not.toContain('\u0000');
    expect(exported.stackXml).not.toMatch(/name="[^"]*\n[^"]*"/);
  });

  it('round-trips nested stacks, erase blend mode, zero opacity, negative offsets, XML special characters, and a second round-trip', async () => {
    const outer = createGroupLayer({
      id: 'g-1',
      name: 'Group <A> & "B" \'C\'',
      width: 8,
      height: 8,
      blendMode: 'pass-through',
      opacity: 0.5,
      visible: false,
    });
    const inner = createGroupLayer({
      id: 'g-2',
      name: 'Inner &amp; literal 🎨',
      width: 8,
      height: 8,
      blendMode: 'multiply',
      parentId: outer.id,
    });
    const bottom = createRasterLayer({
      id: 'l-1',
      name: 'Bottom',
      width: 4,
      height: 4,
      offset: { x: -5, y: -3 },
      opacity: 0,
      blendMode: 'erase',
      parentId: inner.id,
    });
    const top = createRasterLayer({
      id: 'l-2',
      name: 'Top',
      width: 4,
      height: 4,
      offset: { x: 2, y: 1 },
      opacity: 1,
      blendMode: 'screen',
      parentId: inner.id,
    });
    const doc = createDocument({
      id: 'doc-ora-rt',
      name: 'ORA Round Trip',
      width: 8,
      height: 8,
      dpi: 150,
      layers: [outer, inner, bottom, top],
    });

    const first = await createOpenRasterArchive({
      document: doc,
      readLayerPixels: (layer) => layer.id === bottom.id
        ? solidPixels(4, 4, [255, 0, 0, 128])
        : solidPixels(4, 4, [0, 255, 0, 255]),
      readMergedPixels: () => solidPixels(8, 8, [0, 255, 0, 255]),
    });
    expect(first.fidelity).toBe('full');
    expect(first.baselineCompatible).toBe(true);

    const parsed1 = parseOpenRasterArchive(first.archive, { documentName: 'ORA Round Trip' });
    expect(parsed1.fidelity).toBe('full');
    expect(parsed1.baselineCompatible).toBe(true);
    expect(parsed1.document.dpi).toBe(150);
    expect(parsed1.document.layers.map((l) => [l.name, l.type, l.blendMode, l.opacity, l.visible, l.offset])).toEqual([
      ['Group <A> & "B" \'C\'', 'group', 'pass-through', 0.5, false, { x: 0, y: 0 }],
      ['Inner &amp; literal 🎨', 'group', 'multiply', 1, true, { x: 0, y: 0 }],
      ['Bottom', 'raster', 'erase', 0, true, { x: -5, y: -3 }],
      ['Top', 'raster', 'screen', 1, true, { x: 2, y: 1 }],
    ]);

    // Second round-trip produces identical stack.xml and document model.
    const second = await createOpenRasterArchive({
      document: parsed1.document,
      readLayerPixels: (layer) => layer.name === 'Bottom'
        ? solidPixels(4, 4, [255, 0, 0, 128])
        : solidPixels(4, 4, [0, 255, 0, 255]),
      readMergedPixels: () => solidPixels(8, 8, [0, 255, 0, 255]),
    });
    expect(second.stackXml).toBe(first.stackXml);
  });
});
