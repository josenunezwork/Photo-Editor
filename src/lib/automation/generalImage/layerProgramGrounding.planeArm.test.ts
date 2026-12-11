import { describe, expect, it } from 'vitest';
import * as grounding from './layerProgramGrounding';
import { buildTier0SceneModel } from './sceneModelBuilder';
import * as opSource from './sources/opSource';
import { renderLayerSource } from './sources/layerSourceComposite';
import { runSource } from './sources/runSource';
import type { Layer, LayerProgram, PartAtlas, ResolvedMatte, RgbCrop } from './layerProgramTypes';
import type { SceneModel, SceneModelTools, ScenePartQuery, SceneRawSegmentMask } from './sceneModelTypes';

// Counters read through the namespace so this file still loads against main's layerProgramGrounding.ts.
const planeAsks = (grounding as unknown as { wholeWherePlaneQueries?: { count: number } }).wholeWherePlaneQueries ?? { count: 0 };
const dropped = (opSource as unknown as { wholeWherePlaneDropped?: { count: number } }).wholeWherePlaneDropped ?? { count: 0 };
const { groundLayerProgramQueries } = grounding;

const W = 96, H = 64;
const T3_SAY = 'Cut the bank of lockers out and replace everything around it with pure white.';

type Rect = readonly [number, number, number, number];
const rectMask = (rects: readonly Rect[]) => {
  const m = new Uint8Array(W * H);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 255;
  return m;
};
const and = (a: Uint8Array, b: Uint8Array) => Uint8Array.from(a, (v, i) => v && b[i] ? 255 : 0);
const minus = (a: Uint8Array, b: Uint8Array) => Uint8Array.from(a, (v, i) => v && !b[i] ? 255 : 0);
const count = (m: Uint8Array) => m.reduce((n, v) => n + (v ? 1 : 0), 0);
const overlap = (a: Uint8Array, b: Uint8Array) => a.reduce((n, v, i) => n + (v && b[i] ? 1 : 0), 0);
const iou = (a: Uint8Array, b: Uint8Array) => {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] && b[i]) inter++; if (a[i] || b[i]) union++; }
  return union ? inter / union : 1;
};

const lockers = rectMask([[24, 8, 64, 52]]);
/** The floor SAM answers for "floor": the lower band, lockers excluded. */
const floor = minus(rectMask([[0, 40, W, H]]), lockers);
/** A "product" SAM answer that is really the floor: about 90% of the floor answer, all of it on the floor. */
const fakeProduct = and(floor, rectMask([[0, 40, 87, H]]));

function photo() {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    let c: readonly number[] = y >= 40 ? [94, 97, 97] : [116, 115, 115];
    if (lockers[i]) c = x % 8 === 0 ? [96, 96, 98] : [150, 152, 158];
    data.set([c[0]!, c[1]!, c[2]!, 255], i * 4);
  }
  return data;
}

type Script = Readonly<Record<string, readonly Uint8Array[]>>;
function scene(data: Uint8Array, script: Script, failText?: string) {
  const asked: string[] = [];
  const raw = (alpha: Uint8Array): SceneRawSegmentMask => ({ alpha, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' });
  const tools: SceneModelTools = {
    segmentText: async text => { asked.push(text); return (script[text] ?? []).map(raw); },
  };
  const model = buildTier0SceneModel({ pixels: { width: W, height: H, rgbaBase64: Buffer.from(data).toString('base64') },
    nativeSize: { width: W, height: H }, documentRevision: 'r', tools })!;
  const ensured: ScenePartQuery[] = [];
  const ensurePart = model.ensurePart.bind(model);
  (model as { ensurePart: SceneModel['ensurePart'] }).ensurePart = async (query, signal) => {
    ensured.push(query);
    if (failText && query.kind === 'sam-text' && query.text === failText) throw new Error('sam failed');
    return ensurePart(query, signal);
  };
  return { model, asked, ensured };
}

const cutLayer = (where: Layer['where'] = { part: 'whole-photo' }, op = 'cutout-background'): Layer => ({
  id: 'cut', kind: 'patch', where, detail: 'none',
  source: { op, params: { left: 0, top: 1100, right: 6100, bottom: 8700, mode: 'solid', red: 255, green: 255, blue: 255 } },
} as unknown as Layer);

function program(layer: Layer = cutLayer(), queries: LayerProgram['queries'] = []): LayerProgram {
  return {
    programId: 'lp', sourceSha256: 'x', steerEpoch: 0, attempts: [], reframe: null, post: [],
    intent: [{ id: 'i1', say: T3_SAY, layerId: layer.id }], queries, pre: [layer],
  } as unknown as LayerProgram;
}

const signal = new AbortController().signal;
const resolver = (entry: LayerProgram['queries'][number]) => ({ kind: 'resolved' as const, id: entry.id, reliable: true,
  box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } });

async function ground(model: SceneModel | null, prog: LayerProgram, atlas: PartAtlas) {
  return (groundLayerProgramQueries as (...args: unknown[]) => ReturnType<typeof groundLayerProgramQueries>)(
    prog, resolver, signal, undefined, undefined, false, atlas, model);
}

async function render(data: Uint8Array, atlas: PartAtlas, layer: Layer = cutLayer()) {
  const crop: RgbCrop = { width: W, height: H, roi: { x: 0, y: 0, width: W, height: H }, data };
  const matte: ResolvedMatte = { roi: crop.roi, alpha: new Uint8Array(W * H).fill(255), band: new Uint8Array(W * H), reliable: true };
  const source = (layer as Extract<Layer, { kind: 'patch' }>).source;
  const composed = await renderLayerSource(source, crop, matte, { raster: { width: W, height: H, data }, atlas, grid: 'working', frame: null, where: layer.where },
    runSource, { width: W, height: H, data }, 'none');
  // Keep reads the retained alpha (255 = backdrop); the subject is its inverse.
  return { out: composed.raster.data, alpha: composed.alpha, subject: Uint8Array.from(composed.alpha, v => (v ? 0 : 255)) };
}

/** Main's grounding of the same program: the product ask alone, nothing after it. */
async function mainRender(script: Script) {
  const data = photo();
  const s = scene(data, script);
  await s.model.ensurePart({ kind: 'people-and-products', productPrompts: ['lockers'] });
  return render(data, s.model.toPartAtlas());
}

const PRODUCT_ASK: ScenePartQuery = { kind: 'people-and-products', productPrompts: ['lockers'], ifRoom: true };
const planeAsk = (plane: 'floor' | 'wall'): ScenePartQuery =>
  ({ kind: 'sam-text', name: `whole-where-${plane}`, partKind: plane, text: plane, maxInstances: 2, ifRoom: true });

describe('a whole-photo background layer with two products and no grounded plane asks SAM for floor and wall', () => {
  it('asks people-and-products, then floor, then wall (once each); the plane-like product leaves the subject', async () => {
    const data = photo();
    const script = { lockers: [lockers, fakeProduct], floor: [floor] };
    const s = scene(data, script);
    const atlas = s.model.toPartAtlas();
    const asksBefore = planeAsks.count;
    await ground(s.model, program(), atlas);
    expect(s.ensured).toEqual([PRODUCT_ASK, planeAsk('floor'), planeAsk('wall')]);
    expect(s.asked).toEqual(['person', 'lockers', 'floor', 'wall']);
    expect(planeAsks.count - asksBefore).toBe(2);
    expect(s.model.getPartsByKind('floor').map(part => part.name)).toEqual(['floor', 'whole-where-floor']);

    const droppedBefore = dropped.count;
    const branch = await render(data, atlas);
    // The plane branch of opSource fired (ag-planeadmit's rule-12 counter) and the subject is the real product.
    expect(dropped.count - droppedBefore).toBe(1);
    expect(iou(branch.subject, lockers)).toBeGreaterThan(0.98);
    expect(overlap(branch.subject, fakeProduct)).toBe(0);

    // Main keeps the floor-shaped "product" in the subject.
    const main = await mainRender(script);
    expect(overlap(main.subject, fakeProduct)).toBeGreaterThan(count(fakeProduct) * 0.9);
  });

  it('a SAM with no floor or wall answer: output byte-identical to main', async () => {
    const data = photo();
    const script = { lockers: [lockers, fakeProduct] };
    const s = scene(data, script);
    const atlas = s.model.toPartAtlas();
    await ground(s.model, program(), atlas);
    expect(s.ensured).toEqual([PRODUCT_ASK, planeAsk('floor'), planeAsk('wall')]);
    expect(s.model.getPartsByKind('floor').map(part => part.name)).toEqual(['floor']);
    const droppedBefore = dropped.count;
    const branch = await render(data, atlas);
    expect(dropped.count - droppedBefore).toBe(0);
    const main = await mainRender(script);
    expect(Buffer.from(branch.out).equals(Buffer.from(main.out))).toBe(true);
    expect(Buffer.from(branch.alpha).equals(Buffer.from(main.alpha))).toBe(true);
  });

  it('a failed floor ask still asks the wall and leaves the scene as main', async () => {
    const data = photo();
    const script = { lockers: [lockers, fakeProduct], floor: [floor] };
    const s = scene(data, script, 'floor');
    const atlas = s.model.toPartAtlas();
    await ground(s.model, program(), atlas);
    expect(s.ensured).toEqual([PRODUCT_ASK, planeAsk('floor'), planeAsk('wall')]);
    const branch = await render(data, atlas);
    const main = await mainRender(script);
    expect(Buffer.from(branch.out).equals(Buffer.from(main.out))).toBe(true);
  });
});

describe('no plane ask anywhere else', () => {
  it('a reliable SAM-grounded floor already in the scene: no plane ask', async () => {
    const s = scene(photo(), { lockers: [lockers, fakeProduct], 'tiled floor': [floor] });
    await s.model.ensurePart({ kind: 'sam-text', name: 'q-floor', partKind: 'floor', text: 'tiled floor' });
    s.ensured.length = 0;
    const before = planeAsks.count;
    await ground(s.model, program(), s.model.toPartAtlas());
    expect(s.ensured).toEqual([PRODUCT_ASK]);
    expect(planeAsks.count - before).toBe(0);
  });

  it('a layer that is not whole-crop: no product ask, no plane ask', async () => {
    const s = scene(photo(), { lockers: [lockers, fakeProduct], floor: [floor] });
    const before = planeAsks.count;
    await ground(s.model, program(cutLayer({ part: 'q1' }),
      [{ id: 'q1', query: { kind: 'find', noun: 'lockers' } }] as unknown as LayerProgram['queries']), s.model.toPartAtlas());
    expect(s.ensured).toHaveLength(0);
    expect(planeAsks.count - before).toBe(0);
  });

  it('no product ask made (the scene already holds a product): no plane ask', async () => {
    const s = scene(photo(), { lockers: [lockers, fakeProduct], floor: [floor] });
    await s.model.ensurePart(PRODUCT_ASK);
    s.ensured.length = 0;
    const before = planeAsks.count;
    await ground(s.model, program(), s.model.toPartAtlas());
    expect(s.ensured).toHaveLength(0);
    expect(planeAsks.count - before).toBe(0);
  });

  it('a product ask that throws: no plane ask', async () => {
    const s = scene(photo(), { lockers: [lockers, fakeProduct], floor: [floor] });
    const ensurePart = s.model.ensurePart;
    (s.model as { ensurePart: SceneModel['ensurePart'] }).ensurePart = async (query, sig) => {
      if (query.kind === 'people-and-products') { s.ensured.push(query); throw new Error('sam down'); }
      return ensurePart(query, sig);
    };
    const before = planeAsks.count;
    await ground(s.model, program(), s.model.toPartAtlas());
    expect(s.ensured).toEqual([PRODUCT_ASK]);
    expect(planeAsks.count - before).toBe(0);
  });

  it('one product answered (the plane drop can never fire on one): no plane ask, same as t3', async () => {
    const s = scene(photo(), { lockers: [lockers], floor: [floor] });
    const before = planeAsks.count;
    await ground(s.model, program(), s.model.toPartAtlas());
    expect(s.ensured).toEqual([PRODUCT_ASK]);
    expect(s.asked).toEqual(['person', 'lockers']);
    expect(planeAsks.count - before).toBe(0);
  });
});
