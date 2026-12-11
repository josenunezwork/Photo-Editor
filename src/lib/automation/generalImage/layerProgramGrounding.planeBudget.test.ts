
import { describe, expect, it } from 'vitest';
import * as grounding from './layerProgramGrounding';
import * as builder from './sceneModelBuilder';
import * as opSource from './sources/opSource';
import { renderLayerSource } from './sources/layerSourceComposite';
import { runSource } from './sources/runSource';
import type { Layer, LayerProgram, PartAtlas, ResolvedMatte, RgbCrop } from './layerProgramTypes';
import { SCENE_MODEL_LIMITS, type SceneModel, type SceneModelTools, type ScenePart, type ScenePartQuery,
  type SceneRawSegmentMask } from './sceneModelTypes';

// Counters read through the namespace so this file still loads against main's modules.
const planeAsks = (grounding as unknown as { wholeWherePlaneQueries?: { count: number } }).wholeWherePlaneQueries ?? { count: 0 };
const noRoom = (builder as unknown as { samTextNoRoomSkips?: { count: number } }).samTextNoRoomSkips ?? { count: 0 };
const dropped = (opSource as unknown as { wholeWherePlaneDropped?: { count: number } }).wholeWherePlaneDropped ?? { count: 0 };
const { groundLayerProgramQueries } = grounding;
const { buildTier0SceneModel } = builder;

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
const overlap = (a: Uint8Array, b: Uint8Array) => a.reduce((n, v, i) => n + (v && b[i] ? 1 : 0), 0);

const lockers = rectMask([[24, 8, 64, 52]]);
/** A second real product, standing on the floor beside the lockers. */
const crate = rectMask([[70, 30, 84, 48]]);
const person = rectMask([[2, 10, 10, 38]]);
const floor = minus(minus(rectMask([[0, 40, W, H]]), lockers), crate);
const floorSliver = and(floor, rectMask([[0, 58, 20, H]]));
const wall = minus(minus(minus(rectMask([[0, 0, W, 40]]), lockers), crate), person);
const wallSliver = and(wall, rectMask([[86, 0, W, 10]]));
/** A "product" SAM answer that is really the floor (ag-planearm's case). */
const fakeProduct = and(floor, rectMask([[0, 52, 60, H]]));

function photo() {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    let c: readonly number[] = y >= 40 ? [94, 97, 97] : [116, 115, 115];
    if (lockers[i]) c = x % 8 === 0 ? [96, 96, 98] : [150, 152, 158];
    if (crate[i]) c = [170, 120, 60];
    if (person[i]) c = [60, 50, 40];
    data.set([c[0]!, c[1]!, c[2]!, 255], i * 4);
  }
  return data;
}

/** Two or three products, a person, and the planearm floor/wall answers (two instances each: up to 4 plane parts). */
const script = (products: 2 | 3): Readonly<Record<string, readonly Uint8Array[]>> => ({
  person: [person],
  lockers: products === 3 ? [lockers, crate, fakeProduct] : [lockers, fakeProduct],
  floor: [floor, floorSliver],
  wall: [wall, wallSliver],
});

type Internals = { parts: Map<string, ScenePart>; registerPart(part: ScenePart): ScenePart };
const internals = (model: SceneModel) => model as unknown as Internals;

/** Parts the product ask adds on an empty-of-padding scene (person + products), measured, not assumed. */
async function productAskAdds(products: 2 | 3) {
  const model = makeScene(products).model;
  const before = internals(model).parts.size;
  await model.ensurePart(PRODUCT_ASK);
  return internals(model).parts.size - before;
}

function makeScene(products: 2 | 3) {
  const data = photo();
  const s = script(products);
  const raw = (alpha: Uint8Array): SceneRawSegmentMask => ({ alpha, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' });
  const tools: SceneModelTools = { segmentText: async text => (s[text] ?? []).map(raw) };
  const model = buildTier0SceneModel({ pixels: { width: W, height: H, rgbaBase64: Buffer.from(data).toString('base64') },
    nativeSize: { width: W, height: H }, documentRevision: 'r', tools })!;
  return { model, data };
}

/**
 * Pads the scene with `count` clones of a Tier-0 part, as Tier-0 parts or as Tier-1 parts (the program's own earlier
 * query parts), so the scene sits at the chosen distance from maxParts once the product ask has answered.
 */
function pad(model: SceneModel, count: number, tier: 0 | 1) {
  const template = [...internals(model).parts.values()].find(part => part.tier === 0)!;
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    const name = `pad-${tier}-${i}`;
    internals(model).registerPart({ ...template, name, kind: 'label', label: name, tier,
      provenance: tier === 0 ? template.provenance : 'tier1-sam' } as ScenePart);
    names.push(name);
  }
  return names;
}

const cutLayer = (): Layer => ({
  id: 'cut', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none',
  source: { op: 'cutout-background', params: { left: 0, top: 1100, right: 6100, bottom: 8700, mode: 'solid', red: 255, green: 255, blue: 255 } },
} as unknown as Layer);

const program = (): LayerProgram => ({
  programId: 'lp', sourceSha256: 'x', steerEpoch: 0, attempts: [], reframe: null, post: [],
  intent: [{ id: 'i1', say: T3_SAY, layerId: 'cut' }], queries: [], pre: [cutLayer()],
} as unknown as LayerProgram);

const signal = new AbortController().signal;
const resolver = (entry: LayerProgram['queries'][number]) => ({ kind: 'resolved' as const, id: entry.id, reliable: true,
  box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } });

async function ground(model: SceneModel) {
  return (groundLayerProgramQueries as (...args: unknown[]) => ReturnType<typeof groundLayerProgramQueries>)(
    program(), resolver, signal, undefined, undefined, false, model.toPartAtlas(), model);
}

async function render(data: Uint8Array, atlas: PartAtlas) {
  const crop: RgbCrop = { width: W, height: H, roi: { x: 0, y: 0, width: W, height: H }, data };
  const matte: ResolvedMatte = { roi: crop.roi, alpha: new Uint8Array(W * H).fill(255), band: new Uint8Array(W * H), reliable: true };
  const layer = cutLayer() as Extract<Layer, { kind: 'patch' }>;
  const composed = await renderLayerSource(layer.source, crop, matte, { raster: { width: W, height: H, data }, atlas, grid: 'working', frame: null, where: layer.where },
    runSource, { width: W, height: H, data }, 'none');
  return { out: composed.raster.data, alpha: composed.alpha, subject: Uint8Array.from(composed.alpha, v => (v ? 0 : 255)) };
}

const PRODUCT_ASK: ScenePartQuery = { kind: 'people-and-products', productPrompts: ['lockers'] };
const planeNames = (model: SceneModel) => ['floor', 'wall'].flatMap(kind => model.getPartsByKind(kind as 'floor')
  .filter(part => part.provenance !== 'tier0-plane').map(part => part.name));

/** Builds the scene at `slack` free part slots after the product ask, then grounds the whole-where program. */
async function cell(products: 2 | 3, slack: number, padTier: 0 | 1) {
  const adds = await productAskAdds(products);
  const { model, data } = makeScene(products);
  const tier0Before = [...internals(model).parts.values()].filter(part => part.tier === 0).map(part => part.name);
  const padded = pad(model, SCENE_MODEL_LIMITS.maxParts - internals(model).parts.size - adds - slack, padTier);
  const asksBefore = planeAsks.count, skipsBefore = noRoom.count;
  await ground(model);
  const productNames = model.getPartsByKind('product').map(part => part.name);
  return { model, data, tier0Before, padded, productNames, asks: planeAsks.count - asksBefore, skips: noRoom.count - skipsBefore };
}

/** The same padded scene with only the product ask: main's pre-planearm grounding. */
async function productOnly(products: 2 | 3, slack: number, padTier: 0 | 1) {
  const adds = await productAskAdds(products);
  const { model, data } = makeScene(products);
  pad(model, SCENE_MODEL_LIMITS.maxParts - internals(model).parts.size - adds - slack, padTier);
  await model.ensurePart(PRODUCT_ASK);
  return { model, data };
}

const FULL_CELLS = [
  // [products, free slots after the product ask, plane parts expected to fit]
  [2, 2, 2], [2, 1, 1], [2, 0, 0],
  [3, 2, 2], [3, 1, 1], [3, 0, 0],
] as const;

describe('whole-where plane asks on a scene at its part budget never evict what the program holds', () => {
  for (const [products, slack, fits] of FULL_CELLS) {
    for (const padTier of [0, 1] as const) {
      it(`${products} products, budget minus ${slack}, padding Tier-${padTier}: every product, person, Tier-0 and earlier `
        + `part survives; ${fits} plane part(s) added`, async () => {
        const c = await cell(products, slack, padTier);
        expect(c.productNames).toHaveLength(products);
        expect(c.asks).toBe(2);
        const parts = internals(c.model).parts;
        expect(parts.size).toBeLessThanOrEqual(SCENE_MODEL_LIMITS.maxParts);
        // Products the product ask answered are all still in the scene.
        for (const name of c.productNames) expect(parts.has(name), name).toBe(true);
        expect(c.model.getPartsByKind('product')).toHaveLength(products);
        // People and Tier-0 parts are never evicted; neither are the earlier (padding) parts.
        expect(c.model.getPartsByKind('person').length).toBeGreaterThan(0);
        for (const name of [...c.tier0Before, ...c.padded]) expect(parts.has(name), name).toBe(true);
        // The plane asks add only what fits, and say when one did not (rule 12).
        expect(planeNames(c.model)).toHaveLength(fits);
        expect(c.skips).toBe(fits < 4 ? 1 + (fits < 2 ? 1 : 0) : 0);

        const droppedBefore = dropped.count;
        const branch = await render(c.data, c.model.toPartAtlas());
        const drops = dropped.count - droppedBefore;
        // The real products stay in the subject whatever the budget: as much of each as with room for every plane.
        const roomy = await cell(products, 10, padTier);
        const reference = await render(roomy.data, roomy.model.toPartAtlas());
        for (const product of products === 3 ? [lockers, crate] : [lockers]) {
          expect(overlap(branch.subject, product)).toBeGreaterThan(overlap(product, product) * 0.9);
          expect(overlap(branch.subject, product)).toBeGreaterThanOrEqual(overlap(reference.subject, product));
        }
        if (fits > 0) {
          // The floor part is present when opSource's whole-where filter reads it: the drop fires.
          expect(drops).toBe(1);
          expect(overlap(branch.subject, fakeProduct)).toBe(0);
        } else {
          // No room for a plane: main's pre-planearm render, byte for byte.
          expect(drops).toBe(0);
          const main = await productOnly(products, slack, padTier);
          const mainRender = await render(main.data, main.model.toPartAtlas());
          expect(Buffer.from(branch.out).equals(Buffer.from(mainRender.out))).toBe(true);
          expect(Buffer.from(branch.alpha).equals(Buffer.from(mainRender.alpha))).toBe(true);
        }
      });
    }
  }
});

describe('a scene under the budget is unchanged', () => {
  for (const products of [2, 3] as const) {
    it(`${products} products, room for all 4 plane parts: no skip; parts and render equal main's plane asks`, async () => {
      const c = await cell(products, 10, 0);
      expect(c.skips).toBe(0);
      expect(planeNames(c.model)).toEqual(['whole-where-floor', 'whole-where-floor:1', 'whole-where-wall', 'whole-where-wall:1']);

      // Main's planearm grounding: the same asks without the room check.
      const main = await productOnly(products, 10, 0);
      for (const plane of ['floor', 'wall'] as const) {
        await main.model.ensurePart({ kind: 'sam-text', name: `whole-where-${plane}`, partKind: plane, text: plane, maxInstances: 2 });
      }
      expect([...internals(c.model).parts.keys()]).toEqual([...internals(main.model).parts.keys()]);
      const a = await render(c.data, c.model.toPartAtlas());
      const b = await render(main.data, main.model.toPartAtlas());
      expect(Buffer.from(a.out).equals(Buffer.from(b.out))).toBe(true);
      expect(Buffer.from(a.alpha).equals(Buffer.from(b.alpha))).toBe(true);
    });
  }

  it('a sam-text ask without the room check still evicts oldest-first at a full budget (main, other queries)', async () => {
    const { model } = makeScene(2);
    const padded = pad(model, SCENE_MODEL_LIMITS.maxParts - internals(model).parts.size, 1);
    const skipsBefore = noRoom.count;
    await model.ensurePart({ kind: 'sam-text', name: 'q-floor', partKind: 'floor', text: 'floor', maxInstances: 1 });
    expect(internals(model).parts.has('q-floor')).toBe(true);
    expect(internals(model).parts.has(padded[0]!)).toBe(false);
    expect(noRoom.count - skipsBefore).toBe(0);
  });
});
