import { describe, expect, it } from 'vitest';
import type { Layer, MatteExpr, PartQuery, Raster, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { LayerProgramExecutionResult } from '@/lib/automation/generalImage/layerProgramRunner';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import type { SceneModel, SceneModelTools } from '@/lib/automation/generalImage/sceneModelTypes';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

// What an on-device removal takes beside its target, through the real scene model and the real flow: the shadow and rim
// of a candidate the person chose, a mirror image on a glossy surface, and a shadow that crosses the search box. A run
// that can send a paid image call sends exactly what it sent before.

const W = size.width, H = size.height;
type Rgb = readonly [number, number, number];
interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const SMOOTH = 7;
const inside = (b: Box, x: number, y: number) => x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h;
/** A soft shadow on every side of the box, 45% darker at contact. */
const shadowOf = (b: Box, x: number, y: number) => {
  const d = Math.max(b.x - x, x - (b.x + b.w - 1), b.y - y, y - (b.y + b.h - 1));
  return d >= 1 && d <= SMOOTH ? 0.55 + 0.45 * (d - 1) / SMOOTH : 1;
};
const table = (x: number, y: number): Rgb => { const n = (x * 7 + y * 3) % 5 - 2; return [176 + n, 150 + n, 128 + n]; };

function picture(paint: (x: number, y: number) => Rgb) {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) data.set([...paint(x, y).map(Math.round), 255], (y * W + x) * 4);
  return data;
}

const LEFT: Box = { x: 14, y: 36, w: 20, h: 22 }, RIGHT: Box = { x: 62, y: 36, w: 20, h: 22 };
const twoBoxes = picture((x, y) => {
  if (inside(LEFT, x, y) || inside(RIGHT, x, y)) return [240, 240, 238];
  const k = shadowOf(LEFT, x, y) * shadowOf(RIGHT, x, y);
  return table(x, y).map(v => v * k) as unknown as Rgb;
});
/** The detector stops one pixel short of the box on every side. */
const tight = (b: Box) => rect(b.x + 1, b.y + 1, b.w - 2, b.h - 2);

const removal = { goal: 'Remove the white box.', primaryTarget: true, removalTarget: true } as never;
const find: PartQuery = { kind: 'find', noun: 'white box', count: 'one' };

async function grounded(data: Uint8Array, masks: readonly Uint8Array[], query: PartQuery = find, tools: SceneModelTools = {}, nativeSize = size) {
  const model = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(W, H, data)!, nativeSize, documentRevision: 'extra',
    tools: { segmentText: async noun => /box|can/.test(noun)
      ? masks.map(alpha => ({ alpha, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' as const })) : [], ...tools } })!;
  return { model, result: await model.groundPartQuery('s1', query, undefined, removal) };
}

/** The working picture at twice the size, each pixel four times. */
const doubled = (data: Uint8Array) => Uint8Array.from({ length: data.length * 4 }, (_, o) => {
  const i = o >> 2, x = i % (W * 2), y = Math.floor(i / (W * 2));
  return data[((y >> 1) * W + (x >> 1)) * 4 + o % 4]!;
});

/** Runs the flow with a perfect local fill: every pixel its matte covers becomes the clean surface, or `fill`. */
async function remove(data: Uint8Array, truth: Uint8Array, model: SceneModel, where: MatteExpr, options: { paid?: boolean; fill?: Rgb } = {}) {
  const f = createFixture('single');
  const layer: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where, detail: 'none', source: { inpaint: 'lama' } };
  const source: Raster = { ...size, data };
  const sent: { source: Source; roi: unknown; crop: string }[] = [];
  const input: LayerProgramFlowInput = {
    ...f.flowInput, goal: 'Remove the white box.', sceneModel: model, workingSource: source, atlas: model.toPartAtlas(),
    imageServicesAllowed: options.paid === true,
    scene: { ...f.flowInput.scene, native: model.toPartAtlas().nativeSize, markRemoval: undefined, parts: model.listNumberedParts().map(({ part, pick }) => ({
      id: part.name, pick, kind: 'object' as const, label: part.label, reliable: true, box: part.bounds.normalized })) },
    hasImageServiceCapacity: () => true, hasPaidComparisonCapacity: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', reframe: null, post: [], pre: [layer], queries: 'part' in where ? [{ id: 's1', query: find }] : [],
        intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the white box.' }], summary: 'Remove the box.' }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (operation, crop, alpha) => {
      const out = crop.data.slice(), isPaid = 'generative' in operation;
      if (isPaid) sent.push({ source: operation, roi: crop.roi, crop: Buffer.from(crop.data).toString('base64') });
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const i = y * crop.width + x, at = (y + crop.roi.y) * W + x + crop.roi.x;
        // With the service on, the local fill is a flat dark patch, so the run asks for the paid repair.
        if (alpha[i]! >= 128) out.set(options.paid && !isPaid ? [92, 70, 50, 255] : options.fill ? [...options.fill, 255] : truth.subarray(at * 4, at * 4 + 4), i * 4);
      }
      return { ...crop, data: out };
    },
  };
  const outcome = await runLayerProgramFlow(input) as { status: string; execution?: LayerProgramExecutionResult | null };
  expect(outcome.execution, outcome.status).toBeTruthy();
  return { raster: outcome.execution!.raster, execution: outcome.execution!, sent };
}

const written = (raster: Raster, data: Uint8Array) => Uint8Array.from({ length: W * H }, (_, i) =>
  [0, 1, 2].some(c => raster.data[i * 4 + c] !== data[i * 4 + c]) ? 255 : 0);
/** Share of the pixels `test` names that the result left more than 12% off the clean surface. */
function left(raster: Raster, truth: Uint8Array, test: (x: number, y: number) => boolean) {
  let bad = 0, count = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!test(x, y)) continue;
    const o = (y * W + x) * 4;
    count++;
    if (Math.abs(raster.data[o]! - truth[o]!) > 0.12 * truth[o]!) bad++;
  }
  return bad / count;
}
const withoutExtra = (model: SceneModel): SceneModel => new Proxy(model, {
  get: (target, key) => {
    if (key === 'getLocalRemovalExtra') return undefined;
    const value = Reflect.get(target, key, target) as unknown;
    return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
  },
});

describe('the object the person picks', () => {
  const truth = picture((x, y) => {
    if (inside(LEFT, x, y)) return [240, 240, 238];
    return table(x, y).map(v => v * shadowOf(LEFT, x, y)) as unknown as Rgb;
  });
  const near = (x: number, y: number) => inside({ x: RIGHT.x - 6, y: RIGHT.y - 6, w: RIGHT.w + 12, h: RIGHT.h + 12 }, x, y);

  it('loses its shadow and rim like a single find, by pick and by part name; the other candidate is not written', async () => {
    const { model, result } = await grounded(twoBoxes, [tight(LEFT), tight(RIGHT)]);
    expect(result.status).toBe('ambiguous');
    const chosen = (result as Extract<typeof result, { status: 'ambiguous' }>).candidates[1]!;
    const pick = model.getPickForPart(chosen.name)!;
    for (const where of [{ pick }, { part: chosen.name }] as MatteExpr[]) {
      const { raster } = await remove(twoBoxes, truth, model, where);
      expect(left(raster, truth, near), JSON.stringify(where)).toBeLessThan(0.03);
      const touched = written(raster, twoBoxes);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(LEFT, x, y)) expect(touched[y * W + x]).toBe(0);
    }
    // Measuring it did not re-register the candidate, so the person's choice is still current.
    expect(model.getPartByPick(pick)).toBe(chosen);
  });

  it('leaves a dark candidate six pixels away untouched, its rim included', async () => {
    const dark: Box = { x: 28, y: 34, w: 18, h: 24 }, bright: Box = { x: 52, y: 34, w: 18, h: 24 };
    const scene = (whole: boolean) => picture((x, y) => {
      if (inside(dark, x, y)) return [96, 87, 76];
      if (whole && inside(bright, x, y)) return [240, 240, 238];
      return table(x, y).map(v => v * (whole ? shadowOf(bright, x, y) : 1)) as unknown as Rgb;
    });
    const data = scene(true);
    const { model, result } = await grounded(data, [tight(dark), tight(bright)]);
    const chosen = (result as Extract<typeof result, { status: 'ambiguous' }>).candidates[1]!;
    const { raster } = await remove(data, scene(false), model, { pick: model.getPickForPart(chosen.name)! }, { fill: [0, 255, 0] });
    const touched = written(raster, data);
    expect(touched[45 * W + 60]).toBe(255);
    let count = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(dark, x, y) && touched[y * W + x]) count++;
    expect(count).toBe(0);
  });

  it('gets nothing extra when the request was not a removal', async () => {
    const { model } = await grounded(twoBoxes, []);
    model.attachTools({ segmentText: async () => [LEFT, RIGHT].map(b => ({ alpha: tight(b), width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' as const })) });
    const result = await model.groundPartQuery('s2', find, undefined, { goal: 'Brighten the white box.', primaryTarget: true } as never);
    expect(result.status).toBe('ambiguous');
    for (const part of (result as Extract<typeof result, { status: 'ambiguous' }>).candidates) {
      expect(model.getLocalRemovalExtra!({ part: part.name })).toBeNull();
    }
  });
});

describe('a surface with its own dark pattern', () => {
  const seams = (x: number, y: number): Rgb => table(x, y).map(v => v * (x % 16 < 2 ? 0.55 : 1)) as unknown as Rgb;
  const tiles = (x: number, y: number): Rgb => table(x, y).map(v => v * ((x >> 4) + (y >> 4) & 1 ? 0.58 : 1)) as unknown as Rgb;
  const floors = [['plank seams', seams], ['dark tiles', tiles]] as const;
  for (const [name, floor] of floors) for (const scale of [1, 2]) {
    it(`keeps its ${name} around a picked object, photo at ${scale}x the working size`, async () => {
      const scene = (whole: boolean) => picture((x, y) => {
        if (inside(LEFT, x, y) || whole && inside(RIGHT, x, y)) return [240, 240, 238];
        return floor(x, y).map(v => v * shadowOf(LEFT, x, y) * (whole ? shadowOf(RIGHT, x, y) : 1)) as unknown as Rgb;
      });
      const data = scene(true);
      const { model, result } = await grounded(data, [tight(LEFT), tight(RIGHT)], find, {}, { width: W * scale, height: H * scale });
      const chosen = (result as Extract<typeof result, { status: 'ambiguous' }>).candidates[1]!;
      const { raster } = await remove(data, scene(false), model, { pick: model.getPickForPart(chosen.name)! }, { fill: [0, 255, 0] });
      const touched = written(raster, data);
      const reach = { x: RIGHT.x - SMOOTH - 1, y: RIGHT.y - SMOOTH - 1, w: RIGHT.w + 2 * SMOOTH + 2, h: RIGHT.h + 2 * SMOOTH + 2 };
      let outside = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (touched[y * W + x] && !inside(reach, x, y)) outside++;
      expect(touched[(RIGHT.y + 11) * W + RIGHT.x + 10], 'the object goes').toBe(255);
      expect(outside).toBe(0);
    });
  }
});

describe('a mirror image on a glossy surface', () => {
  const can: Box = { x: 34, y: 20, w: 28, h: 28 };
  const stripe = (y: number): Rgb => ((y - can.y) % 9 < 4 ? [210, 30, 40] : [244, 242, 236]);
  const contact = can.y + can.h;
  for (const [name, base] of [['dark', 40], ['pale', 150]] as const) {
    const glass = (_x: number, y: number): Rgb => [base + 0.3 * y, base + 3 + 0.3 * y, base + 9 + 0.3 * y];
    const truth = picture(glass);
    const under = (x: number, y: number) => x >= can.x && x < can.x + can.w && y >= contact && y < contact + 14;
    const scene = (below: (y: number) => Rgb, gain: (k: number) => number) => picture((x, y) => {
      if (inside(can, x, y)) return stripe(y);
      const k = y - contact;
      if (x < can.x || x >= can.x + can.w || k < 0 || k >= 20) return glass(x, y);
      return glass(x, y).map((s, c) => s + gain(k) * (below(k)[c]! - s)) as unknown as Rgb;
    });

    for (const [fit, mask] of [['whole', rect(can.x, can.y, can.w, can.h)], ['one pixel short', tight(can)]] as const) {
      it(`goes with the object on a ${name} surface, detector mask ${fit}`, async () => {
        const data = scene(k => stripe(contact - 1 - k), k => 0.45 * (1 - k / 24));
        const { model } = await grounded(data, [mask]);
        const { raster } = await remove(data, truth, model, { part: 's1' });
        expect(left(raster, truth, under)).toBeLessThan(0.05);
      });
    }

    it(`leaves a faded upside-down picture printed under the object on a ${name} surface`, async () => {
      const data = scene(k => stripe(contact - 1 - k), () => 0.4);
      for (const mask of [rect(can.x, can.y, can.w, can.h), tight(can)]) {
        const { model } = await grounded(data, [mask]);
        const { raster } = await remove(data, truth, model, { part: 's1' }, { fill: [0, 255, 0] });
        const touched = written(raster, data);
        // The rim may take the rows a detector mask stops short of; the picture itself stays.
        for (let y = contact + 2; y < contact + 20; y++) for (let x = can.x; x < can.x + can.w; x++) expect(touched[y * W + x], `${x},${y}`).toBe(0);
      }
    });

    it(`leaves an identical product standing directly below on a ${name} surface`, async () => {
      const data = scene(k => stripe(can.y + k), () => 1);
      const { model } = await grounded(data, [rect(can.x, can.y, can.w, can.h)]);
      const extra = model.getLocalRemovalExtra!({ part: 's1' });
      for (let y = contact; y < contact + 20; y++) for (let x = can.x; x < can.x + can.w; x++) expect(extra?.[y * W + x] ?? 0).toBe(0);
    });
  }
});

describe('a shadow that crosses the search box', () => {
  const box: Box = { x: 36, y: 34, w: 24, h: 24 };
  const data = picture((x, y) => inside(box, x, y) ? [240, 240, 238] : table(x, y).map(v => v * shadowOf(box, x, y)) as unknown as Rgb);
  const truth = picture(table);
  const mask = rect(box.x, box.y, box.w, box.h);
  const around = (x: number, y: number) => inside({ x: box.x - 6, y: box.y - 6, w: box.w + 12, h: box.h + 12 }, x, y);
  const near = { left: 3600, top: 3400, right: 6400, bottom: 6200 };

  it('goes whole, as it does without a box', async () => {
    for (const query of [find, { ...find, near }] as PartQuery[]) {
      const { model } = await grounded(data, [mask], query);
      const { raster } = await remove(data, truth, model, { part: 's1' });
      expect(left(raster, truth, around), JSON.stringify(query)).toBeLessThan(0.03);
    }
  });

  it('goes whole on a photo twice the working size, in the draft and in Keep', async () => {
    const nativeSize = { width: W * 2, height: H * 2 };
    const { model } = await grounded(data, [mask], { ...find, near } as PartQuery, {}, nativeSize);
    const { raster, execution } = await remove(data, truth, model, { part: 's1' });
    expect(left(raster, truth, around)).toBeLessThan(0.03);
    const steps = buildLayerProgramOperationRaster(execution, 0, nativeSize).programSteps!;
    const kept = renderLayerProgramPublication({ ...nativeSize, data: doubled(data) }, steps).after;
    const clean = doubled(truth);
    let off = 0, count = 0;
    for (let y = 0; y < nativeSize.height; y++) for (let x = 0; x < nativeSize.width; x++) {
      if (!around(x >> 1, y >> 1)) continue;
      const o = (y * nativeSize.width + x) * 4;
      count++;
      if (Math.abs(kept.data[o]! - clean[o]!) > 0.12 * clean[o]!) off++;
    }
    expect(off / count).toBeLessThan(0.05);
  });

  it('leaves out a product found after the shadow was first measured', async () => {
    const { model } = await grounded(data, [mask]);
    const product = rect(box.x + box.w + 1, box.y, 4, box.h);
    const covered = () => model.getLocalRemovalExtra!({ part: 's1' })!.filter((value, i) => value && product[i]).length;
    expect(covered()).toBeGreaterThan(20);
    model.registerPart({ ...model.getPart('s1')!, name: 'mug', kind: 'product', mask: { ...model.getPart('s1')!.mask, resolveWorkingMask: () => product } });
    expect(covered()).toBe(0);
  });

  it('stays inside a part the target lies within, and inside an area the person painted', async () => {
    const shelf = rect(0, 0, W, box.y + box.h + 2);
    const { model } = await grounded(data, [mask]);
    const parent = model.registerPart({ ...model.getPart('s1')!, name: 'shelf', kind: 'custom',
      mask: { ...model.getPart('s1')!.mask, resolveWorkingMask: () => shelf } });
    await model.groundPartQuery('s3', { ...find, within: { part: parent.name }, near } as PartQuery, undefined, removal);
    const extra = model.getLocalRemovalExtra!({ part: 's3' });
    expect(extra?.some(Boolean), 'a shadow is found inside the shelf').toBe(true);
    for (let i = 0; i < W * H; i++) if (!shelf[i]) expect(extra![i]).toBe(0);

    const painted = await grounded(data, [], find, {
      resolvePersonSelection: async () => ({ alpha: mask, width: W, height: H, score: 1, scoreKind: 'predicted-iou' }) });
    const plane = painted.model.getLocalRemovalExtra!({ part: 's1' });
    // The person's mask may widen by its own 4 px rim allowance only.
    if (plane) for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (!inside({ x: box.x - 4, y: box.y - 4, w: box.w + 8, h: box.h + 8 }, x, y)) expect(plane[y * W + x]).toBe(0);
    }
  });
});

/** What a paid service was sent for one removal: the area, the picture and the write scope. */
async function sentFor(data: Uint8Array, truth: Uint8Array, model: SceneModel, where: MatteExpr) {
  const { sent } = await remove(data, truth, model, where, { paid: true });
  expect(sent).toHaveLength(1);
  return sent.map(call => ({ roi: call.roi, crop: call.crop, scope: paidMarkSourceScope(call.source) }));
}

describe('a run that can send a paid image call', () => {
  const count = (mask: Uint8Array | null | undefined) => mask?.filter(Boolean).length ?? 0;

  it('sends the same area and picture as before for a mirror image', async () => {
    const can: Box = { x: 34, y: 20, w: 28, h: 28 }, contact = can.y + can.h;
    const stripe = (y: number): Rgb => ((y - can.y) % 9 < 4 ? [210, 30, 40] : [244, 242, 236]);
    const glass = (_x: number, y: number): Rgb => [40 + 0.3 * y, 43 + 0.3 * y, 49 + 0.3 * y];
    const data = picture((x, y) => {
      const k = y - contact;
      if (inside(can, x, y)) return stripe(y);
      if (x < can.x || x >= can.x + can.w || k < 0 || k >= 20) return glass(x, y);
      return glass(x, y).map((s, c) => s + 0.45 * (1 - k / 24) * (stripe(contact - 1 - k)[c]! - s)) as unknown as Rgb;
    });
    const { model } = await grounded(data, [rect(can.x, can.y, can.w, can.h)]);
    expect(count(model.getLocalRemovalExtra!({ part: 's1' }))).toBeGreaterThan(count(model.getAttachedShadow!('s1')) + 100);
    const before = await sentFor(data, picture(glass), withoutExtra(model), { part: 's1' });
    expect(await sentFor(data, picture(glass), model, { part: 's1' })).toEqual(before);
  });
});
