import { expect, it } from 'vitest';
import type { Layer, PartAtlas, PartQuery, Raster, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { runLayerProgramFlow } from './layerProgramFlow';
import { createFixture, rect, size, solid } from './layerProgramFlow.unionPaid.fixture';

const BOX = rect(32, 30, 32, 34);

const brighten: Layer = { id: 'b1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } } as Layer;

/** Removes a box from an even floor. The scene can hold the box a second time as its product, and the fill can do nothing. */
async function removeBox(options: { product?: Uint8Array; idleFill?: boolean; selection?: Uint8Array; source?: Source; noun?: string;
  photo?: Raster; floor?: number; brighten?: boolean }) {
  const noun = options.noun ?? 'white box', find: PartQuery = { kind: 'find', noun, count: 'one' };
  const fixture = createFixture('single'), source: Raster = options.photo ?? solid(135), floor = options.floor ?? 135;
  if (!options.photo) for (let i = 0; i < BOX.length; i++) if (BOX[i]) source.data.set([240, 240, 240, 255], i * 4);
  const masks: Record<string, Uint8Array> = { s1: BOX, ...(options.brighten ? { 'whole-photo': new Uint8Array(BOX.length).fill(255) } : {}), ...(options.product ? { product: options.product } : {}) };
  const meta = (id: string) => ({ id, kind: id === 'product' ? 'product' as const : 'custom' as const, label: id === 's1' ? noun : id,
    box: { left: 3300, top: 3000, right: 6700, bottom: 6700 }, coverage: 0.12, dominantRgb: [240, 240, 240] as const, reliable: true,
    ...(id === 's1' && noun !== 'logo' ? { objectFind: true as const } : {}) });
  const atlas = { ...fixture.flowInput.atlas, getMarkCore: () => null, listParts: () => Object.keys(masks),
    getMask: ((ref, _grid, roi) => {
      const mask = 'part' in ref ? masks[ref.part] : undefined;
      if (!mask || !roi) return mask ?? null;
      const crop = new Uint8Array(roi.width * roi.height);
      for (let i = 0; i < crop.length; i++) crop[i] = mask[(roi.y + Math.floor(i / roi.width)) * size.width + roi.x + i % roi.width] ?? 0;
      return crop;
    }) satisfies PartAtlas['getMask'],
    getFoundMask: ref => 'part' in ref && ref.part === 's1' ? BOX : null, listPartMeta: () => Object.keys(masks).map(meta), getPartMeta: ref => 'part' in ref && masks[ref.part] ? meta(ref.part) : null,
    listEdgeProtectedParts: () => [] } as PartAtlas;
  return runLayerProgramFlow({ ...fixture.flowInput, goal: `Remove the ${noun}${options.brighten ? ' and brighten the photo' : ''}.`, workingSource: source, atlas, imageServicesAllowed: false,
    ...(options.selection ? { userPermissionMask: { alpha: options.selection, size } } : {}),
    scene: { ...fixture.flowInput.scene, ...(options.brighten ? { parts: [{ id: 'whole-photo', kind: 'custom' as const, label: 'Whole photo',
      reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] } : {}), markRemoval: undefined, generativeEditAvailable: undefined },
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', reframe: null, post: options.brighten ? [brighten] : [], queries: [{ id: 's1', query: find }], summary: 'Remove.',
        pre: [{ id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: options.source ?? { inpaint: 'lama' } }],
        intent: [{ id: 'i-s1', layerId: 's1', say: `Remove the ${noun}.` }, ...(options.brighten ? [{ id: 'i-b1', layerId: 'b1', say: 'Brighten the photo.' }] : [])] }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    runSource: (_operation, crop) => {
      const data = crop.data.slice();
      // An idle fill reaches only the box's first row: a wholly unchanged picture is refused before this check.
      const rows = options.idleFill ? 31 - crop.roi.y : crop.height;
      for (let i = 0; i < rows * crop.width * 4; i += 4) data.set([floor, floor, floor, 255], i);
      return { ...crop, data };
    },
  });
}
const tone = (raster: Raster, x: number, y: number) => raster.data[(y * size.width + x) * 4];

it('takes the box out when the scene also found it as the product', async () => {
  const result = await removeBox({ product: rect(33, 31, 30, 32) });
  expect(result.status).toBe('completed');
  if (result.status === 'completed') expect(tone(result.execution.raster, 48, 46)).toBe(135);
});

it('says it could not when the box is still in the picture, and still offers the draft', async () => {
  const result = await removeBox({ idleFill: true });
  if (result.status !== 'cannot-meet') throw new Error(`Expected cannot-meet, got ${result.status}`);
  expect(result.deliverBestDraft).toBe(true);
  expect(result.verdict.state).toBe('partial');
  expect(result.reason).toBe('The white box is still in the picture.');
  expect(result.partialDraftNote).toContain('white box is still in the picture');
});

it('counts only the part of the box inside the selection', async () => {
  const result = await removeBox({ selection: rect(32, 30, 32, 4) });
  expect(result.status).toBe('completed');
});

it('keeps the product when a search for a logo on it answered with the whole product', async () => {
  const result = await removeBox({ product: rect(33, 31, 30, 32), noun: 'logo' });
  if (!('execution' in result) || !result.execution) throw new Error('Expected a draft');
  expect(tone(result.execution.raster, 48, 46)).toBe(240);
});

it('finishes the removal of a white box with a thin outline from a white floor', async () => {
  const photo = solid(255);
  for (let x = 32; x < 64; x++) for (const y of [30, 63]) photo.data.set([120, 120, 120, 255], (y * size.width + x) * 4);
  const result = await removeBox({ photo, floor: 255 });
  expect(result.status).toBe('completed');
  if (result.status === 'completed') expect(result.execution.raster.data.every(value => value === 255)).toBe(true);
});

it('says the outlined white box is still there when its outline is', async () => {
  const photo = solid(255);
  for (let x = 32; x < 64; x++) for (const y of [31, 50, 63]) photo.data.set([120, 120, 120, 255], (y * size.width + x) * 4);
  photo.data.set([200, 200, 200, 255], (30 * size.width + 40) * 4);
  const result = await removeBox({ photo, floor: 255, idleFill: true });
  expect(result.status === 'cannot-meet' && result.reason).toBe('The white box is still in the picture.');
});

it('finds the box still there when the whole photo was brightened too', async () => {
  const standing = await removeBox({ idleFill: true, brighten: true });
  expect(standing.status === 'cannot-meet' && standing.reason).toBe('The white box is still in the picture.');
  expect((await removeBox({ brighten: true })).status).toBe('completed');
});

it('keeps the product, and says it could not, when a search for a barcode answered with all of it', async () => {
  const result = await removeBox({ product: rect(33, 31, 30, 32), noun: 'barcode' });
  if (result.status !== 'cannot-meet') throw new Error(`Expected cannot-meet, got ${result.status}`);
  expect(tone(result.execution!.raster, 48, 46)).toBe(240);
  expect(result.reason).toBe('The barcode is still in the picture.');
});
