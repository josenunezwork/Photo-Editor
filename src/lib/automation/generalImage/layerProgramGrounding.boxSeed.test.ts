import { describe, expect, it } from 'vitest';
import * as grounding from './layerProgramGrounding';
import * as builder from './sceneModelBuilder';
import type { Layer, LayerProgram, PartAtlas } from './layerProgramTypes';
import type { SceneModel, SceneModelTools, SceneNormalizedBox, ScenePartQuery, SceneRawSegmentMask } from './sceneModelTypes';

// Counters are read through the namespaces so this file still loads against main's sources (failing-first run).
const boxSeeded = (grounding as unknown as { wholeWhereBoxSeededQueries?: { count: number } }).wholeWhereBoxSeededQueries ?? { count: 0 };
const boxSent = (builder as unknown as { peopleAndProductsBoxSeeds?: { count: number } }).peopleAndProductsBoxSeeds ?? { count: 0 };
const { groundLayerProgramQueries } = grounding;
const { buildTier0SceneModel } = builder;

const W = 100, H = 80;
const T3_BOX = { left: 0, top: 1100, right: 6100, bottom: 8700 } as const;
const NO_NOUN_SAY = 'Make the background pure white.';

type Rect = readonly [number, number, number, number];
const rectMask = (rects: readonly Rect[]) => {
  const m = new Uint8Array(W * H);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 255;
  return m;
};
/** The object inside the planner's box (left 61%, rows 11-87%) and a decoy the generic "product" prompt prefers. */
const INSIDE = rectMask([[4, 12, 56, 66]]);
const DECOY = rectMask([[70, 20, 96, 60]]);

function pixels() {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    const c = INSIDE[i] ? [150, 152, 158] : DECOY[i] ? [40, 90, 200] : [118, 116, 115];
    data.set([c[0]!, c[1]!, c[2]!, 255], i * 4);
  }
  return data;
}

type ToolOpts = Readonly<{ withBox?: boolean; boxAnswer?: readonly Uint8Array[] }>;
function scene(opts: ToolOpts = {}) {
  const texts: string[] = [];
  const boxes: { box: SceneNormalizedBox; label: string | undefined }[] = [];
  const raw = (alpha: Uint8Array, score = 0.9): SceneRawSegmentMask => ({ alpha, width: W, height: H, score, scoreKind: 'predicted-iou' });
  const tools: SceneModelTools = {
    segmentText: async text => { texts.push(text); return text === 'person' ? [] : [raw(DECOY, 0.92)]; },
    ...(opts.withBox === false ? {} : {
      segmentBox: async (box: SceneNormalizedBox, label: string | undefined) => {
        boxes.push({ box, label });
        return (opts.boxAnswer ?? [INSIDE]).map((alpha, i) => raw(alpha, 0.95 - i * 0.1));
      },
    }),
  };
  const data = pixels();
  const model = buildTier0SceneModel({ pixels: { width: W, height: H, rgbaBase64: Buffer.from(data).toString('base64') },
    nativeSize: { width: W, height: H }, documentRevision: 'r', tools })!;
  const ensured: ScenePartQuery[] = [];
  const ensurePart = model.ensurePart.bind(model);
  (model as { ensurePart: SceneModel['ensurePart'] }).ensurePart = (query, signal) => { ensured.push(query); return ensurePart(query, signal); };
  return { model, texts, boxes, ensured };
}

const layer = (where: Layer['where'] = { part: 'whole-photo' }, op = 'cutout-background',
  box: Readonly<Record<string, number>> = T3_BOX): Layer => ({
  id: 'cut', kind: 'patch', where, detail: 'none',
  source: { op, params: op === 'replace-background'
    ? { mode: 'solid', red: 255, green: 255, blue: 255 }
    : { ...box, mode: 'solid', red: 255, green: 255, blue: 255 } },
} as unknown as Layer);

const program = (l: Layer = layer(), say = NO_NOUN_SAY): LayerProgram => ({
  programId: 'lp', sourceSha256: 'x', steerEpoch: 0, attempts: [], reframe: null, post: [],
  intent: [{ id: 'i1', say, layerId: l.id }], queries: [], pre: [l],
} as unknown as LayerProgram);

const signal = new AbortController().signal;
const resolver = (entry: LayerProgram['queries'][number]) => ({ kind: 'resolved' as const, id: entry.id, reliable: true,
  box: { left: 0, top: 0, right: 10_000, bottom: 10_000 } });
const ground = (model: SceneModel, prog: LayerProgram, atlas: PartAtlas) =>
  (groundLayerProgramQueries as (...args: unknown[]) => ReturnType<typeof groundLayerProgramQueries>)(
    prog, resolver, signal, undefined, undefined, false, atlas, model);

async function cell(prog: LayerProgram, opts: ToolOpts = {}) {
  const s = scene(opts);
  const before = { seeded: boxSeeded.count, sent: boxSent.count };
  await ground(s.model, prog, s.model.toPartAtlas());
  return { ...s, seeded: boxSeeded.count - before.seeded, sent: boxSent.count - before.sent };
}

const productMask = (model: SceneModel) => model.getPartsByKind('product')[0]?.mask.resolveWorkingMask() ?? null;
const overlapWith = (mask: Uint8Array | null, ref: Uint8Array) => mask ? mask.reduce((n, v, i) => n + (v >= 128 && ref[i] ? 1 : 0), 0) : 0;

describe('whole-where box seed (ag-boxseed)', () => {
  it('a no-noun whole-photo cutout with a partial box sends one boxed query and keeps the object inside the box', async () => {
    const c = await cell(program());
    expect(c.ensured).toEqual([{ kind: 'people-and-products', productPrompts: ['product'], box: T3_BOX, ifRoom: true }]);
    expect(c.seeded).toBe(1);
    expect(c.sent).toBe(1);
    expect(c.boxes).toEqual([{ box: T3_BOX, label: 'product' }]);
    expect(c.texts).toEqual(['person']);
    const mask = productMask(c.model);
    expect(overlapWith(mask, INSIDE)).toBe(INSIDE.reduce((n, v) => n + (v ? 1 : 0), 0));
    expect(overlapWith(mask, DECOY)).toBe(0);
  });

  const mainCells: readonly [string, LayerProgram, readonly ScenePartQuery[]][] = [
    ['named noun', program(layer(), 'Cut the bank of lockers out and replace everything around it with pure white.'),
      [{ kind: 'people-and-products', productPrompts: ['lockers'], ifRoom: true }]],
    ['full-frame box', program(layer(undefined, undefined, { left: 0, top: 0, right: 10_000, bottom: 10_000 })),
      [{ kind: 'people-and-products', productPrompts: ['product'], ifRoom: true }]],
    ['box just over the 90% margin', program(layer(undefined, undefined, { left: 0, top: 0, right: 10_000, bottom: 9_100 })),
      [{ kind: 'people-and-products', productPrompts: ['product'], ifRoom: true }]],
    ['replace-background (no box params)', program(layer(undefined, 'replace-background')),
      [{ kind: 'people-and-products', productPrompts: ['product'], ifRoom: true }]],
    ['non-background op', program(layer(undefined, 'masked-tone')), []],
    ['not-whole where', program(layer({ part: 'backdrop' })), []],
  ];
  it.each(mainCells)('%s sends main\'s exact query with no box key', async (_name, prog, expected) => {
    const c = await cell(prog);
    expect(c.ensured).toEqual(expected);
    for (const query of c.ensured) expect(Object.hasOwn(query, 'box')).toBe(false);
    expect(c.seeded).toBe(0);
    expect(c.sent).toBe(0);
    expect(c.boxes).toEqual([]);
  });

  it('the box path falls back to the text query when the box tool is absent or finds nothing', async () => {
    for (const opts of [{ withBox: false }, { boxAnswer: [] }] as const) {
      const c = await cell(program(), opts);
      expect(c.ensured).toEqual([{ kind: 'people-and-products', productPrompts: ['product'], box: T3_BOX, ifRoom: true }]);
      expect(c.texts).toEqual(['person', 'product']);
      expect(overlapWith(productMask(c.model), DECOY)).toBeGreaterThan(0);
    }
  });

  it('the builder cache key separates boxed and unboxed queries', async () => {
    const s = scene();
    const before = boxSent.count;
    await s.model.ensurePart({ kind: 'people-and-products', productPrompts: ['product'] }, signal);
    expect(s.boxes).toHaveLength(0);
    await s.model.ensurePart({ kind: 'people-and-products', productPrompts: ['product'], box: T3_BOX } as ScenePartQuery, signal);
    expect(s.boxes).toHaveLength(1);
    await s.model.ensurePart({ kind: 'people-and-products', productPrompts: ['product'], box: T3_BOX } as ScenePartQuery, signal);
    await s.model.ensurePart({ kind: 'people-and-products', productPrompts: ['product'] }, signal);
    expect(s.boxes).toHaveLength(1);
    expect(s.texts.filter(text => text === 'product')).toHaveLength(1);
    expect(boxSent.count - before).toBe(1);
  });
});
