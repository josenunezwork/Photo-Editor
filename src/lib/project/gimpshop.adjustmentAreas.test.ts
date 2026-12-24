import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { addAdjustments, missingAreaMessage } from '@/model/AdjustmentArea';
import { resolveAdjustmentArea } from '@/model/adjustmentAreaRecords';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask, rasterizeRectangle, type Selection } from '@/model/Selection';
import { createGimpshopArchive, documentWithProjectSelection, parseGimpshopProject } from './gimpshop';

const SIZE = { width: 8, height: 6 };
const marquee = () => rasterizeRectangle({ x: 1, y: 2, w: 3, h: 2 }, { ...SIZE, antialias: false });
const plain = (): Document => createDocument({ id: 'doc', name: 'Doc', ...SIZE, layers: [createRasterLayer({ id: 'photo', name: 'Photo', ...SIZE })], activeLayerId: 'photo' });
function add(document: Document): Document {
  const added = addAdjustments(document, 'photo', [{ ...createNewAdjustmentNode('exposure'), id: `node-${String(document.layers[0]!.effects.length)}` }]);
  if (!added.ok) throw new Error(added.message);
  return added.document;
}
const pixels = { ...SIZE, data: new Uint8Array(SIZE.width * SIZE.height * 4).fill(200) };
const save = (document: Document) => createGimpshopArchive({
  document, readLayerPixels: () => pixels, readMaskPixels: () => null, encodePixels: async (each) => new Uint8Array(each.data), viewport: { zoom: 1, panX: 0, panY: 0 },
});
type Manifest = { version: number; document: { adjustmentAreas?: { id: string; asset: string }[] }; layers: { effects: Record<string, unknown>[] }[] };
const open = async (archive: Uint8Array, selection: Selection | null = null, lost = false) => {
  const project = await parseGimpshopProject(new File([archive as Uint8Array<ArrayBuffer>], 'doc.gimpshop'));
  return documentWithProjectSelection(project.document, project.manifest, selection, lost);
};
const manifestOf = (archive: Uint8Array) => JSON.parse(strFromU8(unzipSync(archive)['manifest.json']!)) as Manifest;
function rewrite(archive: Uint8Array, change: (manifest: Manifest, files: Record<string, Uint8Array>) => void): Uint8Array {
  const files = unzipSync(archive);
  const manifest = JSON.parse(strFromU8(files['manifest.json']!)) as Manifest;
  change(manifest, files);
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(files);
}
const nodes = (document: Document) => document.layers[0]!.effects;

describe('adjustment areas in a project file', () => {
  it('come back after save, close and open, and no unused area is written', async () => {
    const soft = createSelectionFromMask(8, 6, Float32Array.from({ length: 48 }, (_, index) => (index % 8) / 7));
    const document = add({ ...add({ ...plain(), selection: marquee() }), selection: soft });
    const archive = await save({ ...document, selection: null });
    expect(manifestOf(archive)).toMatchObject({ version: 9 });
    const opened = nodes(await open(archive)).map((node) => resolveAdjustmentArea(node.area!)!);
    expect(opened.map((record) => record.data)).toEqual(nodes(document).map((node) => resolveAdjustmentArea(node.area!)!.data));

    const one = { ...document, selection: null, layers: [{ ...document.layers[0]!, effects: nodes(document).slice(0, 1) }] };
    expect(manifestOf(await save(one)).document.adjustmentAreas).toHaveLength(1);
  });

  it('leave a file without them at the version older builds open', async () => {
    const whole = add(plain());
    expect(manifestOf(await save(whole)).version).toBeLessThan(9);
    expect(manifestOf(await save(whole)).document).not.toHaveProperty('adjustmentAreas');
    // An older build would clip this whole-layer adjustment by the marquee, so it must not open it.
    expect(manifestOf(await save({ ...whole, selection: marquee() })).version).toBe(9);
    expect(nodes(await open(await save({ ...whole, selection: marquee() }), marquee()))[0]).not.toHaveProperty('area');
  });

  it('take over the selection an older file was saved with', async () => {
    const older = await save(add(plain()));
    expect(nodes(await open(older))[0]).not.toHaveProperty('area');
    expect(resolveAdjustmentArea(nodes(await open(older, marquee()))[0]!.area!)!.bounds).toEqual({ x: 1, y: 2, w: 3, h: 2 });
    const lost = await open(older, null, true);
    expect(nodes(lost)[0]).toMatchObject({ enabled: false, disabledReason: 'missing-area' });
    expect(missingAreaMessage(lost)).not.toBeNull();
    expect(nodes(await open(await save(lost)))[0]).toMatchObject({ enabled: false, disabledReason: 'missing-area' });
  });

  it.each<[string, (manifest: Manifest, files: Record<string, Uint8Array>) => void]>([
    ['the file has no entry for it', (manifest) => { delete manifest.document.adjustmentAreas; }],
    ['its bytes are gone', (manifest, files) => { delete files[manifest.document.adjustmentAreas![0]!.asset]; }],
    ['its bytes are cut short', (manifest, files) => { const { asset } = manifest.document.adjustmentAreas![0]!; files[asset] = files[asset]!.slice(1); }],
    ['the adjustment names another', (manifest) => { (manifest.layers[0]!.effects[0]!.area as { id: string }).id = 'other'; }],
    ['the adjustment names none', (manifest) => { manifest.layers[0]!.effects[0]!.area = 7; }],
  ])('open with the adjustment switched off when %s', async (_name, damage) => {
    const document = await open(rewrite(await save({ ...add({ ...plain(), selection: marquee() }), selection: null }), damage));
    expect(nodes(document)[0]).toMatchObject({ type: 'exposure', enabled: false, disabledReason: 'missing-area' });
    expect(missingAreaMessage(document)).toContain('switched off');
    // Saving the opened file does not turn the gap into a whole-layer adjustment.
    expect(nodes(await open(await save(document)))[0]).toMatchObject({ enabled: false, area: expect.anything() });
  });
});
