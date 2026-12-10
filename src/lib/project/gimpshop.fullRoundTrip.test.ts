import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer, type TextContent } from '@/model/Layer';
import { createDocument, type Document } from '@/model/Document';
import { createLutAsset } from '@/model/LutAsset';
import { createSelectionFromMask } from '@/model/Selection';
import { createDocumentColorSettings } from '@/lib/image/colorProfile';
import type { ReadbackPixels } from '@/engine/Compositor';
import { createGimpshopArchive, parseGimpshopProject, PROJECT_MANIFEST_TOO_LARGE_MESSAGE } from './gimpshop';

/**
 * One document with every persisted property moved off its default at once.
 * The per-feature suites in `gimpshop.test.ts` prove each field alone; this one
 * exists so a field added to `Layer` or `Document` without a reader line shows
 * up as a whole-document inequality rather than waiting for its own test.
 */

function projectFile(archive: Uint8Array): File {
  return {
    arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    size: archive.byteLength,
  } as File;
}

async function encodePng(pixels: ReadbackPixels): Promise<Uint8Array> {
  const png = new PNG({ width: pixels.width, height: pixels.height });
  png.data = Buffer.from(pixels.data);
  return new Uint8Array(PNG.sync.write(png));
}

function decodePng(bytes: Uint8Array): Uint8Array {
  return new Uint8Array(PNG.sync.read(Buffer.from(bytes)).data);
}

function gradientPixels(width: number, height: number, seed: number): ReadbackPixels {
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < data.length; index += 1) data[index] = (index * 7 + seed * 31) % 256;
  return { width, height, data };
}

const TEXT: TextContent = {
  content: 'First line\nSecond line',
  fontFamily: 'Source Serif 4',
  fontSize: 36,
  color: '#123456',
  align: 'right',
  bold: true,
  italic: true,
  fontWeight: 650,
  fontStretch: 125,
  letterSpacing: -1.5,
  baselineShift: 3,
  underline: true,
  strikethrough: true,
  caps: 'small',
  lineHeight: 1.6,
  spaceBefore: 4,
  spaceAfter: 6,
  firstLineIndent: 12,
  x: 7,
  y: 9,
  boxWidth: 30,
  boxHeight: 20,
  overflow: 'clip',
  runs: [{ start: 0, end: 5, style: { color: '#ff0044', fontSize: 48, bold: false, underline: false } }],
  paragraphs: [{ index: 0, style: { align: 'justify', firstLineIndent: 5 } }, { index: 1, style: { spaceBefore: 2, spaceAfter: 3 } }],
};

const VECTOR = {
  shapes: [{
    id: 'shape-1',
    path: { subpaths: [{ closed: true, anchors: [{ x: 0, y: 0, hOut: { x: 3, y: 0 } }, { x: 10, y: 5, hIn: { x: 7, y: 5 } }, { x: 0, y: 5 }] }] },
    fill: { color: '#3b82f6', alpha: 0.75, enabled: true },
    stroke: { color: '#ececf0', alpha: 0.5, width: 6, enabled: true, align: 'outside', cap: 'square', join: 'miter', miterLimit: 2.5, dash: { pattern: [8, 3], offset: -4 } },
  }],
};

const PROVENANCE = {
  version: 1 as const,
  importMode: 'place' as const,
  original: { name: 'portrait.png', type: 'image/png', byteSize: 4567, lastModified: 1_725_000_000_000, fingerprint: { algorithm: 'sha-256' as const, value: 'ab'.repeat(32) } },
  capabilities: { pixelStorage: 'embedded' as const, originalFileBytes: 'not-retained' as const, linkedFile: 'not-linked' as const, refresh: 'reimport-required' as const },
};

async function everythingDocument(): Promise<Document> {
  const lut = await createLutAsset('lut-1', { title: 'Warm', size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.25) });
  const profile = new Uint8Array([0, 0, 0, 8, 97, 99, 115, 112]);
  const group: Layer = {
    ...createGroupLayer({ id: 'group', name: 'Folder', width: 40, height: 30, opacity: 0.8, blendMode: 'pass-through', collapsed: true, colorLabel: 'purple', hasMask: true, maskEnabled: false, maskLinked: false, locked: true }),
    maskProperties: { inverted: true, feather: 2.5, density: 0.4, offset: { x: 3, y: -2 } },
  };
  const photo: Layer = {
    ...createRasterLayer({
      id: 'photo', name: 'Photo', width: 20, height: 10, sourceSize: { w: 8, h: 4 }, offset: { x: 5, y: -3 }, rotation: 12.5, opacity: 0.35,
      blendMode: 'multiply', locked: true, visible: false, parentId: 'group', hasMask: true, maskEnabled: false, maskLinked: false,
      colorLabel: 'red', sourceProvenance: PROVENANCE,
      blendIf: { channel: 'red', thisLayer: { blackFull: 10, blackFade: 20, whiteFade: 200, whiteFull: 240 }, underlying: { blackFull: 5, blackFade: 15, whiteFade: 210, whiteFull: 250 } } as never,
    }),
    maskProperties: { inverted: true, feather: 4, density: 0.5, offset: { x: -1, y: 2 } },
    smartObject: { version: 1, name: 'Linked portrait' } as never,
    effects: [
      { id: 'fx-levels', type: 'brightness-contrast', params: { brightness: 0.2, contrast: -0.1 }, enabled: false, opacity: 0.6 },
      { id: 'fx-lut', type: '3d-lut', params: { assetId: lut.id, digest: lut.digest }, enabled: true, opacity: 1 },
    ],
    styles: [
      { id: 'style-shadow', type: 'drop-shadow', enabled: false, params: { color: '#102030', distance: 7, blur: 3, opacity: 0.5, knockout: true } },
      { id: 'style-stroke', type: 'stroke', enabled: true, params: { color: '#ffffff', width: 2 } },
    ],
  };
  const warped: Layer = {
    ...createRasterLayer({ id: 'warped', name: 'Warped', width: 10, height: 5, clipToBelow: true, colorLabel: 'green' }),
    quad: { corners: [{ x: 2, y: 0 }, { x: 8, y: 1 }, { x: 10, y: 5 }, { x: 0, y: 5 }] } as never,
  };
  const caption: Layer = { ...createRasterLayer({ id: 'caption', name: 'Caption', width: 30, height: 20 }), text: TEXT };
  const shape: Layer = { ...createRasterLayer({ id: 'shape', name: 'Shape', width: 10, height: 5 }), vector: VECTOR as never };
  const adjustment: Layer = {
    ...createAdjustmentLayer({
      id: 'adjust', name: 'Tone', width: 40, height: 30, opacity: 0.7, locked: true, visible: false,
      effects: [{ id: 'fx-posterize', type: 'posterize', params: { levels: 5 }, enabled: true, opacity: 0.9 }],
    }),
    adjustmentScope: 'clipping-base',
    clipToBelow: true,
    adjustmentSelection: 'ignore',
    hasMask: true,
    colorLabel: 'blue',
  };
  const document = createDocument({
    id: 'doc-everything',
    name: 'Everything',
    width: 40,
    height: 30,
    dpi: 300,
    colorSettings: createDocumentColorSettings({ byteLength: profile.length, colorSpace: 'RGB', fingerprint: 'a1b2c3d4', name: 'Studio RGB', pcs: 'XYZ', source: 'embedded', version: '4.3.0' }),
    embeddedColorProfile: profile,
    guides: [{ id: 'guide-h', orientation: 'horizontal', position: 12 }, { id: 'guide-v', orientation: 'vertical', position: 33 }],
    annotations: [{ id: 'note-1', x: 4, y: 6, text: 'Retouch here', createdAt: 1_725_000_000_000 }],
    layoutFrames: [{ id: 'frame-1', name: 'Card', x: 2, y: 3, width: 20, height: 15, columns: 3, gutter: 2, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 4, right: 3, bottom: 2, left: 1 }, visible: false }],
    layers: [group, photo, warped, caption, shape, adjustment],
    activeLayerId: 'caption',
    lutAssets: { [lut.id]: lut },
  });
  const selectionMask = new Float32Array(40 * 30);
  for (let y = 4; y < 12; y += 1) for (let x = 6; x < 20; x += 1) selectionMask[y * 40 + x] = x === 6 ? 0.5 : 1;
  return { ...document, revision: 42, selection: createSelectionFromMask(40, 30, selectionMask, 3) };
}

describe('.gimpshop whole-document round trip', () => {
  it('keeps every layer and document property through save and reopen', async () => {
    const document = await everythingDocument();
    // The fixture must really hold the non-default values it claims: a factory
    // that normalised one away would make the equality below vacuous.
    expect(document.layers.find((layer) => layer.id === 'adjust')).toMatchObject({ adjustmentScope: 'clipping-base', adjustmentSelection: 'ignore', clipToBelow: true });
    expect(document.layers.find((layer) => layer.id === 'photo')).toMatchObject({ parentId: 'group', blendMode: 'multiply', rotation: 12.5 });
    expect(document.layers.find((layer) => layer.id === 'warped')?.quad).toBeDefined();

    const layerPixels = new Map(document.layers.filter((layer) => layer.type === 'raster').map((layer, index) => [layer.id, gradientPixels(layer.sourceSize.w, layer.sourceSize.h, index + 1)]));
    const maskPixels = new Map(document.layers.filter((layer) => layer.hasMask).map((layer, index) => {
      const pixels = gradientPixels(layer.sourceSize.w, layer.sourceSize.h, index + 11);
      for (let offset = 3; offset < pixels.data.length; offset += 4) pixels.data[offset] = 255;
      return [layer.id, pixels];
    }));
    const savedSelection = { id: 'saved-1', name: 'Sky', width: 40, height: 30, feather: 2, bounds: { x: 1, y: 2, w: 3, h: 2 }, encoding: 'raw8' as const, data: new Uint8Array([255, 128, 0, 64, 255, 32]) };
    const viewport = { zoom: 2.5, panX: -14, panY: 9 };
    const archive = await createGimpshopArchive({
      document,
      viewport,
      encodePixels: encodePng,
      readLayerPixels: (layer) => layerPixels.get(layer.id) ?? null,
      readMaskPixels: (layer) => maskPixels.get(layer.id) ?? null,
      savedSelections: [savedSelection as never],
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    // The parser hands the active selection back as a manifest row plus pixels
    // (the editor rebuilds it), so compare the rest of the document whole.
    expect({ ...parsed.document, selection: null }).toEqual({ ...document, selection: null });
    expect(parsed.viewport).toEqual(viewport);

    const selection = parsed.manifest.document.selection!;
    expect(selection).toMatchObject({ width: 40, height: 30, feather: 3, bounds: document.selection!.bounds });
    const selectionRgba = decodePng(parsed.files[selection.asset]!);
    const reopenedMask = Float32Array.from({ length: 40 * 30 }, (_, index) => selectionRgba[index * 4]! / 255);
    const reopened = createSelectionFromMask(selection.width, selection.height, reopenedMask, selection.feather);
    expect(reopened.bounds).toEqual(document.selection!.bounds);
    expect(Array.from(reopened.data, (value) => Math.round(value * 255))).toEqual(Array.from(document.selection!.data, (value) => Math.round(value * 255)));

    for (const layer of parsed.manifest.layers) {
      if (layer.type === 'raster') expect(decodePng(parsed.files[layer.rasterAsset!]!), layer.id).toEqual(layerPixels.get(layer.id)!.data);
      if (layer.hasMask) expect(decodePng(parsed.files[layer.maskAsset!]!), layer.id + ' mask').toEqual(maskPixels.get(layer.id)!.data);
    }
    expect(parsed.savedSelections).toEqual([savedSelection]);
  });

  it('re-saves the reopened document to the same manifest', async () => {
    const document = await everythingDocument();
    const write = (source: Document) => createGimpshopArchive({
      document: source,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      encodePixels: encodePng,
      readLayerPixels: (layer) => gradientPixels(layer.sourceSize.w, layer.sourceSize.h, 1),
      readMaskPixels: (layer) => gradientPixels(layer.sourceSize.w, layer.sourceSize.h, 2),
    });
    const first = await parseGimpshopProject(projectFile(await write(document)));
    const second = await parseGimpshopProject(projectFile(await write({ ...first.document, selection: document.selection })));

    expect({ ...second.manifest, savedAt: '' }).toEqual({ ...first.manifest, savedAt: '' });
  });
});

// The reader caps manifest.json at 16 MiB and the writer had no matching check, so a document
// with enough metadata saved a project that could never be opened.
describe('.gimpshop manifest size', () => {
  const write = (document: Document) => createGimpshopArchive({
    document,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => null,
    readMaskPixels: () => null,
  });
  const base = () => createDocument({ name: 'Heavy', width: 64, height: 64, layers: [createGroupLayer({ id: 'group', name: 'Group', width: 64, height: 64 })] });

  it('saves a manifest that only overflows when indented in a form the reader opens', async () => {
    const annotations = Array.from({ length: 200_000 }, (_, index) => ({ id: 'note-' + index.toString(), x: index % 64, y: 7, text: 'n', createdAt: 1_725_000_000_000 + index }));
    const document = { ...base(), annotations };
    expect(JSON.stringify(annotations, null, 2).length).toBeGreaterThan(16 * 1024 * 1024);

    const parsed = await parseGimpshopProject(projectFile(await write(document)));

    expect(parsed.document.annotations).toHaveLength(200_000);
    expect(parsed.document.annotations[199_999]).toEqual(annotations[199_999]);
  }, 60_000);

  it('refuses at save time a manifest no reader would open, rather than writing it', async () => {
    const document = { ...base(), annotations: [{ id: 'note-1', x: 1, y: 1, text: 'x'.repeat(17 * 1024 * 1024), createdAt: 1 }] };

    await expect(write(document)).rejects.toThrow(PROJECT_MANIFEST_TOO_LARGE_MESSAGE);
  }, 60_000);
});
