import { describe, expect, it } from 'vitest';
import * as grounding from './layerProgramGrounding';
import { buildTier0SceneModel } from './sceneModelBuilder';
import { renderLayerSource } from './sources/layerSourceComposite';
import { runSource } from './sources/runSource';
import type { Layer, LayerProgram, PartAtlas, ResolvedMatte, RgbCrop } from './layerProgramTypes';
import type { SceneModel, SceneModelTools, ScenePartQuery, SceneRawSegmentMask } from './sceneModelTypes';

// Read the counter through the namespace so this file still loads against main's layerProgramGrounding.ts.
const queried = (grounding as unknown as { wholeWhereProductQueries?: { count: number } }).wholeWhereProductQueries ?? { count: 0 };
const { groundLayerProgramQueries } = grounding;

const W = 96, H = 64;
const WALL = [116, 115, 115] as const;
const FLOOR = [94, 97, 97] as const;
const PERSON = [180, 120, 90] as const;
const T3_SAY = 'Cut the bank of lockers out and replace everything around it with pure white.';

type Rect = readonly [number, number, number, number];
const rectMask = (rects: readonly Rect[]) => {
  const m = new Uint8Array(W * H);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * W + x] = 255;
  return m;
};
const or = (...masks: Uint8Array[]) => Uint8Array.from(masks[0]!, (_, i) => masks.some(m => m[i]) ? 255 : 0);
const minus = (a: Uint8Array, b: Uint8Array) => Uint8Array.from(a, (v, i) => v && !b[i] ? 255 : 0);
const count = (m: Uint8Array) => m.reduce((n, v) => n + (v ? 1 : 0), 0);
const overlap = (a: Uint8Array, b: Uint8Array) => a.reduce((n, v, i) => n + (v && b[i] ? 1 : 0), 0);
const iou = (a: Uint8Array, b: Uint8Array) => {
  let inter = 0, union = 0;
  for (let i = 0; i < a.length; i++) { if (a[i] && b[i]) inter++; if (a[i] || b[i]) union++; }
  return union ? inter / union : 1;
};

/** Wall above, floor below, locker banks with door seams, optional person and colour overrides. */
function photo(products: Uint8Array, opts: { lockerRgb?: readonly number[]; floorRgb?: readonly number[]; person?: Uint8Array } = {}) {
  const data = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    let c: readonly number[] = y >= 40 ? opts.floorRgb ?? FLOOR : WALL;
    if (products[i]) c = x % 8 === 0 ? [96, 96, 98] : opts.lockerRgb ?? [150, 152, 158];
    if (opts.person?.[i]) c = PERSON;
    data.set([c[0]!, c[1]!, c[2]!, 255], i * 4);
  }
  return data;
}

type Script = Readonly<Record<string, readonly Uint8Array[]>>;
function scene(data: Uint8Array, script: Script) {
  const asked: string[] = [];
  const raw = (alpha: Uint8Array): SceneRawSegmentMask => ({ alpha, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' });
  const tools: SceneModelTools = {
    segmentText: async text => { asked.push(text); return (script[text] ?? []).map(raw); },
  };
  const model = buildTier0SceneModel({ pixels: { width: W, height: H, rgbaBase64: Buffer.from(data).toString('base64') },
    nativeSize: { width: W, height: H }, documentRevision: 'r', tools })!;
  const ensured: ScenePartQuery[] = [];
  const ensurePart = model.ensurePart.bind(model);
  (model as { ensurePart: SceneModel['ensurePart'] }).ensurePart = (query, signal) => { ensured.push(query); return ensurePart(query, signal); };
  return { model, asked, ensured };
}

const cutLayer = (where: Layer['where'] = { part: 'whole-photo' }, op = 'cutout-background'): Layer => ({
  id: 'cut', kind: 'patch', where, detail: 'none',
  source: { op, params: { left: 0, top: 1100, right: 6100, bottom: 8700, mode: 'solid', red: 255, green: 255, blue: 255 } },
} as unknown as Layer);

function program(layer: Layer = cutLayer(), say = T3_SAY, queries: LayerProgram['queries'] = []): LayerProgram {
  return {
    programId: 'lp', sourceSha256: 'x', steerEpoch: 0, attempts: [], reframe: null, post: [],
    intent: [{ id: 'i1', say, layerId: layer.id }], queries, pre: [layer],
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
  return renderLayerSource(source, crop, matte, { raster: { width: W, height: H, data }, atlas, grid: 'working', frame: null, where: layer.where },
    runSource, { width: W, height: H, data }, 'none');
}

/** Kept = the output pixel still carries the photo's own colour and is not white. */
function kept(out: Uint8Array, data: Uint8Array) {
  const k = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    const same = out[o] === data[o] && out[o + 1] === data[o + 1] && out[o + 2] === data[o + 2];
    k[i] = same && !(out[o] === 255 && out[o + 1] === 255 && out[o + 2] === 255) ? 255 : 0;
  }
  return k;
}
const nonWhiteOutside = (out: Uint8Array, subject: Uint8Array) => {
  let n = 0;
  for (let i = 0; i < W * H; i++) if (!subject[i] && (out[i * 4] !== 255 || out[i * 4 + 1] !== 255 || out[i * 4 + 2] !== 255)) n++;
  return n;
};

async function refusalOf(run: () => Promise<unknown>) {
  try { await run(); return null; } catch (error) { return (error as Error).message; }
}

/** Runs one t3-shaped cell: ground with the scene, then compose the recorded cutout layer. */
async function t3Cell(data: Uint8Array, script: Script, prog = program()) {
  const s = scene(data, script);
  const atlas = s.model.toPartAtlas();
  expect(s.model.getPartsByKind('product')).toHaveLength(0);
  const before = queried.count;
  const result = await ground(s.model, prog, atlas);
  const reached = queried.count - before;
  const composed = await render(data, atlas, prog.pre[0]);
  const out = composed.raster;
  // Keep reads the retained alpha (the backdrop): its inverse must be exactly what the preview kept.
  expect(count(minus(kept(out.data, data), Uint8Array.from(composed.alpha, v => (v ? 0 : 255))))).toBe(0);
  return { ...s, atlas, result, reached, out, keptArea: count(Uint8Array.from(composed.alpha, v => (v ? 0 : 255))) };
}

describe('whole-photo background layer asks the scene for a Tier-1 product before rendering', () => {
  const lockers = rectMask([[24, 8, 64, 52]]);

  it('t3 shape: no Tier-0 product, scripted Tier-1 reply -> a product part, cutout keeps it on white', async () => {
    const data = photo(lockers);
    const cell = await t3Cell(data, { lockers: [lockers] });
    expect(cell.reached).toBe(1);
    expect(cell.ensured).toEqual([{ kind: 'people-and-products', productPrompts: ['lockers'], ifRoom: true }]);
    expect(cell.asked).toEqual(['person', 'lockers']);
    expect(cell.model.getPartsByKind('product').map(part => part.name)).toEqual(['product']);
    expect(iou(kept(cell.out.data, data), lockers)).toBeGreaterThan(0.98);
    expect(nonWhiteOutside(cell.out.data, lockers)).toBe(0);
  });

  it('lockers touching a same-colour wall: the wall is never kept', async () => {
    const data = photo(lockers, { lockerRgb: WALL });
    const cell = await t3Cell(data, { lockers: [lockers] });
    const wall = minus(rectMask([[0, 0, W, 40]]), lockers);
    expect(overlap(kept(cell.out.data, data), wall)).toBe(0);
    expect(nonWhiteOutside(cell.out.data, lockers)).toBe(0);
    expect(iou(kept(cell.out.data, data), lockers)).toBeGreaterThan(0.98);
  });

  it('a person against the lockers (product mask leaking over them): 0 person pixels kept', async () => {
    const person = rectMask([[56, 14, 72, 60]]);
    const data = photo(lockers, { person });
    // The product answer covers the lockers AND the person standing against them.
    const cell = await t3Cell(data, { person: [person], lockers: [or(lockers, person)] });
    expect(cell.model.getPartsByKind('person')).toHaveLength(1);
    const keptMask = kept(cell.out.data, data);
    expect(overlap(keptMask, person)).toBe(0);
    expect(iou(keptMask, minus(lockers, person))).toBeGreaterThan(0.98);
  });

  it('a same-colour floor plane under the lockers is never kept', async () => {
    const data = photo(lockers, { floorRgb: [150, 152, 158] });
    const cell = await t3Cell(data, { lockers: [lockers] });
    const floor = minus(rectMask([[0, 40, W, H]]), lockers);
    expect(overlap(kept(cell.out.data, data), floor)).toBe(0);
    expect(iou(kept(cell.out.data, data), lockers)).toBeGreaterThan(0.98);
  });

  it('two products: both kept, the gap and a bystander are white', async () => {
    const left = rectMask([[6, 10, 34, 50]]), right = rectMask([[58, 10, 88, 50]]);
    const person = rectMask([[40, 16, 50, 60]]);
    const both = or(left, right);
    const data = photo(both, { person });
    const cell = await t3Cell(data, { person: [person], lockers: [left, right] });
    expect(cell.model.getPartsByKind('product')).toHaveLength(2);
    const keptMask = kept(cell.out.data, data);
    expect(iou(keptMask, both)).toBeGreaterThan(0.98);
    expect(overlap(keptMask, person)).toBe(0);
    expect(nonWhiteOutside(cell.out.data, both)).toBe(0);
  });

  it('no Tier-1 product, or one over 95% of the crop, keeps main\'s refusal text', async () => {
    const data = photo(lockers);
    const mainText = await refusalOf(async () => render(data, scene(data, {}).model.toPartAtlas()));
    expect(mainText).toMatch(/where covers the whole area as backdrop/u);
    const none = scene(data, {});
    await ground(none.model, program(), none.model.toPartAtlas());
    expect(none.ensured).toHaveLength(1);
    expect(await refusalOf(async () => render(data, none.model.toPartAtlas()))).toBe(mainText);
    const huge = scene(data, { lockers: [rectMask([[0, 0, W, H]])] });
    await ground(huge.model, program(), huge.model.toPartAtlas());
    expect(huge.model.getPartsByKind('product')).toHaveLength(1);
    expect(await refusalOf(async () => render(data, huge.model.toPartAtlas()))).toBe(mainText);
  });

  it('replace-background and an all-255 where that is not the whole-photo id also qualify', async () => {
    const data = photo(lockers);
    const atlas: PartAtlas = { ...scene(data, {}).model.toPartAtlas() };
    const full255: PartAtlas = { ...atlas, getMask: (ref, grid, roi) => 'pick' in ref ? new Uint8Array(roi ? roi.width * roi.height : W * H).fill(255)
      : atlas.getMask(ref, grid, roi), isReliable: ref => 'pick' in ref || atlas.isReliable(ref) };
    const picked = scene(data, { lockers: [lockers] });
    const before = queried.count;
    await ground(picked.model, program(cutLayer({ pick: 1 } as unknown as Layer['where'], 'replace-background')), full255);
    // A where that resolves to every pixel (here an unnumbered pick 1) qualifies like the whole-photo id.
    expect(queried.count - before).toBe(1);
    expect(picked.ensured).toHaveLength(1);
    const full = await t3Cell(data, { lockers: [lockers] }, program(cutLayer({ part: 'full-frame' }, 'replace-background')));
    expect(full.reached).toBe(1);
    expect(iou(kept(full.out.data, data), lockers)).toBeGreaterThan(0.98);
    const halfPick = scene(data, { lockers: [lockers] });
    await ground(halfPick.model, program(cutLayer({ pick: 1 } as unknown as Layer['where'], 'replace-background')), halfPick.model.toPartAtlas());
    // Pick 1 does not resolve on this scene, so it is not a whole-crop where: no query.
    expect(halfPick.ensured).toHaveLength(0);
  });
});

describe('every other program grounds exactly as main (no extra scene query)', () => {
  const lockers = rectMask([[24, 8, 64, 52]]);
  const data = photo(lockers);
  const cells: readonly [string, LayerProgram][] = [
    ['cutout on a find part', program(cutLayer({ part: 'q1' }), T3_SAY,
      [{ id: 'q1', query: { kind: 'find', noun: 'lockers' } }] as unknown as LayerProgram['queries'])],
    ['backdrop-only where', program(cutLayer({ not: { part: 'q1' } } as Layer['where']), T3_SAY,
      [{ id: 'q1', query: { kind: 'find', noun: 'lockers' } }] as unknown as LayerProgram['queries'])],
    ['whole-photo fill patch', program({ id: 'cut', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none', source: { fill: [255, 255, 255] } } as unknown as Layer)],
    ['whole-photo other op', program(cutLayer({ part: 'whole-photo' }, 'auto-levels'))],
    ['whole-photo adjust', program({ id: 'cut', kind: 'adjust', where: { part: 'whole-photo' }, node: { kind: 'brightness', amount: 0.1 } } as unknown as Layer)],
  ];
  for (const [name, prog] of cells) {
    it(name, async () => {
      const withScene = scene(data, { lockers: [lockers] });
      const without = scene(data, { lockers: [lockers] });
      const before = queried.count;
      const a = await ground(withScene.model, prog, withScene.model.toPartAtlas());
      const b = await ground(null, prog, without.model.toPartAtlas());
      expect(queried.count - before).toBe(0);
      expect(withScene.ensured).toHaveLength(0);
      expect(withScene.asked).toHaveLength(0);
      expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    });
  }

  it('a scene that already holds a product part makes no extra query', async () => {
    const s = scene(data, { lockers: [lockers] });
    await s.model.ensurePart({ kind: 'people-and-products', productPrompts: ['lockers'] });
    s.ensured.length = 0;
    const before = queried.count;
    await ground(s.model, program(), s.model.toPartAtlas());
    expect(queried.count - before).toBe(0);
    expect(s.ensured).toHaveLength(0);
  });

  it('the plan names the subject; a background-only intent falls back to the scene\'s default product prompt', () => {
    const noun = (grounding as unknown as { wholeWhereSubjectNoun?: (say: string) => string | null }).wholeWhereSubjectNoun;
    expect(noun?.(T3_SAY)).toBe('lockers');
    expect(noun?.('Replace the background behind the chair with white.')).toBe('chair');
    expect(noun?.('Isolate the red mailbox on white.')).toBe('red mailbox');
    expect(noun?.('Make the background white.')).toBeNull();
    expect(noun?.('Cut the workers out.')).toBeNull();
  });
});
