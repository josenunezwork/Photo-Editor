import { describe, expect, it, vi, afterEach } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { PNG } from 'pngjs';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type LayerStyleType, type TextContent, type TextParagraph, type TextRun, type Layer } from '@/model/Layer';
import { createDocument, remapImportedDocumentIds, type Document, createBlankDocument } from '@/model/Document';
import { createLutAsset } from '@/model/LutAsset';
import type { SizeLink } from '@/model/SizeLink';
import { createSelectionFromMask } from '@/model/Selection';
import { createDocumentColorSettings, MAX_EMBEDDED_ICC_PROFILE_BYTES } from '@/lib/image/colorProfile';
import { MAX_ARCHIVE_COMPRESSED_BYTES } from '@/lib/platform/archiveLimits';
import { probeAiExampleEncodedDimensions } from '@/lib/image/encodedDimensions';
import { textLayerHtmlCss } from '@/lib/text/textCss';
import {
  createGimpshopArchive,
  parseAdjustmentScope,
  parseAnnotations,
  parseEffects,
  parseGimpshopProject,
  parseGuides,
  parseLayerColorLabel,
  parseLayerStyles,
  parseProjectBlendMode,
  parseTextContent,
  projectAssetBlob,
  projectDownloadName,
  projectFileNamePreview, projectEffectAdmissionCopy, readProjectDeepRasterAsset, PROJECT_MANIFEST_TOO_LARGE_MESSAGE,
} from './gimpshop';
import { OP_DEFINITIONS, createAdjustmentNode, defaultCurveMap, defaultGradientRamp, defaultLevelsMap } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { floorShadowParams } from '@/lib/selection/floorShadowMake';
import { readFloorShadow } from '@/lib/selection/floorShadowMap';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createSavedSelection, type SavedSelection, MAX_SAVED_SELECTIONS_PER_DOCUMENT } from '@/model/SavedSelection';
import type { ReadbackPixels } from '@/engine/Compositor';
import { buildPreparedProjectArchive, openProjectArchive } from './projectArchive';
import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { parseDeepLayerFields } from './deepRasterArchive';

interface MutableProjectManifest {
  document: Record<string, unknown>;
  format: unknown;
  layers: Array<Record<string, unknown>>;
  savedAt: unknown;
  version: unknown;
  viewport: unknown;
}

function projectFile(archive: Uint8Array): File {
  return {
    arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    size: archive.byteLength,
  } as File;
}

function rewriteProjectArchive(
  archive: Uint8Array,
  mutate: (manifest: MutableProjectManifest, files: Record<string, Uint8Array>) => void,
): Uint8Array {
  const files = unzipSync(archive);
  const manifestBytes = files['manifest.json'];

  if (!manifestBytes) {
    throw new Error('Expected generated manifest');
  }

  const manifest = JSON.parse(strFromU8(manifestBytes)) as MutableProjectManifest;
  mutate(manifest, files);
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(files);
}

async function simpleProjectArchive(): Promise<Uint8Array> {
  return createGimpshopArchive({
    document: createDocument({
      height: 10,
      layers: [createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 })],
      name: 'Validation project',
      width: 10,
    }),
    readLayerPixels: () => null,
    readMaskPixels: () => null,
    viewport: { zoom: 1, panX: 0, panY: 0 },
  });
}

async function blendIfArchive(blendIf: unknown): Promise<Uint8Array> {
  const layer = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
  return createGimpshopArchive({
    document: createDocument({
      height: 10,
      layers: [{ ...layer, ...(blendIf ? { blendIf } : {}) } as typeof layer],
      name: 'Blend If project',
      width: 10,
    }),
    readLayerPixels: () => null,
    readMaskPixels: () => null,
    viewport: { zoom: 1, panX: 0, panY: 0 },
  });
}

function manifestVersion(archive: Uint8Array): number {
  const bytes = unzipSync(archive)['manifest.json'];
  return (JSON.parse(strFromU8(bytes!)) as { version: number }).version;
}

describe('.gimpshop Blend If', () => {
  const narrow = {
    channel: 'blue',
    thisLayer: { blackFull: 32, blackFade: 96, whiteFade: 255, whiteFull: 255 },
    underlying: { blackFull: 0, blackFade: 0, whiteFade: 128, whiteFull: 192 },
  };

  it('round-trips the stops and the channel', async () => {
    const parsed = await parseGimpshopProject(projectFile(await blendIfArchive(narrow)));
    expect(parsed.document.layers[0]?.blendIf).toEqual(narrow);
  });

  it('claims version 5 only when a layer actually carries a non-default Blend If', async () => {
    // The conditional-bump doctrine: a pre-IMP48 reader enumerates layer fields and would drop the
    // property silently, changing how the document composites. A document that does not use the
    // feature must stay readable by older builds.
    expect(manifestVersion(await blendIfArchive(narrow))).toBe(5);
    expect(manifestVersion(await blendIfArchive(null))).toBeLessThan(5);
    expect(manifestVersion(await blendIfArchive({
      channel: 'red',
      thisLayer: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
      underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
    }))).toBeLessThan(5);
  });

  it('drops a fully open Blend If on read instead of materializing an inert property', async () => {
    const parsed = await parseGimpshopProject(projectFile(await blendIfArchive({
      channel: 'gray',
      thisLayer: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
      underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
    })));
    expect(parsed.document.layers[0]).not.toHaveProperty('blendIf');
  });

  it('canonicalizes a hand-edited archive rather than trusting its stop order', async () => {
    const parsed = await parseGimpshopProject(projectFile(await blendIfArchive({
      channel: 'gray',
      thisLayer: { blackFull: 200, blackFade: 10, whiteFade: 250, whiteFull: 60 },
      underlying: { blackFull: 0, blackFade: 0, whiteFade: 255, whiteFull: 255 },
    })));
    expect(parsed.document.layers[0]?.blendIf?.thisLayer)
      .toEqual({ blackFull: 10, blackFade: 60, whiteFade: 200, whiteFull: 250 });
  });

  it('still opens a pre-IMP48 archive that has no Blend If at all', async () => {
    const parsed = await parseGimpshopProject(projectFile(await simpleProjectArchive()));
    expect(parsed.document.layers[0]).not.toHaveProperty('blendIf');
  });
});

describe('.gimpshop sizes of one picture', () => {
  it('keeps them linked in a saved file, though its layers get new ids, and opens a file whose link is damaged', async () => {
    const sizeLink: SizeLink = { family: 'family', size: 'square', fit: 'cover', keys: { group: 'first' },
      layers: { first: { by: 'poster', parts: { shown: { own: 'shown', version: 'shown~1', by: 'poster', seen: ['shown'] } } }, other: { by: 'poster', parts: {}, gone: true } } };
    const layer = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const saved = await createGimpshopArchive({ document: createDocument({ name: 'Square', width: 10, height: 10, layers: [layer], sizeLink }),
      readLayerPixels: () => null, readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } });
    const { document } = remapImportedDocumentIds((await parseGimpshopProject(projectFile(saved))).document);
    expect(document.sizeLink).toEqual({ ...sizeLink, keys: { [document.layers[0]!.id]: 'first' } });
    const damaged = rewriteProjectArchive(saved, (manifest) => { manifest.document.sizeLink = { ...sizeLink, layers: [] , keys: 7 }; });
    expect((await parseGimpshopProject(projectFile(damaged))).document).not.toHaveProperty('sizeLink');
  });
});

describe('.gimpshop adjustment selection behavior', () => {
  async function archive(independent: boolean): Promise<Uint8Array> {
    const layer = createAdjustmentLayer({ id: 'adjustment', name: 'Adjustment', width: 10, height: 10, effects: [], ...(independent ? { adjustmentSelection: 'ignore' as const } : {}) });
    return createGimpshopArchive({ document: createDocument({ name: 'Adjustment project', width: 10, height: 10, layers: [layer] }), readLayerPixels: () => null, readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } });
  }

  it('writes V6 only for selection-independent adjustments and preserves the marker', async () => {
    const independent = await archive(true);
    const parsed = await parseGimpshopProject(projectFile(independent));
    expect(manifestVersion(independent)).toBe(6);
    expect(parsed.manifest.version).toBe(6);
    expect(parsed.document.layers[0]?.adjustmentSelection).toBe('ignore');
    expect(manifestVersion(await archive(false))).toBe(2);
    expect((await parseGimpshopProject(projectFile(await archive(false)))).document.layers[0]).not.toHaveProperty('adjustmentSelection');
  });

  it('preserves the marker in older manifests and refuses malformed or misplaced markers', async () => {
    const independent = await archive(true);
    const legacyVersion = rewriteProjectArchive(independent, manifest => { manifest.version = 2; });
    expect((await parseGimpshopProject(projectFile(legacyVersion))).document.layers[0]?.adjustmentSelection).toBe('ignore');
    for (const marker of ['unknown', null, true]) {
      const invalid = rewriteProjectArchive(independent, manifest => { manifest.layers[0]!.adjustmentSelection = marker; });
      await expect(parseGimpshopProject(projectFile(invalid))).rejects.toThrow(/invalid adjustment selection/i);
    }
    const misplaced = rewriteProjectArchive(await simpleProjectArchive(), manifest => { manifest.layers[0]!.adjustmentSelection = 'ignore'; });
    await expect(parseGimpshopProject(projectFile(misplaced))).rejects.toThrow(/invalid adjustment selection/i);
    const group = { ...createGroupLayer({ name: 'Group', width: 10, height: 10 }), adjustmentSelection: 'ignore' as const };
    await expect(createGimpshopArchive({ document: createDocument({ name: 'Invalid', width: 10, height: 10, layers: [group] }), readLayerPixels: () => null, readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } })).rejects.toThrow(/invalid adjustment selection/i);
  });
});

describe('.gimpshop archive safety', () => {
  it('round-trips multiple layout frames and a bounded text layer through a real archive', async () => {
    const text = createRasterLayer({ id: 'text', name: 'Headline', width: 100, height: 50 });
    text.text = { content: 'Launch now', fontFamily: 'Inter', fontSize: 20, color: '#ffffff', align: 'center', bold: false, italic: false, letterSpacing: 0, lineHeight: 1.2, x: 10, y: 5, boxWidth: 70, boxHeight: 30, overflow: 'auto-fit' };
    const document = createDocument({ name: 'Frames', width: 100, height: 50, layers: [text], layoutFrames: [
      { id: 'one', name: 'One', x: 0, y: 0, width: 100, height: 50, columns: 1, gutter: 0, margin: { top: 2, right: 2, bottom: 2, left: 2 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true },
      { id: 'two', name: 'Two', x: 10, y: 5, width: 80, height: 40, columns: 2, gutter: 8, margin: { top: 2, right: 2, bottom: 2, left: 2 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: false },
    ] });
    const pixels = new Uint8Array(100 * 50 * 4); pixels.fill(255);
    const archive = await createGimpshopArchive({ document, encodePixels: async (source) => { const png = new PNG({ width: source.width, height: source.height }); png.data = Buffer.from(source.data); return new Uint8Array(PNG.sync.write(png)); }, readLayerPixels: () => ({ data: pixels, width: 100, height: 50 }), readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } });
    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.document.layoutFrames).toHaveLength(2);
    expect(parsed.document.layoutFrames[1]).toMatchObject({ id: 'two', visible: false });
    expect(parsed.document.layers[0]?.text).toMatchObject({ boxWidth: 70, boxHeight: 30, overflow: 'auto-fit' });
    const assets = unzipSync(archive);
    const raster = Object.entries(assets).find(([name]) => name.endsWith('.png'))?.[1];
    expect(raster?.subarray(0, 8)).toEqual(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    await expect(probeAiExampleEncodedDimensions(new Blob([raster!], { type: 'image/png' }), 'image/png')).resolves.toEqual({ width: 100, height: 50 });
  });
  it('rejects oversized File metadata before allocating its ArrayBuffer', async () => {
    const arrayBuffer = vi.fn<() => Promise<ArrayBuffer>>();
    const file = {
      arrayBuffer,
      size: MAX_ARCHIVE_COMPRESSED_BYTES + 1,
    } as unknown as File;

    await expect(parseGimpshopProject(file)).rejects.toMatchObject({
      actual: MAX_ARCHIVE_COMPRESSED_BYTES + 1,
      code: 'compressed-file-limit',
      limit: MAX_ARCHIVE_COMPRESSED_BYTES,
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it('rejects duplicate layer ids before runtime resource remapping', async () => {
    const document = createDocument({
      height: 10,
      layers: [
        createGroupLayer({ id: 'first', name: 'First', width: 10, height: 10 }),
        createGroupLayer({ id: 'second', name: 'Second', width: 10, height: 10 }),
      ],
      name: 'Duplicate ids',
      width: 10,
    });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const files = unzipSync(archive);
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as { layers: Array<{ id: string }> };
    manifest.layers[1]!.id = manifest.layers[0]!.id;
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    const duplicate = zipSync(files);

    await expect(parseGimpshopProject({
      arrayBuffer: async () => duplicate.buffer.slice(duplicate.byteOffset, duplicate.byteOffset + duplicate.byteLength),
    } as File)).rejects.toThrow(/duplicate layer id/i);
  });

  it('fails saves when raster or mask readback cannot be captured', async () => {
    const raster = createRasterLayer({ id: 'pixels', name: 'Pixels', width: 1, height: 1 });
    const masked = createRasterLayer({ id: 'masked', name: 'Masked', width: 1, height: 1, hasMask: true });
    const options = {
      encodePixels: async (pixels: { data: Uint8Array }) => pixels.data,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    };

    await expect(createGimpshopArchive({
      ...options,
      document: createDocument({ height: 1, layers: [raster], name: 'Unreadable raster', width: 1 }),
      readLayerPixels: () => null,
    })).rejects.toThrow('Unable to read pixels for layer "Pixels".');
    await expect(createGimpshopArchive({
      ...options,
      document: createDocument({ height: 1, layers: [masked], name: 'Unreadable mask', width: 1 }),
      readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) }),
    })).rejects.toThrow('Unable to read mask for layer "Masked".');
  });

  it('rejects archives without a manifest and resolves absent project assets explicitly', async () => {
    await expect(parseGimpshopProject(projectFile(zipSync({ 'orphan.bin': new Uint8Array([1]) })))).rejects.toThrow(
      'This project file is missing manifest.json.',
    );

    // A truncated archive must not toast the raw JSON SyntaxError.
    await expect(parseGimpshopProject(projectFile(zipSync({ 'manifest.json': strToU8('{ not json') })))).rejects.toThrow(
      'This project file has a damaged manifest.json.',
    );

    const parsed = await parseGimpshopProject(projectFile(await simpleProjectArchive()));
    expect(() => projectAssetBlob(parsed, 'missing.png')).toThrow('Project asset "missing.png" is missing.');
    expect(projectAssetBlob(parsed, 'manifest.json', 'application/json').type).toBe('application/json');
  });

  it('rejects unsupported project envelopes and malformed required document fields', async () => {
    const archive = await simpleProjectArchive();
    const cases: Array<{
      change: (manifest: MutableProjectManifest) => void;
      message: RegExp;
    }> = [
      { change: (manifest) => { manifest.format = 'future-editor'; }, message: /unsupported project file version/i },
      { change: (manifest) => { manifest.version = 10; }, message: /unsupported project file version/i },
      { change: (manifest) => { manifest.layers = {} as unknown as Array<Record<string, unknown>>; }, message: /layers must be an array/i },
      { change: (manifest) => { manifest.document = null as unknown as Record<string, unknown>; }, message: /manifest\.document to be an object/i },
      { change: (manifest) => { manifest.document.width = 0; }, message: /document\.width to be a positive integer/i },
      { change: (manifest) => { manifest.document.dpi = 0; }, message: /document\.dpi to be a positive number/i },
      { change: (manifest) => { manifest.document.revision = 1.5; }, message: /document\.revision to be a positive integer/i },
      { change: (manifest) => { manifest.layers[0]!.type = 'vector'; }, message: /unsupported layer type/i },
      { change: (manifest) => { manifest.layers[0]!.offset = null; }, message: /point to be an object/i },
      { change: (manifest) => { manifest.layers[0]!.size = null; }, message: /size to be an object/i },
      { change: (manifest) => { manifest.layers[0]!.id = ''; }, message: /layer\.id to be a string/i },
    ];

    for (const testCase of cases) {
      const invalid = rewriteProjectArchive(archive, testCase.change);
      await expect(parseGimpshopProject(projectFile(invalid))).rejects.toThrow(testCase.message);
    }
  });

  it('migrates optional legacy metadata to safe defaults', async () => {
    const archive = rewriteProjectArchive(await simpleProjectArchive(), (manifest) => {
      manifest.savedAt = 17;
      manifest.viewport = null;
      manifest.document.activeLayerId = 42;
      manifest.document.guides = 'legacy';
      manifest.document.colorSettings = undefined;
      const layer = manifest.layers[0]!;
      layer.visible = 'yes';
      layer.locked = null;
      layer.opacity = null;
      layer.blendMode = 'future-mode';
      layer.rotation = Number.NaN;
      layer.sourceSize = null;
      layer.maskEnabled = 'yes';
      layer.maskLinked = 'yes';
      layer.effects = null;
      layer.styles = null;
      layer.parentId = 42;
      layer.collapsed = 'yes';
      layer.colorLabel = 'future-label';
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.viewport).toEqual({ zoom: 1, panX: 0, panY: 0 });
    expect(parsed.manifest.savedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(parsed.manifest.document).toMatchObject({ activeLayerId: null, guides: [] });
    expect(parsed.document.layers[0]).toMatchObject({
      blendMode: 'normal',
      collapsed: false,
      colorLabel: 'none',
      effects: [],
      locked: false,
      maskEnabled: true,
      maskLinked: true,
      opacity: 1,
      parentId: null,
      rotation: 0,
      sourceSize: { w: 10, h: 10 },
      styles: [],
      visible: true,
    });
  });
});

describe('project local 3D LUT assets', () => {
  it('rejects duplicate local ids or digest rows while writing an archive', async () => {
    const cube = { title: null, size: 2, domainMin: [0, 0, 0] as const, domainMax: [1, 1, 1] as const, data: new Float32Array(24).fill(0.2) };
    const first = await createLutAsset('lut-first', cube);
    const second = await createLutAsset('lut-second', cube);
    await expect(createGimpshopArchive({
      document: createDocument({ name: 'Duplicate LUT', width: 2, height: 2, layers: [], lutAssets: { [first.id]: first, [second.id]: second } }),
      viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: () => null, readMaskPixels: () => null,
    })).rejects.toThrow(/duplicate or invalid local 3D LUT/i);
  });

  it('rejects duplicate LUT manifest rows before decoding binary data', async () => {
    const asset = await createLutAsset('lut-row', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.2) });
    const archive = await createGimpshopArchive({
      document: createDocument({ name: 'Rows', width: 2, height: 2, layers: [], lutAssets: { [asset.id]: asset } }),
      viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: () => null, readMaskPixels: () => null,
    });
    const duplicate = rewriteProjectArchive(archive, (manifest) => {
      const rows = manifest.document.lutAssets as Array<unknown>;
      manifest.document.lutAssets = [...rows, rows[0]!];
    });
    await expect(parseGimpshopProject(projectFile(duplicate))).rejects.toThrow(/duplicate 3D LUT asset rows/i);
  });

  it('rejects a duplicate identity even when the first manifest row is malformed', async () => {
    const asset = await createLutAsset('lut-row-invalid-first', { title: null, size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.2) });
    const archive = await createGimpshopArchive({
      document: createDocument({ name: 'Rows', width: 2, height: 2, layers: [], lutAssets: { [asset.id]: asset } }),
      viewport: { zoom: 1, panX: 0, panY: 0 }, readLayerPixels: () => null, readMaskPixels: () => null,
    });
    const duplicate = rewriteProjectArchive(archive, (manifest) => {
      const row = (manifest.document.lutAssets as Array<Record<string, unknown>>)[0]!;
      manifest.document.lutAssets = [{ ...row, size: 1 }, row];
    });
    await expect(parseGimpshopProject(projectFile(duplicate))).rejects.toThrow(/duplicate 3D LUT asset rows/i);
  });

  it('round-trips immutable binary LUT data and drops a tampered payload', async () => {
    const asset = await createLutAsset('lut-1', {
      title: 'Identity', size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1],
      data: new Float32Array(24).fill(0.25),
    });
    const archive = await createGimpshopArchive({
      document: createDocument({ name: 'LUT', width: 10, height: 10, layers: [], lutAssets: { [asset.id]: asset } }),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => null,
      readMaskPixels: () => null,
    });
    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.document.lutAssets['lut-1']?.digest).toBe(asset.digest);
    // Archive decode must not hand the runtime a raw payload buffer bearing a
    // fixed digest: mutation of a retrieved copy cannot drift later reads.
    const exposed = parsed.document.lutAssets['lut-1']!.data;
    exposed[0] = 99;
    expect(parsed.document.lutAssets['lut-1']!.data[0]).toBeCloseTo(0.25);
    const corrupt = rewriteProjectArchive(archive, (manifest, files) => {
      const entry = (manifest.document.lutAssets as Array<{ asset: string }>)[0]!;
      files[entry.asset]![0] ^= 0xff;
    });
    expect((await parseGimpshopProject(projectFile(corrupt))).document.lutAssets['lut-1']).toBeUndefined();
  });
});

describe('optional flattened composite entry', () => {
  it('omits the composite entry on the normal save path and parses legacy archives as null', async () => {
    const archive = await simpleProjectArchive();
    const files = unzipSync(archive);

    expect(files['composite.png']).toBeUndefined();
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as MutableProjectManifest;
    expect((manifest.document as { compositeAsset?: unknown }).compositeAsset).toBeNull();

    // A legacy archive omitting the field entirely must still parse unchanged.
    delete (manifest.document as { compositeAsset?: unknown }).compositeAsset;
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    const legacy = zipSync(files);
    const parsed = await parseGimpshopProject(projectFile(legacy));

    expect(parsed.compositeAsset).toBeNull();
    expect(parsed.manifest.document.compositeAsset).toBeNull();
  });

  it('writes a composite.png entry and records its path when compositePixels are supplied', async () => {
    const composite = { width: 2, height: 1, data: new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]) };
    const archive = await createGimpshopArchive({
      document: createDocument({
        height: 1,
        layers: [createGroupLayer({ id: 'group', name: 'Group', width: 2, height: 1 })],
        name: 'Composite project',
        width: 2,
      }),
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      compositePixels: composite,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.compositeAsset).toBe('composite.png');
    expect(parsed.manifest.document.compositeAsset).toBe('composite.png');
    expect(parsed.files['composite.png']).toEqual(composite.data);
  });

  it('rejects a manifest that declares a composite asset the archive is missing', async () => {
    const archive = rewriteProjectArchive(await simpleProjectArchive(), (manifest) => {
      manifest.document.compositeAsset = 'composite.png';
    });

    await expect(parseGimpshopProject(projectFile(archive))).rejects.toThrow(/composite\.png.*missing/i);
  });
});

describe('cyclic layer parentage guard', () => {
  async function twoGroupArchive(): Promise<Uint8Array> {
    return createGimpshopArchive({
      document: createDocument({
        height: 10,
        layers: [
          createGroupLayer({ id: 'alpha', name: 'Alpha', width: 10, height: 10 }),
          createGroupLayer({ id: 'beta', name: 'Beta', width: 10, height: 10 }),
        ],
        name: 'Cycle project',
        width: 10,
      }),
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  }

  it('re-roots a self-referencing layer parent so import cannot freeze the tab', async () => {
    const archive = rewriteProjectArchive(await simpleProjectArchive(), (manifest) => {
      const layer = manifest.layers[0]!;
      layer.parentId = layer.id;
    });

    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.document.layers[0]?.parentId).toBeNull();
  });

  it('re-roots both members of a mutual parent cycle', async () => {
    const archive = rewriteProjectArchive(await twoGroupArchive(), (manifest) => {
      manifest.layers[0]!.parentId = 'beta';
      manifest.layers[1]!.parentId = 'alpha';
    });

    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.document.layers.map((layer) => layer.parentId)).toEqual([null, null]);
  });
});

describe('project clipping and adjustment scope', () => {
  it('defaults missing or unknown adjustment scope metadata to backdrop', () => {
    expect(parseAdjustmentScope(undefined)).toBe('backdrop');
    expect(parseAdjustmentScope('future-scope')).toBe('backdrop');
    expect(parseAdjustmentScope('group')).toBe('group');
    expect(parseAdjustmentScope('clipping-base')).toBe('clipping-base');
  });

  it('round-trips clipping membership and adjustment scope in the v1 manifest', async () => {
    const base = createGroupLayer({ id: 'base', name: 'Base', width: 20, height: 10 });
    const grade = createAdjustmentLayer({
      id: 'grade',
      name: 'Grade',
      width: 20,
      height: 10,
      effects: [],
      clipToBelow: true,
      adjustmentScope: 'clipping-base',
    });
    const document = createDocument({ name: 'Clipping project', width: 20, height: 10, layers: [base, grade] });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const file = {
      arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    } as File;
    const parsed = await parseGimpshopProject(file);

    expect(parsed.manifest.layers[1]).toMatchObject({
      adjustmentScope: 'clipping-base',
      clipToBelow: true,
      id: grade.id,
    });
    expect(parsed.document.layers[1]).toMatchObject({
      adjustmentScope: 'clipping-base',
      clipToBelow: true,
      id: grade.id,
    });
  });
});

describe('project layer perspective quad', () => {
  const CORNERS = [{ x: 2, y: 0 }, { x: 8, y: 1 }, { x: 10, y: 5 }, { x: 0, y: 5 }];

  async function roundTrip(quad: unknown) {
    const layer = { ...createRasterLayer({ id: 'warped', name: 'Warped', width: 10, height: 5 }), quad };
    const document = createDocument({ name: 'Warped project', width: 20, height: 10, layers: [layer as never] });
    const archive = await createGimpshopArchive({
      document,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 10, height: 5, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const file = projectFile(archive);
    return parseGimpshopProject(file);
  }

  it('round-trips an additive quad without a version bump', async () => {
    const parsed = await roundTrip({ corners: CORNERS });

    expect(parsed.manifest.version).toBe(2);
    expect(parsed.manifest.layers[0]?.quad?.corners).toEqual(CORNERS);
    expect(parsed.document.layers[0]?.quad?.corners).toEqual(CORNERS);
  });

  it('keeps locked transparent pixels locked without a version bump', async () => {
    const layer = { ...createRasterLayer({ id: 'held', name: 'Held', width: 10, height: 5 }), transparencyLocked: true };
    const parsed = await parseGimpshopProject(projectFile(await createGimpshopArchive({
      document: createDocument({ name: 'Held project', width: 20, height: 10, layers: [layer] }),
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 10, height: 5, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    })));

    expect(parsed.manifest.version).toBe(2);
    expect(parsed.document.layers[0]?.transparencyLocked).toBe(true);
  });

  it('remembers which part was made with AI without a version bump, and drops a value it does not know', async () => {
    const archive = await createGimpshopArchive({
      document: createDocument({
        name: 'Painted project', width: 20, height: 10,
        layers: [createRasterLayer({ id: 'painted', name: 'Painted', width: 10, height: 5, aiMade: 'part' })],
      }),
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 10, height: 5, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const parsed = await parseGimpshopProject(projectFile(archive));
    expect(parsed.manifest.version).toBe(2);
    expect(parsed.document.layers[0]?.aiMade).toBe('part');

    const unknown = await parseGimpshopProject(projectFile(rewriteProjectArchive(archive, (manifest) => {
      (manifest.layers[0] as unknown as { aiMade: unknown }).aiMade = 'a prompt';
    })));
    expect('aiMade' in unknown.document.layers[0]!).toBe(false);
  });

  it('omits the field entirely for a layer with no quad', async () => {
    const parsed = await roundTrip(undefined);

    expect(parsed.manifest.layers[0]?.quad).toBeUndefined();
    expect('quad' in (parsed.document.layers[0] as object)).toBe(false);
  });

  it('drops a malformed or degenerate persisted quad instead of rendering it', async () => {
    // createDocument already normalises quads, so hostile values are written into the stored manifest itself.
    const archive = await createGimpshopArchive({
      document: createDocument({
        name: 'Warped project', width: 20, height: 10,
        layers: [createRasterLayer({ id: 'warped', name: 'Warped', width: 10, height: 5 })],
      }),
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 10, height: 5, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const withStoredQuad = (quad: unknown) => parseGimpshopProject(projectFile(rewriteProjectArchive(archive, (manifest) => {
      (manifest.layers[0] as unknown as { quad: unknown }).quad = quad;
    })));

    for (const hostile of [
      { corners: 'nope' },
      { corners: [] },
      { corners: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }] },
      // Bowtie: distinct corners, self-intersecting.
      { corners: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 }] },
      { corners: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 0, y: 5 }].map((c) => ({ ...c, x: c.x === 0 ? 'NaN' : c.x })) },
      'not-an-object',
      42,
    ]) {
      const parsed = await withStoredQuad(hostile);
      expect(parsed.document.layers[0]?.quad, JSON.stringify(hostile)).toBeUndefined();
    }

    // A well-formed quad carrying junk siblings keeps only its corners.
    const kept = await withStoredQuad({ corners: CORNERS, extra: true });
    expect(kept.document.layers[0]?.quad).toEqual({ corners: CORNERS });
  });

  it('drops a quad persisted onto a group, which the compositor cannot warp', async () => {
    const group = { ...createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 5 }), quad: { corners: CORNERS } };
    const document = createDocument({ name: 'Grouped', width: 20, height: 10, layers: [group as never] });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.document.layers[0]?.quad).toBeUndefined();
  });
});

describe('project raster source geometry', () => {
  it('round-trips canonical source dimensions independently from display size', async () => {
    const layer = createRasterLayer({
      id: 'scaled-raster',
      name: 'Scaled raster',
      width: 10,
      height: 5,
      sourceSize: { w: 40, h: 20 },
    });
    const document = createDocument({ name: 'Scaled project', width: 100, height: 50, layers: [layer] });
    const archive = await createGimpshopArchive({
      document,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 40, height: 20, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const file = { arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) } as File;
    const parsed = await parseGimpshopProject(file);

    expect(parsed.manifest.layers[0]).toMatchObject({
      size: { w: 10, h: 5 },
      sourceSize: { w: 40, h: 20 },
    });
    expect(parsed.document.layers[0]).toMatchObject({
      size: { w: 10, h: 5 },
      sourceSize: { w: 40, h: 20 },
    });

    // Display size may be fractional or past the canvas limit, but stays bounded.
    const withSize = (w: number) => projectFile(rewriteProjectArchive(archive, (manifest) => {
      manifest.layers[0]!.size = { w, h: 5 };
    }));
    await expect(parseGimpshopProject(withSize(20_000.5))).resolves.toBeDefined();
    await expect(parseGimpshopProject(withSize(1e300))).rejects.toThrow(/size\.w exceeds 16 times/);
  });

  it('migrates v1 manifests that predate sourceSize by using display size', async () => {
    const layer = createGroupLayer({ id: 'legacy-layer', name: 'Legacy layer', width: 20, height: 10 });
    const document = createDocument({ name: 'Legacy project', width: 20, height: 10, layers: [layer] });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const files = unzipSync(archive);
    const manifestBytes = files['manifest.json'];

    if (!manifestBytes) {
      throw new Error('Expected generated manifest');
    }

    const manifest = JSON.parse(strFromU8(manifestBytes)) as { layers: Array<{ sourceSize?: unknown }> };
    delete manifest.layers[0]?.sourceSize;
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    const legacyArchive = zipSync(files);
    const file = { arrayBuffer: async () => legacyArchive.buffer.slice(legacyArchive.byteOffset, legacyArchive.byteOffset + legacyArchive.byteLength) } as File;
    const parsed = await parseGimpshopProject(file);

    expect(parsed.document.layers[0]?.size).toEqual({ w: 20, h: 10 });
    expect(parsed.document.layers[0]?.sourceSize).toEqual({ w: 20, h: 10 });
  });
});

describe('project raster source provenance', () => {
  const sourceProvenance = {
    version: 1 as const,
    importMode: 'place' as const,
    original: {
      name: 'portrait.png',
      type: 'image/png',
      byteSize: 4567,
      lastModified: 1_725_000_000_000,
      fingerprint: {
        algorithm: 'sha-256' as const,
        value: 'ab'.repeat(32),
      },
    },
    capabilities: {
      pixelStorage: 'embedded' as const,
      originalFileBytes: 'not-retained' as const,
      linkedFile: 'not-linked' as const,
      refresh: 'reimport-required' as const,
    },
  };

  it('round-trips provenance alongside source geometry and document color metadata', async () => {
    const profile = new Uint8Array([0, 0, 0, 8, 97, 99, 115, 112]);
    const layer = createRasterLayer({
      id: 'placed-source',
      name: 'Portrait',
      width: 20,
      height: 10,
      sourceSize: { w: 80, h: 40 },
      sourceProvenance,
    });
    const document = createDocument({
      colorSettings: createDocumentColorSettings({
        byteLength: profile.length,
        colorSpace: 'RGB',
        fingerprint: 'abcd1234',
        name: 'Source profile',
        pcs: 'XYZ',
        source: 'embedded',
        version: '4.3.0',
      }),
      embeddedColorProfile: profile,
      height: 50,
      layers: [layer],
      name: 'Provenance project',
      width: 100,
    });
    const archive = await createGimpshopArchive({
      document,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 80, height: 40, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const parsed = await parseGimpshopProject({
      arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    } as File);

    expect(parsed.document.layers[0]).toMatchObject({
      sourceProvenance,
      sourceSize: { w: 80, h: 40 },
    });
    expect(parsed.document.colorSettings.sourceProfile).toMatchObject({ name: 'Source profile' });
    expect(parsed.document.embeddedColorProfile).toEqual(profile);
  });

  it('migrates missing provenance and rejects unsupported link claims without losing source size', async () => {
    const layer = createRasterLayer({
      id: 'legacy-source',
      name: 'Legacy source',
      width: 20,
      height: 10,
      sourceSize: { w: 80, h: 40 },
      sourceProvenance,
    });
    const document = createDocument({ height: 20, layers: [layer], name: 'Legacy source', width: 40 });
    const archive = await createGimpshopArchive({
      document,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 80, height: 40, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const files = unzipSync(archive);
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as {
      layers: Array<{ sourceProvenance?: { capabilities?: Record<string, unknown> }; sourceSize?: unknown }>;
    };
    const savedProvenance = manifest.layers[0]?.sourceProvenance;

    delete manifest.layers[0]?.sourceProvenance;
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    const withoutProvenance = zipSync(files);
    const migrated = await parseGimpshopProject({
      arrayBuffer: async () => withoutProvenance.buffer.slice(withoutProvenance.byteOffset, withoutProvenance.byteOffset + withoutProvenance.byteLength),
    } as File);

    expect(migrated.document.layers[0]?.sourceProvenance).toBeUndefined();
    expect(migrated.document.layers[0]?.sourceSize).toEqual({ w: 80, h: 40 });

    if (!savedProvenance?.capabilities) {
      throw new Error('Expected saved source provenance');
    }

    savedProvenance.capabilities.linkedFile = 'linked';
    manifest.layers[0]!.sourceProvenance = savedProvenance;
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    const unsupported = zipSync(files);
    const rejected = await parseGimpshopProject({
      arrayBuffer: async () => unsupported.buffer.slice(unsupported.byteOffset, unsupported.byteOffset + unsupported.byteLength),
    } as File);

    expect(rejected.document.layers[0]?.sourceProvenance).toBeUndefined();
    expect(rejected.document.layers[0]?.sourceSize).toEqual({ w: 80, h: 40 });
  });
});

describe('project color metadata', () => {
  it('round-trips assigned ICC metadata and the original embedded profile bytes', async () => {
    const profile = new Uint8Array([0, 0, 0, 8, 97, 99, 115, 112]);
    const document = createDocument({
      colorSettings: createDocumentColorSettings({
        byteLength: profile.length,
        colorSpace: 'RGB',
        fingerprint: 'a1b2c3d4',
        name: 'Studio RGB',
        pcs: 'XYZ',
        source: 'embedded',
        version: '4.3.0',
      }),
      embeddedColorProfile: profile,
      height: 10,
      layers: [createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 })],
      name: 'Color-managed project',
      width: 10,
    });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const file = { arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) } as File;
    const parsed = await parseGimpshopProject(file);

    expect(parsed.manifest.document.embeddedColorProfileAsset).toBe('profiles/source.icc');
    expect(parsed.files['profiles/source.icc']).toEqual(profile);
    expect(parsed.document.embeddedColorProfile).toEqual(profile);
    expect(parsed.document.colorSettings.sourceProfile).toMatchObject({ name: 'Studio RGB', source: 'embedded' });
  });

  it('migrates projects without color metadata to the current sRGB pipeline', async () => {
    const document = createDocument({ height: 10, name: 'Legacy', width: 10 });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const files = unzipSync(archive);
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as { document: Record<string, unknown> };
    delete manifest.document.colorSettings;
    delete manifest.document.embeddedColorProfileAsset;
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    const legacy = zipSync(files);
    const parsed = await parseGimpshopProject({ arrayBuffer: async () => legacy.buffer.slice(legacy.byteOffset, legacy.byteOffset + legacy.byteLength) } as File);

    expect(parsed.document.colorSettings).toMatchObject({ workingSpace: 'linear-srgb', workingPrecision: 'float16' });
    expect(parsed.document.embeddedColorProfile).toBeNull();
  });

  it('rejects an embedded-profile claim when the native archive does not retain ICC bytes', async () => {
    const profile = new Uint8Array([1, 2, 3, 4]);
    const document = createDocument({
      colorSettings: createDocumentColorSettings({
        byteLength: profile.byteLength,
        colorSpace: 'RGB',
        fingerprint: 'profile',
        name: 'Claimed profile',
        pcs: 'XYZ',
        source: 'embedded',
        version: '4.0.0',
      }),
      embeddedColorProfile: profile,
      height: 10,
      name: 'Missing profile',
      width: 10,
    });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const files = unzipSync(archive);
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as {
      document: { embeddedColorProfileAsset: string | null };
    };
    manifest.document.embeddedColorProfileAsset = null;
    delete files['profiles/source.icc'];
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    const inconsistent = zipSync(files);

    await expect(parseGimpshopProject({
      arrayBuffer: async () => inconsistent.buffer.slice(inconsistent.byteOffset, inconsistent.byteOffset + inconsistent.byteLength),
    } as File)).rejects.toThrow(/does not retain its ICC bytes/i);
  });

  it('rejects an oversized embedded profile before inflating the selected asset', async () => {
    const profile = new Uint8Array([1, 2, 3, 4]);
    const document = createDocument({
      colorSettings: createDocumentColorSettings({
        byteLength: profile.byteLength,
        colorSpace: 'RGB',
        fingerprint: 'profile',
        name: 'Bounded profile',
        pcs: 'XYZ',
        source: 'embedded',
        version: '4.0.0',
      }),
      embeddedColorProfile: profile,
      height: 10,
      name: 'Oversized profile',
      width: 10,
    });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const files = unzipSync(archive);
    files['profiles/source.icc'] = new Uint8Array(MAX_EMBEDDED_ICC_PROFILE_BYTES + 1);
    const oversized = zipSync(files);

    await expect(parseGimpshopProject({
      arrayBuffer: async () => oversized.buffer.slice(oversized.byteOffset, oversized.byteOffset + oversized.byteLength),
    } as File)).rejects.toMatchObject({
      code: 'entry-expanded-limit',
      entryName: 'profiles/source.icc',
      limit: MAX_EMBEDDED_ICC_PROFILE_BYTES,
    });
  });

  it('refuses to save an embedded-profile claim without retained bytes', async () => {
    const document = createDocument({
      colorSettings: createDocumentColorSettings({
        byteLength: 4,
        colorSpace: 'RGB',
        fingerprint: 'profile',
        name: 'Missing bytes',
        pcs: 'XYZ',
        source: 'embedded',
        version: '4.0.0',
      }),
      height: 10,
      name: 'Inconsistent source',
      width: 10,
    });

    await expect(createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    })).rejects.toThrow(/does not retain its ICC bytes/i);
  });
});

describe('project asset and identifier validation', () => {
  it('rejects each missing raster, mask, and selection payload', async () => {
    const layer = createRasterLayer({
      id: 'protected-raster',
      name: 'Protected raster',
      width: 1,
      height: 1,
      hasMask: true,
    });
    const document = {
      ...createDocument({ height: 1, layers: [layer], name: 'Protected assets', width: 1 }),
      selection: createSelectionFromMask(1, 1, new Float32Array([1]), 0),
    };
    const archive = await createGimpshopArchive({
      document,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => ({ width: 1, height: 1, data: new Uint8Array([255, 255, 255, 255]) }),
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const cases: Array<{
      change: (manifest: MutableProjectManifest, files: Record<string, Uint8Array>) => void;
      message: RegExp;
    }> = [
      {
        change: (_manifest, files) => { delete files['layers/protected-raster.png']; },
        message: /layers\/protected-raster\.png.*missing/i,
      },
      {
        change: (manifest) => { manifest.layers[0]!.maskAsset = null; },
        message: /protected raster.*missing its mask asset/i,
      },
      {
        change: (_manifest, files) => { delete files['masks/protected-raster.png']; },
        message: /masks\/protected-raster\.png.*missing/i,
      },
      {
        change: (_manifest, files) => { delete files['selection.png']; },
        message: /selection\.png.*missing/i,
      },
    ];

    for (const testCase of cases) {
      const invalid = rewriteProjectArchive(archive, testCase.change);
      await expect(parseGimpshopProject(projectFile(invalid))).rejects.toThrow(testCase.message);
    }
  });

  it('rejects absent profile payloads and undeclared retained profile bytes', async () => {
    const archive = await simpleProjectArchive();
    const missing = rewriteProjectArchive(archive, (manifest) => {
      manifest.document.embeddedColorProfileAsset = 'profiles/missing.icc';
    });
    const undeclared = rewriteProjectArchive(archive, (manifest, files) => {
      manifest.document.embeddedColorProfileAsset = 'profiles/source.icc';
      files['profiles/source.icc'] = new Uint8Array([1, 2, 3]);
    });

    await expect(parseGimpshopProject(projectFile(missing))).rejects.toThrow(/profiles\/missing\.icc.*missing/i);
    await expect(parseGimpshopProject(projectFile(undeclared))).rejects.toThrow(
      /retains ICC bytes without declaring an embedded source profile/i,
    );
  });

  it('reopens a project whose layers repeat an effect or layer-style id, reissuing the later ones', async () => {
    // Duplicate Layer once shared the source's effect and style lists with the copy, so this app
    // saved such files itself; refusing them locked people out of their own projects.
    const archive = rewriteProjectArchive(await simpleProjectArchive(), (manifest) => {
      const copy: Record<string, unknown> = { ...manifest.layers[0]!, id: 'group-copy', name: 'Group copy' };
      manifest.layers[0]!.effects = [
        { id: 'same-effect', type: 'levels', params: {} },
        { id: 'same-effect', type: 'curves', params: {} },
      ];
      manifest.layers[0]!.styles = [{ id: 'same-style', type: 'drop-shadow', params: {} }];
      copy.effects = [{ id: 'same-effect', type: 'levels', params: {} }, { id: 'effect-reissued-1-0', type: 'curves', params: {} }];
      copy.styles = [{ id: 'same-style', type: 'drop-shadow', params: {} }, { id: 'other-style', type: 'stroke', params: {} }];
      manifest.layers.push(copy);
    });
    const parsed = await parseGimpshopProject(projectFile(archive));
    const effects = parsed.document.layers.flatMap((layer) => layer.effects);
    const styles = parsed.document.layers.flatMap((layer) => layer.styles);

    expect(effects.map((effect) => effect.type)).toEqual(['levels', 'curves', 'levels', 'curves']);
    expect(styles.map((style) => style.type)).toEqual(['drop-shadow', 'drop-shadow', 'stroke']);
    expect(new Set(effects.map((effect) => effect.id)).size).toBe(4);
    expect(new Set(styles.map((style) => style.id)).size).toBe(3);
    // First holders and already-unique entries keep their ids; a second load agrees with the first.
    expect(effects[0]!.id).toBe('same-effect');
    expect(effects[3]!.id).toBe('effect-reissued-1-0');
    expect(styles[0]!.id).toBe('same-style');
    expect(styles[2]!.id).toBe('other-style');
    const again = await parseGimpshopProject(projectFile(archive));
    expect(again.document.layers).toEqual(parsed.document.layers);
  });

  it('accepts a selection whose optional bounds were not persisted', async () => {
    const layer = createGroupLayer({ id: 'selection-group', name: 'Selection group', width: 1, height: 1 });
    const document = {
      ...createDocument({ height: 1, layers: [layer], name: 'Selection migration', width: 1 }),
      selection: createSelectionFromMask(1, 1, new Float32Array([1]), 0),
    };
    const archive = await createGimpshopArchive({
      document,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const legacy = rewriteProjectArchive(archive, (manifest) => {
      const selection = manifest.document.selection as Record<string, unknown>;
      selection.bounds = null;
    });

    expect((await parseGimpshopProject(projectFile(legacy))).manifest.document.selection?.bounds).toBeNull();
  });
});

describe('project guides', () => {
  it('defaults missing guide data for backward-compatible project loading', () => {
    expect(parseGuides(undefined, 800, 600)).toEqual([]);
  });

  it('keeps valid guides, clamps bounds, deduplicates ids, and skips malformed entries', () => {
    expect(parseGuides([
      { id: 'v', orientation: 'vertical', position: 900 },
      { id: 'h', orientation: 'horizontal', position: -20 },
      { id: 'v', orientation: 'horizontal', position: 30 },
      { id: '', orientation: 'vertical', position: 20 },
      { id: 'bad-orientation', orientation: 'diagonal', position: 20 },
      { id: 'bad-position', orientation: 'vertical', position: Number.NaN },
      null,
    ], 800, 600)).toEqual([
      { id: 'v', orientation: 'vertical', position: 800 },
      { id: 'h', orientation: 'horizontal', position: 0 },
    ]);
  });

  it('round-trips guides through a .gimpshop archive', async () => {
    const document = createDocument({
      guides: [
        { id: 'guide-v', orientation: 'vertical', position: 320 },
        { id: 'guide-h', orientation: 'horizontal', position: 180 },
      ],
      height: 600,
      name: 'Guide layout',
      width: 800,
    });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    const file = {
      arrayBuffer: async () => new Uint8Array(archive).buffer as ArrayBuffer,
    } as File;
    const parsed = await parseGimpshopProject(file);

    expect(parsed.manifest.document.guides).toEqual(document.guides);
    expect(parsed.document.guides).toEqual(document.guides);
  });

  it('round-trips raster, mask, and selection assets without dropping binary payloads', async () => {
    const layer = createRasterLayer({
      id: 'raster-with-mask',
      name: 'Masked pixels',
      width: 1,
      height: 1,
      hasMask: true,
    });
    const document = {
      ...createDocument({ name: 'Asset fidelity', width: 1, height: 1, layers: [layer] }),
      selection: createSelectionFromMask(1, 1, new Float32Array([0.5]), 3),
    };
    const rasterPixels = { width: 1, height: 1, data: new Uint8Array([12, 34, 56, 255]) };
    const maskPixels = { width: 1, height: 1, data: new Uint8Array([64, 64, 64, 255]) };
    const archive = await createGimpshopArchive({
      document,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => rasterPixels,
      readMaskPixels: () => maskPixels,
      viewport: { zoom: 1.25, panX: 12, panY: 34 },
    });
    const file = { arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength) } as File;
    const parsed = await parseGimpshopProject(file);

    expect(parsed.manifest.layers[0]).toMatchObject({
      id: layer.id,
      rasterAsset: 'layers/raster-with-mask.png',
      maskAsset: 'masks/raster-with-mask.png',
    });
    expect(parsed.manifest.document.selection).toMatchObject({
      asset: 'selection.png',
      bounds: { x: 0, y: 0, w: 1, h: 1 },
      feather: 3,
      width: 1,
      height: 1,
    });
    expect(parsed.files['layers/raster-with-mask.png']).toEqual(rasterPixels.data);
    expect(parsed.files['masks/raster-with-mask.png']).toEqual(maskPixels.data);
    expect(parsed.files['selection.png']).toEqual(new Uint8Array([128, 128, 128, 255]));
    expect(parsed.viewport).toEqual({ zoom: 1.25, panX: 12, panY: 34 });
  });
});

describe('project annotations', () => {
  it('defaults an absent additive field for legacy version-1 archives', async () => {
    const archive = rewriteProjectArchive(await simpleProjectArchive(), (manifest) => {
      delete (manifest.document as { annotations?: unknown }).annotations;
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.manifest.version).toBe(2);
    expect(parsed.manifest.document.annotations).toEqual([]);
    expect(parsed.document.annotations).toEqual([]);
  });

  it('omits an empty annotation array, preserving the pre-annotation manifest shape', async () => {
    const archive = await simpleProjectArchive();
    const files = unzipSync(archive);
    const manifestText = strFromU8(files['manifest.json']!);
    const manifest = JSON.parse(manifestText) as MutableProjectManifest;

    expect(manifest.document).not.toHaveProperty('annotations');
    expect(manifestText).not.toContain('"annotations"');
  });

  it('round-trips document-coordinate annotation metadata without an archive version bump', async () => {
    const document = createDocument({
      annotations: [{
        id: 'annotation-review',
        x: 320.5,
        y: 180.25,
        text: 'Soften this transition before client review.',
        createdAt: 1_725_000_000_000,
      }],
      height: 600,
      name: 'Annotated layout',
      width: 800,
    });
    const archive = await createGimpshopArchive({
      document,
      readLayerPixels: () => null,
      readMaskPixels: () => null,
      viewport: { zoom: 1.5, panX: -24, panY: 48 },
    });
    const files = unzipSync(archive);
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as MutableProjectManifest;
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(manifest.version).toBe(2);
    expect(manifest.document.annotations).toEqual(document.annotations);
    expect(parsed.manifest.document.annotations).toEqual(document.annotations);
    expect(parsed.document.annotations).toEqual(document.annotations);
  });

  it('drops malformed annotation rows while preserving valid notes', () => {
    expect(parseAnnotations([
      { id: 'valid', x: 25, y: 75, text: 'Keep', createdAt: 1 },
      { id: 'valid', x: 1, y: 1, text: 'Duplicate', createdAt: 2 },
      { id: '', x: 1, y: 1, text: 'Empty id', createdAt: 3 },
      { id: 'bad-text', x: 1, y: 1, text: 7, createdAt: 3 },
      { id: 'bad-date', x: 1, y: 1, text: 'Bad date', createdAt: Number.NaN },
      { id: 'clamped', x: 120, y: -10, text: 'Clamp', createdAt: 4 },
    ], 100, 80)).toEqual([
      { id: 'valid', x: 25, y: 75, text: 'Keep', createdAt: 1 },
      { id: 'clamped', x: 100, y: 0, text: 'Clamp', createdAt: 4 },
    ]);
  });
});

describe('parseEffects', () => {
  it('preserves valid nodes and their params/enabled/opacity', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels', params: { gamma: 1.2 }, enabled: false, opacity: 0.5 },
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 'a', type: 'levels', enabled: false, opacity: 0.5 });
    expect(out[0].params).toEqual({ gamma: 1.2 });
  });

  it('defaults a missing opacity to 1 and clamps out-of-range opacity', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels' },
      { id: 'b', type: 'curves', opacity: 5 },
      { id: 'c', type: 'curves', opacity: -3 },
    ]);
    expect(out[0].opacity).toBe(1);
    expect(out[1].opacity).toBe(1);
    expect(out[2].opacity).toBe(0);
  });

  it('migrates legacy two-color Gradient Map nodes to their equivalent ramp', () => {
    const [node] = parseEffects([
      { id: 'legacy-gradient', type: 'gradient-map', params: { shadow: '#102030', highlight: '#e0d0c0', mix: 0.4 } },
    ]);
    expect(node?.params).toEqual({
      gradient: {
        stops: [
          { id: expect.stringMatching(/^gradient-v2-[0-9a-f]{8}-shadow$/), offset: 0, color: '#102030', opacity: 1 },
          { id: expect.stringMatching(/^gradient-v2-[0-9a-f]{8}-highlight$/), offset: 1, color: '#e0d0c0', opacity: 1 },
        ],
      },
    });
    expect(node?.opacity).toBe(0.4);
  });

  it('preserves a V1 archive Gradient Map under a maximal legacy effect id', async () => {
    const longId = 'g-'.repeat(64);
    const archive = rewriteProjectArchive(await simpleProjectArchive(), (manifest) => {
      manifest.version = 1;
      manifest.layers[0]!.effects = [{ id: longId, type: 'gradient-map', opacity: 0.5, params: { shadow: '#102030', highlight: '#e0d0c0', mix: 0.4 } }];
    });
    const parsed = await parseGimpshopProject(projectFile(archive));
    const node = parsed.document.layers[0]!.effects[0]!;
    const stops = ((node.params.gradient as { stops: Array<{ id: string; color: string; opacity: number }> }).stops);
    expect(node.opacity).toBe(0.2);
    expect(stops).toMatchObject([
      { color: '#102030', opacity: 1 },
      { color: '#e0d0c0', opacity: 1 },
    ]);
    expect(stops.map((stop) => stop.id)).toEqual([
      expect.stringMatching(/^gradient-v2-[0-9a-f]{8}-shadow$/),
      expect.stringMatching(/^gradient-v2-[0-9a-f]{8}-highlight$/),
    ]);
    expect(stops.every((stop) => stop.id.length <= 128)).toBe(true);
  });

  it('skips malformed nodes instead of dropping the whole list', () => {
    const out = parseEffects([
      { id: 'a', type: 'levels' },
      null,
      { type: 'curves' }, // missing id
      { id: 'd' }, // missing type
      'garbage',
      { id: 'e', type: 'curves' },
    ]);
    expect(out.map((n) => n.id)).toEqual(['a', 'e']);
  });

  it('returns [] for non-array input', () => {
    expect(parseEffects(undefined)).toEqual([]);
    expect(parseEffects({})).toEqual([]);
  });
});

describe('parseLayerStyles', () => {
  it('accepts every current LayerStyleType (guards the allowlist-drops-data bug)', () => {
    const allTypes: LayerStyleType[] = [
      'drop-shadow',
      'inner-shadow',
      'outer-glow',
      'inner-glow',
      'bevel-emboss',
      'stroke',
      'color-overlay',
      'gradient-overlay',
    ];
    const out = parseLayerStyles(allTypes.map((type, i) => ({ id: `s${i}`, type, params: {} })));
    expect(out.map((s) => s.type).sort()).toEqual([...allTypes].sort());
  });

  it('skips entries with unknown types but keeps valid neighbours', () => {
    const out = parseLayerStyles([
      { id: 's1', type: 'drop-shadow', params: {} },
      { id: 's2', type: 'not-a-style', params: {} },
      { id: 's3', type: 'stroke', params: {} },
    ]);
    expect(out.map((s) => s.type)).toEqual(['drop-shadow', 'stroke']);
  });

  it('only keeps primitive param values', () => {
    const out = parseLayerStyles([
      { id: 's1', type: 'drop-shadow', params: { opacity: 0.5, color: '#000', bad: { nested: true }, fn: () => 1 } },
    ]);
    expect(out[0].params).toEqual({ opacity: 0.5, color: '#000' });
  });

  it('returns [] for non-array input', () => {
    expect(parseLayerStyles(null)).toEqual([]);
  });

  it('generates missing ids, defaults enabled, and ignores non-record params', () => {
    const out = parseLayerStyles([
      { type: 'stroke', params: null },
      { id: 'disabled', type: 'inner-glow', enabled: false, params: { active: true } },
    ]);

    expect(out[0]).toMatchObject({ type: 'stroke', enabled: true, params: {} });
    expect(out[0]?.id).toMatch(/^style-/);
    expect(out[1]).toMatchObject({ id: 'disabled', enabled: false, params: { active: true } });
  });
});

describe('parseLayerColorLabel', () => {
  it('preserves known layer color labels', () => {
    expect(parseLayerColorLabel('red')).toBe('red');
    expect(parseLayerColorLabel('purple')).toBe('purple');
  });

  it('defaults missing or unknown labels to none', () => {
    expect(parseLayerColorLabel(undefined)).toBe('none');
    expect(parseLayerColorLabel('neon')).toBe('none');
  });
});

describe('parseProjectBlendMode', () => {
  it('preserves valid blend modes for ordinary layers', () => {
    expect(parseProjectBlendMode('raster', 'multiply')).toBe('multiply');
    expect(parseProjectBlendMode('group', 'legacy-screen')).toBe('legacy-screen');
  });

  it('preserves pass-through only for groups', () => {
    expect(parseProjectBlendMode('group', 'pass-through')).toBe('pass-through');
    expect(parseProjectBlendMode('raster', 'pass-through')).toBe('normal');
    expect(parseProjectBlendMode('adjustment', 'pass-through')).toBe('normal');
  });

  it('normalizes adjustment metadata to the mode its compositor path applies', () => {
    expect(parseProjectBlendMode('adjustment', 'multiply')).toBe('normal');
    expect(parseProjectBlendMode('adjustment', 'legacy-screen')).toBe('normal');
  });

  it('falls back to normal for missing or unknown blend modes', () => {
    expect(parseProjectBlendMode('group', undefined)).toBe('normal');
    expect(parseProjectBlendMode('raster', 'future-mode')).toBe('normal');
  });
});

describe('parseTextContent', () => {
  it('fills defaults for a minimal record', () => {
    const text = parseTextContent({ content: 'Hi' });
    expect(text?.content).toBe('Hi');
    expect(text?.fontSize).toBe(48);
    expect(text?.align).toBe('left');
    expect(text?.letterSpacing).toBe(0);
  });

  it('preserves explicit text tracking', () => {
    expect(parseTextContent({ content: 'Hi', letterSpacing: 1.25 })?.letterSpacing).toBe(1.25);
  });

  it('round-trips text boxes and fails closed to visible overflow for legacy text', () => {
    expect(parseTextContent({ content: 'Box', boxWidth: 320, boxHeight: 120, overflow: 'auto-fit' })).toMatchObject({
      boxWidth: 320, boxHeight: 120, overflow: 'auto-fit',
    });
    expect(parseTextContent({ content: 'Legacy', boxWidth: -3, overflow: 'future-value' })?.overflow).toBe('visible');
  });

  it('returns undefined when content is missing', () => {
    expect(parseTextContent({})).toBeUndefined();
    expect(parseTextContent(null)).toBeUndefined();
  });

  it('preserves explicit typography and bounds variable font axes', () => {
    expect(parseTextContent({
      content: 'Typeset',
      fontFamily: 'Source Sans 3',
      fontSize: 72,
      color: '#123456',
      align: 'center',
      bold: true,
      italic: true,
      fontWeight: 2_000,
      fontStretch: 20,
      letterSpacing: 2,
      lineHeight: 1.5,
      x: 12,
      y: 34,
    })).toMatchObject({
      align: 'center',
      bold: true,
      color: '#123456',
      fontFamily: 'Source Sans 3',
      fontSize: 72,
      fontStretch: 50,
      fontWeight: 1000,
      italic: true,
      letterSpacing: 2,
      lineHeight: 1.5,
      x: 12,
      y: 34,
    });
    expect(parseTextContent({ content: 'Narrow', align: 'right', fontWeight: -10, fontStretch: 300 })).toMatchObject({
      align: 'right',
      fontStretch: 200,
      fontWeight: 1,
    });
    expect(parseTextContent({ content: 'Legacy bold', bold: true, fontWeight: 'bold' })?.fontWeight).toBe(700);
  });

  it('sanitizes hostile fontFamily and color on layer and runs while preserving valid values', () => {
    const hostile = parseTextContent({
      content: 'Sale today',
      fontFamily: '</style><script>alert(1)</script>',
      color: 'red; background:url(https://evil.example)',
      runs: [
        {
          start: 0,
          end: 4,
          style: {
            fontFamily: 'Inter}body{display:none',
            color: '#fff; background-image: url(https://evil.example)',
          },
        },
        {
          start: 5,
          end: 10,
          style: {
            color: 'rgba(10, 20, 30, 0.5)',
            fontFamily: '"Helvetica Neue", Arial, sans-serif',
          },
        },
      ],
    });

    expect(hostile?.color).toBe('#ffffff');
    expect(hostile?.fontFamily).toBe('"\\3c /style>\\3c script>alert(1)\\3c /script>"');
    expect(hostile?.runs).toEqual([
      { start: 0, end: 4, style: { fontFamily: '"Inter}body{display:none"' } },
      { start: 5, end: 10, style: { color: 'rgba(10, 20, 30, 0.5)', fontFamily: '"Helvetica Neue", Arial, sans-serif' } },
    ]);

    const htmlCss = textLayerHtmlCss(hostile!, 'Promo');
    expect(htmlCss.match(/<\/style>/gi)).toHaveLength(1);
    expect(htmlCss).not.toContain('<script>');

    const legitimate = parseTextContent({
      content: 'Sale today',
      fontFamily: '"Helvetica Neue", Arial, sans-serif',
      color: 'rebeccapurple',
      runs: [
        { start: 0, end: 4, style: { fontFamily: '游ゴシック, sans-serif', color: 'rgb(10, 20, 30)' } },
        { start: 5, end: 10, style: { fontFamily: 'हिन्दी, sans-serif', color: 'hsl(210, 50%, 40%)' } },
      ],
    });
    expect(legitimate?.fontFamily).toBe('"Helvetica Neue", Arial, sans-serif');
    expect(legitimate?.color).toBe('rebeccapurple');
    expect(legitimate?.runs).toEqual([
      { start: 0, end: 4, style: { fontFamily: '游ゴシック, sans-serif', color: 'rgb(10, 20, 30)' } },
      { start: 5, end: 10, style: { fontFamily: 'हिन्दी, sans-serif', color: 'hsl(210, 50%, 40%)' } },
    ]);
  });

  it('opens colour and font values saved before the sanitizer without rewriting them', () => {
    const saved = parseTextContent({ content: 'Legacy', color: 'oklch(70% 0.1 200 / 0.8)', fontFamily: 'Inter,system-ui,sans-serif' });

    expect(saved?.color).toBe('oklch(70% 0.1 200 / 0.8)');
    expect(saved?.fontFamily).toBe('Inter,system-ui,sans-serif');
  });
});

describe('projectDownloadName', () => {
  it('gives a new file one ending, whatever the document name already ends in', () => {
    expect(projectDownloadName({ name: 'Retouch.gates' } as never)).toBe('Retouch.gates');
    expect(projectDownloadName({ name: 'Retouch.GIMPSHOP' } as never)).toBe('Retouch.gates');
    expect(projectDownloadName({ name: 'Retouch' } as never)).toBe('Retouch.gates');
    expect(projectDownloadName({ name: '' } as never)).toBe('Untitled.gates');
  });
});

describe('projectFileNamePreview', () => {
  it('keeps the ending somebody typed, the one from before the rename too', () => {
    expect(projectFileNamePreview('Retouch.gates')).toEqual({
      downloadName: 'Retouch.gates',
      note: 'Downloads as Retouch.gates',
    });
    expect(projectFileNamePreview('Retouch.gimpshop').downloadName).toBe('Retouch.gimpshop');
  });

  it('strips repeated project extensions before previewing the final download name', () => {
    expect(projectFileNamePreview('Retouch.gimpshop.gates')).toEqual({
      downloadName: 'Retouch.gates',
      note: 'Downloads as Retouch.gates',
    });
  });

  it('sanitizes unsupported filename characters', () => {
    expect(projectFileNamePreview('Hero: edit?')).toEqual({
      downloadName: 'Hero_ edit_.gates',
      note: 'Downloads as Hero_ edit_.gates',
    });
  });

  it('explains the blank-name fallback', () => {
    expect(projectFileNamePreview('   ')).toEqual({
      downloadName: 'Untitled.gates',
      note: 'Blank names download as Untitled.gates',
    });
  });
});

describe('project vector layer sidecar', () => {
  const VECTOR = {
    shapes: [{
      id: 'shape-1',
      path: {
        subpaths: [{
          closed: true,
          anchors: [
            { x: 0, y: 0, hOut: { x: 3, y: 0 } },
            { x: 10, y: 5, hIn: { x: 7, y: 5 } },
            { x: 0, y: 5 },
          ],
        }],
      },
      fill: { color: '#3b82f6', alpha: 1, enabled: true },
      stroke: { color: '#ececf0', alpha: 0.5, width: 2, enabled: true },
    }],
  };

  async function roundTrip(vector: unknown) {
    const layer = { ...createRasterLayer({ id: 'shape', name: 'Shape', width: 10, height: 5 }), vector };
    const document = createDocument({ name: 'Vector project', width: 20, height: 10, layers: [layer as never] });
    const archive = await createGimpshopArchive({
      document,
      encodePixels: async (pixels) => new Uint8Array(pixels.data),
      readLayerPixels: () => ({ width: 10, height: 5, data: new Uint8Array([1, 2, 3, 255]) }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });

    return parseGimpshopProject(projectFile(archive));
  }

  it('round-trips vector content additively, without a version bump', async () => {
    const parsed = await roundTrip(VECTOR);

    expect(parsed.manifest.version).toBe(2);
    expect(parsed.manifest.layers[0]?.vector).toEqual(VECTOR);
    expect(parsed.document.layers[0]?.vector).toEqual(VECTOR);
  });

  it('round-trips every DT6b style field through a real archive', async () => {
    const styled = {
      shapes: [{
        id: 'shape-1',
        path: VECTOR.shapes[0]!.path,
        fill: {
          color: '#3b82f6',
          alpha: 0.75,
          enabled: true,
          gradient: {
            kind: 'linear',
            angleDeg: 135,
            stops: [
              { offset: 0, color: '#ff0000', alpha: 1 },
              { offset: 0.5, color: '#00ff00', alpha: 0.5 },
              { offset: 0.5, color: '#0000ff', alpha: 0.5 },
              { offset: 1, color: '#ffffff', alpha: 0 },
            ],
          },
        },
        stroke: {
          color: '#ececf0',
          alpha: 0.5,
          width: 6,
          enabled: true,
          align: 'outside',
          cap: 'square',
          join: 'miter',
          miterLimit: 2.5,
          dash: { pattern: [8, 3, 1, 3], offset: -4 },
        },
      }],
    };
    const parsed = await roundTrip(styled);

    // Additive still: the new fields ride along without a version bump, and the
    // parity obligation is "nothing was dropped" — hence deep equality on the
    // whole sidecar rather than a spot check of one field.
    expect(parsed.manifest.version).toBe(2);
    expect(parsed.document.layers[0]?.vector).toEqual(styled);
  });

  it('drops the whole sidecar for a malformed DT6b style field rather than repairing it', async () => {
    const base = VECTOR.shapes[0]!;

    for (const shape of [
      { ...base, fill: { ...base.fill, gradient: { kind: 'linear', angleDeg: 0, stops: [{ offset: 0, color: '#fff', alpha: 1 }] } } },
      { ...base, fill: { ...base.fill, gradient: { kind: 'conic', angleDeg: 0, stops: [{ offset: 0, color: '#ffffff', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }] } } },
      { ...base, stroke: { ...base.stroke, align: 'middle' } },
      { ...base, stroke: { ...base.stroke, dash: { pattern: [0, 0], offset: 0 } } },
    ]) {
      const parsed = await roundTrip({ shapes: [shape] });

      expect(parsed.document.layers[0]?.vector).toBeUndefined();
    }
  });

  it('omits the field entirely for a layer with no vector content', async () => {
    const parsed = await roundTrip(undefined);

    expect(parsed.manifest.layers[0]?.vector).toBeUndefined();
    expect(parsed.document.layers[0]?.vector).toBeUndefined();
  });

  it('normalizes colors, clamps alpha and width, and collapses null handles on read', async () => {
    const parsed = await roundTrip({
      shapes: [{
        id: 'shape-1',
        path: { subpaths: [{ closed: false, anchors: [{ x: 1, y: 2, hIn: null }] }] },
        fill: { color: '#ABC', alpha: 9, enabled: true },
        stroke: { color: 'ffee00', alpha: -1, width: -4, enabled: false },
      }],
    });

    expect(parsed.document.layers[0]?.vector).toEqual({
      shapes: [{
        id: 'shape-1',
        path: { subpaths: [{ closed: false, anchors: [{ x: 1, y: 2 }] }] },
        fill: { color: '#aabbcc', alpha: 1, enabled: true },
        stroke: { color: '#ffee00', alpha: 0, width: 0, enabled: false },
      }],
    });
  });

  it('drops malformed persisted vector content instead of repairing it', async () => {
    for (const hostile of [
      'not-an-object',
      42,
      { shapes: 'nope' },
      { shapes: [{ id: '', path: { subpaths: [] }, fill: VECTOR.shapes[0]?.fill, stroke: VECTOR.shapes[0]?.stroke }] },
      { shapes: [{ id: 'a', path: { subpaths: [{ closed: true, anchors: [{ x: Number.NaN, y: 0 }] }] }, fill: VECTOR.shapes[0]?.fill, stroke: VECTOR.shapes[0]?.stroke }] },
      { shapes: [{ id: 'a', path: { subpaths: [] }, fill: { color: 'rebeccapurple', alpha: 1, enabled: true }, stroke: VECTOR.shapes[0]?.stroke }] },
    ]) {
      const parsed = await roundTrip(hostile);

      expect(parsed.document.layers[0]?.vector).toBeUndefined();
    }
  });

  it('keeps an empty shape list, which is a legitimate editing state', async () => {
    const parsed = await roundTrip({ shapes: [] });

    expect(parsed.document.layers[0]?.vector).toEqual({ shapes: [] });
  });
});

describe('rich text runs in .gimpshop archives', () => {
  const LEGACY_TEXT: TextContent = {
    align: 'center',
    bold: false,
    color: '#f0e0d0',
    content: 'Launch the thing now',
    fontFamily: 'Inter',
    fontSize: 20,
    fontStretch: 110,
    fontWeight: 500,
    italic: true,
    letterSpacing: 1.5,
    lineHeight: 1.2,
    overflow: 'auto-fit',
    x: 10,
    y: 5,
    boxWidth: 70,
    boxHeight: 30,
  };

  const HEADLINE_RUNS: readonly TextRun[] = [
    { start: 0, end: 6, style: { bold: true, fontSize: 48, fontWeight: 800 } },
    { start: 11, end: 16, style: { color: '#ff0044', fontFamily: 'Source Serif 4', letterSpacing: -0.5 } },
  ];

  function textDocument(text: TextContent) {
    const layer = createRasterLayer({ height: 50, id: 'text', name: 'Headline', width: 100 });
    layer.text = text;
    return createDocument({ height: 50, id: 'doc-runs', layers: [layer], name: 'Runs', width: 100 });
  }

  async function archiveDocument(document: Parameters<typeof createGimpshopArchive>[0]['document']): Promise<Uint8Array> {
    return createGimpshopArchive({
      document,
      encodePixels: async (source) => {
        const png = new PNG({ width: source.width, height: source.height });
        png.data = Buffer.from(source.data);
        return new Uint8Array(PNG.sync.write(png));
      },
      readLayerPixels: () => ({ data: new Uint8Array(100 * 50 * 4).fill(255), height: 50, width: 100 }),
      readMaskPixels: () => null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  }

  async function textArchive(text: TextContent): Promise<Uint8Array> {
    return archiveDocument(textDocument(text));
  }

  function manifestOf(archive: Uint8Array): MutableProjectManifest {
    return JSON.parse(strFromU8(unzipSync(archive)['manifest.json']!)) as MutableProjectManifest;
  }

  it('writes version 2 and no runs key for a single-style document', async () => {
    const archive = await textArchive(LEGACY_TEXT);
    const manifestText = strFromU8(unzipSync(archive)['manifest.json']!);

    expect(manifestOf(archive).version).toBe(2);
    expect(manifestText).not.toContain('"runs"');

    const parsed = await parseGimpshopProject(projectFile(archive));
    const text = parsed.document.layers[0]!.text!;

    expect(parsed.manifest.version).toBe(2);
    expect(text).toEqual(LEGACY_TEXT);
    expect('runs' in text).toBe(false);
  });

  /**
   * The migration guarantee is a fixed point on the parse boundary, not on an
   * arbitrary in-memory literal: `parseTextContent` rebuilds `TextContent` in
   * its own key order, so a hand-authored object and its parsed twin differ in
   * JSON key order while every value matches. Open-then-save is therefore what
   * "byte-identical modulo savedAt" means, and it is what a real re-save does.
   */
  async function reopenedManifest(archive: Uint8Array): Promise<MutableProjectManifest> {
    const parsed = await parseGimpshopProject(projectFile(archive));
    const manifest = manifestOf(await archiveDocument(parsed.document));
    delete (manifest as { savedAt?: unknown }).savedAt;
    return manifest;
  }

  it('re-saves a single-style document to a manifest identical to the original modulo savedAt', async () => {
    // The clause is "byte-identical **to the original** modulo savedAt", so the
    // original is what gets compared: a hand-authored legacy archive, opened and
    // written straight back out.
    const original = await textArchive(LEGACY_TEXT);
    const before = manifestOf(original);
    delete (before as { savedAt?: unknown }).savedAt;
    const after = await reopenedManifest(original);

    // Deep equality, not string equality: `parseTextContent` rebuilds
    // `TextContent` in its own key order, so the JSON bytes legitimately
    // reorder. Every value, every key, and the absence of `runs` must survive.
    expect(after).toEqual(before);
    expect(before.version).toBe(2);
    expect(after.version).toBe(2);
    expect(JSON.stringify(after)).not.toContain('"runs"');

    // And the writer is a fixed point from the second generation on, so key
    // order stops moving too.
    const reopened = await reopenedManifest(await archiveDocument(
      (await parseGimpshopProject(projectFile(original))).document,
    ));

    expect(JSON.stringify(reopened)).toBe(JSON.stringify(after));
  });

  it('parses a hand-authored version-1 and version-2 archive to a run-free TextContent', async () => {
    for (const version of [1, 2]) {
      const archive = rewriteProjectArchive(await textArchive(LEGACY_TEXT), (manifest) => {
        manifest.version = version;
      });
      const parsed = await parseGimpshopProject(projectFile(archive));

      expect(parsed.manifest.version).toBe(2);
      expect(parsed.document.layers[0]!.text).toEqual(LEGACY_TEXT);
    }
  });

  it('round-trips a multi-run document losslessly and bumps the archive to version 3', async () => {
    const archive = await textArchive({ ...LEGACY_TEXT, runs: HEADLINE_RUNS });

    expect(manifestOf(archive).version).toBe(3);

    const parsed = await parseGimpshopProject(projectFile(archive));
    const text = parsed.document.layers[0]!.text!;

    expect(parsed.manifest.version).toBe(3);
    expect(text.runs).toEqual(HEADLINE_RUNS);
    expect(text).toEqual({ ...LEGACY_TEXT, runs: HEADLINE_RUNS });
  });

  it('re-saves a round-tripped multi-run document to an identical manifest modulo savedAt', async () => {
    const rich = { ...LEGACY_TEXT, runs: HEADLINE_RUNS };
    const opened = await reopenedManifest(await textArchive(rich));
    const reopened = await reopenedManifest(await archiveDocument(
      (await parseGimpshopProject(projectFile(await textArchive(rich)))).document,
    ));

    expect(JSON.stringify(reopened)).toBe(JSON.stringify(opened));
    expect(opened.version).toBe(3);
  });

  it('refuses a version past the newest bump with a message naming the cause and the remedy', async () => {
    // A newer version must produce the forward-compatibility message.
    const archive = rewriteProjectArchive(await textArchive(LEGACY_TEXT), (manifest) => {
      manifest.version = 10;
    });

    await expect(parseGimpshopProject(projectFile(archive)))
      .rejects.toThrow(/newer build of .*reload/is);
  });

  it('tells a corrupt or foreign manifest a different story than a forward-version one', async () => {
    for (const version of [0, -1, 1.5, 'two']) {
      const archive = rewriteProjectArchive(await textArchive(LEGACY_TEXT), (manifest) => {
        (manifest as unknown as Record<string, unknown>).version = version;
      });

      // "Reload to update" is the wrong remedy for a file that never declared a
      // readable version in the first place; it sends the user to fix the wrong
      // thing.
      await expect(parseGimpshopProject(projectFile(archive)))
        .rejects.toThrow(/may be corrupt or not an? .* project/i);
    }
  });

  it('reads runs out of a version-2 archive rather than gating on the version number', async () => {
    // The conditional bump is a writer rule, not a reader invariant. IndexedDB
    // carries `Document` with no manifest and no version, so a pre-CS3a build
    // can pull a run-styled document out of recovery and write it into a V2
    // archive. Dropping the runs because the number says 2 would be exactly the
    // silent loss the bump exists to prevent.
    const archive = rewriteProjectArchive(await textArchive({ ...LEGACY_TEXT, runs: HEADLINE_RUNS }), (manifest) => {
      manifest.version = 2;
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.manifest.version).toBe(2);
    expect(parsed.document.layers[0]!.text!.runs).toEqual(HEADLINE_RUNS);
  });

  it('normalizes malformed runs rather than dropping the text sidecar', async () => {
    const archive = rewriteProjectArchive(await textArchive(LEGACY_TEXT), (manifest) => {
      (manifest.layers[0]!.text as Record<string, unknown>).runs = [
        { start: 11, end: 16, style: { italic: true } },
        { start: 0, end: 9_000, style: { bold: true } },
        { start: 4, end: 2, style: { bold: true } },
        { start: 2, end: 5, style: {} },
        'not a run',
      ];
    });
    const parsed = await parseGimpshopProject(projectFile(archive));
    const text = parsed.document.layers[0]!.text!;

    expect(text.content).toBe(LEGACY_TEXT.content);
    expect(text.runs).toEqual([{ start: 0, end: 20, style: { bold: true } }]);
  });

  it('drops the runs key entirely when no run survives normalization', async () => {
    const archive = rewriteProjectArchive(await textArchive(LEGACY_TEXT), (manifest) => {
      (manifest.layers[0]!.text as Record<string, unknown>).runs = [{ start: 9, end: 3, style: { bold: true } }];
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.document.layers[0]!.text).toEqual(LEGACY_TEXT);
  });

  it('parses runs through parseTextContent and omits the key for run-free records', () => {
    expect(parseTextContent({ content: 'Hi there', runs: [{ start: 0, end: 2, style: { bold: true } }] })?.runs)
      .toEqual([{ start: 0, end: 2, style: { bold: true } }]);
    expect(parseTextContent({ content: 'Hi there' })).not.toHaveProperty('runs');
    expect(parseTextContent({ content: 'Hi there', runs: 'nope' })).not.toHaveProperty('runs');
  });

  // ---- DT6a: paragraph and character typography ----

  const PARAGRAPHS: readonly TextParagraph[] = [
    { index: 0, style: { align: 'justify', firstLineIndent: 24 } },
    { index: 1, style: { spaceAfter: 12, spaceBefore: 18 } },
  ];
  const TWO_PARAGRAPH_TEXT: TextContent = { ...LEGACY_TEXT, content: 'Launch the thing\nnow, at last' };

  /**
   * The migration guarantee, proved rather than asserted.
   *
   * Not "the parsed text equals the literal" — that would pass just as happily
   * if the reader had invented `spaceBefore: 0` and the literal happened to be
   * compared loosely. The assertion is on the KEY SET: a pre-DT6a document must
   * come back carrying not one key it did not go in with, because a stamped-in
   * default is what turns the next save into a silent rewrite.
   */
  it('opens a pre-DT6a document without gaining a single DT6a key', async () => {
    for (const version of [1, 2, 3]) {
      const archive = rewriteProjectArchive(await textArchive(LEGACY_TEXT), (manifest) => {
        manifest.version = version;
      });
      const parsed = await parseGimpshopProject(projectFile(archive));
      const text = parsed.document.layers[0]!.text!;

      expect(Object.keys(text).sort()).toEqual(Object.keys(LEGACY_TEXT).sort());
      expect(text).toEqual(LEGACY_TEXT);
    }
  });

  it('keeps writing version 2 and 3 for documents with no DT6a typography', async () => {
    expect(manifestOf(await textArchive(LEGACY_TEXT)).version).toBe(2);
    expect(manifestOf(await textArchive({ ...LEGACY_TEXT, runs: HEADLINE_RUNS })).version).toBe(3);
    // Explicitly-stated pre-DT6a values are not typography: they say exactly
    // what an absent key says, so they must not move the corpus off V2.
    expect(manifestOf(await textArchive({
      ...LEGACY_TEXT, baselineShift: 0, caps: 'none', firstLineIndent: 0, spaceAfter: 0, spaceBefore: 0, strikethrough: false, underline: false,
    })).version).toBe(2);
  });

  it('round-trips paragraph styles losslessly and bumps the archive to version 4', async () => {
    const rich: TextContent = { ...TWO_PARAGRAPH_TEXT, paragraphs: PARAGRAPHS };
    const archive = await textArchive(rich);

    expect(manifestOf(archive).version).toBe(4);

    const parsed = await parseGimpshopProject(projectFile(archive));
    const text = parsed.document.layers[0]!.text!;

    expect(parsed.manifest.version).toBe(4);
    expect(text.paragraphs).toEqual(PARAGRAPHS);
    expect(text).toEqual(rich);
  });

  it('round-trips the four DT6a character fields at layer level and inside a run', async () => {
    const rich: TextContent = {
      ...LEGACY_TEXT,
      baselineShift: -4,
      caps: 'small',
      strikethrough: true,
      underline: true,
      runs: [{ start: 0, end: 6, style: { baselineShift: 9, caps: 'all', strikethrough: false, underline: false } }],
    };
    const archive = await textArchive(rich);

    expect(manifestOf(archive).version).toBe(4);

    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.document.layers[0]!.text).toEqual(rich);
  });

  it('bumps to version 4 for a justified layer that carries no paragraph entry at all', async () => {
    expect(manifestOf(await textArchive({ ...LEGACY_TEXT, align: 'justify' })).version).toBe(4);
    expect(manifestOf(await textArchive({ ...LEGACY_TEXT, spaceBefore: 8 })).version).toBe(4);
    expect(manifestOf(await textArchive({ ...LEGACY_TEXT, caps: 'all' })).version).toBe(4);
  });

  it('re-saves a round-tripped paragraph document to an identical manifest modulo savedAt', async () => {
    const rich: TextContent = { ...TWO_PARAGRAPH_TEXT, paragraphs: PARAGRAPHS, underline: true };
    const opened = await reopenedManifest(await textArchive(rich));
    const reopened = await reopenedManifest(await archiveDocument(
      (await parseGimpshopProject(projectFile(await textArchive(rich)))).document,
    ));

    expect(JSON.stringify(reopened)).toBe(JSON.stringify(opened));
    expect(opened.version).toBe(4);
  });

  it('reads paragraph typography out of a version-2 archive rather than gating on the version number', async () => {
    // Same writer-rule-not-reader-invariant argument as runs: IndexedDB carries
    // `Document` with no manifest, so a build that never looked can spread a
    // paragraph-styled layer into a V2 archive.
    const archive = rewriteProjectArchive(await textArchive({ ...TWO_PARAGRAPH_TEXT, paragraphs: PARAGRAPHS }), (manifest) => {
      manifest.version = 2;
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.manifest.version).toBe(2);
    expect(parsed.document.layers[0]!.text!.paragraphs).toEqual(PARAGRAPHS);
  });

  it('refuses out-of-range and off-enum DT6a values instead of clamping them', () => {
    const parsed = parseTextContent({
      content: 'Hi there',
      align: 'diagonal',
      baselineShift: 5_000,
      caps: 'title',
      firstLineIndent: Number.NaN,
      spaceAfter: -1,
      spaceBefore: 10_001,
      strikethrough: 'yes',
      underline: 1,
    })!;

    // Every one of these is absent, not present-at-its-limit. A clamped
    // `spaceBefore: 10000` would be 10000px of spacing the author never asked
    // for, which is a worse answer than none.
    for (const key of ['baselineShift', 'caps', 'firstLineIndent', 'spaceAfter', 'spaceBefore', 'strikethrough', 'underline']) {
      expect(parsed).not.toHaveProperty(key);
    }

    expect(parsed.align).toBe('left');
    expect(parseTextContent({ content: 'Hi there', align: 'justify' })!.align).toBe('justify');
  });

  it('drops paragraph entries that no longer address a paragraph of the content', async () => {
    const archive = rewriteProjectArchive(await textArchive(LEGACY_TEXT), (manifest) => {
      (manifest.layers[0]!.text as Record<string, unknown>).paragraphs = [
        // The fixture is a single paragraph, so ordinal 1 does not exist.
        { index: 1, style: { spaceBefore: 20 } },
        { index: 0.5, style: { spaceBefore: 20 } },
        { index: 0, style: { align: 'justify' } },
        'not a paragraph',
      ];
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.document.layers[0]!.text!.paragraphs).toEqual([{ index: 0, style: { align: 'justify' } }]);
  });

  it('drops the paragraphs key entirely when no entry survives normalization', async () => {
    const archive = rewriteProjectArchive(await textArchive(LEGACY_TEXT), (manifest) => {
      (manifest.layers[0]!.text as Record<string, unknown>).paragraphs = [{ index: 7, style: { spaceBefore: 4 } }];
    });
    const parsed = await parseGimpshopProject(projectFile(archive));

    expect(parsed.document.layers[0]!.text).toEqual(LEGACY_TEXT);
    expect(parsed.document.layers[0]!.text).not.toHaveProperty('paragraphs');
  });
});

describe('opaque embedded sources', () => {
  async function sourceArchive(): Promise<Uint8Array> {
    const layer = createRasterLayer({ id: 'source-layer', name: 'Preview', width: 1, height: 1, hasMask: true, offset: { x: 2, y: 3 } });
    layer.smartObject = { version: 1, name: 'Preview', originalSourceId: 'embedded-test' };
    const document = createDocument({ name: 'Sources', width: 1, height: 1, layers: [layer], originalEmbeddedSources: { 'embedded-test': new Blob([new Uint8Array([3, 4, 5])]) } });
    return createGimpshopArchive({ document, readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([2, 3, 4, 255]) }), readMaskPixels: () => ({ width: 1, height: 1, data: new Uint8Array([6, 7, 8, 9]) }), encodePixels: async (pixels) => new Uint8Array(pixels.data), viewport: { zoom: 1, panX: 0, panY: 0 } });
  }
  it('preserves opaque bytes and binding in a conditional v7 archive', async () => {
    const archive = await sourceArchive();
    expect(manifestVersion(archive)).toBe(7);
    const reopened = await parseGimpshopProject(projectFile(archive));
    expect(reopened.document.layers[0]!.smartObject?.originalSourceId).toBe('embedded-test');
    expect(reopened.document.layers[0]!.offset).toEqual({ x: 2, y: 3 });
    expect(reopened.document.layers[0]!.hasMask).toBe(true);
    expect([...reopened.files['layers/source-layer.png']!]).toEqual([2, 3, 4, 255]);
    expect([...reopened.files['masks/source-layer.png']!]).toEqual([6, 7, 8, 9]);
    expect([...new Uint8Array(await reopened.document.originalEmbeddedSources['embedded-test']!.arrayBuffer())]).toEqual([3, 4, 5]);
    expect((await parseGimpshopProject(projectFile(await simpleProjectArchive()))).document.originalEmbeddedSources).toEqual({});
  });
  it('keeps an original even when its preview marker is removed', async () => {
    const archive = await sourceArchive();
    const withoutMarker = rewriteProjectArchive(archive, (manifest) => { delete manifest.layers[0]!.smartObject; });
    const reopened = await parseGimpshopProject(projectFile(withoutMarker));
    expect(reopened.document.layers[0]!.smartObject).toBeUndefined();
    expect([...new Uint8Array(await reopened.document.originalEmbeddedSources['embedded-test']!.arrayBuffer())]).toEqual([3, 4, 5]);
  });
  it('refuses unmanifested binary entries before inflation', async () => {
    const archive = rewriteProjectArchive(await sourceArchive(), (_manifest, files) => { files['embedded-sources/embedded-rogue.bin'] = new Uint8Array([1]); });
    await expect(parseGimpshopProject(projectFile(archive))).rejects.toThrow(/embedded source/i);
  });
  it('enforces declared source size and aggregate before inflating binary entries', async () => {
    const source = await sourceArchive();
    const tooSmall = rewriteProjectArchive(source, manifest => { (manifest.document.originalEmbeddedSources as Array<Record<string, unknown>>)[0]!.size = 2; });
    await expect(parseGimpshopProject(projectFile(tooSmall))).rejects.toMatchObject({ code: 'entry-expanded-limit' });
    const tooLarge = rewriteProjectArchive(source, manifest => {
      const first = (manifest.document.originalEmbeddedSources as Array<Record<string, unknown>>)[0]!;
      first.size = 32 * 1024 * 1024;
      manifest.document.originalEmbeddedSources = [first, { ...first, id: 'embedded-second', asset: 'embedded-sources/embedded-second.bin' }, { ...first, id: 'embedded-third', asset: 'embedded-sources/embedded-third.bin' }];
    });
    await expect(parseGimpshopProject(projectFile(tooLarge))).rejects.toThrow(/embedded source/i);
  });
  it('refuses a malformed source-bearing marker before normalization', async () => {
    const archive = rewriteProjectArchive(await sourceArchive(), manifest => { (manifest.layers[0]!.smartObject as Record<string, unknown>).version = 0; });
    await expect(parseGimpshopProject(projectFile(archive))).rejects.toThrow(/embedded source/i);
  });
  it('refuses missing, corrupted, conflicting, or unsafe source entries', async () => {
    const source = await sourceArchive();
    const mutations: Array<(manifest: MutableProjectManifest, files: Record<string, Uint8Array>) => void> = [
      (_manifest, files) => { delete files['embedded-sources/embedded-test.bin']; },
      (_manifest, files) => { files['embedded-sources/embedded-test.bin']![0] = 9; },
      (manifest) => { const entries = manifest.document.originalEmbeddedSources as unknown[]; entries.push(entries[0]); },
      (manifest) => { const entries = manifest.document.originalEmbeddedSources as Array<Record<string, unknown>>; entries[0]!.asset = '../bad'; },
      (manifest) => { const entries = manifest.document.originalEmbeddedSources as Array<Record<string, unknown>>; entries[0]!.size = 2; },
      (manifest) => { const marker = manifest.layers[0]!.smartObject as Record<string, unknown>; marker.originalSourceId = 'embedded-missing'; },
    ];
    for (const mutation of mutations) await expect(parseGimpshopProject(projectFile(rewriteProjectArchive(source, mutation)))).rejects.toThrow(/embedded[- ]source/i);
  });
});


it('round-trips live mask properties and independent mask placement without changing the archive version', async () => {
  const archive = await simpleProjectArchive();
  const rewritten = rewriteProjectArchive(archive, manifest => {
    manifest.layers[0]!.maskProperties = { inverted: true, density: 0.35, feather: 14, offset: { x: -4, y: 8 } };
    manifest.layers[0]!.maskLinked = false;
  });
  const project = await parseGimpshopProject(projectFile(rewritten));
  expect(project.document.layers[0]!.maskProperties).toEqual({ inverted: true, density: 0.35, feather: 14, offset: { x: -4, y: 8 } });
  expect(project.document.layers[0]!.maskLinked).toBe(false);
});

it('rejects .gimpshop archives with duplicate entries, overlapping offsets, or bad CRC-32', async () => {
  const findCentralRecords = (bytes: Uint8Array): number[] => {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out: number[] = [];
    for (let at = 0; at + 4 <= bytes.byteLength; at += 1) {
      if (view.getUint32(at, true) === 0x02014b50) out.push(at);
    }
    return out;
  };

  const valid = await simpleProjectArchive();
  const baseFiles = unzipSync(valid);

  // 1. Duplicate manifest.json entry in central directory.
  const dup = zipSync({ ...baseFiles, 'manifest.jsoX': baseFiles['manifest.json']! });
  const dupRecords = findCentralRecords(dup);
  const dupView = new DataView(dup.buffer);
  const aliasRecord = dupRecords.find((at) => strFromU8(dup.subarray(at + 46, at + 46 + dupView.getUint16(at + 28, true))) === 'manifest.jsoX')!;
  dup.set(strToU8('manifest.json'), aliasRecord + 46);
  await expect(parseGimpshopProject(projectFile(dup))).rejects.toThrow(/contains the entry "manifest\.json" twice/);

  // 2. Overlapping central-directory offsets.
  const overlap = valid.slice();
  const overlapRecords = findCentralRecords(overlap);
  new DataView(overlap.buffer).setUint32(overlapRecords[1]! + 42, 0, true);
  await expect(parseGimpshopProject(projectFile(overlap))).rejects.toThrow(/damaged/i);

  // 3. Corrupted CRC-32.
  const badCrc = valid.slice();
  const crcRecords = findCentralRecords(badCrc);
  const crcView = new DataView(badCrc.buffer);
  crcView.setUint32(crcRecords[0]! + 16, (crcView.getUint32(crcRecords[0]! + 16, true) ^ 1) >>> 0, true);
  await expect(parseGimpshopProject(projectFile(badCrc))).rejects.toThrow(/damaged/i);
});


it('loads a mask with only inversion saved and defaults the other live properties', async () => {
  const archive = rewriteProjectArchive(await simpleProjectArchive(), manifest => { manifest.layers[0]!.maskProperties = { inverted: true }; });
  const project = await parseGimpshopProject(projectFile(archive));
  expect(project.document.layers[0]!.maskProperties).toEqual({ inverted: true, density: 1, feather: 0 });
});

describe('gimpshop.admission', () => {
  /** Real manifest bytes enter the production ZIP reader; no parser or decoder seam. */
  function projectWithEffects(effects: unknown[], replaceJson?: (json: string) => string): File {
    const json = JSON.stringify({
      format: 'gimpshop-web', version: 1, savedAt: '2026-09-10T00:00:00.000Z',
      document: { id: 'doc', name: 'Admission', width: 1, height: 1, dpi: 72, guides: [], revision: 1 },
      viewport: { zoom: 1, panX: 0, panY: 0 },
      layers: [{ id: 'layer', name: 'Group', type: 'group', size: { w: 1, h: 1 }, offset: { x: 0, y: 0 }, effects }],
    });
    const archive = zipSync({ 'manifest.json': strToU8(replaceJson ? replaceJson(json) : json) });
    return { size: archive.byteLength, arrayBuffer: async () => archive.slice().buffer } as File;
  }

  const malformedParams: Array<[string, string, unknown]> = [
    ['null params', 'levels', null],
    ['array params', 'levels', []],
    ['primitive params', 'levels', true],
    ['null channel', 'levels', { levels: { ...defaultLevelsMap(), value: null } }],
    ['empty channel', 'levels', { levels: { ...defaultLevelsMap(), red: {} } }],
    ['wrong boolean', 'levels', { levels: { ...defaultLevelsMap(), alpha: { ...defaultLevelsMap().alpha, clampOutput: 'false' } } }],
    ['wrong numeric primitive', 'levels', { levels: { ...defaultLevelsMap(), green: { ...defaultLevelsMap().green, gamma: '1' } } }],
    ['scalar in place of levels', 'levels', { levels: 1 }],
    ['null curve point', 'curves', { curves: { ...defaultCurveMap(), blue: [null, { x: 1, y: 1 }] } }],
    ['gradient color array', 'gradient-map', { gradient: { stops: [{ ...defaultGradientRamp().stops[0], color: ['#112233'] }, defaultGradientRamp().stops[1]] } }],
    ['mixed numeric array', 'hue-saturation', { hue: [0, 0, 0, false, 0, 0, 0] }],
    ['short numeric array', 'color-balance', { cyanRed: [0, 0] }],
    ['scalar in place of array', 'hue-saturation', { hue: 0 }],
    ['wrong scalar', 'exposure', { exposure: true }],
    ['wrong checkbox', 'color-balance', { preserveLuminosity: 'false' }],
    ['wrong choice', 'levels', { space: 1 }],
    ['wrong color', 'color-fill', { color: 1 }],
    ['arbitrary legacy record', 'levels', { extra: { unsupported: true } }],
    ['invalid migrated ramp', 'gradient-map', { shadow: 'bad-color', highlight: '#ffffff' }],
  ];

  describe('native project adjustment admission', () => {
    it('rejects unknown operations with the project refusal before rendering', async () => {
      await expect(parseGimpshopProject(projectWithEffects([{ id: 'effect', type: 'future-operation', params: {} }])))
        .rejects.toThrow(projectEffectAdmissionCopy.unsupportedOperation);
    });

    it.each(malformedParams)('rejects %s with the project parameter refusal', async (_label, type, params) => {
      await expect(parseGimpshopProject(projectWithEffects([{ id: 'effect', type, params }])))
        .rejects.toThrow(projectEffectAdmissionCopy.malformedParams);
    });

    it.each(['1e400', '-1e400'])('rejects non-finite JSON number %s in a levels channel', async (number) => {
      const levels = { ...defaultLevelsMap(), value: { ...defaultLevelsMap().value, gamma: 'OVERFLOW' } };
      const file = projectWithEffects([{ id: 'effect', type: 'levels', params: { levels } }],
        (json) => json.replace('"OVERFLOW"', number));
      await expect(parseGimpshopProject(file)).rejects.toThrow(projectEffectAdmissionCopy.malformedParams);
    });

    it('rejects non-finite legacy numeric fields and arrays before typed node construction', () => {
      for (const value of [NaN, Infinity, -Infinity, [0, NaN], [Infinity]]) {
        expect(() => parseEffects([{ id: 'effect', type: 'levels', params: { legacy: value } }]))
          .toThrow(projectEffectAdmissionCopy.malformedParams);
      }
    });

    it('loads every current operation including nested maps and hidden seeds', async () => {
      const nodes = OP_DEFINITIONS.map((definition) => createAdjustmentNode(definition.type));
      const project = await parseGimpshopProject(projectWithEffects(nodes));
      expect(project.document.layers[0]!.effects).toEqual(nodes.map((node) => node.type === '3d-lut'
        ? { ...node, enabled: false, disabledReason: 'missing-lut-asset' } : node));
    });

    it('reopens a background fill with the map of its floor shadow exactly as saved', async () => {
      const shadow = Uint8Array.from({ length: 64 * 48 }, (_, i) => i % 64 > 20 && i % 64 < 50 && i > 64 * 30 ? i % 200 : 0);
      const node: AdjustmentNode = { id: 'fill', type: 'color-fill', enabled: true, opacity: 1, params: { color: '#ffffff', opacity: 1, subjectSafeMask: true, ...floorShadowParams(64, 48, shadow) } };
      const project = await parseGimpshopProject(projectWithEffects([node]));
      expect(project.document.layers[0]!.effects).toEqual([node]);
      expect(readFloorShadow(project.document.layers[0]!.effects[0]!.params)).not.toBeNull();
    });

    it('preserves legacy defaults, scalar fields, gradient migration and dynamic LUT strings', () => {
      const [levels, gradient, lut] = parseEffects([
        { id: 'levels', type: 'levels', params: { gamma: 1.2 } },
        { id: 'gradient', type: 'gradient-map', params: { shadow: '#112233', highlight: '#ddeeff', mix: 0.4 }, opacity: 0.5 },
        { id: 'lut', type: '3d-lut', params: { assetId: 'local-asset', digest: 'local-digest' } },
      ]);
      expect(levels).toMatchObject({ params: { gamma: 1.2 }, enabled: true, opacity: 1 });
      expect(gradient?.opacity).toBe(0.2);
      expect(gradient?.params.gradient).toMatchObject({ stops: [{ color: '#112233' }, { color: '#ddeeff' }] });
      expect(lut?.params).toEqual({ assetId: 'local-asset', digest: 'local-digest' });
      expect(parseEffects([{ id: 'missing', type: 'levels' }])[0]?.params).toEqual({});
    });
  });
});

describe('gimpshop.archiveCompression', () => {
  /**
   * `pngWriter.ts` justifies its per-scanline adaptive-filtering pass with
   * "archives store these entries uncompressed", and `openRaster.ts` has always
   * honoured that by tagging its PNG entries `{ level: 0 }`. This file is the
   * gate that makes the same claim true of the `.gimpshop` writer: a finished PNG
   * is a zlib stream, so running the archive's DEFLATE over it again is a full
   * high-entropy scan on the main thread for no size gain.
   *
   * These assertions read the ZIP central directory rather than the inflated
   * bytes, because the defect is invisible after inflation — a double-deflated
   * archive round-trips perfectly, it just costs multiples of the time to write.
   */

  const ZIP_METHOD_STORE = 0;
  const ZIP_METHOD_DEFLATE = 8;
  const END_OF_CENTRAL_DIRECTORY = 0x0605_4b50;
  const CENTRAL_DIRECTORY_ENTRY = 0x0201_4b50;

  /**
   * Maps every archive entry to its ZIP compression method, walking the central
   * directory the way any ZIP reader does. Deliberately hand-rolled: fflate's
   * `unzipSync` inflates and then discards the method, which is the one field
   * this test exists to inspect.
   */
  function entryCompressionMethods(archive: Uint8Array): Map<string, number> {
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    let eocd = -1;

    for (let offset = archive.byteLength - 22; offset >= 0; offset -= 1) {
      if (view.getUint32(offset, true) === END_OF_CENTRAL_DIRECTORY) {
        eocd = offset;
        break;
      }
    }

    if (eocd < 0) {
      throw new Error('Archive has no end-of-central-directory record.');
    }

    const count = view.getUint16(eocd + 10, true);
    const methods = new Map<string, number>();
    let cursor = view.getUint32(eocd + 16, true);

    for (let index = 0; index < count; index += 1) {
      if (view.getUint32(cursor, true) !== CENTRAL_DIRECTORY_ENTRY) {
        throw new Error(`Central directory entry ${index.toString()} has a bad signature.`);
      }

      const method = view.getUint16(cursor + 10, true);
      const nameLength = view.getUint16(cursor + 28, true);
      const extraLength = view.getUint16(cursor + 30, true);
      const commentLength = view.getUint16(cursor + 32, true);
      const name = new TextDecoder().decode(archive.subarray(cursor + 46, cursor + 46 + nameLength));

      methods.set(name, method);
      cursor += 46 + nameLength + extraLength + commentLength;
    }

    return methods;
  }

  /** Photo-shaped bytes: a flat fill deflates to nothing and would hide the defect. */
  function noisyPixels(width: number, height: number, seedValue: number): Uint8Array {
    const data = new Uint8Array(width * height * 4);
    let seed = seedValue >>> 0 || 1;

    for (let index = 0; index < data.length; index += 4) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      seed >>>= 0;
      data[index] = seed & 0xff;
      data[index + 1] = (seed >>> 8) & 0xff;
      data[index + 2] = (seed >>> 16) & 0xff;
      data[index + 3] = 255;
    }

    return data;
  }

  function projectFile(archive: Uint8Array): File {
    return {
      arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
      size: archive.byteLength,
    } as File;
  }

  function parkedSelection(): SavedSelection {
    const mask = new Float32Array(8 * 8);
    mask[27] = 1;
    mask[28] = 0.5;

    return createSavedSelection({
      id: 'saved-1',
      name: 'Sky',
      selection: createSelectionFromMask(8, 8, mask, 1),
    })!;
  }

  /**
   * One archive carrying every entry kind the writer can emit: raster PNG, mask
   * PNG, selection PNG, composite PNG, an ICC profile, a 3D LUT payload, a parked
   * selection blob and the JSON manifest. Uses the production PNG encoder — the
   * `encodePixels` seam would let a fake return incompressible junk and make the
   * STORE/DEFLATE distinction meaningless.
   */
  async function everyAssetKindArchive(): Promise<Uint8Array> {
    const profile = new Uint8Array(512);
    profile.set([0, 0, 2, 0, 97, 99, 115, 112]);
    const lut = await createLutAsset('lut-1', {
      title: 'Teal',
      size: 2,
      domainMin: [0, 0, 0],
      domainMax: [1, 1, 1],
      data: new Float32Array(24).fill(0.25),
    });
    const layer = createRasterLayer({ id: 'base', name: 'Base', width: 8, height: 8, hasMask: true });
    const mask = new Float32Array(8 * 8).fill(1);
    const document = {
      ...createDocument({
        colorSettings: createDocumentColorSettings({
          byteLength: profile.length,
          colorSpace: 'RGB',
          fingerprint: 'abcd1234',
          name: 'Source profile',
          pcs: 'XYZ',
          source: 'embedded',
          version: '4.3.0',
        }),
        embeddedColorProfile: profile,
        height: 8,
        layers: [layer],
        lutAssets: { [lut.id]: lut },
        name: 'Compression project',
        width: 8,
      }),
      selection: createSelectionFromMask(8, 8, mask, 0),
    };

    return createGimpshopArchive({
      document,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: 8, height: 8, data: noisyPixels(8, 8, 0x9e37) }),
      readMaskPixels: () => ({ width: 8, height: 8, data: noisyPixels(8, 8, 0x1234) }),
      compositePixels: { width: 8, height: 8, data: noisyPixels(8, 8, 0x5bf0) },
      savedSelections: [parkedSelection()],
    });
  }

  describe('.gimpshop archive entry compression', () => {
    it('stores already-deflated PNG entries and keeps DEFLATE for entries that are not pre-compressed', async () => {
      const methods = entryCompressionMethods(await everyAssetKindArchive());
      const png = [...methods.keys()].filter((name) => name.endsWith('.png'));

      // Guards the fixture itself: a regression that stopped emitting an asset
      // kind would otherwise make the STORE assertion below vacuously true.
      expect(png.sort()).toEqual(['composite.png', 'layers/base.png', 'masks/base.png', 'selection.png']);

      for (const name of png) {
        expect({ name, method: methods.get(name) }).toEqual({ name, method: ZIP_METHOD_STORE });
      }

      for (const name of ['manifest.json', 'profiles/source.icc', 'luts/', 'selections/']) {
        const entry = [...methods.keys()].find((candidate) => candidate.startsWith(name));

        expect(entry).toBeDefined();
        expect({ name, method: methods.get(entry!) }).toEqual({ name, method: ZIP_METHOD_DEFLATE });
      }
    });

    it('round-trips a stored archive and a legacy fully-deflated one to identical pixels', async () => {
      const stored = await everyAssetKindArchive();

      // Exactly what the pre-fix writer emitted: same entries, same bytes, every
      // one of them run through the archive's level-6 DEFLATE.
      const legacy = zipSync(unzipSync(stored), { level: 6 });
      const legacyMethods = entryCompressionMethods(legacy);

      expect(legacyMethods.get('layers/base.png')).toBe(ZIP_METHOD_DEFLATE);

      const fromStored = await parseGimpshopProject(projectFile(stored));
      const fromLegacy = await parseGimpshopProject(projectFile(legacy));

      for (const asset of ['layers/base.png', 'masks/base.png', 'selection.png', 'composite.png']) {
        expect(fromStored.files[asset]).toBeDefined();
        // Both directions: today's reader opens a stored archive, and an archive
        // already on a user's disk from the deflating writer still opens.
        expect(fromLegacy.files[asset]).toEqual(fromStored.files[asset]);
        expect(unzipSync(stored)[asset]).toEqual(fromStored.files[asset]);
      }

      expect(fromLegacy.document.embeddedColorProfile).toEqual(fromStored.document.embeddedColorProfile);
      expect(fromLegacy.document.lutAssets['lut-1']?.digest).toBe(fromStored.document.lutAssets['lut-1']?.digest);
      expect(fromLegacy.savedSelections[0]?.data).toEqual(fromStored.savedSelections[0]?.data);
      expect(fromStored.compositeAsset).toBe('composite.png');
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.resetModules();
    });

    it('encodes .gimpshop PNG entries in parallel via exportEncodePool exactPng workers with bit-identical straight-alpha output', async () => {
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
      vi.resetModules();

      const { exportEncodePool } = await import('@/lib/export/encoderWorker');
      try {
        const { createGimpshopArchive: createArchiveInWorker } = await import('./gimpshop');
        const bottom = createRasterLayer({ id: 'l1', name: 'Bottom', width: 2, height: 1 });
        const top = createRasterLayer({ id: 'l2', name: 'Top', width: 2, height: 1 });
        const doc = createDocument({ name: 'Worker save', width: 2, height: 1, layers: [bottom, top] });
        const lowAlphaPixels = { width: 2, height: 1, data: new Uint8Array([200, 100, 37, 1, 10, 20, 30, 255]) };
        const topPixels = { width: 2, height: 1, data: new Uint8Array([50, 60, 70, 2, 80, 90, 100, 255]) };

        const archive = await createArchiveInWorker({
          document: doc,
          viewport: { zoom: 1, panX: 0, panY: 0 },
          readLayerPixels: (layer) => (layer.id === 'l1' ? lowAlphaPixels : topPixels),
          readMaskPixels: () => null,
          compositePixels: lowAlphaPixels,
        });

        expect(dispatched).toHaveLength(3);
        expect(dispatched.every((call) => call.exactPng === true && (call.transfer?.length ?? 0) === 0)).toBe(true);
        expect(maxConcurrent).toBeGreaterThanOrEqual(2);
        expect(lowAlphaPixels.data.byteLength).toBe(8);

        const methods = entryCompressionMethods(archive);
        expect(methods.get('layers/l1.png')).toBe(ZIP_METHOD_STORE);
        expect(methods.get('layers/l2.png')).toBe(ZIP_METHOD_STORE);
        expect(methods.get('composite.png')).toBe(ZIP_METHOD_STORE);

        const extracted = unzipSync(archive);
        expect(extracted['layers/l1.png']).toEqual(encodeRgba8Png(lowAlphaPixels));
        expect(extracted['layers/l2.png']).toEqual(encodeRgba8Png(topPixels));
        expect(extracted['composite.png']).toEqual(encodeRgba8Png(lowAlphaPixels));

        // Ordinary save (no compositePixels, matching File -> Save Project) produces byte-for-byte
        // identical archive contents to the synchronous encodeRgba8Png baseline and writes no composite.png.
        const fixedNow = new Date('2026-12-01T12:00:00.000Z');
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(fixedNow);
        try {
          const ordinaryWorker = await createArchiveInWorker({
            document: doc,
            viewport: { zoom: 1, panX: 0, panY: 0 },
            readLayerPixels: (layer) => (layer.id === 'l1' ? lowAlphaPixels : topPixels),
            readMaskPixels: () => null,
          });
          const ordinarySync = await createArchiveInWorker({
            document: doc,
            viewport: { zoom: 1, panX: 0, panY: 0 },
            readLayerPixels: (layer) => (layer.id === 'l1' ? lowAlphaPixels : topPixels),
            readMaskPixels: () => null,
            encodePixels: async (pixels) => encodeRgba8Png(pixels),
          });
          expect(ordinaryWorker).toEqual(ordinarySync);
          expect(unzipSync(ordinaryWorker)['composite.png']).toBeUndefined();
        } finally {
          vi.useRealTimers();
        }
      } finally {
        exportEncodePool().dispose();
      }
    });
  });
});

describe('gimpshop.canvasio', () => {
  function archiveFile(bytes: Uint8Array, name = 'project.gimpshop'): File {
    return {
      name,
      type: 'application/x-gimpshop',
      size: bytes.byteLength,
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    } as File;
  }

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

  describe('.gimpshop and .gimpshoproj round-trip edge cases', () => {
    it('.gimpshoproj archive written for handle filenames with leading-space dots or NUL can be reopened by openProjectArchive', async () => {
      // sanitizePathSegment used to strip leading dots before trimming and kept NUL, so `"  .."` became `".."`
      // and `"photo\0.png"` kept `\0`: writing succeeded, then safeArchiveEntryPath refused the archive on open.
      for (const oddFileName of ['  ..', ' . ', 'photo\u0000.png']) {
        const built = await buildPreparedProjectArchive(
          { name: 'Portable Test', createdAt: 1_700_000_000_000, updatedAt: 1_700_000_000_000 },
          (async function* () {
            yield {
              document: {
                id: 'doc-1',
                title: 'Odd file',
                width: 2,
                height: 2,
                layerCount: 1,
                addedAt: 1_700_000_000_000,
                sourceKind: 'handle' as const,
              },
              bytes: new Uint8Array([1, 2, 3, 4]),
              fileName: oddFileName,
            };
          })(),
        );
        const opened = await openProjectArchive(built.archive);
        expect(opened.manifest.documents).toHaveLength(1);
      }
    });

    it('parseGimpshopProject rejects a raster layer whose manifest omits rasterAsset (null)', async () => {
      const layer = createRasterLayer({ id: 'layer-1', name: 'Photo', width: 4, height: 4 });
      const doc = createDocument({ id: 'doc-1', name: 'Damaged', width: 4, height: 4, layers: [layer] });
      const archive = await createGimpshopArchive({
        document: doc,
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => solidPixels(4, 4, [10, 20, 30, 255]),
        readMaskPixels: () => null,
      });
      const parsed = await parseGimpshopProject(archiveFile(archive));
      const damagedManifest = {
        ...parsed.manifest,
        layers: parsed.manifest.layers.map((entry) => ({ ...entry, rasterAsset: null })),
      };
      const damagedZip = zipSync({ 'manifest.json': strToU8(JSON.stringify(damagedManifest)) });
      await expect(parseGimpshopProject(archiveFile(damagedZip))).rejects.toThrow(/missing its raster asset/i);
    });

    it('round-trips a zero-layer empty document and re-saves identically', async () => {
      const emptyDoc = createDocument({
        id: 'doc-empty',
        name: 'Empty Canvas',
        width: 1,
        height: 1,
        dpi: 72,
        layers: [],
        activeLayerId: null,
      });
      const firstArchive = await createGimpshopArchive({
        document: emptyDoc,
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => null,
        readMaskPixels: () => null,
      });
      const first = await parseGimpshopProject(archiveFile(firstArchive));
      expect(first.document.layers).toEqual([]);
      expect(first.document.activeLayerId).toBeNull();
      expect(first.document.width).toBe(1);
      expect(first.document.height).toBe(1);

      const secondArchive = await createGimpshopArchive({
        document: first.document,
        viewport: first.viewport,
        readLayerPixels: () => null,
        readMaskPixels: () => null,
      });
      const second = await parseGimpshopProject(archiveFile(secondArchive));
      expect({ ...second.manifest, savedAt: '' }).toEqual({ ...first.manifest, savedAt: '' });
    });

    it('preserves zero-opacity layers, negative offsets, odd Unicode names, and caps saved selections cleanly', async () => {
      const group = createGroupLayer({
        id: 'g-1',
        name: '  Café / <Group> "1" 🎨  ',
        width: 10,
        height: 10,
        opacity: 0,
        visible: false,
      });
      const layer = createRasterLayer({
        id: 'l-1',
        name: 'Layer <A> & "B"',
        width: 1,
        height: 1,
        offset: { x: -250, y: -120 },
        opacity: 0,
        parentId: 'g-1',
      });
      const doc: Document = createDocument({
        id: 'doc-odd',
        name: 'Café / 100% <test> "quoted" 🎨',
        width: 10,
        height: 10,
        layers: [group, layer],
        activeLayerId: layer.id,
      });
      const extraSelections: SavedSelection[] = Array.from(
        { length: MAX_SAVED_SELECTIONS_PER_DOCUMENT + 2 },
        (_, index) => ({
          id: `sel-${index.toString()}`,
          name: `Selection #${index.toString()} <&>`,
          width: 10,
          height: 10,
          feather: 0,
          bounds: { x: 0, y: 0, w: 2, h: 2 },
          encoding: 'raw8' as const,
          data: new Uint8Array([255, 128, 64, 0]),
        }),
      );

      const archive = await createGimpshopArchive({
        document: doc,
        viewport: { zoom: 0.5, panX: -50, panY: 25 },
        readLayerPixels: () => solidPixels(1, 1, [255, 0, 128, 255]),
        readMaskPixels: () => null,
        savedSelections: extraSelections,
      });
      const parsed = await parseGimpshopProject(archiveFile(archive));
      expect(parsed.document.name).toBe('Café / 100% <test> "quoted" 🎨');
      expect(parsed.document.layers[0]!.opacity).toBe(0);
      expect(parsed.document.layers[0]!.visible).toBe(false);
      expect(parsed.document.layers[1]!.offset).toEqual({ x: -250, y: -120 });
      expect(parsed.document.layers[1]!.opacity).toBe(0);
      expect(parsed.savedSelections).toHaveLength(MAX_SAVED_SELECTIONS_PER_DOCUMENT);
      expect(parsed.savedSelections[0]!.name).toBe('Selection #0 <&>');
    });
  });
});

describe('gimpshop.deep', () => {
  const W = 8;
  const H = 4;

  function deepDoc() {
    const layer = createRasterLayer({ id: 'deep', name: 'Deep', width: W, height: H });
    return createDocument({ id: 'doc-deep', name: 'Deep', width: W, height: H, layers: [layer], activeLayerId: layer.id });
  }

  function halfRamp(): Uint16Array {
    const data = new Uint16Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) {
      data[i * 4] = 0x3000 + i * 17;
      data[i * 4 + 1] = 0x3400;
      data[i * 4 + 2] = 0x3800;
      data[i * 4 + 3] = 0x3c00;
    }
    return data;
  }

  const rgba8 = () => ({ width: W, height: H, data: new Uint8Array(W * H * 4).fill(200) });
  const file = (bytes: Uint8Array, name = 'deep.gimpshop') => new File([bytes as Uint8Array<ArrayBuffer>], name);

  type LooseManifest = { version: number; layers: Array<Record<string, unknown>> };

  function rewriteManifest(archive: Uint8Array, change: (manifest: LooseManifest, entries: Record<string, Uint8Array>) => void): Uint8Array {
    const entries = unzipSync(archive);
    const manifest = JSON.parse(strFromU8(entries['manifest.json']!)) as LooseManifest;
    change(manifest, entries);
    return zipSync({ ...entries, 'manifest.json': strToU8(JSON.stringify(manifest)) });
  }

  async function deepArchive(withComposite = false): Promise<Uint8Array> {
    return createGimpshopArchive({
      document: deepDoc(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: rgba8,
      readLayerDeepPixels: () => ({ format: 'rgba16f-half', width: W, height: H, data: halfRamp() }),
      readMaskPixels: () => null,
      ...(withComposite ? { compositePixels: rgba8() } : {}),
    });
  }

  describe('V8 deep raster layers always carry an 8-bit fallback (review F2)', () => {
    it('refuses to write a deep-only raster layer that has no 8-bit pixels', async () => {
      await expect(createGimpshopArchive({
        document: deepDoc(),
        viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => null,
        readLayerDeepPixels: () => ({ format: 'rgba16f-half', width: W, height: H, data: halfRamp() }),
        readMaskPixels: () => null,
      })).rejects.toThrow(/Unable to read pixels for layer "Deep"/);
    });

    it('refuses to open a V8 deep layer whose 8-bit raster asset is missing, instead of opening it blank', async () => {
      const deepOnly = rewriteManifest(await deepArchive(), (manifest, entries) => {
        manifest.layers[0]!.rasterAsset = null;
        delete entries['layers/deep.png'];
      });
      await expect(parseGimpshopProject(file(deepOnly))).rejects.toThrow(/deep raster/i);
      await expect(syncArchiveToSnapshot(rewriteManifest(await deepArchive(true), (manifest, entries) => {
        manifest.layers[0]!.rasterAsset = null;
        delete entries['layers/deep.png'];
      }))).rejects.toThrow(/deep raster/i);
    });

    it('a written V8 deep layer reopens through the 8-bit readers with pixels, and keeps its deep asset', async () => {
      const archive = await deepArchive(true);
      const parsed = await parseGimpshopProject(file(archive));
      expect(parsed.manifest.version).toBe(8);
      expect(parsed.manifest.layers[0]?.rasterAsset).toBe('layers/deep.png');
      expect(readProjectDeepRasterAsset(parsed, parsed.manifest.layers[0]!.deepRasterAsset!).data).toEqual(halfRamp());
      const snapshot = await syncArchiveToSnapshot(archive);
      expect(snapshot.layerPixels.has('deep')).toBe(true);
      expect(snapshot.layerPixels.get('deep')!.data[0]).toBe(200);
    });
  });

  describe('deep raster declarations are validated strictly (review F4)', () => {
    it('parseDeepLayerFields refuses an empty, null or non-string asset and a missing format once either field is present', () => {
      expect(parseDeepLayerFields('raster', undefined, undefined)).toEqual({});
      expect(() => parseDeepLayerFields('raster', '', undefined)).toThrow(/invalid deep raster declaration/i);
      expect(() => parseDeepLayerFields('raster', 42, undefined)).toThrow(/invalid deep raster declaration/i);
      expect(() => parseDeepLayerFields('raster', null, null)).toThrow(/invalid deep raster declaration/i);
      expect(() => parseDeepLayerFields('raster', 'layers/x.deep.bin', undefined)).toThrow(/invalid deep raster declaration/i);
      expect(() => parseDeepLayerFields('raster', undefined, 'rgba16f-half')).toThrow(/invalid deep raster declaration/i);
      expect(() => parseDeepLayerFields('text', 'layers/x.deep.bin', 'rgba16f-half')).toThrow(/invalid deep raster declaration/i);
      expect(parseDeepLayerFields('raster', 'layers/x.deep.bin', 'rgba16f-half'))
        .toEqual({ deepRasterAsset: 'layers/x.deep.bin', deepRasterFormat: 'rgba16f-half' });
    });

    it('refuses a V8 manifest whose layer declares deepRasterAsset "" with no format', async () => {
      const corrupt = rewriteManifest(await deepArchive(), (manifest, entries) => {
        manifest.layers[0]!.rasterAsset = null;
        manifest.layers[0]!.deepRasterAsset = '';
        delete manifest.layers[0]!.deepRasterFormat;
        delete entries['layers/deep.png'];
      });
      await expect(parseGimpshopProject(file(corrupt))).rejects.toThrow(/invalid deep raster declaration/i);
    });

    it('refuses deep raster fields in a manifest older than V8', async () => {
      const older = rewriteManifest(await deepArchive(), (manifest) => { manifest.version = 2; });
      await expect(parseGimpshopProject(file(older))).rejects.toThrow(/deep raster/i);
    });
  });

  describe('a damaged or hostile 16-bit entry is refused before its values are used', () => {
    const asset = 'layers/deep.deep.bin';
    const header = (change: (view: DataView) => void) => (_manifest: LooseManifest, entries: Record<string, Uint8Array>) => {
      const bytes = entries[asset]!.slice();
      change(new DataView(bytes.buffer));
      entries[asset] = bytes;
    };
    it.each<[string, (manifest: LooseManifest, entries: Record<string, Uint8Array>) => void, RegExp]>([
      ['truncated', (_m, entries) => { entries[asset] = entries[asset]!.slice(0, -1); }, /payload length/],
      ['cut inside its header', (_m, entries) => { entries[asset] = entries[asset]!.slice(0, 9); }, /malformed/],
      ['empty', (_m, entries) => { entries[asset] = new Uint8Array(0); }, /malformed/],
      ['longer than its size says', (_m, entries) => { entries[asset] = new Uint8Array([...entries[asset]!, 0, 0]); }, /payload length/],
      ['declaring a size far over the caps', header((view) => { view.setUint32(8, 0xffff_ffff, true); view.setUint32(12, 0xffff_ffff, true); }), /maximum supported size/],
      ['declaring no width', header((view) => { view.setUint32(8, 0, true); }), /width/],
      ['the right length for another shape', header((view) => { view.setUint32(8, H, true); view.setUint32(12, W, true); }), /do not match its layer/],
      ['declaring another format', header((view) => { view.setUint16(6, 2, true); }), /format does not match/],
      ['of a later entry version', header((view) => { view.setUint16(4, 9, true); }), /Unsupported deep raster asset version/],
      ['missing', (_m, entries) => { delete entries[asset]; }, /is missing/],
      ['named after an object property', (manifest) => { manifest.layers[0]!.deepRasterAsset = 'constructor'; }, /malformed/],
      ['pointed at the 8-bit pixels', (manifest) => { manifest.layers[0]!.deepRasterAsset = 'layers/deep.png'; }, /malformed/],
      ['pointed outside the archive', (manifest) => { manifest.layers[0]!.deepRasterAsset = '../../etc/passwd'; }, /is missing/],
      ['on a layer that is not raster', (manifest) => { manifest.layers[0]!.type = 'group'; }, /invalid deep raster declaration/],
    ])('%s', async (_name, change, message) => {
      await expect(parseGimpshopProject(file(rewriteManifest(await deepArchive(), change)))).rejects.toThrow(message);
    });

    it('refuses the entry stored twice, and ignores one no layer declares', async () => {
      const archive = await deepArchive();
      const entries = unzipSync(archive);
      const twice = zipSync({ ...entries, 'layers/deep.deep.biX': entries[asset]! });
      const wanted = new TextEncoder().encode('layers/deep.deep.bi');
      for (let at = 0; at + wanted.length < twice.length; at += 1) {
        if (twice[at + wanted.length] === 0x58 && wanted.every((byte, index) => twice[at + index] === byte)) twice[at + wanted.length] = 0x6e;
      }
      await expect(parseGimpshopProject(file(twice))).rejects.toThrow(/twice/);

      const stray = await parseGimpshopProject(file(rewriteManifest(archive, (manifest) => {
        delete manifest.layers[0]!.deepRasterAsset;
        delete manifest.layers[0]!.deepRasterFormat;
      })));
      expect(stray.document.bitDepth).toBeUndefined();
      expect(stray.document.layers).toHaveLength(1);
    });
  });
});

describe('gimpshop.fullRoundTrip', () => {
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
});

describe('gimpshop.savedSelections', () => {
  interface MutableManifest {
    document: Record<string, unknown>;
    format: unknown;
    layers: unknown;
    savedAt: unknown;
    version: unknown;
    viewport: unknown;
  }

  function projectFile(archive: Uint8Array): File {
    return {
      arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
      size: archive.byteLength,
    } as File;
  }

  function rewrite(
    archive: Uint8Array,
    mutate: (manifest: MutableManifest, files: Record<string, Uint8Array>) => void,
  ): Uint8Array {
    const files = unzipSync(archive);
    const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as MutableManifest;
    mutate(manifest, files);
    files['manifest.json'] = strToU8(JSON.stringify(manifest));
    return zipSync(files);
  }

  function savedSelection(name: string, id: string): SavedSelection {
    const data = new Float32Array(16 * 16);

    for (let y = 4; y < 6; y += 1) {
      for (let x = 4; x < 6; x += 1) {
        data[y * 16 + x] = 1;
      }
    }

    return createSavedSelection({ id, name, selection: createSelectionFromMask(16, 16, data, 3) })!;
  }

  async function archiveWith(savedSelections: readonly SavedSelection[]): Promise<Uint8Array> {
    return createGimpshopArchive({
      document: createBlankDocument(16, 16, 'Saved selection project'),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) }),
      readMaskPixels: () => null,
      savedSelections,
      encodePixels: async () => new Uint8Array([1, 2, 3]),
    });
  }

  describe('.gimpshop saved selections', () => {
    it('round-trips stored selections through the archive', async () => {
      const source = savedSelection('Sky line', 'saved-1');
      const parsed = await parseGimpshopProject(projectFile(await archiveWith([source])));

      expect(parsed.savedSelections).toHaveLength(1);

      const restored = parsed.savedSelections[0]!;
      expect(restored.id).toBe('saved-1');
      expect(restored.name).toBe('Sky line');
      expect(restored.width).toBe(16);
      expect(restored.height).toBe(16);
      expect(restored.feather).toBe(3);
      expect(restored.bounds).toEqual({ x: 4, y: 4, w: 2, h: 2 });
      expect(restored.encoding).toBe(source.encoding);
      expect(Array.from(restored.data)).toEqual(Array.from(source.data));
    });

    it('writes each stored selection as its own archive entry, not a PNG', async () => {
      const files = unzipSync(await archiveWith([savedSelection('Sky', 'saved-1')]));

      expect(Object.keys(files)).toContain('selections/saved-1.bin');
    });

    it('loads a legacy archive that has no savedSelections field at all', async () => {
      const archive = rewrite(await archiveWith([savedSelection('Sky', 'saved-1')]), (manifest, files) => {
        delete manifest.document.savedSelections;
        delete files['selections/saved-1.bin'];
      });

      const parsed = await parseGimpshopProject(projectFile(archive));
      expect(parsed.savedSelections).toEqual([]);
      expect(parsed.document.name).toBe('Saved selection project');
    });

    it('omits the field for a caller that passes no stored selections', async () => {
      const parsed = await parseGimpshopProject(projectFile(await archiveWith([])));

      expect(parsed.savedSelections).toEqual([]);
    });

    it('drops a malformed row without failing the whole project load', async () => {
      const archive = rewrite(await archiveWith([savedSelection('Sky', 'saved-1')]), (manifest) => {
        const rows = manifest.document.savedSelections as Array<Record<string, unknown>>;
        rows.push({ ...rows[0], id: 'saved-2', encoding: 'rle16', asset: 'selections/saved-2.bin' });
        rows.push({ ...rows[0], id: 'saved-3', bounds: { x: 40, y: 40, w: 2, h: 2 } });
      });

      const parsed = await parseGimpshopProject(projectFile(archive));
      expect(parsed.savedSelections.map((entry) => entry.id)).toEqual(['saved-1']);
    });

    it('drops a row whose asset is missing rather than throwing', async () => {
      const archive = rewrite(await archiveWith([savedSelection('Sky', 'saved-1')]), (_manifest, files) => {
        delete files['selections/saved-1.bin'];
      });

      const parsed = await parseGimpshopProject(projectFile(archive));
      expect(parsed.savedSelections).toEqual([]);
    });

    it('rejects coverage bytes that disagree with their manifest bounds', async () => {
      const archive = rewrite(await archiveWith([savedSelection('Sky', 'saved-1')]), (manifest) => {
        const rows = manifest.document.savedSelections as Array<Record<string, unknown>>;
        rows[0]!.bounds = { x: 4, y: 4, w: 3, h: 3 };
      });

      const parsed = await parseGimpshopProject(projectFile(archive));
      expect(parsed.savedSelections).toEqual([]);
    });
  });
});

describe('gimpshop.selectionIgnore', () => {
  const projectFile = (archive: Uint8Array): File => ({
    arrayBuffer: async () => archive.buffer.slice(archive.byteOffset, archive.byteOffset + archive.byteLength),
    size: archive.byteLength,
  }) as File;

  // ADR draft j-askmarquee: a kept Ask look marks its own nodes whole, so a later marquee cannot clip them.
  // The marker has to survive a save, or the look vanishes outside a selection after reopening the project.
  describe('.gimpshop selection-independent effect nodes', () => {
    it('round-trips the node marker and writes the version that carries it', async () => {
      const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 4, height: 4 }),
        effects: [{ id: 'warm', type: 'color-temperature', enabled: true, params: { temperature: 0.3, tint: 0 }, selection: 'ignore' },
          { id: 'own', type: 'exposure', enabled: true, params: { exposure: 0.1 } }] as AdjustmentNode[] };
      const pixels = { width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(200) };
      const archive = await createGimpshopArchive({ document: createDocument({ name: 'Kept look', width: 4, height: 4, layers: [layer] }),
        readLayerPixels: () => pixels, readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } });
      const manifest = JSON.parse(strFromU8(unzipSync(archive)['manifest.json']!)) as { version: number };
      expect(manifest.version).toBeGreaterThanOrEqual(6);
      const parsed = await parseGimpshopProject(projectFile(archive));
      expect(parsed.document.layers[0]!.adjustmentSelection).toBeUndefined();
      expect(parsed.document.layers[0]!.effects.map(effect => [effect.id, effect.selection])).toEqual([['warm', 'ignore'], ['own', undefined]]);
    });

    it('refuses a malformed node marker, on open and on save', async () => {
      const node = { id: 'warm', type: 'color-temperature', enabled: true, params: { temperature: 0.3, tint: 0 }, selection: 'ignore' } as AdjustmentNode;
      const save = (effect: AdjustmentNode) => {
        const pixels = { width: 4, height: 4, data: new Uint8Array(4 * 4 * 4).fill(200) };
        const layer = { ...createRasterLayer({ id: 'photo', name: 'Photo', width: 4, height: 4 }), effects: [effect] };
        return createGimpshopArchive({ document: createDocument({ name: 'Bad marker', width: 4, height: 4, layers: [layer] }),
          readLayerPixels: () => pixels, readMaskPixels: () => null, viewport: { zoom: 1, panX: 0, panY: 0 } });
      };
      const files = unzipSync(await save(node));
      await expect(parseGimpshopProject(projectFile(zipSync(files)))).resolves.toBeDefined();
      files['manifest.json'] = strToU8(strFromU8(files['manifest.json']!).replace('"selection": "ignore"', '"selection": "sometimes"'));
      await expect(parseGimpshopProject(projectFile(zipSync(files)))).rejects.toThrow();

      await expect(save({ ...node, selection: 'sometimes' as unknown as 'ignore' })).rejects.toThrow(/nothing was saved/);
    });
  });
});
