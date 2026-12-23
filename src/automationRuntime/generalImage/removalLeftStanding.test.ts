import { expect, it } from 'vitest';
import type { Layer, PartAtlas, PartQuery, Raster, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import type { Size } from '@/lib/marketplace/types';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { touchingBoxScene } from './removalLeftStanding.fixture';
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

/**
 * The whole Ask task, with the scene it builds itself: a finder that stops one pixel past the box, and a fill of the
 * floor's colour. With `on`, the thing is a low tray in the box's colour and a red product stands on it.
 */
async function removeBoxInTask(noun: string, on = false) {
  const width = 160, height = 120, floor = [200, 200, 200, 255], data = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const product = on && x >= 60 && x < 100 && y >= 12 && y < 66, top = on ? 62 : 35;
    data.set(product ? [170, 30, 40, 255] : x >= 50 && x < 110 && y >= top && y < 85 ? [40, 60, 120, 255] : floor, (y * width + x) * 4);
    if (on ? x >= 49 && x < 111 && y >= top && y < 86 && !product : x >= 49 && x < 111 && y >= 34 && y < 86) alpha[y * width + x] = 255;
  }
  const task = await removeInTask(noun, { width, height, data, found: alpha }, crop => {
    const fill = new Uint8Array(crop.width * crop.height * 4);
    for (let i = 0; i < fill.length; i += 4) fill.set(floor, i);
    return fill;
  });
  return { phase: task.phase, inpaints: task.inpaints, centre: [...task.pixels.subarray((75 * width + 80) * 4, (75 * width + 80) * 4 + 3)] };
}

type Crop = Readonly<{ width: number; height: number; data: Uint8Array; hole: Uint8Array }>;

/**
 * Asks the real task controller to remove `noun`; the finder answers with `found`, and `fill` stands in for the inpaint.
 * With `frame`, the photo is first fitted to that size and the object goes from the fitted photo.
 */
async function removeInTask(noun: string, { width, height, data, found }: { width: number; height: number; data: Uint8Array; found: Uint8Array }, fill: (crop: Crop) => Uint8Array, frame?: Size) {
  const photo = encodeGeneralImagePixels(width, height, data)!;
  let inpaints = 0;
  const removal: Layer = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
  const worker = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true, imageService: null, layerSources: ['lama'],
      regionCapabilities: [{}] as unknown as Awaited<ReturnType<GeneralImageWorkerPort['status']>>['regionCapabilities'] }),
    propose: async request => generalImageTestTurn(request, request.layerProgram?.mode === 'plan' ? {
      kind: 'layer-program-plan', summary: 'Remove.', queries: [{ id: 's1', query: { kind: 'find', noun, count: 'one' } }],
      reframe: frame ? { kind: 'frame', ...frame, square: false, margin: null, marginPixels: null, padding: [255, 255, 255] } : null,
      pre: frame ? [] : [removal], post: frame ? [removal] : [],
      intent: [{ id: 'i-s1', layerId: 's1', say: `Remove the ${noun}.` }],
    } : request.layerProgram?.mode === 'review' ? { kind: 'layer-program-review', findings: [], summary: 'Clean.' }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' }),
    sceneSamQuery: async query => query.kind === 'count-glass-panes' ? { kind: 'glass-panes', panes: null }
      : query.kind === 'segment-text' && query.text === noun
        ? { kind: 'masks', masks: [{ alpha8Base64: Buffer.from(found).toString('base64'), width, height, score: 0.9, scoreKind: 'predicted-iou' }] }
        : { kind: 'masks', masks: [], confirmedEmpty: true },
    runLayerSource: async request => {
      inpaints++;
      if (request.kind !== 'lama') return { kind: 'refused', sourceKind: `worker:${request.kind}`, reason: 'Not used here.' };
      const { width: wide, height: high } = request.crop, hole = new Uint8Array(Buffer.from(request.alpha8Base64, 'base64'));
      const filled = fill({ width: wide, height: high, data: decodeGeneralImagePixels(request.crop)! as Uint8Array, hole });
      return { kind: 'pixels', pixels: encodeGeneralImagePixels(wide, high, filled)!, summary: 'Filled.', measurements: {} };
    },
    experiment: async () => { throw new Error('unused'); }, imageEdit: async () => { throw new Error('unused'); }, cancel: async () => {},
  } satisfies GeneralImageWorkerPort;
  const controller = createGeneralImageTaskController(worker, { capture: async () => null, publish: async () => { throw new Error('unused'); } } as GeneralImageCanvasPort);
  try {
    await controller.start({ goal: `Remove the ${noun}.`, assets: [{ id: 'source', name: 'Photo', role: 'source', ...photo }],
      binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'source', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 1_200_000 });
    const view = controller.getSnapshot(), draft = view.candidates.find(entry => entry.id === view.selectedCandidateId) ?? view.candidates.at(-1);
    return { phase: view.phase, inpaints, size: draft?.pixels ?? { width, height }, pixels: draft ? decodeGeneralImagePixels(draft.pixels)! as Uint8Array : data };
  } finally { controller.dispose(); }
}

it('takes the box out in a whole Ask task, where the scene finds it as the product too', async () => {
  expect(await removeBoxInTask('blue box')).toMatchObject({ phase: 'ready', centre: [200, 200, 200] });
});

it('keeps the product in a whole Ask task when a search for its handle answered with all of it', async () => {
  const result = await removeBoxInTask('handle');
  expect(result.centre).toEqual([40, 60, 120]);
  expect(result.phase).not.toBe('ready');
});

it('takes a tray from under a product with a plain fill, not with an inpaint that can smear the product', async () => {
  expect(await removeBoxInTask('tray', true)).toEqual({ phase: 'ready', inpaints: 0, centre: [200, 200, 200] });
});

/** Carries the nearest known pixel of the same row or column into the hole, as an inpaint does beside a product. */
function smear({ width, height, data, hole }: Crop): Uint8Array {
  const out = data.slice();
  for (let i = 0; i < hole.length; i++) if (hole[i]) {
    const x = i % width, y = Math.floor(i / width);
    for (let k = 1; k < width + height; k++) {
      const from = [x >= k ? i - k : -1, x + k < width ? i + k : -1, y >= k ? i - k * width : -1, y + k < height ? i + k * width : -1].find(at => at >= 0 && !hole[at]);
      if (from === undefined) continue;
      out.set(data.subarray(from * 4, from * 4 + 4), i * 4);
      break;
    }
  }
  return out;
}

it.each([4300416, 4300440, 4300388])('leaves the floor, not the product, where a soft-edged box touched it (scene %i)', async seed => {
  const scene = touchingBoxScene(seed), result = await removeInTask('white box', { ...scene, data: scene.photo }, smear);
  let error = 0, pixels = 0;
  scene.object.forEach((value, i) => {
    if (!value) return;
    pixels++;
    error += Math.max(...[0, 1, 2].map(c => Math.abs(result.pixels[i * 4 + c]! - scene.truth[i * 4 + c]!)));
  });
  expect(result.phase).toBe('ready');
  expect(error / pixels).toBeLessThan(5);
});

/** Share of the product in plain view that a removal changed, with the picture at any size. */
function productLost(scene: ReturnType<typeof touchingBoxScene>, { size: { width, height }, pixels }: Readonly<{ size: Size; pixels: Uint8Array }>) {
  let kept = 0, lost = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const from = Math.floor((y + 0.5) * scene.height / height) * scene.width + Math.floor((x + 0.5) * scene.width / width), at = y * width + x;
    if (!scene.kept[from]) continue;
    kept++;
    if ([0, 1, 2].some(c => Math.abs(pixels[at * 4 + c]! - scene.photo[from * 4 + c]!) > 20)) lost++;
  }
  return lost / kept;
}

const enlarged = (scene: ReturnType<typeof touchingBoxScene>, times: number) => {
  const width = scene.width * times, height = scene.height * times, data = new Uint8Array(width * height * 4), found = new Uint8Array(width * height);
  for (let i = 0; i < found.length; i++) {
    const from = Math.floor(Math.floor(i / width) / times) * scene.width + Math.floor(i % width / times);
    data.set(scene.photo.subarray(from * 4, from * 4 + 4), i * 4);
    found[i] = scene.found[from]!;
  }
  return { width, height, data, found };
};

it.each([9300565, 8800853, 4200066])('does not cut into the product a box stands on or covers (scene %i)', async seed => {
  const scene = touchingBoxScene(seed), result = await removeInTask('white box', { ...scene, data: scene.photo }, smear);
  expect(productLost(scene, result)).toBeLessThan(0.05);
  expect(result.phase).toBe(seed === 9300565 ? 'partial' : 'ready');
});

it('does not cut into the product on a photo three times the size', async () => {
  const scene = touchingBoxScene(9300565), result = await removeInTask('white box', enlarged(scene, 3), smear);
  expect(result).toMatchObject({ phase: 'partial', size: { width: 1440, height: 1080 } });
  expect(productLost(scene, result)).toBeLessThan(0.05);
});

it('keeps the inpaint, not a plain fill that cuts the product, on a photo first fitted to another size', async () => {
  const scene = touchingBoxScene(9300077), frame = { width: 640, height: 480 };
  const result = await removeInTask('white box', { ...scene, data: scene.photo }, smear, frame);
  expect(result).toMatchObject({ inpaints: 1, size: frame });
  expect(productLost(scene, result)).toBeLessThan(0.05);
});
