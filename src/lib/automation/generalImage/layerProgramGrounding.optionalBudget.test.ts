import { describe, expect, it } from 'vitest';
import * as grounding from './layerProgramGrounding';
import * as builder from './sceneModelBuilder';
import type { Layer, LayerProgram } from './layerProgramTypes';
import { SCENE_MODEL_LIMITS, type SceneModel, type SceneModelTools, type SceneNormalizedBox, type ScenePart,
  type ScenePartQuery, type SceneRawSegmentMask } from './sceneModelTypes';

// Counters read through the namespaces so this file still loads against main's modules (failing-first run).
const productAsks = (grounding as unknown as { wholeWhereProductQueries?: { count: number } }).wholeWhereProductQueries ?? { count: 0 };
const boxSent = (builder as unknown as { peopleAndProductsBoxSeeds?: { count: number } }).peopleAndProductsBoxSeeds ?? { count: 0 };
const noRoom = (builder as unknown as { peopleAndProductsNoRoomSkips?: { count: number } }).peopleAndProductsNoRoomSkips
  ?? { count: 0 };
const { groundLayerProgramQueries } = grounding;
const { buildTier0SceneModel } = builder;

const W = 96, H = 64;
const NOUN_SAY = 'Cut the bank of lockers out and replace everything around it with pure white.';
const NO_NOUN_SAY = 'Make the background pure white.';
const BOX = { left: 0, top: 1100, right: 6100, bottom: 8700 } as const;

type Rect = readonly [number, number, number, number];
const rectMask = (rects: readonly Rect[]) => {
  const m = new Uint8Array(W * H);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 255;
  return m;
};
const lockers = rectMask([[4, 8, 56, 52]]);
const crate = rectMask([[66, 30, 84, 48]]);
const person = rectMask([[86, 10, 94, 38]]);

function photo() {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const c = lockers[i] ? [150, 152, 158] : crate[i] ? [170, 120, 60] : person[i] ? [60, 50, 40] : [118, 116, 115];
    data.set([c[0]!, c[1]!, c[2]!, 255], i * 4);
  }
  return data;
}

type Internals = { parts: Map<string, ScenePart>; registerPart(part: ScenePart): ScenePart };
const internals = (model: SceneModel) => model as unknown as Internals;

/** `people` adds a detected person to the scene's answers; products are the lockers and (optionally) the crate. */
function makeScene(opts: Readonly<{ people?: boolean; products?: 1 | 2 }> = {}) {
  const products = opts.products === 1 ? [lockers] : [lockers, crate];
  const raw = (alpha: Uint8Array): SceneRawSegmentMask => ({ alpha, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' });
  const tools: SceneModelTools = {
    segmentText: async text => (text === 'person' ? (opts.people ? [person] : []) : products).map(raw),
    segmentBox: async (_box: SceneNormalizedBox) => [raw(lockers)],
  };
  return buildTier0SceneModel({ pixels: { width: W, height: H, rgbaBase64: Buffer.from(photo()).toString('base64') },
    nativeSize: { width: W, height: H }, documentRevision: 'r', tools })!;
}

/**
 * Fills the scene to `maxParts - slack` with Tier-1 parts the program's own earlier queries grounded: the first is a
 * program-named part (oldest, so main's eviction takes it first), the rest padding; also two Tier-0 clones.
 */
function fill(model: SceneModel, slack: number) {
  const template = [...internals(model).parts.values()].find(part => part.tier === 0)!;
  const add = (name: string, tier: 0 | 1) => internals(model).registerPart({ ...template, name, kind: 'label', label: name, tier,
    provenance: tier === 0 ? template.provenance : 'tier1-sam' } as ScenePart);
  add('pad-0-a', 0); add('pad-0-b', 0);
  add('program-shelf', 1);
  for (let i = 0; internals(model).parts.size < SCENE_MODEL_LIMITS.maxParts - slack; i++) add(`pad-1-${i}`, 1);
}

const cutLayer = (): Layer => ({
  id: 'cut', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none',
  source: { op: 'cutout-background', params: { ...BOX, mode: 'solid', red: 255, green: 255, blue: 255 } },
} as unknown as Layer);
const program = (say: string): LayerProgram => ({
  programId: 'lp', sourceSha256: 'x', steerEpoch: 0, attempts: [], reframe: null, post: [],
  intent: [{ id: 'i1', say, layerId: 'cut' }], queries: [], pre: [cutLayer()],
} as unknown as LayerProgram);
const signal = new AbortController().signal;
const resolver = (entry: LayerProgram['queries'][number]) => ({ kind: 'resolved' as const, id: entry.id, reliable: true,
  box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } });
const ground = (model: SceneModel, say: string) =>
  (groundLayerProgramQueries as (...args: unknown[]) => ReturnType<typeof groundLayerProgramQueries>)(
    program(say), resolver, signal, undefined, undefined, false, model.toPartAtlas(), model);

/** Every part name with its working mask bytes, in registration order. */
const snapshot = (model: SceneModel) => [...internals(model).parts.entries()]
  .map(([name, part]) => [name, part.tier, part.kind, Buffer.from(part.mask.resolveWorkingMask()).toString('base64')] as const);

const ASKS = [
  ['text-only product ask (named noun)', NOUN_SAY, { kind: 'people-and-products', productPrompts: ['lockers'] }, 0],
  ['box-seeded product ask (ag-boxseed)', NO_NOUN_SAY, { kind: 'people-and-products', productPrompts: ['product'], box: BOX }, 1],
] as const;

describe('optional whole-where product ask on a scene at its part budget evicts nothing (ag-boxbudget)', () => {
  for (const [name, say, , boxes] of ASKS) {
    for (const [people, products] of [[false, 1], [false, 2], [true, 1], [true, 2]] as const) {
      it(`${name}, full budget, ${people ? 'a person' : 'no person'}, ${products} product(s): skipped, nothing evicted`, async () => {
        const model = makeScene({ people, products });
        fill(model, 0);
        const before = snapshot(model);
        const asks = productAsks.count, skips = noRoom.count, sent = boxSent.count;
        await ground(model, say);
        expect(productAsks.count - asks).toBe(1);
        // A person that does not fit stops the query before the box seed is sent.
        expect(boxSent.count - sent).toBe(people ? 0 : boxes);
        expect(noRoom.count - skips).toBe(1);
        // The program-named part, Tier-0 parts and the padding all survive; the scene is exactly as before the ask
        // (main before ag-cutouttier1: no ask, the layer refuses).
        expect(snapshot(model)).toEqual(before);
        expect(internals(model).parts.has('program-shelf')).toBe(true);
        expect(model.getPartsByKind('product')).toHaveLength(0);
      });
    }
  }

  for (const [name, say, query] of ASKS) {
    it(`${name}, budget minus 1, a person and a product: the person fits, the product stops; nothing evicted`, async () => {
      const model = makeScene({ people: true, products: 1 });
      fill(model, 1);
      const before = snapshot(model);
      const skips = noRoom.count;
      await ground(model, say);
      expect(noRoom.count - skips).toBe(1);
      const after = snapshot(model);
      expect(after.slice(0, before.length)).toEqual(before);
      expect(after.slice(before.length).map(entry => entry[0])).toEqual(['person:0']);
      expect(internals(model).parts.size).toBe(SCENE_MODEL_LIMITS.maxParts);
      // Unresolved: a later ask with room can still answer.
      internals(model).parts.delete('pad-1-0');
      const again = await model.ensurePart({ ...query, ifRoom: true } as ScenePartQuery);
      expect(again.map(part => part.name)).toEqual(['person:0', 'product']);
    });

    for (const slack of [1, 2, 10]) {
      it(`${name}, budget minus ${slack} with room for the answer: no skip; parts byte-identical to main's ask`, async () => {
        const products = slack === 1 ? 1 : 2;
        const branch = makeScene({ people: slack === 10, products });
        fill(branch, slack);
        const skips = noRoom.count;
        await ground(branch, say);
        expect(noRoom.count - skips).toBe(0);
        // Main's grounding: the same ask without the room check.
        const main = makeScene({ people: slack === 10, products });
        fill(main, slack);
        await main.ensurePart(query as ScenePartQuery);
        if (main.getPartsByKind('product').length >= 2) {
          // Main's grounding also arms the plane asks for 2+ products; replay them identically.
          for (const plane of ['floor', 'wall'] as const) {
            await main.ensurePart({ kind: 'sam-text', name: `whole-where-${plane}`, partKind: plane, text: plane, maxInstances: 2,
              ifRoom: true });
          }
        }
        expect(snapshot(branch)).toEqual(snapshot(main));
        // The box seed answers one product per prompt; the text ask answers every product.
        expect(branch.getPartsByKind('product')).toHaveLength('box' in query ? 1 : products);
        expect(internals(branch).parts.has('program-shelf')).toBe(true);
      });
    }
  }
});

describe('required and program-named asks keep main\'s eviction at a full budget', () => {
  it('the auto-people protection ask (program-named) still evicts the oldest Tier-1 part; never Tier-0 or people', async () => {
    const model = makeScene({ people: true });
    fill(model, 0);
    const skips = noRoom.count;
    await model.ensurePart({ kind: 'people-and-products', productPrompts: [] });
    expect(noRoom.count - skips).toBe(0);
    expect(internals(model).parts.has('person:0')).toBe(true);
    expect(internals(model).parts.has('program-shelf')).toBe(false);
    for (const name of ['pad-0-a', 'pad-0-b']) expect(internals(model).parts.has(name)).toBe(true);
  });

  it('a product ask without ifRoom still evicts oldest-first (main)', async () => {
    const model = makeScene({ products: 2 });
    fill(model, 0);
    const tier0 = [...internals(model).parts.values()].filter(part => part.tier === 0).map(part => part.name);
    const skips = noRoom.count;
    await model.ensurePart({ kind: 'people-and-products', productPrompts: ['lockers'] });
    expect(noRoom.count - skips).toBe(0);
    expect(model.getPartsByKind('product')).toHaveLength(2);
    expect(internals(model).parts.has('program-shelf')).toBe(false);
    for (const name of tier0) expect(internals(model).parts.has(name), name).toBe(true);
  });
});
