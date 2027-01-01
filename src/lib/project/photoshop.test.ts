import { initializeCanvas, readPsd, writePsdUint8Array, type Layer as PsdLayer, type Psd } from 'ag-psd';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import { writeLayeredPsd } from '@/../scripts/bench/compat/writers';
import { createAdjustmentNode } from '@/engine/ops/registry';
import type { ReadbackPixels } from '@/engine/Compositor';
import { createDocument } from '@/model/Document';
import { MAX_EMBEDDED_ICC_PROFILE_BYTES, createDocumentColorSettings } from '@/lib/image/colorProfile';
import { createSrgbConverter, parseIccProfile, srgbEncode } from '@/lib/image/tiffIcc';
import { SRGB_D50_COLORANTS, SRGB_PARA, buildTestIccProfile, curvGamma } from '@/lib/image/tiffIcc.testing';
import { textLayerCss, textLayerHtmlCss } from '@/lib/text/textCss';
import { plainFillColor } from './photoshopFillLayer';
import { photoshopExportCopy } from './photoshopReadingLoss';
import {
  createAdjustmentLayer,
  createGroupLayer,
  createLayerStyle,
  createRasterLayer,
  createSmartObjectContent,
  createTextContent,
} from '@/model/Layer';
import {
  PHOTOSHOP_CAPABILITY_REPORT,
  PHOTOSHOP_MIME_TYPE,
  PhotoshopLimitError,
  createPhotoshopDocument,
  extractPsdIccProfile,
  parsePhotoshopBuffer,
  parsePhotoshopFile,
  photoshopAsOnePicture,
  photoshopCapabilityReport,
  photoshopDownloadName,
  photoshopWarningSummary,
  readPhotoshopHandleSummary,
  readPhotoshopHeader,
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

function pixels(width: number, height: number, seed = 0): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);

  for (let index = 0; index < data.length; index += 4) {
    data[index] = (seed + index) % 256;
    data[index + 1] = (seed + index + 30) % 256;
    data[index + 2] = (seed + index + 60) % 256;
    data[index + 3] = 255;
  }

  return { data, height, width };
}

function psdPixels(width: number, height: number, seed = 0) {
  return pixels(width, height, seed);
}

function sourcePsd(): Uint8Array {
  const baseMask = new Uint8Array([255, 255, 255, 255]);
  const textLayer: PsdLayer = {
    blendMode: 'screen',
    id: 21,
    imageData: psdPixels(2, 1, 80),
    left: 1,
    name: 'Title',
    text: {
      paragraphStyle: { justification: 'center' },
      style: {
        fauxBold: true,
        fillColor: { r: 255, g: 32, b: 16 },
        font: { name: 'Inter Bold' },
        fontSize: 18,
        leading: 22,
        tracking: 50,
      },
      text: 'Hello PSD',
      transform: [1, 0, 0, 1, 2, 2],
    },
    top: 1,
  };
  const psd: Psd = {
    children: [
      {
        id: 11,
        imageData: psdPixels(2, 2, 10),
        layerColor: 'violet',
        left: 0,
        mask: {
          defaultColor: 0,
          imageData: { data: baseMask, height: 1, width: 1 },
          left: 1,
          positionRelativeToLayer: false,
          top: 1,
        },
        name: 'Base',
        protected: { position: true },
        top: 0,
      },
      {
        blendMode: 'multiply',
        clipping: true,
        id: 12,
        imageData: psdPixels(2, 2, 30),
        left: 0,
        name: 'Clipped',
        opacity: 0.5,
        top: 0,
      },
      {
        blendMode: 'pass through',
        children: [
          { id: 22, imageData: psdPixels(2, 1, 50), left: 0, name: 'Group base', top: 0 },
          textLayer,
        ],
        id: 20,
        name: 'Group',
        opened: false,
      },
    ],
    height: 3,
    imageData: psdPixels(4, 3, 100),
    imageResources: {
      gridAndGuidesInformation: {
        guides: [
          { direction: 'vertical', location: 2 },
          { direction: 'horizontal', location: 1 },
        ],
      },
      layerSelectionIds: [11],
      resolutionInfo: {
        heightUnit: 'Inches',
        horizontalResolution: 144,
        horizontalResolutionUnit: 'PPI',
        verticalResolution: 144,
        verticalResolutionUnit: 'PPI',
        widthUnit: 'Inches',
      },
    },
    width: 4,
  };
  return writePsdUint8Array(psd, { noBackground: true });
}

function warningCodes(warnings: Array<{ code: string }>): string[] {
  return warnings.map((warning) => warning.code);
}

async function importPhotoshopWithAgPsd(
  overrides: Partial<typeof import('ag-psd')>,
): Promise<typeof import('./photoshop')> {
  vi.resetModules();
  vi.doMock('ag-psd', async () => ({
    ...await vi.importActual<typeof import('ag-psd')>('ag-psd'),
    ...overrides,
  }));
  return import('./photoshop');
}

function restoreAgPsdModule(): void {
  vi.doUnmock('ag-psd');
  vi.resetModules();
}

describe('Photoshop PSD import', () => {
  it.each([
    ['pass through', 'pass-through'],
    ['normal', 'normal'],
  ] as const)(
    'retains backdrop scope for non-clipped Levels inside a %s group',
    (blendMode, expectedBlendMode) => {
      const identity = {
        shadowInput: 0,
        highlightInput: 255,
        shadowOutput: 0,
        highlightOutput: 255,
        midtoneInput: 1,
      };
      const bytes = writePsdUint8Array({
        width: 2,
        height: 2,
        imageData: psdPixels(2, 2),
        children: [
          { name: 'Backdrop', imageData: psdPixels(2, 2, 80) },
          {
            name: 'Group',
            blendMode,
            children: [{
              name: 'Levels',
              adjustment: {
                type: 'levels',
                rgb: { ...identity, midtoneInput: 2 },
                red: identity,
                green: identity,
                blue: identity,
              },
            }],
          },
        ],
      }, { noBackground: true });

      const result = parsePhotoshopBuffer(bytes);
      const [backdrop, group, adjustment] = result.document.layers;
      expect(result.document.layers.map((layer) => layer.name)).toEqual(['Backdrop', 'Group', 'Levels']);
      expect(group).toMatchObject({ type: 'group', blendMode: expectedBlendMode });
      expect(adjustment).toMatchObject({
        type: 'adjustment',
        parentId: group?.id,
        clipToBelow: false,
        adjustmentScope: 'backdrop',
        adjustmentSelection: 'ignore',
      });
      expect(adjustment?.effects[0]).toMatchObject({
        type: 'levels',
        params: { levels: { value: { gamma: 2 } } },
      });
      expect(result.layerAssets[backdrop!.id]).toBeDefined();
      expect(result.layerAssets[adjustment!.id]).toBeUndefined();
      expect(warningCodes(result.warnings)).not.toContain('adjustment-editable-import-refused');
    },
  );

  it('imports encoded no-preview composite Levels as an editable group adjustment', () => {
    const identity = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
    const bytes = writePsdUint8Array({
      width: 2, height: 2, imageData: psdPixels(2, 2),
      children: [{ name: 'Group', fillOpacity: 0.5, children: [
        { name: 'Base', imageData: psdPixels(2, 2), fillOpacity: 0.75 },
        { name: 'Levels', hidden: true, opacity: 0.5,
          mask: { defaultColor: 255, top: 0, left: 0, bottom: 0, right: 0 },
          adjustment: { type: 'levels', rgb: { ...identity, highlightInput: 240, midtoneInput: 1.05 }, red: identity, green: identity, blue: identity } },
      ] }],
    }, { noBackground: true });
    const result = parsePhotoshopBuffer(bytes);
    const [group, base, adjustment] = result.document.layers;
    expect(result.document.layers.map((layer) => layer.name)).toEqual(['Group', 'Base', 'Levels']);
    expect(adjustment).toMatchObject({ type: 'adjustment', parentId: group?.id, clipToBelow: false, adjustmentScope: 'backdrop', adjustmentSelection: 'ignore', visible: false, opacity: 128 / 255 });
    expect(adjustment?.effects[0]).toMatchObject({ type: 'levels', params: { space: 'perceptual', levels: { value: { highInput: 240 / 255, gamma: 1.05 } } } });
    expect(result.layerAssets[adjustment!.id]).toBeUndefined();
    expect(result.warnings.filter((warning) => warning.code === 'fill-opacity-not-imported').map((warning) => warning.layerName)).toEqual([group?.name, base?.name]);
    expect(warningCodes(result.warnings)).not.toContain('adjustment-without-preview-omitted');
    expect(warningCodes(result.warnings)).not.toContain('adjustment-omitted-composite-fallback');
  });

  describe('adjustments', () => {
    const plain = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
    const bright = { ...plain, shadowInput: 51, highlightInput: 204 };
    const share = (red: number, green: number, blue: number, constant = 0) => ({ red, green, blue, constant });
    const read = (layer: PsdLayer, below: PsdLayer[] = [{ name: 'Base', imageData: psdPixels(2, 2) }]) => {
      const parsed = parsePhotoshopBuffer(writePsdUint8Array({ width: 2, height: 2, imageData: psdPixels(2, 2), children: [...below, { name: 'Change', ...layer }] }, { noBackground: true }));
      return { ...parsed, layer: parsed.document.layers.find(({ name }) => name === 'Change') };
    };

    it.each<[string, PsdLayer['adjustment'], object[]]>([
      ['Invert', { type: 'invert' }, [{ type: 'invert-perceptual' }]],
      ['Posterize', { type: 'posterize', levels: 4 }, [{ type: 'levels' }, { type: 'posterize', params: { levels: 3 } }]],
      ['Levels of one channel', { type: 'levels', rgb: plain, red: bright, green: plain, blue: plain }, [{ type: 'levels', params: { space: 'perceptual', levels: { value: { lowInput: 0 }, red: { lowInput: 0.2, highInput: 0.8 }, green: { lowInput: 0 } } } }]],
      ['Curves', { type: 'curves', rgb: [{ input: 0, output: 51 }, { input: 255, output: 204 }] }, [{ type: 'curves', params: { space: 'perceptual', curves: { value: [{ x: 0, y: 0.2 }, { x: 1, y: 0.8 }], red: [{ x: 0, y: 0 }, { x: 1, y: 1 }] } } }]],
      ['Channel Mixer', { type: 'channel mixer', monochrome: false, red: share(70, 30, 0), green: share(0, 100, 0), blue: share(0, -20, 120) }, [{ type: 'channel-mixer', params: { rr: 0.7, rg: 0.3, gg: 1, bg: -0.2, bb: 1.2, monochrome: false } }]],
    ])('keeps %s', (_, adjustment, effects) => {
      const { layer, warnings } = read({ adjustment });
      expect(layer).toMatchObject({ type: 'adjustment', opacity: 1, hasMask: false, effects });
      expect(warnings.filter(({ layerName }) => layerName === 'Change')).toEqual([]);
    });

    it('mixes a half see-through Invert in the values of the picture, as Photoshop does', () => {
      const { layer, warnings } = read({ opacity: 0.2, adjustment: { type: 'invert' } });
      expect(layer).toMatchObject({ opacity: 1, effects: [{ type: 'curves', params: { curves: { value: [{ x: 0, y: 0.2 }, { x: 1, y: 0.8 }] } } }] });
      expect(warningCodes(warnings)).toContain('adjustment-opacity-worked-in');
    });

    it('keeps the mask, and the clipping only where its base came in', () => {
      const mask = { top: 0, left: 0, bottom: 2, right: 1, defaultColor: 0, imageData: { width: 1, height: 2, data: new Uint8ClampedArray(8).fill(255) } };
      const masked = read({ mask, adjustment: { type: 'invert' } });
      expect(masked.layer).toMatchObject({ hasMask: true, clipToBelow: false });
      expect(Array.from(masked.maskAssets[masked.layer!.id]!.data)).toEqual([1, 0, 1, 0]);
      expect(read({ clipping: true, adjustment: { type: 'invert' } }).layer).toMatchObject({ type: 'adjustment', clipToBelow: true, adjustmentScope: 'clipping-base' });
      const knots = [[0, 0], [2, 0], [2, 2]].map(([x, y]) => ({ linked: true, points: [x!, y!, x!, y!, x!, y!] }));
      const shape: PsdLayer = { name: 'Shape', mask, vectorFill: { type: 'color', color: { r: 230, g: 220, b: 200 } }, vectorMask: { paths: [{ open: false, fillRule: 'non-zero', operation: 'combine', knots }] } };
      expect(read({ clipping: true, adjustment: { type: 'invert' } }, [shape]).layer).toMatchObject({ clipToBelow: true });
      const leftOut: PsdLayer = { name: 'Vibrance', adjustment: { type: 'vibrance', vibrance: 50 } };
      const orphan = read({ clipping: true, adjustment: { type: 'invert' } }, [{ name: 'Base', imageData: psdPixels(2, 2) }, leftOut]);
      expect(orphan.layer).toBeUndefined();
      expect(orphan.warnings).toContainEqual(expect.objectContaining({ code: 'adjustment-without-preview-omitted', layerName: 'Change', loses: 'part' }));
    });

    it.each<[string, PsdLayer]>([
      ['Hue/Saturation', { adjustment: { type: 'hue/saturation', master: { a: 0, b: 0, c: 0, d: 0, hue: 30, saturation: 0, lightness: 0 } } }],
      ['a Channel Mixer with a constant', { adjustment: { type: 'channel mixer', monochrome: false, red: share(100, 0, 0, 10), green: share(0, 100, 0), blue: share(0, 0, 100) } }],
      ['a feathered mask', { adjustment: { type: 'invert' }, mask: { top: 0, left: 0, bottom: 2, right: 1, defaultColor: 0, userMaskFeather: 3, imageData: psdPixels(1, 2, 255) } }],
    ])('leaves out %s and says so', (_, source) => {
      const { layer, warnings } = read(source);
      expect(layer).toBeUndefined();
      expect(warnings).toContainEqual(expect.objectContaining({ code: 'adjustment-without-preview-omitted', layerName: 'Change', loses: 'part' }));
    });
  });

  it.each([[1, 8], [3, 16]])('uses the original header for Levels eligibility in mode %i at %i bits', async (mode, depth) => {
    const identity = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
    const bytes = sourcePsd();
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    header.setUint16(22, depth);
    header.setUint16(24, mode);
    const module = await importPhotoshopWithAgPsd({ readPsd: () => ({
      width: 2, height: 2, imageData: psdPixels(2, 2), children: [
        { name: 'Base', imageData: psdPixels(2, 2) },
        { name: 'Levels', adjustment: { type: 'levels', rgb: identity, red: identity, green: identity, blue: identity } },
      ],
    }) });
    try {
      const parsed = module.parsePhotoshopBuffer(bytes);
      expect(parsed.document.layers.some((layer) => layer.type === 'adjustment')).toBe(false);
      expect(warningCodes(parsed.warnings)).toContain('adjustment-editable-import-refused');
      expect(warningCodes(parsed.warnings)).toContain('adjustment-without-preview-omitted');
    } finally {
      restoreAgPsdModule();
    }
  });

  const uniformMask = (defaultColor: number, extra: object = {}) => ({ top: 0, left: 0, bottom: 0, right: 0, defaultColor, ...extra });

  it('imports a group mask at canvas size and keeps its disabled state', () => {
    const parsed = parsePhotoshopBuffer(writePsdUint8Array({
      width: 4, height: 3, imageData: psdPixels(4, 3),
      children: [false, true].map((disabled) => ({
        name: disabled ? 'Off' : 'On',
        mask: { defaultColor: 0, disabled, left: 1, top: 1, imageData: { data: new Uint8Array([255, 255, 255, 255, 51, 51, 51, 255]), width: 2, height: 1 } },
        children: [{ name: 'Child', imageData: psdPixels(4, 3) }],
      })),
    }, { noBackground: true }));
    const groups = parsed.document.layers.filter((layer) => layer.type === 'group');

    expect(groups.map((group) => [group.name, group.hasMask, group.maskEnabled])).toEqual([['On', true, true], ['Off', true, false]]);
    for (const group of groups) {
      const mask = parsed.maskAssets[group.id]!;
      expect([mask.width, mask.height]).toEqual([4, 3]);
      expect(Array.from(mask.data, (value) => Math.round(value * 255))).toEqual([0, 0, 0, 0, 0, 255, 51, 0, 0, 0, 0, 0]);
    }
    expect(warningCodes(parsed.warnings).filter((code) => code.includes('mask'))).toEqual([]);
  });

  it('imports Hide All and Reveal All masks, which Photoshop stores without pixels', () => {
    const parsed = parsePhotoshopBuffer(writePsdUint8Array({
      width: 4, height: 3, imageData: psdPixels(4, 3),
      children: [
        { name: 'Hidden', left: 1, top: 1, imageData: psdPixels(2, 1), mask: uniformMask(0) },
        { name: 'Shown', imageData: psdPixels(2, 1), mask: uniformMask(255) },
        { name: 'Hidden group', mask: uniformMask(0), children: [{ name: 'Plain', imageData: psdPixels(1, 1) }] },
      ],
    }, { noBackground: true }));
    const coverage = (name: string) => {
      const layer = parsed.document.layers.find((candidate) => candidate.name === name)!;
      return { hasMask: layer.hasMask, data: Array.from(parsed.maskAssets[layer.id]?.data ?? []) };
    };

    expect(coverage('Hidden')).toEqual({ hasMask: true, data: [0, 0] });
    expect(coverage('Shown')).toEqual({ hasMask: true, data: [1, 1] });
    expect(coverage('Hidden group')).toEqual({ hasMask: true, data: Array(12).fill(0) });
    expect(coverage('Plain')).toEqual({ hasMask: false, data: [] });
    expect(warningCodes(parsed.warnings)).not.toContain('mask-without-pixels-omitted');
  });

  it('does not hide a shape whose empty mask only came from its vector mask', () => {
    const parsed = parsePhotoshopBuffer(writePsdUint8Array({
      width: 2, height: 1, imageData: psdPixels(2, 1),
      children: [{ name: 'Shape', imageData: psdPixels(2, 1), mask: uniformMask(0, { fromVectorData: true }) }],
    }, { noBackground: true }));

    expect(parsed.document.layers[0]).toMatchObject({ name: 'Shape', hasMask: false });
    expect(warningCodes(parsed.warnings)).toContain('mask-without-pixels-omitted');
  });

  it('leaves out a group mask that does not fit in memory instead of refusing the file', async () => {
    const module = await importPhotoshopWithAgPsd({ readPsd: () => ({
      width: 4, height: 3, imageData: psdPixels(4, 3),
      children: [{ name: 'Group', mask: uniformMask(0), children: [{ name: 'Child', imageData: psdPixels(4, 3) }] },
        { name: 'Invert', mask: uniformMask(0), adjustment: { type: 'invert' } }],
    }) });
    try {
      const fits = module.parsePhotoshopBuffer(sourcePsd(), { maxDecodedBytes: 2 * 48 });
      expect(fits.document.layers[0]).toMatchObject({ type: 'group', hasMask: true });
      // Shown without its mask, the adjustment would change the whole picture.
      expect(fits.document.layers[2]).toMatchObject({ type: 'adjustment', hasMask: false, visible: false });

      const parsed = module.parsePhotoshopBuffer(sourcePsd(), { maxDecodedBytes: 2 * 48 - 1 });
      expect(parsed.document.layers.map((layer) => layer.hasMask)).toEqual([false, false, false]);
      expect(parsed.maskAssets).toEqual({});
      expect(parsed.warnings).toContainEqual(expect.objectContaining({ code: 'mask-memory-limit-omitted', layerName: 'Group', loses: 'part', severity: 'lossy' }));
    } finally {
      restoreAgPsdModule();
    }
  });

  it('validates the real header and preserves bottom-first nested PSD layers', () => {
    const bytes = sourcePsd();
    const header = readPhotoshopHeader(bytes);
    const parsed = parsePhotoshopBuffer(bytes, { sourceName: '../unsafe/Portrait.psd' });

    expect(header).toEqual({ bitsPerChannel: 8, channels: 3, colorMode: 3, height: 3, version: 1, width: 4 });
    expect(parsed.document.name).toBe('Portrait');
    expect(parsed.document).toMatchObject({ width: 4, height: 3, dpi: 144 });
    expect(parsed.document.layers.map((layer) => layer.name)).toEqual([
      'Base',
      'Clipped',
      'Group',
      'Group base',
      'Title',
    ]);

    const [base, clipped, group, groupBase, title] = parsed.document.layers;
    expect(base).toMatchObject({ colorLabel: 'purple', hasMask: true, locked: true, parentId: null });
    expect(clipped).toMatchObject({ blendMode: 'legacy-multiply', clipToBelow: true });
    expect(clipped?.opacity).toBeCloseTo(0.5, 2);
    expect(group).toMatchObject({ collapsed: true, type: 'group', blendMode: 'pass-through' });
    expect(groupBase?.parentId).toBe(group?.id);
    expect(title?.parentId).toBe(group?.id);
    expect(title?.text).toMatchObject({
      align: 'center',
      bold: true,
      color: '#ff2010',
      content: 'Hello PSD',
      fontSize: 18,
    });
    expect(parsed.document.activeLayerId).toBe(base?.id);
    expect(parsed.document.guides.map((guide) => [guide.orientation, guide.position])).toEqual([
      ['vertical', 2],
      ['horizontal', 1],
    ]);
    expect(parsed.layerAssets[title?.id ?? '']).toMatchObject({ width: 2, height: 1 });
    expect(parsed.compositeAsset).toMatchObject({ width: 4, height: 3 });
    expect(Array.from(parsed.maskAssets[base?.id ?? '']?.data ?? [])).toEqual([0, 0, 0, 1]);
    expect(parsed.fidelity).toBe('lossy');
    expect(warningCodes(parsed.warnings)).toEqual(expect.arrayContaining([
      'partial-lock-collapsed',
      'text-layout-approximated',
    ]));
    expect(warningCodes(parsed.warnings)).not.toContain('color-profile-assumed');
  });

  it('imports opaque overlapping siblings and nested clipping in their PSD stacking order', () => {
    const color = (rgba: number[]) => ({ width: 1, height: 1, data: new Uint8Array(rgba) });
    const red = [231, 17, 42, 255], blue = [9, 38, 217, 255];
    const source: Psd = { width: 1, height: 1, children: [
      { name: 'Red underneath', imageData: color(red) },
      { name: 'Blue on top', imageData: color(blue), clipping: true },
      { name: 'Nested', children: [
        { name: 'Nested red', imageData: color(red) },
        { name: 'Nested blue', imageData: color(blue), clipping: true },
      ] },
    ] };
    const parsed = parsePhotoshopBuffer(writePsdUint8Array(source, { noBackground: true }));
    const [bottom, top, group, nestedBottom, nestedTop] = parsed.document.layers;
    expect(parsed.document.layers.map(layer => layer.name)).toEqual(['Red underneath', 'Blue on top', 'Nested', 'Nested red', 'Nested blue']);
    expect(top?.clipToBelow).toBe(true);
    expect(nestedBottom?.parentId).toBe(group?.id); expect(nestedTop?.parentId).toBe(group?.id);
    expect(nestedTop?.clipToBelow).toBe(true);
    expect(Array.from(parsed.layerAssets[bottom!.id]!.data)).toEqual(red);
    expect(Array.from(parsed.layerAssets[top!.id]!.data)).toEqual(blue);
    expect(Array.from(parsed.layerAssets[nestedBottom!.id]!.data)).toEqual(red);
    expect(Array.from(parsed.layerAssets[nestedTop!.id]!.data)).toEqual(blue);
  });

  it('admits PSB, rejects unsupported color modes, oversized dimensions, malformed headers, and small memory limits', () => {
    const source = sourcePsd();
    const psb = source.slice();
    new DataView(psb.buffer).setUint16(4, 2, false);
    expect(readPhotoshopHeader(psb).version).toBe(2);

    const cmyk16 = source.slice();
    new DataView(cmyk16.buffer).setUint16(24, 4, false);
    new DataView(cmyk16.buffer).setUint16(22, 16, false);
    expect(() => readPhotoshopHeader(cmyk16)).toThrow(/color mode that can’t be read here/);

    const multichannel = source.slice();
    new DataView(multichannel.buffer).setUint16(24, 7, false);
    expect(() => readPhotoshopHeader(multichannel)).toThrow(/color mode that can’t be read here/);

    const oversized = source.slice();
    new DataView(oversized.buffer).setUint32(18, 20_000, false);
    expect(() => readPhotoshopHeader(oversized)).toThrow(/maximum supported size/);

    expect(() => readPhotoshopHeader(new Uint8Array(12))).toThrow(/too small/);
    expect(() => parsePhotoshopBuffer(source, { maxDecodedBytes: 16 })).toThrow(/memory/i);
  });

  it('rejects every malformed header field and enforces file and option limits before decoding', async () => {
    const source = sourcePsd();
    const invalidSignature = source.slice();
    invalidSignature[0] = 0;
    expect(() => readPhotoshopHeader(invalidSignature)).toThrow(/valid Photoshop PSD signature/);

    const unsupportedVersion = source.slice();
    new DataView(unsupportedVersion.buffer).setUint16(4, 3, false);
    expect(() => readPhotoshopHeader(unsupportedVersion)).toThrow('Unsupported Photoshop file version 3');

    const reservedBytes = source.slice();
    reservedBytes[9] = 1;
    expect(() => readPhotoshopHeader(reservedBytes)).toThrow(/invalid reserved bytes/);

    for (const channels of [0, 57]) {
      const invalidChannels = source.slice();
      new DataView(invalidChannels.buffer).setUint16(12, channels, false);
      expect(() => readPhotoshopHeader(invalidChannels)).toThrow(`channel count ${channels.toString()} is invalid`);
    }

    const invalidDepth = source.slice();
    new DataView(invalidDepth.buffer).setUint16(22, 12, false);
    expect(() => readPhotoshopHeader(invalidDepth)).toThrow('bit depth 12 is not supported');

    const unknownColorMode = source.slice();
    new DataView(unknownColorMode.buffer).setUint16(24, 6, false);
    expect(() => readPhotoshopHeader(unknownColorMode)).toThrow('color mode that can’t be read here');

    expect(() => parsePhotoshopBuffer(source, { maxFileBytes: source.byteLength - 1 })).toThrow(/above the .* import limit/);
    expect(() => parsePhotoshopBuffer(source, { maxFileBytes: 0 })).toThrow(/positive safe integer/);
    expect(() => parsePhotoshopBuffer(source, { maxDecodedBytes: 1.5 })).toThrow(/positive safe integer/);
    expect(() => parsePhotoshopBuffer(source.slice(0, 26))).toThrow(/^Unable to read PSD:/);

    const arrayBuffer = vi.fn(async () => source.slice().buffer);
    const file = { arrayBuffer, name: 'incoming/Named.psd', size: source.byteLength, type: PHOTOSHOP_MIME_TYPE } as unknown as File;
    await expect(parsePhotoshopFile(file)).resolves.toMatchObject({ document: { name: 'Named' } });
    expect(arrayBuffer).toHaveBeenCalledOnce();

    const refusedRead = vi.fn(async () => source.slice().buffer);
    const oversizedFile = { arrayBuffer: refusedRead, name: 'huge.psd', size: source.byteLength, type: '' } as unknown as File;
    await expect(parsePhotoshopFile(oversizedFile, { maxFileBytes: source.byteLength - 1 })).rejects.toThrow(/above the .* import limit/);
    expect(refusedRead).not.toHaveBeenCalled();
  });

  it('imports a composite-only PSD as one explicit flattened fallback layer', () => {
    const bytes = writePsdUint8Array({
      children: [{ adjustment: { type: 'invert' }, name: 'Only adjustment' }],
      height: 2,
      imageData: psdPixels(2, 2, 5),
      width: 2,
    });
    const parsed = parsePhotoshopBuffer(bytes, { documentName: 'Flattened' });

    expect(parsed.document.layers).toHaveLength(1);
    expect(parsed.document.layers[0]).toMatchObject({ name: 'Flattened composite', type: 'raster' });
    expect(parsed.layerAssets[parsed.document.layers[0]?.id ?? '']).toBe(parsed.compositeAsset);
    expect(warningCodes(parsed.warnings)).toContain('composite-fallback');
  });

  it('omits editable Levels when only the merged composite can be retained', () => {
    const identity = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
    const composite = psdPixels(2, 2, 5);
    const bytes = writePsdUint8Array({
      children: [{
        id: 100,
        name: 'Only Levels',
        adjustment: { type: 'levels', rgb: { ...identity, midtoneInput: 2 }, red: identity, green: identity, blue: identity },
      }],
      height: 2,
      imageData: composite,
      imageResources: { layerSelectionIds: [100] },
      width: 2,
    }, { noBackground: true });
    const parsed = parsePhotoshopBuffer(bytes);
    expect(parsed.document.layers.map((layer) => layer.name)).toEqual(['Flattened composite']);
    const flattened = parsed.document.layers[0]!;
    expect(parsed.document.activeLayerId).toBe(flattened.id);
    expect(Array.from(parsed.layerAssets[flattened.id]!.data)).toEqual(Array.from(composite.data));
    expect(parsed.warnings).toContainEqual(expect.objectContaining({
      code: 'adjustment-omitted-composite-fallback',
      layerName: 'Only Levels',
      severity: 'lossy',
    }));
  });

  it.each([
    [[101], 'Flattened composite'],
    [[101, 1000], 'Group'],
  ])('omits hidden Levels and resolves surviving selection %j', (selectedIds, activeName) => {
    const identity = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
    const composite = psdPixels(2, 2, 23);
    const bytes = writePsdUint8Array({
      children: [{
        id: 1000,
        name: 'Group',
        children: [{
          id: 101,
          name: 'Hidden Levels',
          hidden: true,
          adjustment: { type: 'levels', rgb: { ...identity, midtoneInput: 2 }, red: identity, green: identity, blue: identity },
        }],
      }],
      height: 2,
      imageData: composite,
      imageResources: { layerSelectionIds: selectedIds as number[] },
      width: 2,
    }, { noBackground: true });
    const parsed = parsePhotoshopBuffer(bytes);
    expect(parsed.document.layers.map((layer) => layer.name)).toEqual(['Group', 'Flattened composite']);
    expect(parsed.document.layers[0]).toMatchObject({ type: 'group', clipToBelow: false });
    const flattened = parsed.document.layers[1]!;
    expect(parsed.document.activeLayerId).toBe(parsed.document.layers.find((layer) => layer.name === activeName)?.id);
    expect(Array.from(parsed.layerAssets[flattened.id]!.data)).toEqual(Array.from(composite.data));
    expect(parsed.warnings).toContainEqual(expect.objectContaining({
      code: 'adjustment-omitted-composite-fallback',
      layerName: 'Hidden Levels',
      severity: 'lossy',
    }));
  });

  it('reports distinct grouped adjustments in order when their names match', () => {
    const identity = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
    const adjustment = { type: 'levels' as const, rgb: { ...identity, midtoneInput: 2 }, red: identity, green: identity, blue: identity };
    const bytes = writePsdUint8Array({
      children: [{
        name: 'Group',
        children: [
          { name: 'Same Levels', adjustment },
          { name: 'Same Levels', adjustment, hidden: true },
        ],
      }],
      height: 2,
      imageData: psdPixels(2, 2),
      width: 2,
    }, { noBackground: true });
    const parsed = parsePhotoshopBuffer(bytes);
    const omissions = parsed.warnings.filter((warning) => warning.code === 'adjustment-omitted-composite-fallback');
    expect(omissions).toEqual([
      {
        code: 'adjustment-omitted-composite-fallback',
        layerId: 'psd-layer-2',
        layerName: 'Same Levels',
        loses: 'part',
        message: 'The editable adjustment was omitted when the PSD composite was imported as a flattened layer.',
        severity: 'lossy',
      },
      {
        code: 'adjustment-omitted-composite-fallback',
        layerId: 'psd-layer-3',
        layerName: 'Same Levels',
        loses: 'part',
        message: 'The editable adjustment was omitted when the PSD composite was imported as a flattened layer.',
        severity: 'lossy',
      },
    ]);
    expect(parsed.document.layers.map((layer) => layer.name)).toEqual(['Group', 'Flattened composite']);
  });

  it('retains an ordinary layer with no image data as a bounded transparent placeholder', () => {
    const bytes = writePsdUint8Array({
      children: [
        { name: 'Empty ordinary layer' },
        { imageData: psdPixels(2, 2, 12), name: 'Base' },
      ],
      height: 200,
      imageData: psdPixels(400, 200, 12),
      width: 400,
    }, { noBackground: true });
    const parsed = parsePhotoshopBuffer(bytes, { documentName: 'Sparse layers' });
    const empty = parsed.document.layers.find((layer) => layer.name === 'Empty ordinary layer');
    const asset = empty ? parsed.layerAssets[empty.id] : null;

    expect(empty).toMatchObject({ sourceSize: { w: 1, h: 1 }, size: { w: 1, h: 1 } });
    expect(asset).toMatchObject({ width: 1, height: 1 });
    expect(Array.from(asset?.data ?? [])).toEqual([0, 0, 0, 0]);
    expect(warningCodes(parsed.warnings)).toContain('layer-pixels-missing-transparent-placeholder');
  });

  it('imports precision, masks, text variants, special layers, and unsupported metadata with explicit warnings', async () => {
    const headerBytes = sourcePsd().slice();
    const headerView = new DataView(headerBytes.buffer);
    headerView.setUint16(22, 16, false);
    headerView.setUint16(24, 1, false);

    const children: PsdLayer[] = [];
    children.length = 17;
    children[0] = {
      artboard: { rect: { bottom: 3, left: 0, right: 4, top: 0 } },
      blendInteriorElements: true,
      children: [],
      effects: { disabled: false },
      knockout: true,
      mask: {},
      name: 'Metadata group',
    } as PsdLayer;
    children[2] = {
      adjustment: { type: 'invert' },
      name: 'Adjustment without preview',
    } as PsdLayer;
    children[3] = {
      adjustment: { type: 'invert' },
      imageData: { data: new Uint16Array([0, 257, 514, 65_535]), height: 1, width: 1 },
      name: 'Adjustment preview',
    } as PsdLayer;
    children[4] = {
      imageData: { data: new Float32Array([0.25, 0.5, 1.5, -0.5]), height: 1, width: 1 },
      name: 'Smart preview',
      placedLayer: {},
    } as PsdLayer;
    children[5] = { name: 'Smart without preview', placedLayer: {} } as PsdLayer;
    children[6] = {
      imageData: { data: new Uint8Array([10, 20, 30, 255]), height: 1, width: 1 },
      name: 'Vector preview',
      vectorFill: { type: 'color', color: { r: 1, g: 2, b: 3 } },
      vectorMask: {},
    } as unknown as PsdLayer;
    children[7] = {
      blendMode: 'pass through',
      imageData: { data: new Float32Array(16).fill(0.5), height: 2, width: 2 },
      left: -1,
      mask: {
        defaultColor: Number.NaN,
        fromVectorData: true,
        imageData: { data: new Float32Array(16).fill(0.25), height: 2, width: 2 },
        left: -1,
        positionRelativeToLayer: true,
        top: -1,
        userMaskDensity: 50,
      },
      name: 'Float mask',
      realMask: { imageData: { data: new Uint16Array(4).fill(65_535), height: 1, width: 1 } },
      top: -1,
      vectorMask: {},
    } as unknown as PsdLayer;
    children[8] = {
      imageData: { data: new Uint16Array([0, 0, 0, 65_535]), height: 1, width: 1 },
      name: 'Real mask only',
      realMask: {
        defaultColor: 255,
        imageData: { data: new Uint16Array([32_768, 0, 0, 65_535]), height: 1, width: 1 },
        left: 0,
        positionRelativeToLayer: false,
        top: 0,
      },
    } as PsdLayer;
    children[9] = {
      imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 },
      mask: { defaultColor: 255 },
      name: 'Missing mask bitmap',
    } as PsdLayer;
    children[10] = {
      blendMode: 'darker color',
      imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 },
      left: Number.NaN,
      opacity: Number.NaN,
      top: 2_000_000,
    } as PsdLayer;
    children[11] = {
      blendMode: 'lighter color',
      imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 },
      name: 'Clamped opacity',
      opacity: 2,
    } as PsdLayer;
    children[12] = {
      blendMode: 'linear height',
      imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 },
      name: 'Unknown blend',
    } as PsdLayer;
    children[13] = {
      imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 },
      name: 'Rich text',
      text: {
        orientation: 'vertical',
        paragraphStyleRuns: [
          { length: 1, style: { justification: 'justify-right' } },
          { length: 1, style: { justification: 'left' } },
        ],
        styleRuns: [
          { length: 1, style: { fillColor: { h: 0, s: 0, b: 0 }, font: { name: '' }, fontSize: 0, leading: 0 } },
          { length: 1, style: {} },
        ],
        text: '',
        warp: { style: 'arc' },
      },
    } as unknown as PsdLayer;
    children[14] = {
      imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 },
      name: 'Float text color',
      text: {
        paragraphStyle: { justification: 'justify-center' },
        style: { fillColor: { fb: 0.75, fg: 0.5, fr: 0.25 }, font: { name: 'Heavy Italic' } },
        text: 'Float',
      },
    } as unknown as PsdLayer;
    children[15] = {
      imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 },
      name: 'Gray text color',
      text: { style: { fillColor: { k: 42 }, font: { name: 'Mono' } }, text: 'Gray' },
    } as unknown as PsdLayer;
    children[16] = {
      imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 },
      name: 'Default text color',
      text: {
        paragraphStyleRuns: [
          { length: 1, style: { justification: 'left' } },
          { length: 1, style: { justification: 'right' } },
        ],
        text: 'Default',
      },
    } as unknown as PsdLayer;

    let mockedPsd = {
      artboards: { count: 1 },
      children,
      height: 3,
      imageData: { data: new Uint16Array(4 * 3 * 4).fill(32_768), height: 3, width: 4 },
      imageResources: {
        gridAndGuidesInformation: {
          grid: { horizontal: 8, vertical: 8 },
          guides: [
            { direction: 'vertical', location: -1 },
            { direction: 'horizontal', location: 100 },
            { direction: 'vertical', location: 2 },
          ],
        },
        layerSelectionIds: [999_999],
        resolutionInfo: {
          heightUnit: 'Centimeters',
          horizontalResolution: 100,
          horizontalResolutionUnit: 'PPCM',
          verticalResolution: 90,
          verticalResolutionUnit: 'PPCM',
          widthUnit: 'Centimeters',
        },
      },
      linkedFiles: [{}],
      width: 4,
    } as unknown as Psd;
    const module = await importPhotoshopWithAgPsd({ readPsd: () => mockedPsd });

    try {
      const parsed = module.parsePhotoshopBuffer(headerBytes);
      const codes = warningCodes(parsed.warnings);

      expect(parsed.document.name).toBe('Imported PSD');
      // ResolutionInfo hRes is always pixels per inch; the PPCM unit is display-only (Adobe spec, GIMP psd loader).
      expect(parsed.document.dpi).toBe(100);
      expect(parsed.document.guides).toHaveLength(1);
      expect(parsed.document.layers.some((layer) => layer.name === 'Adjustment without preview')).toBe(false);
      for (const [name, loss] of [
        ['Rich text', 'text geometry'],
        ['Float text color', 'paragraph layout'],
        ['Default text color', 'paragraph layout'],
      ]) {
        const layer = parsed.document.layers.find((candidate) => candidate.name === name);
        expect(layer).toMatchObject({ type: 'raster', name });
        expect(layer?.text).toBeUndefined();
        expect(parsed.layerAssets[layer!.id]).toMatchObject({ width: 1, height: 1 });
        expect(Array.from(parsed.layerAssets[layer!.id]!.data)).toEqual([0, 0, 0, 255]);
        expect(parsed.warnings).toContainEqual(expect.objectContaining({
          code: 'text-retained-as-raster',
          layerId: layer!.id,
          layerName: name,
          message: expect.stringContaining(loss),
          severity: 'lossy',
        }));
      }
      expect(parsed.document.layers.find((layer) => layer.name === 'Gray text color')?.text?.color).toBe('#2a2a2a');
      expect(codes).toEqual(expect.arrayContaining([
        'advanced-blending-not-imported',
        'adjustment-preview-only',
        'adjustment-without-preview-omitted',
        'artboard-group-imported',
        'artboards-flattened-to-canvas',
        'color-mode-converted',
        'darker-color-approximated',
        'grid-settings-not-imported',
        // IMP49: the fixture's effects sit on a GROUP, and layer styles render on raster layers
        // only, so the refusal is now group-specific rather than a blanket "not reconstructed".
        'group-layer-effects-not-imported',
        'invalid-layer-coordinate',
        'invalid-opacity',
        'layer-coordinate-clamped',
        'lighter-color-approximated',
        'smart-object-source-not-retained',
        'mask-properties-not-editable',
        'mask-without-pixels-omitted',
        'non-square-resolution',
        'opacity-clamped',
        'precision-converted',
        'secondary-mask-omitted',
        'smart-object-preview-only',
        'smart-object-without-preview-omitted',
        'text-retained-as-raster',
        'unsupported-blend-mode',
        'vector-mask-not-editable',
        'vector-mask-rasterized',
        'vector-preview-only',
      ]));

      mockedPsd = {
        children: [{ imageData: { data: new Uint8Array([0, 0, 0, 255]), height: 1, width: 1 }, name: 'Base' }],
        height: 3,
        imageResources: {
          resolutionInfo: {
            heightUnit: 'Inches',
            horizontalResolution: 0,
            horizontalResolutionUnit: 'PPI',
            verticalResolution: Number.NaN,
            verticalResolutionUnit: 'PPI',
            widthUnit: 'Inches',
          },
        },
        width: 4,
      } as Psd;
      expect(warningCodes(module.parsePhotoshopBuffer(sourcePsd()).warnings)).toContain('invalid-resolution');
    } finally {
      restoreAgPsdModule();
    }
  });

  /**
   * The exact shape ag-psd's reader emits, captured from a real
   * `writePsdUint8Array` → `readPsd` round-trip of a three-run Inter headline.
   *
   * The important detail is what is NOT on the runs. `deduplicateValues`
   * (ag-psd `dist/text.js`) hoists every attribute identical across all runs onto
   * `text.style` and `delete`s it from each run, so `font`, `autoKerning` and
   * `kerning` live only on the base. A fixture that hand-writes `font` onto every
   * run is a shape the reader never produces, and it hides a family-loss bug.
   */
  const hoistedTextLayerPsd = (overrides: Record<string, unknown> = {}) => ({
    children: [{
      id: 40,
      imageData: { data: new Uint8Array(4 * 3 * 4).fill(200), height: 3, width: 4 },
      left: 0,
      name: 'Mixed headline',
      text: {
        style: { autoKerning: true, font: { name: 'Inter', script: 0, synthetic: 0, type: 0 }, kerning: 0 },
        styleRuns: [
          { length: 6, style: { fauxBold: true, fillColor: { b: 0, g: 0, r: 0 }, fontSize: 48 } },
          { length: 5, style: { fillColor: { b: 0, g: 0, r: 0 }, fontSize: 16 } },
          { length: 9, style: { fillColor: { b: 68, g: 0, r: 255 }, fontSize: 16, tracking: 100 } },
        ],
        text: 'Launch the thing now',
        transform: [1, 0, 0, 1, 0, 0],
        ...overrides,
      },
      top: 0,
    }],
    height: 3,
    width: 4,
  } as unknown as Psd);

  it('imports every PSD character style run, resolving each over the attributes ag-psd hoisted', async () => {
    const bytes = sourcePsd();
    const module = await importPhotoshopWithAgPsd({ readPsd: () => hoistedTextLayerPsd() });

    try {
      const result = module.parsePhotoshopBuffer(bytes);
      const text = result.document.layers[0]?.text;

      // `font` appears on no run at all. Reading `run.style` alone reports
      // Arial for a PSD that says Inter.
      expect(text?.fontFamily).toBe('Inter, sans-serif');
      expect(text).toMatchObject({ bold: true, color: '#000000', fontSize: 48, fontWeight: 700 });
      // Run 0 matches the default and earns no override; runs 1 and 2 do.
      expect(text?.runs).toEqual([
        { start: 6, end: 11, style: { bold: false, fontSize: 16, fontWeight: 400 } },
        { start: 11, end: 20, style: { bold: false, color: '#ff0044', fontSize: 16, fontWeight: 400, letterSpacing: 1.6 } },
      ]);
      // `autoKerning` and `kerning` are unmapped, but every run agrees on them,
      // so nothing was lost that the layer default did not already lose.
      expect(warningCodes(result.warnings)).not.toContain('mixed-text-styles-approximated');
    } finally {
      restoreAgPsdModule();
    }
  });

  it('reports character runs that differ only in an attribute this editor cannot represent', async () => {
    const bytes = sourcePsd();
    const module = await importPhotoshopWithAgPsd({
      readPsd: () => hoistedTextLayerPsd({
        style: { fillColor: { b: 0, g: 0, r: 0 }, font: { name: 'Inter' }, fontSize: 20 },
        styleRuns: [
          { length: 6, style: { fontBaseline: 1 } },
          { length: 14, style: {} },
        ],
      }),
    });

    try {
      const result = module.parsePhotoshopBuffer(bytes);
      const layer = result.document.layers[0];

      expect(layer).toMatchObject({ type: 'raster', name: 'Mixed headline' });
      expect(layer?.text).toBeUndefined();
      expect(result.layerAssets[layer!.id]).toMatchObject({ width: 4, height: 3 });
      expect(Array.from(result.layerAssets[layer!.id]!.data)).toEqual(Array(48).fill(200));
      expect(result.warnings).toContainEqual(expect.objectContaining({
        code: 'text-retained-as-raster',
        layerId: layer!.id,
        layerName: 'Mixed headline',
        message: expect.stringContaining('character styling'),
        severity: 'lossy',
      }));
    } finally {
      restoreAgPsdModule();
    }
  });

  it('quotes and escapes a PSD family name that is not a bare CSS identifier', async () => {
    const bytes = sourcePsd();
    const module = await importPhotoshopWithAgPsd({
      readPsd: () => hoistedTextLayerPsd({
        style: { fillColor: { b: 0, g: 0, r: 0 }, font: { name: 'x}body{display:none' }, fontSize: 20 },
        styleRuns: [{ length: 20, style: {} }],
      }),
    });

    try {
      const text = module.parsePhotoshopBuffer(bytes).document.layers[0]?.text;

      // Unquoted, this family closes the rule it is written into.
      expect(text?.fontFamily).toBe('"x}body{display:none", sans-serif');

      const css = textLayerCss(text!);
      const declaration = css.split('\n').find((line) => line.includes('font-family'));

      expect(declaration).toBe('  font-family: "x}body{display:none", sans-serif;');
      expect(css.replace(/"[^"]*"/g, '""')).not.toContain('}body');
    } finally {
      restoreAgPsdModule();
    }
  });

  it('escapes < in PSD font names so copied HTML+CSS cannot break out of <style>', async () => {
    const bytes = sourcePsd();
    const module = await importPhotoshopWithAgPsd({
      readPsd: () => hoistedTextLayerPsd({
        style: { fillColor: { b: 0, g: 0, r: 0 }, font: { name: '</style><script>alert(1)</script>' }, fontSize: 20 },
        styleRuns: [{ length: 20, style: {} }],
      }),
    });

    try {
      const text = module.parsePhotoshopBuffer(bytes).document.layers[0]?.text;

      expect(text?.fontFamily).toBe('"\\3c /style>\\3c script>alert(1)\\3c /script>", sans-serif');
      const htmlCss = textLayerHtmlCss(text!, 'Hero');
      expect(htmlCss.match(/<\/style>/gi)).toHaveLength(1);
      expect(htmlCss).not.toContain('<script>');
    } finally {
      restoreAgPsdModule();
    }
  });

  it('imports a single-style PSD with no runs key at all', async () => {
    const text = parsePhotoshopBuffer(sourcePsd()).document.layers.find((layer) => layer.name === 'Title')?.text;

    expect(text).toBeDefined();
    expect(text && 'runs' in text).toBe(false);
  });

  it('fails safely when decoded layers, masks, composites, or decoder output violate invariants', async () => {
    const bytes = sourcePsd();
    let mockedPsd: Psd = { height: 3, width: 4 };
    const module = await importPhotoshopWithAgPsd({ readPsd: () => mockedPsd });

    try {
      expect(() => module.parsePhotoshopBuffer(bytes)).toThrow(/no importable raster layer or composite image/);

      mockedPsd = {
        children: [{ imageData: { data: new Uint8Array(3), height: 1, width: 1 }, name: 'Short pixels' }],
        height: 3,
        width: 4,
      };
      expect(() => module.parsePhotoshopBuffer(bytes)).toThrow(/pixel buffer has 3 values; expected 4/);

      mockedPsd = {
        children: [{
          imageData: { data: new Uint8Array(4), height: 1, width: 1 },
          mask: { imageData: { data: new Uint8Array(3), height: 1, width: 1 } },
          name: 'Short mask',
        }],
        height: 3,
        width: 4,
      };
      expect(() => module.parsePhotoshopBuffer(bytes)).toThrow(/mask .* pixel buffer size does not match/);

      mockedPsd = {
        children: [{ imageData: { data: new Uint8Array(4), height: 1, width: 1 }, name: 'Layer' }],
        height: 3,
        imageData: { data: new Uint8Array(4), height: 1, width: 1 },
        width: 4,
      };
      expect(() => module.parsePhotoshopBuffer(bytes, { maxDecodedBytes: 3 })).toThrow(/decoded-memory limit/);

      const bitmapHeader = bytes.slice();
      new DataView(bitmapHeader.buffer).setUint16(22, 1, false);
      new DataView(bitmapHeader.buffer).setUint16(24, 0, false);
      mockedPsd = {
        height: 3,
        imageData: { data: new Uint8Array([255, 255, 255, 255]), height: 1, width: 1 },
        width: 4,
      };
      expect(module.parsePhotoshopBuffer(bitmapHeader).document.layers[0]?.name).toBe('Flattened composite');
    } finally {
      restoreAgPsdModule();
    }

    const throwingModule = await importPhotoshopWithAgPsd({ readPsd: () => { throw 'decoder stopped'; } });
    try {
      expect(() => throwingModule.parsePhotoshopBuffer(bytes)).toThrow('Unable to read PSD: decoder stopped');
    } finally {
      restoreAgPsdModule();
    }
  });
});

describe('Photoshop PSD common-subset export', () => {
  it('reports each Smart Object preview exported as a raster while preserving layer pixels and hierarchy', () => {
    const group = createGroupLayer({ id: 'group', name: 'Packaging', width: 2, height: 1 });
    const first = createRasterLayer({ id: 'first', name: 'Front artwork', hasMask: true, width: 2, height: 1 });
    first.smartObject = createSmartObjectContent('front.psb');
    const second = createRasterLayer({ id: 'second', name: 'Side artwork', parentId: group.id, visible: false, width: 2, height: 1 });
    second.smartObject = createSmartObjectContent('side.psb');
    const plain = createRasterLayer({ id: 'plain', name: 'Background', parentId: group.id, width: 2, height: 1 });
    const document = createDocument({ width: 2, height: 1, layers: [first, group, second, plain], name: 'Smart Object export' });
    const documentBefore = structuredClone(document);
    const firstPixels = { width: 2, height: 1, data: Uint8Array.from([80, 110, 140, 255, 84, 114, 144, 128]) };
    const secondPixels = { width: 2, height: 1, data: Uint8Array.from([25, 50, 75, 255, 40, 80, 120, 255]) };
    const plainPixels = { width: 2, height: 1, data: Uint8Array.from([15, 30, 45, 255, 20, 40, 60, 255]) };
    const maskPixels = { width: 2, height: 1, data: Uint8Array.from([0, 0, 0, 255, 255, 255, 255, 255]) };
    const maskBefore = Uint8Array.from(maskPixels.data);
    const images = { first: firstPixels, second: secondPixels, plain: plainPixels };
    const sourceBytes = Object.fromEntries(Object.entries(images).map(([id, image]) => [id, Uint8Array.from(image.data)]));

    const result = createPhotoshopDocument({
      document,
      readLayerPixels: layer => images[layer.id as keyof typeof images] ?? null,
      readMaskPixels: layer => layer.id === first.id ? maskPixels : null,
      readMergedPixels: () => firstPixels,
    });
    const psd = readPsd(result.data, { skipThumbnail: true, useImageData: true });
    const warnings = result.warnings.filter(warning => warning.code === 'smart-object-rasterized-on-export');

    expect(result.fidelity).toBe('lossy');
    expect(warnings).toEqual([
      expect.objectContaining({ layerId: 'first', layerName: 'Front artwork', message: photoshopExportCopy.smartObjectRasterized, severity: 'lossy' }),
      expect.objectContaining({ layerId: 'second', layerName: 'Side artwork', message: photoshopExportCopy.smartObjectRasterized, severity: 'lossy' }),
    ]);
    expect(psd.children?.map(layer => layer.name)).toEqual(['Front artwork', 'Packaging']);
    expect(psd.children?.[1]?.children?.map(layer => layer.name)).toEqual(['Side artwork', 'Background']);
    expect(psd.children?.[1]?.children?.[0]?.hidden).toBe(true);
    expect(Array.from(psd.children![0]!.imageData!.data)).toEqual(Array.from(firstPixels.data));
    expect(Array.from(psd.children![1]!.children![0]!.imageData!.data)).toEqual(Array.from(secondPixels.data));
    expect(Array.from(psd.children![1]!.children![1]!.imageData!.data)).toEqual(Array.from(plainPixels.data));
    expect(psd.children?.[0]?.mask?.imageData).toMatchObject({ width: 2, height: 1 });
    expect(Array.from(psd.children![0]!.mask!.imageData!.data)).toEqual(Array.from(maskPixels.data));
    expect(maskPixels.data).toEqual(maskBefore);
    expect(psd.children?.[0]?.placedLayer).toBeUndefined();
    expect(psd.children?.[1]?.children?.[0]?.placedLayer).toBeUndefined();
    expect(psd.linkedFiles ?? []).toEqual([]);
    const reopened = parsePhotoshopBuffer(result.data);
    expect(reopened.document.layers.map(layer => layer.name)).toEqual(['Front artwork', 'Packaging', 'Side artwork', 'Background']);
    expect(reopened.document.layers.filter(layer => layer.smartObject)).toHaveLength(0);
    const reopenedFirst = reopened.document.layers.find(layer => layer.name === 'Front artwork')!;
    expect(Array.from(reopened.layerAssets[reopenedFirst.id]!.data)).toEqual(Array.from(firstPixels.data));
    expect(Array.from(reopened.maskAssets[reopenedFirst.id]!.data)).toEqual([0, 1]);
    expect(document).toEqual(documentBefore);
    for (const [id, image] of Object.entries(images)) expect(image.data).toEqual(sourceBytes[id]);
  });

  it('retains separate Smart Object warnings when two layers share a name', () => {
    const first = createRasterLayer({ id: 'one', name: 'Artwork', width: 1, height: 1 });
    const second = createRasterLayer({ id: 'two', name: 'Artwork', width: 1, height: 1 });
    first.smartObject = createSmartObjectContent('first.psb');
    second.smartObject = createSmartObjectContent('second.psb');
    const document = createDocument({ width: 1, height: 1, layers: [first, second], name: 'Duplicate names' });
    const result = createPhotoshopDocument({ document, readLayerPixels: () => pixels(1, 1), readMergedPixels: () => pixels(1, 1) });

    expect(result.warnings.filter(warning => warning.code === 'smart-object-rasterized-on-export').map(warning => warning.layerId))
      .toEqual(['one', 'two']);
  });

  it('keeps a plain raster export free of Smart Object warnings', () => {
    const layer = createRasterLayer({ id: 'plain', name: 'Plain', width: 1, height: 1 });
    const document = createDocument({ width: 1, height: 1, layers: [layer], name: 'Plain raster' });
    const result = createPhotoshopDocument({ document, readLayerPixels: () => pixels(1, 1), readMergedPixels: () => pixels(1, 1) });

    expect(result.fidelity).toBe('full');
    expect(warningCodes(result.warnings)).not.toContain('smart-object-rasterized-on-export');
  });

  it.each([['part', 'compositeWithTrainedAlgorithmicMedia'], [undefined, undefined]] as const)('says in the file that %s was made with AI', (aiMade, term) => {
    const layer = createRasterLayer({ id: 'painted', name: 'Painted', width: 1, height: 1, aiMade });
    const { data } = createPhotoshopDocument({
      document: createDocument({ width: 1, height: 1, layers: [layer], name: 'Painted' }),
      readLayerPixels: () => pixels(1, 1), readMergedPixels: () => pixels(1, 1),
    });
    const xmp = readPsd(data, { skipThumbnail: true, useImageData: true }).imageResources?.xmpMetadata;
    expect(xmp && /digitalsourcetype\/(\w+)</.exec(xmp)?.[1]).toBe(term);
  });

  it('exports Color Erase as Normal with an explicit lossy warning', () => {
    const layer = createRasterLayer({ blendMode: 'color-erase', height: 1, id: 'color-erase', name: 'Color Erase', width: 1 });
    const document = createDocument({ height: 1, layers: [layer], name: 'Color Erase fallback', width: 1 });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(1, 1),
      readMergedPixels: () => pixels(1, 1),
    });
    const psd = readPsd(result.data, { skipThumbnail: true, useImageData: true });

    expect(psd.children?.[0]).toMatchObject({ blendMode: 'normal', name: 'Color Erase' });
    expect(result.fidelity).toBe('lossy');
    expect(result.warnings).toEqual([
      expect.objectContaining({
        code: 'unsupported-blend-mode-exported-normal',
        message: expect.stringContaining('color-erase'),
        severity: 'lossy',
      }),
    ]);
  });

  it('warns that a perspective quad is not exported, but still writes the pixels', () => {
    const warped = {
      ...createRasterLayer({ height: 4, id: 'warped', name: 'Warped', width: 4 }),
      quad: { corners: [{ x: 1, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 4 }, { x: 0, y: 4 }] },
    };
    const plain = createRasterLayer({ height: 4, id: 'plain', name: 'Plain', width: 4 });
    const document = createDocument({ height: 4, layers: [plain, warped as never], name: 'Perspective export', width: 4 });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(4, 4),
      readMergedPixels: () => pixels(4, 4),
    });
    const perspective = result.warnings.filter((warning) => warning.code === 'perspective-not-exported');

    expect(result.fidelity).toBe('lossy');
    // Exactly one warning: the quad-less layer must not raise it.
    expect(perspective).toHaveLength(1);
    expect(perspective[0]?.severity).toBe('lossy');
    expect(readPsd(result.data, { skipThumbnail: true, useImageData: true }).children?.map((layer) => layer.name))
      .toEqual(['Plain', 'Warped']);
  });

  it('writes a scaled, adjusted, masked layer the way it is drawn, at its place in the picture', () => {
    const raster = createRasterLayer({ height: 8, id: 'placed', name: 'Placed', width: 8 });
    const placed = { ...raster, size: { w: 2, h: 2 }, offset: { x: 1, y: 1 }, hasMask: true, opacity: 0.5 };
    const document = createDocument({ height: 4, layers: [placed], name: 'Placed', width: 4 });
    const drawnParts: (typeof document)[] = [];
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => { throw new Error('The stored pixels are not what is shown.'); },
      drawLayer: (part) => {
        drawnParts.push(part);
        const drawn = pixels(part.width, part.height, 200);
        // The mask lets half of the first pixel through.
        for (let at = 3; at < drawn.data.length; at += 4) drawn.data[at] = part.layers[0]!.hasMask && at === 3 ? 128 : 255;
        return drawn;
      },
    });
    const [layer] = readPsd(result.data, { skipThumbnail: true, useImageData: true }).children ?? [];

    expect(drawnParts.map((part) => [part.width, part.height, part.layers[0]?.opacity, part.layers[0]?.offset])).toEqual([
      [2, 2, 1, { x: 0, y: 0 }], [2, 2, 1, { x: 0, y: 0 }],
    ]);
    expect(layer).toMatchObject({ left: 1, top: 1, imageData: { width: 2, height: 2 }, mask: { left: 1, top: 1 } });
    expect(layer?.opacity).toBeCloseTo(0.5, 2);
    expect([0, 4].map((at) => layer?.mask?.imageData?.data[at])).toEqual([128, 255]);
    expect(warningCodes(result.warnings)).not.toContain('display-transform-not-exported');
  });

  it('exports native bottom-first overlaps and nested clipping directly in PSD order', () => {
    const bottom=createRasterLayer({id:'red',name:'Red underneath',width:1,height:1});
    const top=createRasterLayer({id:'blue',name:'Blue on top',width:1,height:1,clipToBelow:true});
    const group=createGroupLayer({id:'group',name:'Nested',width:1,height:1});
    const nestedBottom=createRasterLayer({id:'nested-red',name:'Nested red',parentId:group.id,width:1,height:1});
    const nestedTop=createRasterLayer({id:'nested-blue',name:'Nested blue',parentId:group.id,width:1,height:1,clipToBelow:true});
    const red=[231,17,42,255], blue=[9,38,217,255];
    const document=createDocument({width:1,height:1,layers:[bottom,top,group,nestedBottom,nestedTop],name:'Order'});
    const result=createPhotoshopDocument({document,readLayerPixels:layer=>({width:1,height:1,data:new Uint8Array(layer.id.includes('blue') ? blue : red)}),readMergedPixels:()=>({width:1,height:1,data:new Uint8Array(blue)})});
    const children=readPsd(result.data,{skipThumbnail:true,useImageData:true}).children!;
    expect(children.map(layer=>layer.name)).toEqual(['Red underneath','Blue on top','Nested']);
    expect(children[1]?.clipping).toBe(true);
    expect(Array.from(children[0]!.imageData!.data)).toEqual(red);
    expect(Array.from(children[1]!.imageData!.data)).toEqual(blue);
    const nested=children[2]!.children!;
    expect(nested.map(layer=>layer.name)).toEqual(['Nested red','Nested blue']);
    expect(nested[1]?.clipping).toBe(true);
    expect(Array.from(nested[0]!.imageData!.data)).toEqual(red);
    expect(Array.from(nested[1]!.imageData!.data)).toEqual(blue);
  });

  it('writes nested raster groups, masks, clipping, positions, active layer, guides, and a composite', () => {
    const bottom = createRasterLayer({
      colorLabel: 'purple',
      hasMask: true,
      height: 2,
      id: 'bottom',
      name: 'Bottom',
      offset: { x: 0.4, y: 1.6 },
      rotation: 12,
      width: 2,
    });
    const clipped = createRasterLayer({
      blendMode: 'multiply',
      clipToBelow: true,
      height: 2,
      id: 'clipped',
      name: 'Clipped',
      opacity: 0.75,
      width: 2,
    });
    const group = createGroupLayer({ collapsed: true, height: 3, id: 'group', name: 'Group', width: 4 });
    const title = createRasterLayer({ height: 3, id: 'title', name: 'Title', parentId: group.id, width: 4 });
    title.text = createTextContent(4, 3);
    const grade = createAdjustmentLayer({
      effects: [createAdjustmentNode('brightness-contrast')],
      height: 3,
      id: 'grade',
      name: 'Grade',
      width: 4,
    });
    const document = createDocument({
      activeLayerId: clipped.id,
      dpi: 300,
      guides: [{ id: 'guide', orientation: 'vertical', position: 2 }],
      height: 3,
      layers: [bottom, clipped, group, title, grade],
      name: 'Layered export',
      width: 4,
    });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: (layer) => pixels(layer.sourceSize.w, layer.sourceSize.h, layer.id.length),
      readMaskPixels: (layer) => layer.id === bottom.id ? pixels(2, 2, 255) : null,
      readMergedPixels: () => pixels(4, 3, 120),
    });
    const psd = readPsd(result.data, { skipThumbnail: true, useImageData: true });

    expect(psd.children?.map((layer) => layer.name)).toEqual(['Bottom', 'Clipped', 'Group']);
    expect(psd.children?.[2]).toMatchObject({ opened: false, blendMode: 'pass through' });
    expect(psd.children?.[2]?.children?.map((layer) => layer.name)).toEqual(['Title']);
    expect(psd.children?.[1]).toMatchObject({ clipping: true, blendMode: 'multiply' });
    expect(psd.children?.[1]?.opacity).toBeCloseTo(0.75, 2);
    expect(psd.children?.[0]).toMatchObject({ left: 0, top: 2, layerColor: 'violet' });
    expect(psd.children?.[0]?.mask?.imageData).toMatchObject({ width: 2, height: 2 });
    expect(psd.imageData).toMatchObject({ width: 4, height: 3 });
    expect(psd.imageResources?.layerSelectionIds).toEqual([2]);
    expect(psd.imageResources?.resolutionInfo?.horizontalResolution).toBe(300);
    expect(psd.imageResources?.gridAndGuidesInformation?.guides).toEqual([
      { direction: 'vertical', location: 2 },
    ]);
    expect(result.fidelity).toBe('lossy');
    expect(warningCodes(result.warnings)).toEqual(expect.arrayContaining([
      'fractional-position-rounded',
      'display-transform-not-exported',
      'text-rasterized-on-export',
      'adjustment-layer-not-exported',
    ]));

    const imported = parsePhotoshopBuffer(result.data, { documentName: 'Round trip' });
    expect(imported.document.layers.map((layer) => layer.name)).toEqual(['Bottom', 'Clipped', 'Group', 'Title']);
    expect(imported.document.layers[1]).toMatchObject({ clipToBelow: true, blendMode: 'multiply' });
  });

  it.each(['Creative Gates', 'GIMPshop Web'])('opens a file it saved itself as it looked here, unless a layer in it is mixed as in Photoshop (%s)', (writerName) => {
    const savedAndRead = (blendModes: readonly ('multiply' | 'legacy-multiply' | 'normal')[]) => {
      const layers = blendModes.map((blendMode, index) => ({ ...createRasterLayer({ id: `layer-${index.toString()}`, name: blendMode, width: 2, height: 1 }), blendMode, opacity: index === 0 ? 1 : 0.5 }));
      const psd = readPsd(createPhotoshopDocument({ document: createDocument({ name: 'Saved', width: 2, height: 1, layers }), readLayerPixels: () => pixels(2, 1) }).data, { useImageData: true });
      const names = psd.imageResources!.versionInfo!;
      if (names.readerName === names.writerName) names.readerName = writerName;
      names.writerName = writerName;
      const read = parsePhotoshopBuffer(writePsdUint8Array(psd, { noBackground: true }));
      return { modes: read.document.layers.map(({ blendMode }) => blendMode), told: read.warnings.map(({ code }) => code) };
    };
    expect(savedAndRead(['normal', 'multiply', 'normal'])).toEqual({ modes: ['normal', 'multiply', 'normal'], told: [] });
    expect(savedAndRead(['normal', 'legacy-multiply', 'normal']).modes).toEqual(['normal', 'legacy-multiply', 'legacy-normal']);
  });

  it('mixes see-through layers as Photoshop does, and writes them back as they were', () => {
    const solid = (alpha: number): ReturnType<typeof pixels> => ({ width: 2, height: 2, data: new Uint8Array(16).map((_, index) => (index % 4 === 3 ? alpha : 40)) }) as ReturnType<typeof pixels>;
    const bytes = writePsdUint8Array({
      width: 2, height: 2,
      children: [
        { name: 'Paper', imageData: solid(255) },
        { name: 'Shadow', imageData: solid(128) },
        { name: 'Light', blendMode: 'linear dodge', imageData: solid(255) },
        { name: 'Alone', blendMode: 'normal', opened: true, children: [{ name: 'Shade', blendMode: 'multiply', imageData: solid(255) }, { name: 'Vivid', blendMode: 'vivid light', opacity: 0.5, imageData: solid(255) }] },
      ],
    } as Psd, { noBackground: true });
    const read = parsePhotoshopBuffer(bytes);
    const modes = (document: typeof read.document) => document.layers.map(({ blendMode, name }) => [name, blendMode]);

    // Everyday Normal mixes in linear light: this shadow would come out at 188 on white instead of Photoshop's 127.
    expect(modes(read.document)).toEqual([['Paper', 'normal'], ['Shadow', 'legacy-normal'], ['Light', 'legacy-addition'], ['Alone', 'normal'], ['Shade', 'legacy-normal'], ['Vivid', 'vivid-light']]);
    expect(read.warnings.map(({ code, layerName, loses }) => [layerName, code, loses])).toEqual([
      // A mode that needs something below it would make the lowest layer of a group vanish.
      ['Shade', 'blend-without-backdrop', 'editing'],
      ['Vivid', 'see-through-blend-approximated', 'look'],
    ]);

    const saved = createPhotoshopDocument({ document: read.document, readLayerPixels: ({ id }) => read.layerAssets[id] ?? null });
    expect(readPsd(saved.data, { useImageData: true }).children?.slice(0, 3).map(({ blendMode }) => blendMode)).toEqual(['normal', 'normal', 'linear dodge']);
    expect(saved.warnings.filter(({ code }) => code === 'layer-mixed-otherwise').map(({ layerName }) => layerName)).toEqual(['Vivid']);
  });

  it('draws a color fill layer, which has no pixels in the file', async () => {
    const bytes = writePsdUint8Array({
      width: 3, height: 2,
      children: [{ name: 'Paper', vectorFill: { type: 'color', color: { r: 230, g: 220, b: 200 } } }, { name: 'Dot', left: 1, top: 1, imageData: psdPixels(1, 1) }],
    } as Psd, { noBackground: true });
    const read = parsePhotoshopBuffer(bytes);
    const paper = read.document.layers[0]!;

    expect(paper).toMatchObject({ name: 'Paper', type: 'raster', size: { w: 3, h: 2 } });
    expect([...read.layerAssets[paper.id]!.data.subarray(20)]).toEqual([230, 220, 200, 255]);
    expect(read.warnings.filter(({ layerName }) => layerName === 'Paper').map(({ code, loses }) => [code, loses])).toEqual([['vector-preview-only', 'editing']]);
    expect((await readPhotoshopHandleSummary(new File([new Uint8Array(bytes)], 'paper.psd'))).layerCount).toBe(2);
  });

  it('refuses mismatched source pixels instead of silently scaling them', () => {
    const layer = createRasterLayer({ height: 2, id: 'layer', name: 'Layer', width: 2 });
    const document = createDocument({ height: 2, layers: [layer], name: 'Bad pixels', width: 2 });

    expect(() => createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(1, 1),
    })).toThrow(/expected 2 × 2/);
  });

  it('does not write an active-layer reference for an omitted adjustment layer', () => {
    const raster = createRasterLayer({ height: 2, id: 'raster', name: 'Raster', width: 2 });
    const adjustment = createAdjustmentLayer({
      effects: [createAdjustmentNode('brightness-contrast')],
      height: 2,
      id: 'active-adjustment',
      name: 'Active adjustment',
      width: 2,
    });
    const document = createDocument({
      activeLayerId: adjustment.id,
      height: 2,
      layers: [raster, adjustment],
      name: 'Adjustment selection',
      width: 2,
    });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(2, 2),
      readMergedPixels: () => pixels(2, 2),
    });
    const psd = readPsd(result.data, { skipThumbnail: true, useImageData: true });

    expect(psd.children?.map((layer) => layer.name)).toEqual(['Raster']);
    expect(psd.imageResources?.layerSelectionIds).toBeUndefined();
    expect(warningCodes(result.warnings)).toContain('adjustment-layer-not-exported');
  });

  it('saves without the masks of groups, and says so, where only they would make the file too large', () => {
    const groups = ['a', 'b'].map((id) => createGroupLayer({ hasMask: true, height: 400, id, name: id, width: 400 }));
    const layer = createRasterLayer({ height: 400, id: 'photo', name: 'Photo', parentId: 'a', width: 400 });
    const save = (maxWorkingSetBytes?: number) => createPhotoshopDocument({
      document: createDocument({ height: 400, layers: [...groups, layer], name: 'Large', width: 400 }), maxWorkingSetBytes,
      readLayerPixels: () => pixels(400, 400), readMaskPixels: () => pixels(400, 400),
    });
    expect(warningCodes(save().warnings)).not.toContain('group-mask-not-exported');
    const tight = save(21 * 1024 * 1024);
    expect(tight.warnings.filter(({ code }) => code === 'group-mask-not-exported').map(({ layerId }) => layerId)).toEqual(['a', 'b']);
    expect(parsePhotoshopBuffer(tight.data).document.layers).toHaveLength(3);
  });

  it('rejects an oversized aggregate export working set before invoking any readback', () => {
    const layer = createRasterLayer({
      hasMask: true,
      height: 2,
      id: 'preflight-layer',
      name: 'Preflight layer',
      width: 2,
    });
    const document = createDocument({
      height: 2,
      layers: [layer],
      name: 'Preflight',
      width: 2,
    });
    const readLayerPixels = vi.fn(() => pixels(2, 2));
    const readMaskPixels = vi.fn(() => pixels(2, 2));
    const readMergedPixels = vi.fn(() => pixels(2, 2));

    expect(() => createPhotoshopDocument({
      document,
      maxWorkingSetBytes: 1024 * 1024,
      readLayerPixels,
      readMaskPixels,
      readMergedPixels,
    })).toThrow(/too large to export as PSD\. It needs about .* of memory, above the .* limit\. No download was requested\./);
    expect(readLayerPixels).not.toHaveBeenCalled();
    expect(readMaskPixels).not.toHaveBeenCalled();
    expect(readMergedPixels).not.toHaveBeenCalled();
  });

  it('reports every material export approximation, repairs invalid hierarchy, and writes safe metadata', () => {
    const legacy = createRasterLayer({
      blendMode: 'legacy-overlay',
      hasMask: true,
      height: 1,
      id: 'legacy',
      locked: true,
      name: 'Legacy',
      width: 1,
    });
    legacy.effects = [createAdjustmentNode('brightness-contrast')];
    legacy.styles = [createLayerStyle('drop-shadow')];
    legacy.text = createTextContent(1, 1);
    legacy.offset = { x: Number.NaN, y: 2.4 };
    const luminance = createRasterLayer({
      blendMode: 'luminance',
      height: 1,
      id: 'luminance',
      name: 'Luminance',
      parentId: 'missing-group',
      width: 1,
    });
    const unsupported = createRasterLayer({
      blendMode: 'grain-extract',
      height: 1,
      id: 'unsupported',
      name: 'Unsupported',
      parentId: legacy.id,
      width: 1,
    });
    const groupA = createGroupLayer({ height: 2, id: 'group-a', name: 'Group A', parentId: 'group-b', width: 2 });
    const groupB = createGroupLayer({ height: 2, id: 'group-b', name: 'Group B', parentId: 'group-a', width: 2 });
    const colorSettings = createDocumentColorSettings();
    colorSettings.sourceProfile.source = 'embedded';
    // Build the document raw (bypassing createDocument's parentage sanitizer) so the
    // malformed hierarchy reaches the PSD export guard, which is under test here.
    const document = {
      ...createDocument({ colorSettings, height: 2, layers: [], name: 'Warning export', width: 2 }),
      activeLayerId: groupA.id,
      layers: [legacy, luminance, unsupported, groupA, groupB],
    };
    document.dpi = Number.NaN;
    document.selection = {
      bounds: { h: 1, w: 1, x: 0, y: 0 },
      data: new Float32Array([1, 0, 0, 0]),
      feather: 0,
      height: 2,
      id: 'selection',
      width: 2,
    };

    const result = createPhotoshopDocument({
      compress: true,
      document,
      readLayerPixels: () => pixels(1, 1),
    });
    const psd = readPsd(result.data, { skipThumbnail: true, useImageData: true });
    const codes = warningCodes(result.warnings);

    expect(psd.children).toHaveLength(5);
    expect(psd.imageResources?.versionInfo?.hasRealMergedData).toBe(false);
    expect(psd.imageResources?.resolutionInfo?.horizontalResolution).toBe(72);
    expect(psd.imageResources?.layerSelectionIds).toEqual([4]);
    expect(codes).toEqual(expect.arrayContaining([
      'adjustments-not-exported',
      'composite-preview-omitted',
      'fractional-position-rounded',
      'icc-profile-not-exported',
      'invalid-layer-coordinate-exported-zero',
      'invalid-parent-exported-at-root',
      // IMP50: styles are now written as real Photoshop effects. What remains lossy is that this
      // renderer composites them src-over where Photoshop would use Multiply/Screen.
      'layer-style-blend-mode-normalized',
      'legacy-blend-family-approximated',
      'luminance-blend-approximated',
      'mask-pixels-not-exported',
      'selection-not-exported',
      'text-rasterized-on-export',
      'unsupported-blend-mode-exported-normal',
    ]));
  });

  it('can produce a fidelity-full layered PSD when only the optional composite preview is omitted', () => {
    const layer = createRasterLayer({ height: 1, id: 'plain', name: 'Plain', width: 1 });
    const document = createDocument({ height: 1, layers: [layer], name: 'Plain', width: 1 });
    const result = createPhotoshopDocument({ document, readLayerPixels: () => pixels(1, 1) });

    expect(result.fidelity).toBe('full');
    expect(result.warnings).toEqual([
      expect.objectContaining({ code: 'composite-preview-omitted', severity: 'compatibility' }),
    ]);
    expect(photoshopWarningSummary(result.warnings)).toBe(
      'The PSD has editable layers but no rendered composite preview; some file browsers may show no thumbnail.',
    );
  });

  it('rejects absent and malformed layer, mask, and composite readbacks plus invalid output limits', () => {
    const masked = createRasterLayer({ hasMask: true, height: 2, id: 'masked', name: 'Masked', width: 2 });
    const document = createDocument({ height: 2, layers: [masked], name: 'Readback checks', width: 2 });

    expect(() => createPhotoshopDocument({
      document,
      readLayerPixels: () => null,
    })).toThrow(/Unable to read pixels/);

    expect(() => createPhotoshopDocument({
      document,
      readLayerPixels: () => ({ data: new Uint8Array(15), height: 2, width: 2 }),
    })).toThrow(/pixel buffer size does not match/);

    expect(() => createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(2, 2),
      readMaskPixels: () => ({ data: new Uint8Array(3), height: 1, width: 1 }),
    })).toThrow(/mask .* pixel buffer size does not match/);

    expect(() => createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(2, 2),
      readMergedPixels: () => pixels(1, 1),
    })).toThrow(/composite is 1 × 1, expected 2 × 2/);

    expect(() => createPhotoshopDocument({ document, maxOutputBytes: 0, readLayerPixels: () => pixels(2, 2) })).toThrow(/positive safe integer/);
    expect(() => createPhotoshopDocument({ document, maxWorkingSetBytes: 1.5, readLayerPixels: () => pixels(2, 2) })).toThrow(/positive safe integer/);
    expect(() => createPhotoshopDocument({ document, maxOutputBytes: 1, readLayerPixels: () => pixels(2, 2) })).toThrow(/above the .* output limit/);
  });

  it('wraps non-Error PSD writer failures in the interchange error contract', async () => {
    const module = await importPhotoshopWithAgPsd({ writePsdUint8Array: () => { throw 'writer stopped'; } });
    const layer = createRasterLayer({ height: 1, id: 'writer-layer', name: 'Writer layer', width: 1 });
    const document = createDocument({ height: 1, layers: [layer], name: 'Writer error', width: 1 });

    try {
      expect(() => module.createPhotoshopDocument({
        document,
        readLayerPixels: () => pixels(1, 1),
      })).toThrow('Unable to write PSD: writer stopped');
    } finally {
      restoreAgPsdModule();
    }
  });
});

describe('Fill and mask density of a PSD layer', () => {
  const read = (layer: Partial<PsdLayer>) => {
    const half = { width: 2, height: 2, data: new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]) };
    const bytes = writePsdUint8Array({ width: 2, height: 2, imageData: psdPixels(2, 2), children: [
      { name: 'Ground', imageData: psdPixels(2, 2) },
      { name: 'Top', imageData: psdPixels(2, 2), ...layer, ...(layer.mask ? { mask: { left: 0, top: 0, right: 2, bottom: 2, defaultColor: 0, imageData: half, ...layer.mask } } : {}) },
    ] }, { noBackground: true });
    const { document, warnings } = parsePhotoshopBuffer(bytes);
    return { top: document.layers[1]!, told: warnings.filter(({ layerName }) => layerName === 'Top').map(({ code, loses }) => `${code} ${loses ?? ''}`) };
  };

  it('takes Fill into the opacity where nothing tells the two apart, and says so elsewhere', () => {
    const plain = read({ fillOpacity: 0.4 });
    expect(plain.top).toMatchObject({ opacity: 0.4, blendMode: 'legacy-normal' });
    expect(plain.told).toEqual(['fill-opacity-not-imported editing']);
    expect(read({ fillOpacity: 0.4, opacity: 0.6 }).top.opacity).toBeCloseTo(0.24, 5);
    for (const layer of [{ blendMode: 'linear burn' }, { effects: { solidFill: [{ enabled: true, present: true, color: { r: 1, g: 2, b: 3 }, opacity: 1 }] } }] as Partial<PsdLayer>[]) {
      const kept = read({ ...layer, fillOpacity: 0.4 });
      expect(kept.top.opacity).toBe(1);
      expect(kept.told).toContain('fill-opacity-not-imported look');
    }
  });

  it('keeps the density of a mask, and mixes the layer as see-through', () => {
    const thin = read({ mask: { userMaskDensity: 0.6 } });
    expect(thin.top).toMatchObject({ hasMask: true, blendMode: 'legacy-normal', maskProperties: { density: 0.6 } });
    expect(thin.told).toEqual([]);
    expect(read({ mask: { userMaskFeather: 5 } }).told).toEqual(['mask-properties-not-editable look']);
  });
});

describe('Photoshop export fidelity reporting (round trip)', () => {
  it('reopens an editor-locked layer as a full lock without a partial-lock warning', () => {
    const layer = createRasterLayer({ height: 1, id: 'locked', locked: true, name: 'Locked', width: 1 });
    const document = createDocument({ height: 1, layers: [layer], name: 'Locked export', width: 1 });
    const exported = createPhotoshopDocument({ document, readLayerPixels: () => pixels(1, 1) });
    const parsed = parsePhotoshopBuffer(exported.data);
    const reopened = parsed.document.layers.find((candidate) => candidate.name === 'Locked');

    expect(reopened?.locked).toBe(true);
    expect(warningCodes(parsed.warnings)).not.toContain('partial-lock-collapsed');
  });

  it('reopens locked transparent pixels as that lock alone', () => {
    const layer = { ...createRasterLayer({ height: 1, id: 'held', name: 'Held', width: 1 }), transparencyLocked: true };
    const document = createDocument({ height: 1, layers: [layer], name: 'Held export', width: 1 });
    const parsed = parsePhotoshopBuffer(createPhotoshopDocument({ document, readLayerPixels: () => pixels(1, 1) }).data);

    expect(parsed.document.layers[0]).toMatchObject({ locked: false, transparencyLocked: true });
    expect(warningCodes(parsed.warnings)).not.toContain('partial-lock-collapsed');
  });

  it('reports a group mask and enabled group effects as lossy', () => {
    const group = createGroupLayer({ hasMask: true, height: 1, id: 'masked-group', name: 'Masked group', width: 1 });
    group.effects = [createAdjustmentNode('curves')];
    const child = createRasterLayer({ height: 1, id: 'child', name: 'Child', parentId: group.id, width: 1 });
    const document = createDocument({ height: 1, layers: [group, child], name: 'Group export', width: 1 });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(1, 1),
      readMergedPixels: () => pixels(1, 1),
    });
    const groupWarnings = result.warnings.filter((warning) => warning.layerId === group.id);

    expect(warningCodes(groupWarnings)).toEqual(expect.arrayContaining(['group-mask-not-exported', 'adjustments-not-exported']));
    expect(result.fidelity).toBe('lossy');
    // The group mask really is absent from the written file.
    const written = readPsd(result.data, { skipThumbnail: true, useImageData: true }).children?.[0];
    expect(written?.children).toHaveLength(1);
    expect(written?.mask).toBeUndefined();
  });

  it('keeps the mask of a group, and how dense it is', () => {
    const group = { ...createGroupLayer({ hasMask: true, height: 1, id: 'masked', name: 'Masked', width: 2 }), maskProperties: { density: 0.6 } };
    const child = createRasterLayer({ height: 1, id: 'child', name: 'Child', parentId: group.id, width: 2 });
    const { data, warnings } = createPhotoshopDocument({
      document: createDocument({ height: 1, layers: [group, child], name: 'Group export', width: 2 }),
      readLayerPixels: () => pixels(2, 1),
      readMaskPixels: () => ({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 51, 51, 51, 255]) }),
    });
    const parsed = parsePhotoshopBuffer(data);
    const again = parsed.document.layers[0]!;
    expect(again).toMatchObject({ type: 'group', hasMask: true, maskEnabled: true, maskProperties: { density: 0.6 } });
    expect(Array.from(parsed.maskAssets[again.id]!.data, (share) => Math.round(share * 255))).toEqual([255, 51]);
    expect(warningCodes(warnings.filter(({ layerId }) => layerId === group.id))).toEqual([]);
  });

  it('reports annotations and layout frames as not exported', () => {
    const layer = createRasterLayer({ height: 4, id: 'base', name: 'Base', width: 4 });
    const document = createDocument({
      annotations: [{ createdAt: 1, id: 'note', text: 'Pin', x: 1, y: 1 }],
      height: 4,
      layers: [layer],
      layoutFrames: [{ columns: 1, gutter: 0, height: 2, id: 'frame', margin: { bottom: 0, left: 0, right: 0, top: 0 }, name: 'Frame', safeArea: { bottom: 0, left: 0, right: 0, top: 0 }, visible: true, width: 2, x: 0, y: 0 }],
      name: 'Overlay export',
      width: 4,
    });
    const result = createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(4, 4),
      readMergedPixels: () => pixels(4, 4),
    });

    expect(warningCodes(result.warnings)).toEqual(expect.arrayContaining(['annotations-not-exported', 'layout-frames-not-exported']));
    expect(result.fidelity).toBe('lossy');
  });
});

describe('Photoshop adapter discovery and capability contract', () => {
  it('derives safe download names without carrying paths', () => {
    expect(photoshopDownloadName({ name: '../private/bad:name' })).toBe('bad_name.psd');
    expect(photoshopDownloadName({ name: '' })).toBe('Untitled.psd');
    expect(photoshopDownloadName({ name: '\u0000' })).toBe('Untitled.psd');
  });

  it('publishes the same immutable, honest capability report from the function and constant', () => {
    expect(photoshopCapabilityReport()).toBe(PHOTOSHOP_CAPABILITY_REPORT);
    expect(PHOTOSHOP_CAPABILITY_REPORT).toMatchObject({ format: 'PSD', library: 'ag-psd', psb: true });
    expect(PHOTOSHOP_CAPABILITY_REPORT.entries.find((entry) => entry.area === 'Text')).toMatchObject({ import: 'partial', export: 'partial' });
    expect(PHOTOSHOP_CAPABILITY_REPORT.entries.find((entry) => entry.area === 'PSB (Large Document Format)')).toMatchObject({ import: 'partial', export: 'none' });
    expect(PHOTOSHOP_CAPABILITY_REPORT.entries.find((entry) => entry.area === 'CMYK and unsupported color modes')).toMatchObject({ import: 'partial', export: 'none' });
    expect(photoshopWarningSummary([])).toBeNull();
  });

  it('leads a warning summary with the most consequential warning, not with a count', () => {
    // E4-6 — the toast said what the warnings were counted as and never what
    // any of them said, so a user who lost text fidelity on export learned only
    // that there were "2 fidelity warnings".
    expect(photoshopWarningSummary([
      { code: 'a', message: 'A compatibility note.', severity: 'compatibility' },
      { code: 'b', message: 'Text was rasterized.', severity: 'lossy' },
    ])).toBe('Text was rasterized. · +1 more');

    // The layer name is the discarded half of the record and is the thing being
    // acted on, so it leads the sentence when the warning carries one.
    expect(photoshopWarningSummary([
      { code: 'a', layerName: 'Headline', message: 'Vertical text is editable as horizontal text.', severity: 'lossy' },
    ])).toBe('“Headline”: Vertical text is editable as horizontal text.');

    // With no fidelity loss the first warning still speaks for itself.
    expect(photoshopWarningSummary([
      { code: 'a', message: 'A.', severity: 'compatibility' },
      { code: 'b', message: 'B.', severity: 'compatibility' },
    ])).toBe('A. · +1 more');
  });

  it('caps a very long warning summary with a Unicode ellipsis and keeps the count', () => {
    const long = 'Photoshop character runs differ in attributes this editor cannot represent, '
      + 'such as underline, baseline shift, or per-run leading; those differences were dropped '
      + 'and the imported bitmap remains the visual reference.';
    const summary = photoshopWarningSummary([
      { code: 'a', message: long, severity: 'lossy' },
      { code: 'b', message: 'B.', severity: 'compatibility' },
    ]);

    expect(summary?.length).toBeLessThanOrEqual(160);
    expect(summary?.endsWith('… · +1 more')).toBe(true);
    expect(summary?.includes('...')).toBe(false);
    expect(long.startsWith(summary?.slice(0, 40) ?? '')).toBe(true);
  });
});

describe('Photoshop vector layer export', () => {
  const VECTOR = {
    shapes: [{
      id: 'shape-1',
      path: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }] }] },
      fill: { color: '#3b82f6', alpha: 1, enabled: true },
      stroke: { color: '#ffffff', alpha: 1, width: 2, enabled: false },
    }],
  };

  function exportWithVectorLayer(vector: unknown) {
    const layer = { ...createRasterLayer({ id: 'shape', name: 'Shape', width: 4, height: 3 }), vector };
    const document = createDocument({ height: 3, layers: [layer as never], name: 'Vector export', width: 4 });

    return createPhotoshopDocument({
      document,
      readLayerPixels: () => pixels(4, 3, 10),
      readMaskPixels: () => null,
      readMergedPixels: () => pixels(4, 3, 20),
    });
  }

  it('warns that editable vector shapes are exported only through their raster source', () => {
    const result = exportWithVectorLayer(VECTOR);
    const warning = result.warnings.find((entry) => entry.code === 'vector-rasterized-on-export');

    expect(warning).toMatchObject({ severity: 'lossy', layerId: 'shape', layerName: 'Shape' });
    expect(result.fidelity).toBe('lossy');
    expect(readPsd(result.data, { skipThumbnail: true, useImageData: true }).children?.[0]?.name).toBe('Shape');
  });

  it('does not warn for a plain raster layer', () => {
    expect(warningCodes(exportWithVectorLayer(undefined).warnings)).not.toContain('vector-rasterized-on-export');
  });
});

describe('embedded Smart Object source retention', () => {
  it('does not admit a truncated oversized payload from a strict metadata read', () => {
    const id = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
    const bytes = writePsdUint8Array({ width: 1, height: 1, linkedFiles: [{ id, name: 'source.psb', data: new Uint8Array([9, 8, 7]) }] }, { noBackground: true });
    const exact = new Uint8Array(bytes);
    const position = exact.findIndex((value, i) => value === 9 && exact[i + 1] === 8 && exact[i + 2] === 7);
    expect(position).toBeGreaterThan(9);
    // The writer places the 64-bit data length immediately before the descriptor flag.
    new DataView(exact.buffer).setUint32(position - 5, 33 * 1024 * 1024, false);
    const metadata = readPsd(exact, { strict: true, skipLayerImageData: true, skipCompositeImageData: true, skipThumbnail: true });
    expect(metadata.linkedFiles?.some(file => file.data?.byteLength === 33 * 1024 * 1024) ?? false).toBe(false);
  });

  it('preserves the admitted preview when the source would exceed the decoded-memory limit', () => {
    const id = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
    const placedLayer = { id, type: 'raster' as const, width: 1, height: 1, transform: [0, 0, 1, 0, 1, 1, 0, 1] };
    const encoded = writePsdUint8Array({ width: 1, height: 1, imageData: psdPixels(1, 1, 30), linkedFiles: [{ id, name: 'source.psb', data: new Uint8Array(61) }], children: [{ name: 'Preview', top: 0, left: 0, bottom: 1, right: 1, imageData: psdPixels(1, 1, 40), placedLayer }] }, { noBackground: true });
    const expected = parsePhotoshopBuffer(new Uint8Array(encoded));
    const parsed = parsePhotoshopBuffer(new Uint8Array(encoded), { maxDecodedBytes: 64 });
    expect(Object.keys(parsed.document.originalEmbeddedSources)).toHaveLength(0);
    expect(warningCodes(parsed.warnings)).toContain('smart-object-source-not-retained');
    expect(Object.values(parsed.layerAssets)[0]?.data).toEqual(psdPixels(1, 1, 40).data);
    expect(parsed.compositeAsset?.data).toEqual(expected.compositeAsset?.data);
    const backing = new Uint8Array(encoded.length + 2); backing.set(encoded, 1);
    const subarray = parsePhotoshopBuffer(backing.subarray(1, -1), { maxDecodedBytes: 64 });
    expect(Object.keys(subarray.document.originalEmbeddedSources)).toHaveLength(0);
    expect(subarray.compositeAsset?.data).toEqual(expected.compositeAsset?.data);
    expect(subarray.warnings.find(warning => warning.code === 'smart-object-source-not-retained')?.message).toMatch(/copy.*remaining memory/i);
  });

  it('keeps rendered preview pixels when a source record length crosses its envelope', () => {
    const id = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
    const placedLayer = { id, type: 'raster' as const, width: 1, height: 1, transform: [0, 0, 1, 0, 1, 1, 0, 1] };
    const bytes = new Uint8Array(writePsdUint8Array({ width: 1, height: 1, imageData: psdPixels(1, 1, 30), linkedFiles: [{ id, name: 'source.psb', data: new Uint8Array([9, 8, 7]) }], children: [{ name: 'Preview', top: 0, left: 0, bottom: 1, right: 1, imageData: psdPixels(1, 1, 40), placedLayer }] }, { noBackground: true }));
    const original = parsePhotoshopBuffer(bytes);
    const offset = bytes.findIndex((value, i) => value === 9 && bytes[i + 1] === 8 && bytes[i + 2] === 7);
    expect(offset).toBeGreaterThan(9);
    new DataView(bytes.buffer).setUint32(offset - 5, 10, false);
    const parsed = parsePhotoshopBuffer(bytes);
    expect(Object.keys(parsed.document.originalEmbeddedSources)).toHaveLength(0);
    expect(warningCodes(parsed.warnings)).toContain('smart-object-source-not-retained');
    expect(Object.values(parsed.layerAssets)[0]?.data).toEqual(Object.values(original.layerAssets)[0]?.data);
  });

  it('binds shared embedded bytes to both rendered previews by PSD ID', async () => {
    const id = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
    const placedLayer = { id, type: 'raster' as const, width: 1, height: 1, transform: [0, 0, 1, 0, 1, 1, 0, 1] };
    const psd: Psd = { width: 1, height: 1, imageData: psdPixels(1, 1, 30), linkedFiles: [{ id, name: '../source.psb', data: new Uint8Array([9, 8, 7]) }], children: [
      { name: 'First', top: 0, left: 0, bottom: 1, right: 1, imageData: psdPixels(1, 1, 40), placedLayer },
      { name: 'Second', top: 0, left: 0, bottom: 1, right: 1, imageData: psdPixels(1, 1, 50), placedLayer },
    ] };
    const parsed = parsePhotoshopBuffer(writePsdUint8Array(psd, { noBackground: true }));
    const ids = parsed.document.layers.map(layer => layer.smartObject?.originalSourceId);
    expect(ids[0]).toBeTruthy();
    expect(ids[1]).toBe(ids[0]);
    expect(Object.keys(parsed.document.originalEmbeddedSources)).toHaveLength(1);
    expect([...new Uint8Array(await parsed.document.originalEmbeddedSources[ids[0]!]!.arrayBuffer())]).toEqual([9, 8, 7]);
    expect(Object.values(parsed.layerAssets)).toHaveLength(2);
  });
});

/** Flat, uncompressed PSD/PSB with planar channels; mirrors the compat corpus writer. */
function flatPsd(width: number, height: number, mode: number, planes: number[][], psb: boolean): Uint8Array {
  const plane = width * height;
  const headerBytes = 26 + 4 + 4 + (psb ? 8 : 4) + 2;
  const out = new Uint8Array(headerBytes + plane * planes.length);
  const view = new DataView(out.buffer);
  out.set([0x38, 0x42, 0x50, 0x53], 0);
  view.setUint16(4, psb ? 2 : 1, false);
  view.setUint16(12, planes.length, false);
  view.setUint32(14, height, false);
  view.setUint32(18, width, false);
  view.setUint16(22, 8, false);
  view.setUint16(24, mode, false);
  planes.forEach((values, channel) => out.set(values, headerBytes + channel * plane));
  return out;
}

describe('the finished picture at the end of a PSD', () => {
  const width = 5, height = 4, box = { left: 1, top: 0, width: 1, height: 1 };
  const planes = (count: number) => Array.from({ length: count }, (_, channel) => Array.from({ length: width * height }, (_value, at) => 40 + channel * 50 + at));
  const file = (mode: number, channels: number, isLayered: boolean, isPacked: boolean): Uint8Array => {
    const picture = planes(channels), colors = mode === 1 || mode === 2 ? 1 : mode === 4 ? 4 : 3;
    const raw = Buffer.from(writeLayeredPsd({
      width, height, depth: 8, mode, picture, colorModeData: mode === 2 ? new Uint8Array(768).fill(9) : undefined,
      layers: isLayered ? [{ name: 'Box', ...box, planes: Array.from({ length: colors + 1 }, () => [200]) }] : [],
    }));
    if (!isPacked) return new Uint8Array(raw);
    const rows = picture.flatMap((plane) => Array.from({ length: height }, (_, y) => Buffer.from([width - 1, ...plane.slice(y * width, (y + 1) * width)])));
    return new Uint8Array(Buffer.concat([raw.subarray(0, raw.length - width * height * channels - 2), Buffer.from([0, 1]), ...rows.map(() => Buffer.from([0, width + 1])), ...rows]));
  };
  const kinds = [['RGB', 3, 3], ['gray', 1, 1], ['Indexed', 2, 1]] as const;

  it.each(kinds.flatMap(([name, mode, channels]) => [false, true].map((isPacked) => [name, isPacked ? 'packed' : 'raw', mode, channels, isPacked] as const)))(
    'refuses %s without layers, %s, wherever it was cut off', (_name, _how, mode, channels, isPacked) => {
      const whole = file(mode, channels, false, isPacked);
      expect(() => parsePhotoshopBuffer(whole)).not.toThrow();
      for (let end = 1; end < whole.length; end += 1) expect(() => parsePhotoshopBuffer(whole.slice(0, end))).toThrow();
    });

  it('refuses a cut-off photo that has only an empty layer beside its picture', () => {
    const whole = writePsdUint8Array({ width: 4, height: 4, imageData: psdPixels(4, 4) }, { noBackground: true });
    expect(parsePhotoshopBuffer(whole).document.layers).toHaveLength(1);
    expect(() => parsePhotoshopBuffer(whole.slice(0, -9))).toThrow('This file ends too early.');
  });

  it('opens a file that was cut off after its layers with them, and says so', () => {
    const whole = file(3, 3, true, false);
    const { canCompareLayers, compositeAsset, document, warnings } = parsePhotoshopBuffer(whole.slice(0, -7));
    expect(document.layers.map(({ name }) => name)).toEqual(['Box']);
    expect({ canCompareLayers, compositeAsset }).toEqual({ canCompareLayers: false, compositeAsset: null });
    expect(warningCodes(warnings)).toEqual(['finished-picture-cut-off']);
    expect(parsePhotoshopBuffer(whole)).toMatchObject({ canCompareLayers: true, warnings: [] });
  });

  it.each([['RGB', 3, 4], ['RGB', 3, 5], ['gray', 1, 2], ['CMYK', 4, 5]] as const)('takes a saved selection in %s for no transparency (mode %i, %i channels)', (_name, mode, channels) => {
    for (const isPacked of [false, true]) {
      const pixels = Array.from(parsePhotoshopBuffer(file(mode, channels, true, isPacked)).compositeAsset!.data);
      expect(new Set(pixels.filter((_, index) => index % 4 === 3))).toEqual(new Set([255]));
      if (mode !== 4) expect(pixels.slice(4, 7)).toEqual(mode === 1 ? [41, 41, 41] : [41, 91, 141]);
    }
  });
});

describe('PSD files that are not RGB', () => {
  /** One value per channel as the file stores it: a ground of 3 by 1 and a box on its middle pixel. */
  const inMode = (mode: number, under: number[], over: number[], colorModeData?: Uint8Array): Uint8Array => {
    const isLayered = mode !== 2;
    return writeLayeredPsd({
      width: 3, height: 1, depth: 8, mode, colorModeData, picture: under.map((value, channel) => [value, over[channel]!, value]),
      layers: isLayered ? [
        { name: 'Ground', left: 0, top: 0, width: 3, height: 1, planes: [...under, 255].map((value) => [value, value, value]) },
        { name: 'Box', left: 1, top: 0, width: 1, height: 1, planes: [...over, 128].map((value) => [value]) },
      ] : [],
    });
  };
  const table = Uint8Array.from({ length: 768 }, (_, at) => (at % 256 === 1 ? [200, 90, 40][Math.floor(at / 256)]! : 194));

  it.each([
    ['CMYK', 4, [200, 200, 200, 255], [250, 90, 40, 255], [200, 200, 200], [250, 90, 40]],
    ['Duotone', 8, [200], [60], [200, 200, 200], [60, 60, 60]],
    ['Lab', 9, [200, 128, 128], [130, 170, 170], [194, 194, 194], [195, 88, 51]],
  ] as const)('opens %s with its layers', (_name, mode, under, over, ground, box) => {
    const bytes = inMode(mode, [...under], [...over]);
    const before = bytes.slice();
    const { document, layerAssets, warnings } = parsePhotoshopBuffer(bytes);
    expect(document.layers.map(({ name, offset }) => [name, offset.x])).toEqual([['Ground', 0], ['Box', 1]]);
    expect(Array.from(layerAssets[document.layers[0]!.id]!.data.subarray(0, 4))).toEqual([...ground, 255]);
    expect(Array.from(layerAssets[document.layers[1]!.id]!.data)).toEqual([...box, 128]);
    expect(warnings.map(({ code, loses }) => `${code} ${loses ?? ''}`)).toEqual(['color-mode-converted look']);
    // The header is changed for a moment while it is read.
    expect(bytes).toEqual(before);
  });

  it('opens Indexed with the colors of its table', () => {
    const { document, layerAssets } = parsePhotoshopBuffer(inMode(2, [0], [1], table));
    expect(Array.from(layerAssets[document.layers[0]!.id]!.data)).toEqual([194, 194, 194, 255, 200, 90, 40, 255, 194, 194, 194, 255]);
  });

  it('opens a CMYK file as one picture when its layers cannot be read', async () => {
    const bytes = inMode(4, [200, 200, 200, 255], [250, 90, 40, 255]);
    bytes[Buffer.from(bytes).indexOf('8BIMnorm')] = 0;
    const { document, warnings } = parsePhotoshopBuffer(bytes);
    expect(document.layers).toHaveLength(1);
    expect(warnings.find(({ code }) => code === 'cmyk-composite-only')?.loses).toBe('part');
    const file = { arrayBuffer: () => Promise.resolve(bytes.buffer), name: 'print.psd', size: bytes.length } as unknown as File;
    expect(await readPhotoshopHandleSummary(file)).toMatchObject({ layerCount: 1, width: 3 });
  });

  it('can open a CMYK file as the picture it was saved as, where its layers came without their adjustment', () => {
    const parsed = parsePhotoshopBuffer(writeLayeredPsd({
      width: 1, height: 1, depth: 8, mode: 4, picture: [[250], [240], [230], [255]],
      layers: [
        { name: 'Ground', left: 0, top: 0, width: 1, height: 1, planes: [[5], [15], [25], [255], [255]] },
        { name: 'Invert', left: 0, top: 0, width: 0, height: 0, planes: [[], [], [], [], []], blocks: Buffer.from('8BIMnvrt\0\0\0\0', 'latin1') },
      ],
    }));
    expect(parsed).toMatchObject({ canCompareLayers: true, document: { layers: [{ name: 'Ground' }] } });
    const { canCompareLayers, document, layerAssets, warnings } = photoshopAsOnePicture(parsed);
    expect(document.layers.map(({ id }) => Array.from(layerAssets[id]!.data))).toEqual([[250, 240, 230, 255]]);
    expect(warnings.map(({ code, loses }) => `${code} ${loses ?? ''}`)).toEqual(['layers-look-different part', 'color-mode-converted look']);
    expect(canCompareLayers).toBe(false);
  });

  it('reads the inks of a color fill in percent', () => {
    expect(plainFillColor({ vectorFill: { type: 'color', color: { c: 0, m: 100, y: 0, k: 100 } } })).toEqual({ c: 0, m: 255, y: 0, k: 255 });
  });

  it('leaves the see-through color of an Indexed file see-through', () => {
    const plain = Buffer.from(inMode(2, [0], [1], table)), at = 26 + 4 + 768;
    const block = Buffer.from([...Buffer.from('8BIM'), 0x04, 0x17, 0, 0, 0, 0, 0, 2, 0, 1]), size = Buffer.alloc(4);
    size.writeUInt32BE(block.length);
    const { document, layerAssets } = parsePhotoshopBuffer(new Uint8Array(Buffer.concat([plain.subarray(0, at), size, block, plain.subarray(at + 4)])));
    expect(Array.from(layerAssets[document.layers[0]!.id]!.data.filter((_, index) => index % 4 === 3))).toEqual([255, 0, 255]);
  });

  it('refuses Multichannel in plain words', () => {
    expect(() => parsePhotoshopBuffer(inMode(7, [1, 2, 3], [4, 5, 6]))).toThrow('Save it as RGB in the program it came from.');
  });
});

describe('CMYK and PSB import (compat corpus classes)', () => {
  it('imports a raw 8-bit CMYK composite with the naive conversion', () => {
    // Stored inverted: 255 = no ink. Pixels: paper white, solid K, cyan 100%, half K.
    const stored = [
      [255, 255, 0, 255],
      [255, 255, 255, 255],
      [255, 255, 255, 255],
      [255, 0, 255, 128],
    ];
    const parsed = parsePhotoshopBuffer(flatPsd(4, 1, 4, stored, false));
    expect(parsed.header).toMatchObject({ colorMode: 4, width: 4, height: 1 });
    const layer = parsed.document.layers.find((candidate) => candidate.type === 'raster');
    const data = parsed.layerAssets[layer!.id]!.data;
    // R = (255-C)(255-K)/255 = s_c * s_k / 255 on the stored (inverted) planes.
    expect(Array.from(data)).toEqual([255, 255, 255, 255, 0, 0, 0, 255, 0, 255, 255, 255, 128, 128, 128, 255]);
    expect(warningCodes(parsed.warnings)).toContain('color-mode-converted');
  });

  it('reads a fifth CMYK plane as straight alpha', () => {
    const parsed = parsePhotoshopBuffer(flatPsd(2, 1, 4, [[255, 255], [255, 255], [255, 255], [255, 128], [0, 200]], false));
    const layer = parsed.document.layers.find((candidate) => candidate.type === 'raster');
    expect(Array.from(parsed.layerAssets[layer!.id]!.data)).toEqual([255, 255, 255, 0, 128, 128, 128, 200]);
  });

  it('imports a PackBits-compressed CMYK PSB composite', () => {
    // 3x2 image. Row 0 of each plane is a repeat run (control -2 = 3 copies), row 1 a literal run.
    const width = 3;
    const height = 2;
    const channelRows = [
      [[255], [10, 20, 30]],
      [[255], [255, 255, 255]],
      [[255], [255, 255, 255]],
      [[255], [255, 0, 51]],
    ];
    const rows: number[][] = [];
    channelRows.forEach(([repeat, literal]) => {
      rows.push([254, repeat![0]!]);
      rows.push([2, ...literal!]);
    });
    const header = 26 + 4 + 4 + 8 + 2;
    const table = rows.length * 4;
    const total = header + table + rows.reduce((sum, row) => sum + row.length, 0);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    out.set([0x38, 0x42, 0x50, 0x53], 0);
    view.setUint16(4, 2, false);
    view.setUint16(12, 4, false);
    view.setUint32(14, height, false);
    view.setUint32(18, width, false);
    view.setUint16(22, 8, false);
    view.setUint16(24, 4, false);
    view.setUint16(header - 2, 1, false);
    rows.forEach((row, index) => view.setUint32(header + index * 4, row.length, false));
    let at = header + table;
    rows.forEach((row) => { out.set(row, at); at += row.length; });

    const parsed = parsePhotoshopBuffer(out);
    expect(parsed.document).toMatchObject({ width, height });
    const layer = parsed.document.layers.find((candidate) => candidate.type === 'raster');
    const data = Array.from(parsed.layerAssets[layer!.id]!.data);
    expect(data.slice(0, 12)).toEqual([255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255]);
    // Row 1: K stored 255, 0, 51 -> R = C*K/255 = 10, 0, 6 ; G,B = 255*K/255.
    expect(data.slice(12)).toEqual([10, 255, 255, 255, 0, 0, 0, 255, 6, 51, 51, 255]);
    expect(warningCodes(parsed.warnings)).toContain('composite-fallback');
  });

  it('imports a version 2 (PSB) file under the PSD guards', () => {
    const parsed = parsePhotoshopBuffer(flatPsd(2, 1, 3, [[10, 20], [30, 40], [50, 60]], true), { sourceName: 'big.psb' });
    expect(parsed.header.version).toBe(2);
    expect(parsed.document.name).toBe('big');
    const layer = parsed.document.layers.find((candidate) => candidate.type === 'raster');
    expect(Array.from(parsed.layerAssets[layer!.id]!.data)).toEqual([10, 30, 50, 255, 20, 40, 60, 255]);
    expect(() => parsePhotoshopBuffer(flatPsd(2, 1, 3, [[1, 2], [3, 4], [5, 6]], true), { maxFileBytes: 20 })).toThrow(PhotoshopLimitError);
  });

  it('readPhotoshopHandleSummary rejects oversized files before arrayBuffer() and skips decoding layer pixels', async () => {
    const arrayBuffer = vi.fn(() => { throw new Error('arrayBuffer should not run'); });
    const oversized = { arrayBuffer, name: 'giant.psb', size: 600 * 1024 * 1024, type: '' } as unknown as File;
    await expect(readPhotoshopHandleSummary(oversized)).rejects.toThrow(PhotoshopLimitError);
    expect(arrayBuffer).not.toHaveBeenCalled();

    // Every 4×4 picture is 64 RGBA bytes: the three layers pass 128 together, but none does alone.
    const bytes = writePsdUint8Array({
      width: 4,
      height: 4,
      imageData: psdPixels(4, 4, 77),
      children: [
        { name: 'Layer 1', top: 0, left: 0, bottom: 4, right: 4, imageData: psdPixels(4, 4, 11) },
        {
          name: 'Group',
          opened: true,
          children: [
            { name: 'Layer 2', top: 0, left: 0, bottom: 4, right: 4, imageData: psdPixels(4, 4, 22) },
            { name: 'Layer 3', top: 0, left: 0, bottom: 4, right: 4, imageData: psdPixels(4, 4, 33) },
          ],
        },
      ],
    });
    const file = new File([bytes as Uint8Array<ArrayBuffer>], 'multi.psd', { type: PHOTOSHOP_MIME_TYPE });

    const full = parsePhotoshopBuffer(bytes);
    expect((await parsePhotoshopFile(file, { maxDecodedBytes: 128 })).layerAssets).toEqual(full.layerAssets);
    await expect(parsePhotoshopFile(file, { maxDecodedBytes: 63 })).rejects.toThrow(PhotoshopLimitError);

    const summary = await readPhotoshopHandleSummary(file, { maxDecodedBytes: 128 });
    expect(summary.width).toBe(full.header.width);
    expect(summary.height).toBe(full.header.height);
    expect(summary.layerCount).toBe(full.document.layers.length);
    expect(summary.composite).toEqual(full.compositeAsset);
  });

  it('unpacks many layers one at a time, and refuses one too large alone and a file that unpacks to far too much', () => {
    const file = (count: number, last: number) => writePsdUint8Array({
      width: 4, height: 4, imageData: psdPixels(4, 4, 77),
      children: Array.from({ length: count }, (_, index) => ({ name: `Layer ${index.toString()}`, imageData: index === count - 1 ? psdPixels(last, 4, index) : psdPixels(4, 4, index) })),
    }, { noBackground: true });
    const parsed = parsePhotoshopBuffer(file(6, 4), { maxDecodedBytes: 100 });
    const assets = parsed.document.layers.map((layer) => parsed.layerAssets[layer.id]!);
    expect(assets.map(({ data }) => Array.from(data))).toEqual([0, 1, 2, 3, 4, 5].map((seed) => Array.from(psdPixels(4, 4, seed).data)));
    // Each reading unpacks anew: nothing holds the pixels of a layer that was let go.
    expect(assets[0]!.data).not.toBe(assets[0]!.data);

    expect(() => parsePhotoshopBuffer(file(2, 7), { maxDecodedBytes: 100 })).toThrow(PhotoshopLimitError);
    expect(() => parsePhotoshopBuffer(file(7, 4), { maxDecodedBytes: 100 })).toThrow(/all of them together/);
  });

  it('rejects RLE CMYK composites whose decoded memory exceeds maxDecodedBytes before allocating buffers', async () => {
    // Minimal 16,384x16,384 5-channel CMYK+A RLE header (~40 bytes total) claiming 2.41 GiB decoded.
    const headerSize = 26 + 4 + 4 + 4 + 2;
    const bomb = new Uint8Array(headerSize);
    const view = new DataView(bomb.buffer);
    bomb.set([0x38, 0x42, 0x50, 0x53], 0);
    view.setUint16(4, 1, false);
    view.setUint16(12, 5, false);
    view.setUint32(14, 16_384, false);
    view.setUint32(18, 16_384, false);
    view.setUint16(22, 8, false);
    view.setUint16(24, 4, false);
    view.setUint16(headerSize - 2, 1, false);

    expect(() => parsePhotoshopBuffer(bomb)).toThrow(PhotoshopLimitError);
    const bombFile = new File([bomb as Uint8Array<ArrayBuffer>], 'cmyk-bomb.psd', { type: PHOTOSHOP_MIME_TYPE });
    await expect(readPhotoshopHandleSummary(bombFile)).rejects.toThrow(PhotoshopLimitError);

    // Custom low maxDecodedBytes also rejects small CMYK composites cleanly.
    const small = flatPsd(4, 4, 4, [
      new Array(16).fill(255),
      new Array(16).fill(255),
      new Array(16).fill(255),
      new Array(16).fill(255),
    ], false);
    // Planes decode straight into the RGBA output: 4 * 16 output bytes + one 4-byte row buffer = 68 bytes.
    expect(() => parsePhotoshopBuffer(small, { maxDecodedBytes: 67 })).toThrow(PhotoshopLimitError);
    expect(parsePhotoshopBuffer(small, { maxDecodedBytes: 68 }).document).toMatchObject({ width: 4, height: 4 });
  });

  it('rejects a truncated CMYK PackBits repeat run instead of reading into the next row', () => {
    const width = 2;
    const height = 2;
    // Row 0 of channel 0 has length 1 containing only control byte 0xFE (-2 repeat) with no value byte.
    const rows = [
      [0xfe],
      [0xfe, 255],
      [0xfe, 255],
      [0xfe, 255],
      [0xfe, 255],
      [0xfe, 255],
      [0xfe, 255],
      [0xfe, 255],
    ];
    const header = 26 + 4 + 4 + 4 + 2;
    const table = rows.length * 2;
    const out = new Uint8Array(header + table + rows.reduce((sum, row) => sum + row.length, 0));
    const view = new DataView(out.buffer);
    out.set([0x38, 0x42, 0x50, 0x53], 0);
    view.setUint16(4, 1, false);
    view.setUint16(12, 4, false);
    view.setUint32(14, height, false);
    view.setUint32(18, width, false);
    view.setUint16(22, 8, false);
    view.setUint16(24, 4, false);
    view.setUint16(header - 2, 1, false);
    rows.forEach((row, index) => view.setUint16(header + index * 2, row.length, false));
    let at = header + table;
    rows.forEach((row) => { out.set(row, at); at += row.length; });

    expect(() => parsePhotoshopBuffer(out)).toThrow('PSD CMYK composite is truncated.');
  });

  it('refuses PSD group nesting deeper than 64 while allowing valid nested groups', async () => {
    const buildNested = (depth: number): Uint8Array => {
      let current: PsdLayer[] = [{ name: 'Leaf', top: 0, left: 0, bottom: 2, right: 2, imageData: psdPixels(2, 2, 5) }];
      for (let level = depth; level >= 1; level -= 1) {
        current = [{ name: `Group ${level.toString()}`, opened: true, children: current }];
      }
      return writePsdUint8Array({ width: 2, height: 2, imageData: psdPixels(2, 2, 1), children: current }, { noBackground: true });
    };

    const okBytes = buildNested(8);
    expect(parsePhotoshopBuffer(okBytes).document.layers.length).toBe(9);

    const boundaryOkBytes = buildNested(64);
    expect(parsePhotoshopBuffer(boundaryOkBytes).document.layers.length).toBe(65);

    const boundaryFailBytes = buildNested(65);
    expect(() => parsePhotoshopBuffer(boundaryFailBytes)).toThrow(/maximum depth of 64/);

    const deepBytes = buildNested(70);
    expect(() => parsePhotoshopBuffer(deepBytes)).toThrow(/maximum depth of 64/);
    const deepFile = new File([deepBytes as Uint8Array<ArrayBuffer>], 'deep.psd', { type: PHOTOSHOP_MIME_TYPE });
    await expect(readPhotoshopHandleSummary(deepFile)).rejects.toThrow(/maximum depth of 64/);
  });
});

describe('PSD/PSB embedded ICC profiles and 32-bit sRGB encoding', () => {
  // Standard D50 Bradford-adapted matrix colorants.
  const DISPLAY_P3_D50: readonly (readonly number[])[] = [
    [0.5151215, 0.2411957, -0.0010529],
    [0.2919769, 0.6922455, 0.0418854],
    [0.1571045, 0.0665741, 0.7840729],
  ];
  const ADOBE_RGB_D50: readonly (readonly number[])[] = [
    [0.6097412, 0.3111115, 0.0194702],
    [0.2052765, 0.6256714, 0.0608673],
    [0.1491852, 0.0632172, 0.7445679],
  ];
  const PROPHOTO_RGB_D50: readonly (readonly number[])[] = [
    [0.7976749, 0.2880402, 0.0000000],
    [0.1351917, 0.7118741, 0.0000000],
    [0.0313534, 0.0000857, 0.8252100],
  ];

  function buildImageResourceBlock(resourceId: number, payload: Uint8Array, name = ''): Uint8Array {
    const nameLen = name.length;
    const nameFieldBytes = nameLen + 1 + ((nameLen + 1) % 2);
    const paddedPayload = payload.byteLength + (payload.byteLength % 2);
    const block = new Uint8Array(4 + 2 + nameFieldBytes + 4 + paddedPayload);
    const view = new DataView(block.buffer);
    block.set([0x38, 0x42, 0x49, 0x4d], 0); // '8BIM'
    view.setUint16(4, resourceId, false);
    block[6] = nameLen;
    for (let index = 0; index < nameLen; index += 1) {
      block[7 + index] = name.charCodeAt(index);
    }
    const sizeAt = 6 + nameFieldBytes;
    view.setUint32(sizeAt, payload.byteLength, false);
    block.set(payload, sizeAt + 4);
    return block;
  }

  function injectPsdResources(
    psdBytes: Uint8Array,
    blocks: readonly Uint8Array[],
    colorModeData?: Uint8Array,
  ): Uint8Array {
    const view = new DataView(psdBytes.buffer, psdBytes.byteOffset, psdBytes.byteLength);
    const oldColorModeLen = view.getUint32(26, false);
    const oldResourcesLenAt = 30 + oldColorModeLen;
    const oldResourcesLen = view.getUint32(oldResourcesLenAt, false);
    const oldResourcesStart = oldResourcesLenAt + 4;
    const oldResourcesEnd = oldResourcesStart + oldResourcesLen;

    const nextColorMode = colorModeData ?? psdBytes.subarray(30, 30 + oldColorModeLen);
    const extraBytes = blocks.reduce((sum, block) => sum + block.byteLength, 0);
    const nextResourcesLen = oldResourcesLen + extraBytes;
    const rest = psdBytes.subarray(oldResourcesEnd);

    const out = new Uint8Array(30 + nextColorMode.byteLength + 4 + nextResourcesLen + rest.byteLength);
    const outView = new DataView(out.buffer);
    out.set(psdBytes.subarray(0, 26), 0);
    outView.setUint32(26, nextColorMode.byteLength, false);
    out.set(nextColorMode, 30);
    const nextResourcesLenAt = 30 + nextColorMode.byteLength;
    outView.setUint32(nextResourcesLenAt, nextResourcesLen, false);
    let cursor = nextResourcesLenAt + 4;
    out.set(psdBytes.subarray(oldResourcesStart, oldResourcesEnd), cursor);
    cursor += oldResourcesLen;
    for (const block of blocks) {
      out.set(block, cursor);
      cursor += block.byteLength;
    }
    out.set(rest, cursor);
    return out;
  }

  function srgbToLabDeltaE(a: readonly [number, number, number], b: readonly [number, number, number]): number {
    const toLinear = (c: number) => {
      const v = c / 255;
      return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    const toLab = (rgb: readonly [number, number, number]): [number, number, number] => {
      const r = toLinear(rgb[0]);
      const g = toLinear(rgb[1]);
      const bl = toLinear(rgb[2]);
      const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * bl) / 0.95047;
      const y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * bl) / 1.00000;
      const z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * bl) / 1.08883;
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      const fx = f(x);
      const fy = f(y);
      const fz = f(z);
      return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
    };
    const la = toLab(a);
    const lb = toLab(b);
    return Math.hypot(la[0] - lb[0], la[1] - lb[1], la[2] - lb[2]);
  }

  it.each([
    ['Display P3', DISPLAY_P3_D50, SRGB_PARA()],
    ['Adobe RGB (1998)', ADOBE_RGB_D50, curvGamma(563 / 256)],
    ['ProPhoto RGB', PROPHOTO_RGB_D50, curvGamma(1.8)],
  ] as const)(
    'converts %s PSD layers and composite to sRGB within Delta E < 1.5 and matches readPhotoshopHandleSummary',
    async (_label, colorants, curve) => {
      const icc = buildTestIccProfile({ colorants, curve });
      const samplePixels = new Uint8Array([
        220, 40, 40, 200,
        40, 200, 40, 128,
        40, 80, 210, 255,
        128, 128, 128, 64,
      ]);
      const basePsd = writePsdUint8Array({
        width: 4,
        height: 1,
        imageData: { width: 4, height: 1, data: samplePixels.slice() },
        children: [{ name: 'Product', top: 0, left: 0, bottom: 1, right: 4, imageData: { width: 4, height: 1, data: samplePixels.slice() } }],
      }, { noBackground: true });
      const tagged = injectPsdResources(basePsd, [buildImageResourceBlock(1039, icc)]);

      const header = readPhotoshopHeader(tagged);
      const extracted = extractPsdIccProfile(tagged, header);
      expect(extracted).not.toBeNull();
      expect(extracted!.buffer).toBe(tagged.buffer);
      expect(Array.from(extracted!)).toEqual(Array.from(icc));

      const parsed = parsePhotoshopBuffer(tagged, { sourceName: 'studio.psd' });
      expect(parsed.fidelity).toBe('full');
      expect(parsed.warnings).toEqual([]);
      expect(parsed.document.embeddedColorProfile).not.toBeNull();
      // Retained copy must not pin the entire PSD ArrayBuffer.
      expect(parsed.document.embeddedColorProfile!.buffer.byteLength).toBe(icc.byteLength);
      expect(parsed.document.colorSettings.sourceProfile.source).toBe('embedded');
      expect(parsed.document.colorSettings.sourceProfile.byteLength).toBe(icc.byteLength);

      const expected = new Uint8Array(samplePixels.length);
      const referenceConverter = createSrgbConverter(parseIccProfile(icc), 255, false);
      referenceConverter.convertRgba8(samplePixels, 0, 4, 4, expected, 0);
      for (let i = 3; i < samplePixels.length; i += 4) expected[i] = samplePixels[i]!;

      const layerId = parsed.document.layers[0]!.id;
      const convertedLayer = parsed.layerAssets[layerId]!.data;
      const convertedComposite = parsed.compositeAsset!.data;
      expect(Array.from(convertedLayer)).toEqual(Array.from(expected));
      // Must visibly differ from naive untagged sRGB on saturated tones.
      expect(Array.from(convertedLayer)).not.toEqual(Array.from(samplePixels));

      for (let p = 0; p < 4; p += 1) {
        const at = p * 4;
        const dE = srgbToLabDeltaE(
          [convertedLayer[at]!, convertedLayer[at + 1]!, convertedLayer[at + 2]!],
          [expected[at]!, expected[at + 1]!, expected[at + 2]!],
        );
        expect(dE).toBeLessThan(1.5);
        expect(convertedLayer[at + 3]).toBe(samplePixels[at + 3]);
        expect(convertedComposite[at + 3]).toBe(samplePixels[at + 3]);
        const compositeDeltaE = srgbToLabDeltaE(
          [convertedComposite[at]!, convertedComposite[at + 1]!, convertedComposite[at + 2]!],
          [expected[at]!, expected[at + 1]!, expected[at + 2]!],
        );
        expect(compositeDeltaE).toBeLessThan(1.5);
      }

      // readPhotoshopHandleSummary applies the exact same ICC conversion to the composite.
      const file = new File([tagged as Uint8Array<ArrayBuffer>], 'studio.psd', { type: PHOTOSHOP_MIME_TYPE });
      const summary = await readPhotoshopHandleSummary(file);
      expect(Array.from(summary.composite!.data)).toEqual(Array.from(convertedComposite));
    },
  );

  it('opens untagged and sRGB-tagged 8-bit RGB PSDs with fidelity full, zero warnings, and byte-identical pixels', () => {
    const rawPixels = new Uint8Array([19, 120, 241, 255, 250, 12, 88, 255]);
    const untagged = writePsdUint8Array({
      width: 2,
      height: 1,
      imageData: { width: 2, height: 1, data: rawPixels.slice() },
      children: [{ name: 'Photo', top: 0, left: 0, bottom: 1, right: 2, imageData: { width: 2, height: 1, data: rawPixels.slice() } }],
    }, { noBackground: true });
    const srgbIcc = buildTestIccProfile({ colorants: SRGB_D50_COLORANTS, curve: SRGB_PARA() });
    const srgbTagged = injectPsdResources(untagged, [buildImageResourceBlock(1039, srgbIcc)]);

    const parsedUntagged = parsePhotoshopBuffer(untagged, { sourceName: 'plain.psd' });
    const parsedSrgb = parsePhotoshopBuffer(srgbTagged, { sourceName: 'srgb.psd' });

    expect(parsedUntagged.fidelity).toBe('full');
    expect(parsedUntagged.warnings).toEqual([]);
    expect(parsedUntagged.document.embeddedColorProfile).toBeNull();
    expect(parsedUntagged.document.colorSettings.sourceProfile.source).toBe('unmanaged');

    expect(parsedSrgb.fidelity).toBe('full');
    expect(parsedSrgb.warnings).toEqual([]);
    expect(parsedSrgb.document.embeddedColorProfile).not.toBeNull();
    expect(parsedSrgb.document.colorSettings.sourceProfile.source).toBe('embedded');

    const untaggedLayer = parsedUntagged.layerAssets[parsedUntagged.document.layers[0]!.id]!.data;
    const srgbLayer = parsedSrgb.layerAssets[parsedSrgb.document.layers[0]!.id]!.data;
    expect(Array.from(untaggedLayer)).toEqual(Array.from(rawPixels));
    expect(Array.from(srgbLayer)).toEqual(Array.from(rawPixels));
    expect(Array.from(parsedSrgb.compositeAsset!.data)).toEqual(Array.from(parsedUntagged.compositeAsset!.data));
  });

  it('encodes untagged 32-bit linear PSDs with exact srgbEncode and applies ICC profiles to 16-bit and 32-bit buffers', async () => {
    const base = writePsdUint8Array({
      width: 2,
      height: 1,
      imageData: psdPixels(2, 1),
      children: [{ name: 'Base', top: 0, left: 0, bottom: 1, right: 2, imageData: psdPixels(2, 1) }],
    }, { noBackground: true });
    const floatHeader = base.slice();
    new DataView(floatHeader.buffer).setUint16(22, 32, false);

    const linearSample = new Float32Array([0.002, 0.25, 0.5, 0.5, 1.5, -0.25, 0.1, 1.0]);
    const module = await importPhotoshopWithAgPsd({
      readPsd: () => ({
        width: 2,
        height: 1,
        imageData: { width: 2, height: 1, data: linearSample },
        children: [{ name: 'HDR', top: 0, left: 0, bottom: 1, right: 2, imageData: { width: 2, height: 1, data: linearSample } }],
      }),
    });

    try {
      const parsed = module.parsePhotoshopBuffer(floatHeader);
      const layerData = parsed.layerAssets[parsed.document.layers[0]!.id]!.data;
      expect(Array.from(layerData)).toEqual([
        Math.round(srgbEncode(0.002) * 255),
        Math.round(srgbEncode(0.25) * 255),
        Math.round(srgbEncode(0.5) * 255),
        Math.round(0.5 * 255),
        255,
        0,
        Math.round(srgbEncode(0.1) * 255),
        255,
      ]);
      // Explicitly distinct from the old pow(v, 1/2.2) approximation at 0.002 (15) and 0.5 (186).
      expect(layerData[0]).toBe(7);
      expect(layerData[2]).toBe(188);
      expect(warningCodes(parsed.warnings)).toContain('precision-converted');
      expect(warningCodes(parsed.warnings)).not.toContain('color-profile-assumed');
    } finally {
      restoreAgPsdModule();
    }

    // 16-bit Display P3 conversion preserves alpha and converts RGB through the 16-bit LUT.
    const icc = buildTestIccProfile({ colorants: DISPLAY_P3_D50, curve: SRGB_PARA() });
    const p3Header16 = injectPsdResources(base, [buildImageResourceBlock(1039, icc)]);
    new DataView(p3Header16.buffer).setUint16(22, 16, false);
    const sample16 = new Uint16Array([56_000, 10_000, 10_000, 32_768]);
    const module16 = await importPhotoshopWithAgPsd({
      readPsd: () => ({
        width: 1,
        height: 1,
        imageData: { width: 1, height: 1, data: sample16 },
        children: [{ name: 'P3-16', top: 0, left: 0, bottom: 1, right: 1, imageData: { width: 1, height: 1, data: sample16 } }],
      }),
    });

    try {
      const parsed16 = module16.parsePhotoshopBuffer(p3Header16);
      const expected16 = new Uint8Array(4);
      createSrgbConverter(parseIccProfile(icc), 65535, false).convertRgba16(sample16, 0, 4, 1, expected16, 0);
      expected16[3] = Math.round(32_768 / 257);
      expect(Array.from(parsed16.layerAssets[parsed16.document.layers[0]!.id]!.data)).toEqual(Array.from(expected16));
      expect(warningCodes(parsed16.warnings)).not.toContain('color-profile-assumed');
    } finally {
      restoreAgPsdModule();
    }

    // 32-bit linear Display P3 conversion applies the float converter and preserves alpha.
    const linearP3Icc = buildTestIccProfile({ colorants: DISPLAY_P3_D50, curve: curvGamma(1) });
    const p3Header32 = injectPsdResources(base, [buildImageResourceBlock(1039, linearP3Icc)]);
    new DataView(p3Header32.buffer).setUint16(22, 32, false);
    const sample32 = new Float32Array([0.75, 0.05, 0.05, 0.5]);
    const module32 = await importPhotoshopWithAgPsd({
      readPsd: () => ({
        width: 1,
        height: 1,
        imageData: { width: 1, height: 1, data: sample32 },
        children: [{ name: 'P3-32', top: 0, left: 0, bottom: 1, right: 1, imageData: { width: 1, height: 1, data: sample32 } }],
      }),
    });

    try {
      const parsed32 = module32.parsePhotoshopBuffer(p3Header32);
      const expected32 = new Uint8Array(4);
      createSrgbConverter(parseIccProfile(linearP3Icc), 1, true).convert(0.75, 0.05, 0.05, expected32, 0);
      expected32[3] = Math.round(0.5 * 255);
      const actual32 = parsed32.layerAssets[parsed32.document.layers[0]!.id]!.data;
      expect(Array.from(actual32)).toEqual(Array.from(expected32));
      expect(actual32[0]).not.toBe(Math.round(srgbEncode(0.75) * 255));
      expect(warningCodes(parsed32.warnings)).not.toContain('color-profile-assumed');
    } finally {
      restoreAgPsdModule();
    }

    // 32-bit channels are linear light even when the tagged profile has a gamma tone curve: only the
    // primaries convert, so a gamma-2.2 Display P3 tag gives the same pixels as the linear P3 tag above.
    const gammaP3Icc = buildTestIccProfile({ colorants: DISPLAY_P3_D50, curve: curvGamma(2.2) });
    const gammaHeader32 = injectPsdResources(base, [buildImageResourceBlock(1039, gammaP3Icc)]);
    new DataView(gammaHeader32.buffer).setUint16(22, 32, false);
    const moduleGamma32 = await importPhotoshopWithAgPsd({
      readPsd: () => ({
        width: 1,
        height: 1,
        imageData: { width: 1, height: 1, data: sample32 },
        children: [{ name: 'P3-32-gamma', top: 0, left: 0, bottom: 1, right: 1, imageData: { width: 1, height: 1, data: sample32 } }],
      }),
    });

    try {
      const parsedGamma32 = moduleGamma32.parsePhotoshopBuffer(gammaHeader32);
      const expectedLinear = new Uint8Array(4);
      createSrgbConverter(parseIccProfile(linearP3Icc), 1, true).convert(0.75, 0.05, 0.05, expectedLinear, 0);
      expectedLinear[3] = Math.round(0.5 * 255);
      expect(Array.from(parsedGamma32.layerAssets[parsedGamma32.document.layers[0]!.id]!.data)).toEqual(Array.from(expectedLinear));
      expect(parsedGamma32.document.embeddedColorProfile).toEqual(gammaP3Icc);
    } finally {
      restoreAgPsdModule();
    }
  });

  it('warns in plain language without naming ag-psd when an embedded ICC profile is unsupported or oversized', () => {
    const rawPixels = new Uint8Array([200, 100, 50, 255]);
    const base = writePsdUint8Array({
      width: 1,
      height: 1,
      imageData: { width: 1, height: 1, data: rawPixels.slice() },
      children: [{ name: 'Base', top: 0, left: 0, bottom: 1, right: 1, imageData: { width: 1, height: 1, data: rawPixels.slice() } }],
    }, { noBackground: true });

    // Unsupported PCS (Lab) simulates a LUT/unsupported ICC profile.
    const labIcc = buildTestIccProfile({ pcs: 'Lab ', curve: SRGB_PARA() });
    const withUnsupported = injectPsdResources(base, [buildImageResourceBlock(1039, labIcc)]);
    const parsed = parsePhotoshopBuffer(withUnsupported);

    expect(parsed.fidelity).toBe('lossy');
    const warning = parsed.warnings.find((entry) => entry.code === 'color-profile-assumed');
    expect(warning).toMatchObject({
      code: 'color-profile-assumed',
      message: 'This PSD uses an embedded color profile that could not be converted; RGB values were treated as sRGB.',
      severity: 'lossy',
    });
    expect(warning?.message).not.toMatch(/ag-psd/i);
    expect(parsed.document.embeddedColorProfile).toBeNull();
    expect(parsed.document.colorSettings.sourceProfile.source).toBe('unmanaged');
    expect(Array.from(parsed.layerAssets[parsed.document.layers[0]!.id]!.data)).toEqual(Array.from(rawPixels));

    // Export ICC warning also avoids naming ag-psd.
    const doc = createDocument({
      colorSettings: { ...createDocumentColorSettings(), sourceProfile: { ...createDocumentColorSettings().sourceProfile, source: 'embedded' } },
      embeddedColorProfile: buildTestIccProfile({ colorants: DISPLAY_P3_D50, curve: SRGB_PARA() }),
      height: 1,
      layers: [createRasterLayer({ height: 1, id: 'base', name: 'Base', width: 1 })],
      name: 'Wide gamut',
      width: 1,
    });
    const exported = createPhotoshopDocument({ document: doc, readLayerPixels: () => pixels(1, 1) });
    const exportWarning = exported.warnings.find((entry) => entry.code === 'icc-profile-not-exported');
    expect(exportWarning?.message).toBe('The source ICC profile cannot be written in PSD exports and was omitted.');
    expect(exportWarning?.message).not.toMatch(/ag-psd/i);

    // Truncated resource 1039 stops safely without reading past the buffer.
    const truncatedHeader = new Uint8Array(64);
    const truncatedView = new DataView(truncatedHeader.buffer);
    truncatedHeader.set([0x38, 0x42, 0x50, 0x53], 0);
    truncatedView.setUint16(4, 1, false);
    truncatedView.setUint16(12, 3, false);
    truncatedView.setUint32(14, 1, false);
    truncatedView.setUint32(18, 1, false);
    truncatedView.setUint16(22, 8, false);
    truncatedView.setUint16(24, 3, false);
    truncatedView.setUint32(26, 0, false); // color mode data
    truncatedView.setUint32(30, 30, false); // image resources length
    truncatedHeader.set([0x38, 0x42, 0x49, 0x4d], 34);
    truncatedView.setUint16(38, 1039, false);
    truncatedHeader[40] = 0; // empty pascal string + pad
    truncatedHeader[41] = 0;
    truncatedView.setUint32(42, MAX_EMBEDDED_ICC_PROFILE_BYTES + 1, false);
    expect(extractPsdIccProfile(truncatedHeader, readPhotoshopHeader(truncatedHeader))).toBeNull();

    // Real oversized resource 1039 (> MAX_EMBEDDED_ICC_PROFILE_BYTES) returns null and warns without copying.
    const oversizedBlock = buildImageResourceBlock(1039, new Uint8Array(MAX_EMBEDDED_ICC_PROFILE_BYTES + 1));
    const withOversized = injectPsdResources(base, [oversizedBlock]);
    expect(extractPsdIccProfile(withOversized, readPhotoshopHeader(withOversized))).toBeNull();
    const parsedOversized = parsePhotoshopBuffer(withOversized);
    expect(parsedOversized.document.embeddedColorProfile).toBeNull();
    expect(parsedOversized.document.colorSettings.sourceProfile.source).toBe('unmanaged');
    expect(warningCodes(parsedOversized.warnings)).toContain('color-profile-assumed');
  });

  it('extracts resource 1039 from PSB v2 files past Color Mode Data, non-8BIM blocks, and odd-padded named blocks', () => {
    const icc = buildTestIccProfile({ colorants: DISPLAY_P3_D50, curve: SRGB_PARA() });
    const psb = flatPsd(2, 1, 3, [[220, 40], [40, 200], [40, 40]], true);
    const non8bimBlock = buildImageResourceBlock(1039, new Uint8Array([1, 2, 3, 4]));
    non8bimBlock.set([0x4d, 0x65, 0x53, 0x61], 0); // 'MeSa'
    const taggedPsb = injectPsdResources(
      psb,
      [
        // Non-8BIM resource reusing ID 1039 must be skipped, not read as Photoshop's ICC profile.
        non8bimBlock,
        // Odd name length ('abc' -> 4 bytes) and odd payload length (3 bytes -> padded to 4) before 1039.
        buildImageResourceBlock(1028, new Uint8Array([1, 2, 3]), 'abc'),
        buildImageResourceBlock(1039, icc, 'P3'),
      ],
      new Uint8Array([9, 8, 7, 6]),
    );

    const header = readPhotoshopHeader(taggedPsb);
    expect(header.version).toBe(2);
    expect(Array.from(extractPsdIccProfile(taggedPsb, header) ?? [])).toEqual(Array.from(icc));

    const parsed = parsePhotoshopBuffer(taggedPsb, { sourceName: 'studio.psb' });
    expect(warningCodes(parsed.warnings)).not.toContain('color-profile-assumed');
    expect(parsed.document.embeddedColorProfile).not.toBeNull();
    const expected = new Uint8Array(8);
    createSrgbConverter(parseIccProfile(icc), 255, false).convertRgba8(
      new Uint8Array([220, 40, 40, 255, 40, 200, 40, 255]),
      0,
      4,
      2,
      expected,
      0,
    );
    expected[3] = 255;
    expected[7] = 255;
    const layer = parsed.document.layers.find((candidate) => candidate.type === 'raster')!;
    expect(Array.from(parsed.layerAssets[layer.id]!.data)).toEqual(Array.from(expected));
  });

  it('applies embedded GRAY kTRC ICC profiles to Grayscale PSDs without color-profile-assumed warnings', () => {
    const grayIcc = buildTestIccProfile({ space: 'GRAY', curve: curvGamma(1.8) });
    const grayPsd = flatPsd(4, 1, 1, [[0, 64, 128, 255]], false);
    const taggedGray = injectPsdResources(grayPsd, [buildImageResourceBlock(1039, grayIcc)]);

    const parsed = parsePhotoshopBuffer(taggedGray, { sourceName: 'mono.psd' });
    expect(warningCodes(parsed.warnings)).not.toContain('color-profile-assumed');
    expect(parsed.document.embeddedColorProfile).not.toBeNull();
    expect(parsed.document.colorSettings.sourceProfile.source).toBe('embedded');

    const expected = new Uint8Array(16);
    const srcRgba = new Uint8Array([0, 0, 0, 255, 64, 64, 64, 255, 128, 128, 128, 255, 255, 255, 255, 255]);
    createSrgbConverter(parseIccProfile(grayIcc), 255, false).convertRgba8(srcRgba, 0, 4, 4, expected, 0);
    for (let i = 3; i < 16; i += 4) expected[i] = 255;

    const layer = parsed.document.layers.find((candidate) => candidate.type === 'raster')!;
    expect(Array.from(parsed.layerAssets[layer.id]!.data)).toEqual(Array.from(expected));
    // Gamma 1.8 mid-gray (128) maps brighter in sRGB than untagged 128.
    expect(parsed.layerAssets[layer.id]!.data[8]).toBeGreaterThan(128);
  });
});

describe('PSD Smart Object import warnings and composite alpha round-trip', () => {
  it('reports accurate Smart Object warnings after source binding for both retained and unretained sources', () => {
    const retainedId = '20953ddb-9391-11ec-b4f1-c15674f50bc4';
    const missingId = '30953ddb-9391-11ec-b4f1-c15674f50bc5';
    const placedRetained = { id: retainedId, type: 'raster' as const, width: 1, height: 1, transform: [0, 0, 1, 0, 1, 1, 0, 1] };
    const placedMissing = { id: missingId, type: 'raster' as const, width: 1, height: 1, transform: [0, 0, 1, 0, 1, 1, 0, 1] };

    const retainedPsd = writePsdUint8Array({
      width: 1,
      height: 1,
      imageData: psdPixels(1, 1, 30),
      linkedFiles: [{ id: retainedId, name: 'badge.psb', data: new Uint8Array([1, 2, 3, 4]) }],
      children: [{ name: 'Logo badge', top: 0, left: 0, bottom: 1, right: 1, imageData: psdPixels(1, 1, 40), placedLayer: placedRetained }],
    }, { noBackground: true });

    const parsedRetained = parsePhotoshopBuffer(retainedPsd);
    const retainedLayer = parsedRetained.document.layers[0]!;
    expect(retainedLayer.smartObject?.originalSourceId).toBeTruthy();
    const retainedPreviewWarning = parsedRetained.warnings.find((w) => w.code === 'smart-object-preview-only');
    expect(retainedPreviewWarning?.message).toBe(
      'Smart object "Logo badge" imported with its rendered preview and retained embedded source. Layer → Smart Object → Edit Contents or File → Replace Contents… updates the preview; Layer → Smart Object → Rasterize Smart Object unlocks painting.',
    );
    expect(retainedPreviewWarning?.message).not.toMatch(/not readable|unavailable|▸/i);
    expect(warningCodes(parsedRetained.warnings)).not.toContain('smart-object-source-not-retained');

    const missingPsd = writePsdUint8Array({
      width: 1,
      height: 1,
      imageData: psdPixels(1, 1, 30),
      children: [{ name: 'Missing badge', top: 0, left: 0, bottom: 1, right: 1, imageData: psdPixels(1, 1, 40), placedLayer: placedMissing }],
    }, { noBackground: true });

    const parsedMissing = parsePhotoshopBuffer(missingPsd);
    const missingLayer = parsedMissing.document.layers[0]!;
    expect(missingLayer.smartObject?.originalSourceId).toBeUndefined();
    const missingPreviewWarning = parsedMissing.warnings.find((w) => w.code === 'smart-object-preview-only');
    expect(missingPreviewWarning?.message).toBe(
      'Smart object "Missing badge" imported with Photoshop\'s rendered preview. Layer → Smart Object → Edit Contents or File → Replace Contents… updates the preview; Layer → Smart Object → Rasterize Smart Object unlocks painting.',
    );
    expect(missingPreviewWarning?.message).not.toMatch(/not readable|unavailable|▸/i);
    const missingLossWarning = parsedMissing.warnings.find((w) => w.code === 'smart-object-source-not-retained');
    expect(missingLossWarning?.message).toContain('no embedded source matches its ID');
  });

  it('preserves 4-channel composite alpha on transparent PSD exports while keeping opaque exports at 3 channels', async () => {
    const layer = createRasterLayer({ height: 1, id: 'cutout', name: 'Cutout', width: 4 });
    const document = createDocument({ height: 1, layers: [layer], name: 'Cutout', width: 4 });

    const transparentPixels = new Uint8Array([
      84, 114, 144, 128,
      0, 0, 0, 0,
      200, 100, 50, 255,
      10, 20, 30, 64,
    ]);
    const transparentExport = createPhotoshopDocument({
      document,
      readLayerPixels: () => ({ width: 4, height: 1, data: transparentPixels.slice() }),
      readMergedPixels: () => ({ width: 4, height: 1, data: transparentPixels.slice() }),
    });
    expect(readPhotoshopHeader(transparentExport.data).channels).toBe(4);
    const reopenedTransparent = parsePhotoshopBuffer(transparentExport.data);
    const compositeData = reopenedTransparent.compositeAsset!.data;
    expect(compositeData[3]).toBe(128);
    expect(compositeData[7]).toBe(0);
    expect(compositeData[11]).toBe(255);
    expect(compositeData[15]).toBe(64);
    expect(Math.abs(compositeData[0]! - 84)).toBeLessThanOrEqual(1);
    expect(Math.abs(compositeData[1]! - 114)).toBeLessThanOrEqual(1);
    expect(Math.abs(compositeData[2]! - 144)).toBeLessThanOrEqual(1);

    const summary = await readPhotoshopHandleSummary(
      new File([transparentExport.data as Uint8Array<ArrayBuffer>], 'cutout.psd', { type: PHOTOSHOP_MIME_TYPE }),
    );
    expect(Array.from(summary.composite!.data)).toEqual(Array.from(compositeData));

    const opaquePixels = new Uint8Array([
      84, 114, 144, 255,
      20, 40, 60, 255,
      200, 100, 50, 255,
      10, 20, 30, 255,
    ]);
    const opaqueExport = createPhotoshopDocument({
      document,
      readLayerPixels: () => ({ width: 4, height: 1, data: opaquePixels.slice() }),
      readMergedPixels: () => ({ width: 4, height: 1, data: opaquePixels.slice() }),
    });
    expect(readPhotoshopHeader(opaqueExport.data).channels).toBe(3);
    const reopenedOpaque = parsePhotoshopBuffer(opaqueExport.data);
    expect(Array.from(reopenedOpaque.compositeAsset!.data)).toEqual(Array.from(opaquePixels));
  });
});
