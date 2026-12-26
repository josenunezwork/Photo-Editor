import { crc32, deflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { encodeTiff16 } from '@/lib/export/tiff16';
import { startModuleBrowser } from '@/test/moduleBrowser';

const WIDTH = 96;
const HEIGHT = 64;

/** Sixteen-bit RGBA with values no 8-bit code can hold, and every alpha from clear to solid. */
function deepPixels(alpha: boolean, width = WIDTH): Uint16Array<ArrayBuffer> {
  const data = new Uint16Array(width * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      data[at] = (x * 677 + y * 13 + 101) % 65_536;
      data[at + 1] = (y * 1013 + x * 7 + 57) % 65_536;
      data[at + 2] = ((x + y) * 401 + 3) % 65_536;
      data[at + 3] = alpha ? (x * 683) % 65_536 : 65_535;
    }
  }
  return data;
}

function png16(data: Uint16Array, width = WIDTH): Uint8Array {
  const rows = Buffer.alloc(HEIGHT * (width * 8 + 1));
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let i = 0; i < width * 4; i += 1) rows.writeUInt16BE(data[y * width * 4 + i]!, y * (width * 8 + 1) + 1 + i * 2);
  }
  const chunk = (type: string, body: Buffer) => {
    const named = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    named.copy(out, 4);
    out.writeUInt32BE(crc32(named), body.length + 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header.set([16, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * A 16-bit photo on real WebGL2, through every place its pixels are written and read again. Each comparison is on
 * the renderer's own half-float values, so one bit of difference in one channel fails it.
 */
describe('a 16-bit document keeps its pixel values', () => {
  let host: Awaited<ReturnType<typeof startModuleBrowser>>;
  beforeAll(async () => { host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }); }, 60_000);
  afterAll(async () => { await host?.close(); }, 60_000);

  async function travel(name: string, bytes: Uint8Array, asEightBit = false) {
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      return await page.evaluate(async (input) => {
        const load = (path: string) => (0, eval)(`import(${JSON.stringify(path)})`) as Promise<never>;
        const { Compositor } = await load('/src/engine/Compositor.ts') as typeof import('@/engine/Compositor');
        const { decodeToDocument } = await load('/src/lib/image/open.ts') as typeof import('@/lib/image/open');
        const project = await load('/src/lib/project/gimpshop.ts') as typeof import('@/lib/project/gimpshop');
        const depth = await load('/src/ui/canvas/hooks/documentDepth.ts') as typeof import('./documentDepth');
        const { captureDocumentCopy } = await load('/src/ui/canvas/hooks/duplicateDocument.ts') as typeof import('./duplicateDocument');
        const recovery = await load('/src/lib/platform/sessionRecovery.ts') as typeof import('@/lib/platform/sessionRecovery');
        const { checkpointPixels } = await load('/src/ui/canvas/recoveryCheckpointWriter.ts') as typeof import('@/ui/canvas/recoveryCheckpointWriter');
        const reopen = await load('/src/ui/canvas/hooks/contextRestoreSource.ts') as typeof import('./contextRestoreSource');
        const { encodeTiff16: tiff } = await load('/src/lib/export/tiff16.ts') as typeof import('@/lib/export/tiff16');
        const { useEditorStore } = await load('/src/state/editorStore.ts') as typeof import('@/state/editorStore');
        const { capturePhotoAtSave, warmPhotoReads } = await load('/src/ui/canvas/hooks/photoAtSave.ts') as typeof import('./photoAtSave');
        const versions = await load('/src/lib/library/projectDocuments.ts') as typeof import('@/lib/library/projectDocuments');
        const { uploadSnapshotLayers } = await load('/src/ui/canvas/snapshot/snapshotLayerHydration.ts') as typeof import('@/ui/canvas/snapshot/snapshotLayerHydration');
        const { assertSnapshotResourcePixels: assertSize, snapshotRgbaToMask: toMask } = await load('/src/ui/canvas/snapshot/snapshotEncode.ts') as typeof import('@/ui/canvas/snapshot/snapshotEncode');
        const { createRasterLayer } = await load('/src/model/Layer.ts') as typeof import('@/model/Layer');
        type Doc = import('@/model/Document').Document;
        type Renderer = InstanceType<typeof Compositor>;
        const renderer = () => { const canvas = document.createElement('canvas'); canvas.width = 8; canvas.height = 8; return new Compositor(canvas); };
        const digest = async (data: ArrayBufferView<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join('');
        const layersOf = (gpu: Renderer, doc: Doc) => Promise.all(doc.layers.map((layer) => digest(gpu.readLayerHalfPixels(layer)!.data as Uint16Array<ArrayBuffer>)));
        const exported = (gpu: Renderer, doc: Doc) => { const { width, height, data } = gpu.readCompositePixelsSrgb16(doc); return digest(tiff({ width, height, data }) as Uint8Array<ArrayBuffer>); };

        const gpu = renderer();
        const file = new File([new Uint8Array(input.bytes)], input.name);
        const opened = await decodeToDocument(file, gpu.resources, (id, source) => { gpu.uploadImageToLayer(id, source); }, {
          maxTextureSize: gpu.caps.maxTextureSize,
          uploadDeepToLayer: input.asEightBit ? undefined : (id, pixels) => { gpu.uploadDeepPixelsToLayer(id, pixels); },
        });
        // The edit: a soft wash whose values fall between 8-bit codes, on a layer of its own.
        const wash = createRasterLayer({ name: 'Wash', width: opened.document.width, height: opened.document.height });
        gpu.resources.createLayerSourceTexture(wash);
        gpu.clearLayer(wash.id, [0.123_4, 0.432_1, 0.777_7, 0.333_3]);
        const doc: Doc = { ...opened.document, layers: [...opened.document.layers, wash] };
        const edited = { layers: await layersOf(gpu, doc), tiff: await exported(gpu, doc) };

        const openArchive = async (saved: File) => {
          const parsed = await project.parseGimpshopProject(saved);
          const other = renderer();
          for (const layer of parsed.document.layers) {
            const stored = parsed.manifest.layers.find((entry) => entry.id === layer.id);
            other.resources.createLayerSourceTexture(layer);
            other.uploadImageToLayer(layer.id, await createImageBitmap(project.projectAssetBlob(parsed, stored!.rasterAsset!), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }));
            const deep = depth.readProjectLayerDepth(parsed, stored, () => other.readLayerPixelsSrgb(layer), () => { throw new Error('The saved 16-bit values do not match the saved 8-bit pixels.'); });
            if (deep) other.uploadDeepPixelsToLayer(layer.id, deep);
          }
          return {
            version: parsed.manifest.version, bitDepth: parsed.document.bitDepth,
            layers: await layersOf(other, parsed.document), tiff: await exported(other, parsed.document),
          };
        };
        const skipped: string[][] = [];
        const archive = await project.createGimpshopArchive({
          document: doc, viewport: { zoom: 1, panX: 0, panY: 0 },
          readLayerPixels: (layer) => gpu.readLayerPixelsSrgb(layer), readMaskPixels: (layer) => gpu.readMaskPixelsSrgb(layer),
          ...depth.deepSaveOptions(gpu, doc, (ids) => { skipped.push([...ids]); }),
        });
        const savedFile = new File([archive as Uint8Array<ArrayBuffer>], 'saved.gimpshop');
        const saved = await openArchive(savedFile);

        useEditorStore.getState().setDocument(doc);
        const duplicate = await openArchive(await captureDocumentCopy(gpu, 'tab', 'Copy'));

        // A display reset reads the saved file again through its own path.
        const restored = renderer();
        const prepared = await reopen.prepareContextReopen({ kind: 'project', file: savedFile }, { maxTextureSize: gpu.caps.maxTextureSize, deepSource: true });
        reopen.installPreparedReopen(prepared, doc, restored);
        reopen.releasePreparedContextReopen(prepared);
        const reset = await layersOf(restored, doc);

        const { masks: _masks, ...pixels } = checkpointPixels(gpu);
        const checkpoint = await recovery.saveTiledRecoverySession({ document: doc, tabId: 'tab', viewport: { zoom: 1, panX: 0, panY: 0 }, ...pixels });
        const session = await recovery.loadRecoverySession('tab') as import('@/lib/platform/sessionRecovery').StoredTiledSession;
        const snapshot = (await recovery.loadTiledRecoverySnapshot(session))!;
        const recovered: string[] = [];
        for (const refs of snapshot.session.layerResources) {
          const eight = await recovery.loadTiledRecoveryPixels(snapshot, refs.source!);
          const deep = refs.deepSource ? await recovery.loadTiledRecoveryDepth(snapshot, refs.deepSource) : null;
          const back = createRasterLayer({ name: 'Back', width: opened.document.width, height: opened.document.height });
          restored.resources.createLayerSourceTexture(back);
          if (deep) restored.uploadDeepPixelsToLayer(back.id, deep);
          else restored.uploadPixelsToLayer(back.id, eight!.width, eight!.height, eight!.data);
          recovered.push(await digest(restored.readLayerHalfPixels(back)!.data as Uint16Array<ArrayBuffer>));
        }

        await warmPhotoReads(gpu);
        const photo = capturePhotoAtSave(doc, {
          compositor: gpu, savedSelections: [], tabId: 'tab', holdsUnchanged: () => true, noteStoredVersion: () => {}, showToast: () => {},
        });
        // Painted over in the same turn as Save: none of it may reach the version.
        gpu.clearLayer(wash.id, [1, 0, 0, 1]);
        const { storedDepth: versionDepth, tileDocumentId } = await photo.store();
        const header = (await versions.loadProjectDocumentSnapshotHeader(tileDocumentId))!;
        const { document: kept } = header, inProject = renderer();
        await uploadSnapshotLayers(inProject, header, { document: kept, sourceLayerIdByRuntimeId: new Map(kept.layers.map(({ id }) => [id, id])) },
          (id) => versions.loadProjectDocumentSnapshotResource(tileDocumentId, id), { assertSize, toMask }, () => {});
        const version = { versionDepth, bitDepth: kept.bitDepth, layers: await layersOf(inProject, kept), tiff: await exported(inProject, kept) };
        return {
          version,
          bitDepth: doc.bitDepth, warning: opened.warning, float: gpu.caps.colorBufferFloat, edited, saved, duplicate, reset, skipped,
          checkpoint: checkpoint.status, storedDepth: session.document.bitDepth, recovered,
          half: Array.from(gpu.readLayerHalfPixels(doc.layers[0]!)!.data),
        };
      }, { name, bytes: Array.from(bytes), asEightBit });
    } finally {
      await page.close();
    }
  }

  it.each([
    ['photo.png', () => png16(deepPixels(true)), true],
    ['photo.tif', () => encodeTiff16({ width: WIDTH, height: HEIGHT, data: deepPixels(false) }), false],
  ] as const)('%s: open, edit, Save, Duplicate, a display reset, a recovery copy and a project', async (name, build, alpha) => {
    const result = await travel(name, build());
    expect(result.float).toBe(true);
    expect(result.bitDepth).toBe(16);
    expect(result.warning).toContain('Opened in 16 bits per channel');
    expect(result.warning).not.toContain('reduced to 8 bits');
    // The opened layer holds the file's own values: the same conversion the 16-bit upload defines, bit for bit.
    const { deepPixelsToBottomUpHalfFloat } = await import('@/engine/deepPixelUpload');
    const bottomUp = deepPixelsToBottomUpHalfFloat({ format: 'rgba16-srgb', width: WIDTH, height: HEIGHT, data: deepPixels(alpha) });
    const topDown = new Uint16Array(bottomUp.length);
    for (let y = 0; y < HEIGHT; y += 1) topDown.set(bottomUp.subarray((HEIGHT - 1 - y) * WIDTH * 4, (HEIGHT - y) * WIDTH * 4), y * WIDTH * 4);
    expect(result.half).toEqual(Array.from(topDown));

    expect(result.saved).toEqual({ version: 8, bitDepth: 16, ...result.edited });
    expect(result.duplicate).toEqual({ version: 8, bitDepth: 16, ...result.edited });
    expect(result.reset).toEqual(result.edited.layers);
    expect(result.checkpoint).toBe('saved');
    expect(result.storedDepth).toBe(16);
    expect(result.recovered).toEqual(result.edited.layers);
    expect(result.version).toEqual({ versionDepth: 16, bitDepth: 16, ...result.edited });
    expect(result.skipped).toEqual([]);
  }, 120_000);

  it('a large 16-bit PNG that opens from a preview first gets its own values with the full-size pixels', async () => {
    const width = 2100;
    const page = await host.browser.newPage();
    try {
      await page.goto(host.url);
      const result = await page.evaluate(async (bytes) => {
        const { decodeToDocument } = await (0, eval)('import("/src/lib/image/open.ts")') as typeof import('@/lib/image/open');
        const opened = await decodeToDocument(new File([new Uint8Array(bytes)], 'wide.png', { type: 'image/png' }),
          { disposeAll() {}, createLayerSourceTexture() {}, dispose() {} } as never, () => {},
          { progressive: true, uploadPreviewToLayer: () => {}, uploadDeepToLayer: () => {} });
        const full = await opened.fullResolutionReady;
        return { bitDepth: opened.document.bitDepth, warning: opened.warning, format: full?.deepPixels?.format, data: Array.from(full?.deepPixels?.data ?? []) };
      }, Array.from(png16(deepPixels(true, width), width)));
      expect(result).toMatchObject({ bitDepth: 16, format: 'rgba16-srgb' });
      expect(result.warning).toContain('Opened in 16 bits per channel');
      expect(result.data).toEqual(Array.from(deepPixels(true, width)));
    } finally {
      await page.close();
    }
  }, 120_000);

  it('an 8-bit document is still saved as before: no 16-bit copy, no newer file version', async () => {
    const result = await travel('photo.png', png16(deepPixels(true)), true);
    expect(result.bitDepth).toBeUndefined();
    expect(result.warning).toContain('reduced to 8 bits');
    expect(result.saved.version).toBe(2);
    expect(result.saved.bitDepth).toBeUndefined();
    // The photo's own 8-bit values survive; the wash between them is what an 8-bit file rounds.
    expect(result.saved.layers[0]).toBe(result.edited.layers[0]);
    expect(result.saved.layers[1]).not.toBe(result.edited.layers[1]);
    expect(result.storedDepth).toBeUndefined();
  }, 120_000);
});
