import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { describe, expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';

import { createGimpshopArchive, parseGimpshopProject } from './gimpshop';
import { createOpenRasterArchive } from './openRaster';
import { oversizedCopyName, planOversizedDocument, planReductions, type OversizedBudget, type PictureNeed } from './oversizedDocument';

const SIDE = 32;
/** Four noise layers of about 4.1 KB each, against limits scaled down to match. */
const roomy: OversizedBudget = { pictureBytes: 1e6, totalBytes: 1e6, fileBytes: 1e6 };

function noise(id: string, width = SIDE, height = SIDE) {
  let seed = [...id].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7) % 2_147_483_646 + 1;
  const data = new Uint8Array(width * height * 4);
  for (let index = 0; index < data.length; index += 1) {
    seed = (seed * 48_271) % 2_147_483_647;
    data[index] = seed & 0xff;
  }
  return { width, height, data };
}

const raster = (id: string, extra: Partial<Parameters<typeof createRasterLayer>[0]> = {}) =>
  createRasterLayer({ id, name: `Layer ${id}`, width: SIDE, height: SIDE, ...extra });

async function archiveOf(layers: Layer[], selected = false): Promise<Uint8Array> {
  const selection = selected ? createSelectionFromMask(SIDE, SIDE, new Float32Array(SIDE * SIDE).fill(1), 0) : null;
  return createGimpshopArchive({
    document: { ...createDocument({ name: 'Shelf', width: SIDE, height: SIDE, layers }), selection },
    viewport: { zoom: 2, panX: 3, panY: 4 },
    readLayerPixels: (layer) => noise(layer.id, layer.sourceSize.w, layer.sourceSize.h),
    readMaskPixels: (layer) => noise(`${layer.id}-mask`),
    compositePixels: noise('composite'),
  });
}
const file = (bytes: Uint8Array, name = 'shelf.gimpshop') => new File([bytes as Uint8Array<ArrayBuffer>], name);
const outcomes = (plan: Awaited<ReturnType<typeof planOversizedDocument>>) => plan.pictures.map(({ outcome, factor }) => `${outcome} ${factor.toString()}`);

function rewrite(archive: Uint8Array, change: (entries: Zippable, manifest: { document: Record<string, unknown>; layers: Record<string, unknown>[] }) => void): Uint8Array {
  const entries: Zippable = unzipSync(archive);
  const manifest = JSON.parse(strFromU8(entries['manifest.json'] as Uint8Array)) as { document: Record<string, unknown>; layers: Record<string, unknown>[] };
  change(entries, manifest);
  return zipSync({ ...entries, 'manifest.json': strToU8(JSON.stringify(manifest)) }, { level: 0 });
}

describe('planReductions', () => {
  const need = (side: number, extra: Partial<PictureNeed> = {}): PictureNeed => ({
    size: { w: side, h: side }, bytes: side * side * 4, largestBytes: side * side * 4, pictureCount: 1, reducible: true, ...extra,
  });
  const budget = { pictureBytes: 40_000, totalBytes: 100_000, fileBytes: 1e9 };

  it('keeps everything whole when it fits', () => {
    expect(planReductions([need(100), need(100)], budget, 20_000)).toEqual([1, 1]);
  });
  it('shrinks only a picture over the limit for one picture', () => {
    expect(planReductions([need(150), need(50)], budget, 0)).toEqual([2, 1]);
  });
  it('shrinks the largest layers until the total fits', () => {
    expect(planReductions([need(100), need(100), need(90), need(10)], budget, 0)).toEqual([2, 1, 1, 1]);
  });
  it('leaves out what cannot shrink enough', () => {
    expect(planReductions([need(1000), need(150, { reducible: false }), need(20)], budget, 0)).toEqual([null, null, 1]);
    expect(planReductions([need(100, { reducible: false }), need(99, { reducible: false }), need(98, { reducible: false })], budget, 0)).toEqual([null, 1, 1]);
  });
  it('ends even when nothing is left to give up', () => {
    expect(planReductions([need(10)], budget, 200_000)).toEqual([null]);
  });
});

describe('planOversizedDocument', () => {
  it('opens every layer whole when only the file as a whole was too large', async () => {
    const plan = await planOversizedDocument(file(await archiveOf([raster('a'), raster('b', { hasMask: true })], true)), 'project', roomy);
    expect(outcomes(plan)).toEqual(['full 1', 'full 1']);
    expect(plan.document).toMatchObject({ name: 'shelf copy', width: SIDE, height: SIDE });
    expect(plan.viewport).toEqual({ zoom: 2, panX: 3, panY: 4 });
    expect(plan.selection).toMatchObject({ width: SIDE, height: SIDE });
    expect(plan).toMatchObject({ selectionLeftOut: false, mayBeTooLargeToSave: false });
    const blob = await plan.archive.blob(plan.pictures[0]!.raster!, 'image/png');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(encodeRgba8Png(noise('a')));
  });

  it('shrinks a layer in place: it covers the same area with fewer pixels', async () => {
    const archive = await archiveOf([raster('a'), raster('b')]);
    const totalBytes = unzipSync(archive)['manifest.json']!.byteLength + 6_000;
    const plan = await planOversizedDocument(file(archive), 'project', { ...roomy, totalBytes });
    expect(outcomes(plan)).toEqual(['reduced 2', 'full 1']);
    expect(plan.document.layers[0]).toMatchObject({ name: 'Layer a', size: { w: SIDE, h: SIDE }, sourceSize: { w: 16, h: 16 } });
    expect(plan.document.layers[1]!.sourceSize).toEqual({ w: SIDE, h: SIDE });
  });

  it('shrinks effects and mask feather with the pixels they count in, and warns about live text', async () => {
    const blur = { id: 'blur', type: 'gaussian-blur' as const, enabled: true, params: { stdDevX: 8, stdDevY: 8 } };
    const layer = { ...raster('a', { hasMask: true }), effects: [blur], maskProperties: { feather: 6 }, text: createTextContent(SIDE, SIDE) };
    const archive = await archiveOf([layer, raster('b')]);
    const totalBytes = unzipSync(archive)['manifest.json']!.byteLength + 7_000;
    const plan = await planOversizedDocument(file(archive), 'project', { ...roomy, totalBytes });
    expect(outcomes(plan)).toEqual(['reduced 2', 'full 1']);
    expect(plan.document.layers[0]).toMatchObject({ effects: [{ params: { stdDevX: 4, stdDevY: 4 } }], maskProperties: { feather: 3 } });
    expect(plan.editingChangesSize).toBe(true);
    const whole = await planOversizedDocument(file(archive), 'project', roomy);
    expect(whole.document.layers[0]).toMatchObject({ effects: [{ params: { stdDevX: 8 } }], maskProperties: { feather: 6 } });
    expect(whole.editingChangesSize).toBe(false);
  });

  it('leaves a named empty layer where even an eighth does not fit, and drops a mask that cannot shrink', async () => {
    const adjustment = { ...createAdjustmentLayer({ id: 'adj', name: 'Levels', width: SIDE, height: SIDE, effects: [] }), hasMask: true };
    const plan = await planOversizedDocument(file(await archiveOf([raster('a', { hasMask: true }), adjustment])), 'project', { ...roomy, pictureBytes: 60 });
    expect(outcomes(plan)).toEqual(['empty 8', 'mask-left-out 1']);
    expect(plan.document.layers[0]).toMatchObject({ name: 'Layer a (left empty)', size: { w: SIDE, h: SIDE }, sourceSize: { w: 4, h: 4 }, hasMask: false });
    expect(plan.document.layers[1]).toMatchObject({ name: 'Levels', hasMask: false });
  });

  it('says so when the selection is left out and when the copy cannot be saved as it is', async () => {
    const plan = await planOversizedDocument(file(await archiveOf([raster('a')], true)), 'project', { ...roomy, pictureBytes: 4_096 + 200, fileBytes: 4_000 });
    expect(plan.mayBeTooLargeToSave).toBe(true);
    const small = await planOversizedDocument(file(await archiveOf([raster('a')], true)), 'project', { ...roomy, pictureBytes: 1_100 });
    expect(small).toMatchObject({ selection: null, selectionLeftOut: true });
  });

  it('reads the deflated layers older versions wrote', async () => {
    const entries = unzipSync(await archiveOf([raster('a')]));
    const plan = await planOversizedDocument(file(zipSync(entries, { level: 6 })), 'project', roomy);
    const blob = await plan.archive.blob(plan.pictures[0]!.raster!, 'image/png');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(encodeRgba8Png(noise('a')));
  });

  it('describes the document exactly as the normal open does, apart from its name', async () => {
    const source = file(await archiveOf([raster('a'), raster('b', { hasMask: true })]));
    const normal = await parseGimpshopProject(source);
    const plan = await planOversizedDocument(source, 'project', roomy);
    expect({ ...plan.document, name: normal.document.name, id: normal.document.id }).toEqual(normal.document);
  });

  it('refuses a picture whose real size is not the one its layer declares', async () => {
    const lying = rewrite(await archiveOf([raster('a')]), (entries) => { entries['layers/a.png'] = encodeRgba8Png(noise('a', 64, 64)); });
    await expect(planOversizedDocument(file(lying), 'project', roomy)).rejects.toThrow('does not match');
  });

  it('refuses missing pictures, missing or oversized descriptions and unlisted embedded files', async () => {
    const good = await archiveOf([raster('a')]);
    const missing = rewrite(good, (entries) => { delete entries['layers/a.png']; });
    await expect(planOversizedDocument(file(missing), 'project', roomy)).rejects.toThrow('missing');
    await expect(planOversizedDocument(file(zipSync({ 'a.png': new Uint8Array(4) })), 'project', roomy)).rejects.toThrow('manifest.json');
    const huge = rewrite(good, (_, manifest) => { manifest.document['padding'] = 'x'.repeat(16 * 1024 * 1024); });
    await expect(planOversizedDocument(file(huge), 'project', roomy)).rejects.toThrow();
    const unlisted = rewrite(good, (entries) => { entries['embedded-sources/evil.bin'] = new Uint8Array(4); });
    await expect(planOversizedDocument(file(unlisted), 'project', roomy)).rejects.toThrow('unexpected embedded source');
  });
});

describe('planOversizedDocument for OpenRaster', () => {
  const ora = async () => (await createOpenRasterArchive({
    document: createDocument({ name: 'Shelf', width: SIDE, height: SIDE, layers: [raster('a'), raster('b')] }),
    encodePng: (pixels) => Promise.resolve(encodeRgba8Png(pixels)),
    readLayerPixels: (layer) => noise(layer.id),
    readMergedPixels: () => noise('merged'),
  })).archive;

  it('opens and shrinks layers', async () => {
    const plan = await planOversizedDocument(file(await ora(), 'shelf.ora'), 'openraster', { ...roomy, totalBytes: 8_000 });
    expect(plan.document.name).toBe('shelf copy');
    expect(outcomes(plan).sort()).toEqual(['full 1', 'reduced 2']);
  });

  it('preserves the AI mark when opening a marked OpenRaster archive', async () => {
    const marked = (await createOpenRasterArchive({
      document: createDocument({ name: 'Shelf', width: SIDE, height: SIDE, layers: [raster('a'), raster('b', { aiMade: 'part' })] }),
      encodePng: (pixels) => Promise.resolve(encodeRgba8Png(pixels)),
      readLayerPixels: (layer) => noise(layer.id),
      readMergedPixels: () => noise('merged'),
    })).archive;
    const plan = await planOversizedDocument(file(marked, 'marked.ora'), 'openraster', roomy);
    expect(aiMadeIn(plan.document)).toBe('part');
  });

  it('refuses unsafe paths, as the normal open does', async () => {
    const entries = unzipSync(await ora());
    const stack = strFromU8(entries['stack.xml']!);
    for (const name of ['../evil.png', '/evil.png', 'data/../../evil.png', 'data\\evil.png']) {
      const renamed = strToU8(stack.replace('data/layer0001.png', name));
      const bytes = zipSync({ mimetype: entries['mimetype']!, ...entries, 'stack.xml': renamed, [name]: entries['data/layer0001.png']! }, { level: 0 });
      await expect(planOversizedDocument(file(bytes, 'shelf.ora'), 'openraster', roomy)).rejects.toThrow('Unsafe OpenRaster asset path');
    }
  });
});

it('oversizedCopyName', () => {
  expect(oversizedCopyName('poster.gimpshop')).toBe('poster copy');
  expect(oversizedCopyName('a.b.ora')).toBe('a.b copy');
  expect(oversizedCopyName('.gimpshop')).toBe('Untitled copy');
});
