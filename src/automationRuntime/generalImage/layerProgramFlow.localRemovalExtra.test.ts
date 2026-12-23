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
// of a candidate the person chose, and a shadow that crosses the search box. An object that has to stay keeps its shadow,
// a mirror image is taken only as far as without all this, and a run that can send a paid image call sends what it did.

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

type Permission = Readonly<{ alpha: Uint8Array; size: typeof size }>;
interface RemoveOptions { readonly paid?: boolean; readonly fill?: Rgb; readonly protect?: MatteExpr; readonly painted?: Permission; readonly allowed?: Permission;
  readonly source?: Source; readonly also?: MatteExpr; readonly competeBadSource?: string }

/** Runs the flow with a perfect local fill: every pixel its matte covers becomes the clean surface, or `fill`. */
async function remove(data: Uint8Array, truth: Uint8Array, model: SceneModel, where: MatteExpr, options: RemoveOptions = {}) {
  const f = createFixture('single');
  const layer: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where, detail: 'none', source: options.source ?? { inpaint: 'lama' },
    ...(options.protect ? { protect: options.protect } : {}) };
  const layers: Layer[] = options.also ? [layer, { ...layer, id: 's2', where: options.also }] : [layer];
  const source: Raster = { ...size, data };
  const sent: { source: Source; roi: unknown; crop: string }[] = [];
  const competing = options.competeBadSource !== undefined;
  let localVariants = 0, sourceCalls = 0;
  const input: LayerProgramFlowInput = {
    ...f.flowInput, goal: 'Remove the white box.', sceneModel: model, workingSource: source, atlas: model.toPartAtlas(),
    imageServicesAllowed: options.paid === true, userPermissionMask: options.painted, writePermissionMask: options.allowed,
    scene: { ...f.flowInput.scene, native: model.toPartAtlas().nativeSize, markRemoval: undefined,
      ...(competing ? { inpaintLamaAvailable: true, inpaintDonorAvailable: true } : {}),
      parts: model.listNumberedParts().map(({ part, pick }) => ({
        id: part.name, pick, kind: 'object' as const, label: part.label, reliable: true, box: part.bounds.normalized })) },
    ...(competing ? { competitionConfig: { enabledKinds: { removal: true } }, onLocalVariants: () => { localVariants++; } } : {}),
    hasImageServiceCapacity: () => true, hasPaidComparisonCapacity: () => true,
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    propose: async context => context.mode === 'plan'
      ? { kind: 'layer-program-plan', reframe: null, post: [], pre: layers, queries: [...'part' in where ? [{ id: 's1', query: find }] : [], ...options.also ? [{ id: 's2', query: find }] : []],
        intent: layers.map(({ id }) => ({ id: `i-${id}`, layerId: id, say: 'Remove the white box.' })), summary: 'Remove the box.' }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (operation, crop, alpha) => {
      sourceCalls++;
      const out = crop.data.slice(), isPaid = 'generative' in operation;
      const kind = 'inpaint' in operation ? `inpaint:${operation.inpaint}` : 'fill' in operation ? `fill:${String(operation.fill)}` : 'other';
      if (isPaid) sent.push({ source: operation, roi: crop.roi, crop: Buffer.from(crop.data).toString('base64') });
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const i = y * crop.width + x, at = (y + crop.roi.y) * W + x + crop.roi.x;
        // With the service on, the local fill is a flat dark patch, so the run asks for the paid repair.
        if (alpha[i]! >= 128) out.set(
          competing && kind === options.competeBadSource ? [20, 220, 20, 255]
            : options.paid && !isPaid ? [92, 70, 50, 255]
              : options.fill ? [...options.fill, 255] : truth.subarray(at * 4, at * 4 + 4),
          i * 4);
      }
      return { ...crop, data: out };
    },
  };
  const outcome = await runLayerProgramFlow(input) as unknown as { status: string; program?: { pre: Layer[] }; execution?: LayerProgramExecutionResult | null };
  return { status: outcome.status, raster: outcome.execution?.raster ?? source, execution: outcome.execution!, sent,
    localVariants, sourceCalls, winner: (outcome.program?.pre[0] as Extract<Layer, { kind: 'patch' }> | undefined)?.source };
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

describe('a mirror image, or a picture printed upside down, under the object', () => {
  const can: Box = { x: 34, y: 20, w: 28, h: 28 }, contact = can.y + can.h;
  const stripe = (y: number): Rgb => ((y - can.y) % 9 < 4 ? [210, 30, 40] : [244, 242, 236]);
  const under = [['a fading mirror image', (k: number) => 0.45 * (1 - k / 24)], ['a print', () => 0.4]] as const;
  const surfaces = [['dark', 40], ['pale', 150]] as const;
  const masks = [['whole', rect(can.x, can.y, can.w, can.h)], ['one pixel short', tight(can)]] as const;
  for (const [what, gain] of under) for (const [name, base] of surfaces) for (const [fit, mask] of masks) {
    it(`goes no further than without the extra area: ${what} on a ${name} surface, detector mask ${fit}`, async () => {
      const glass = (_x: number, y: number): Rgb => [base + 0.3 * y, base + 3 + 0.3 * y, base + 9 + 0.3 * y];
      const data = picture((x, y) => {
        if (inside(can, x, y)) return stripe(y);
        const k = y - contact;
        if (x < can.x || x >= can.x + can.w || k < 0 || k >= 20) return glass(x, y);
        return glass(x, y).map((s, c) => s + gain(k) * (stripe(contact - 1 - k)[c]! - s)) as unknown as Rgb;
      });
      const { model } = await grounded(data, [mask]);
      const run = async (scene: SceneModel) => {
        const { status, raster } = await remove(data, picture(glass), scene, { part: 's1' }, { fill: [0, 255, 0] });
        return { status, touched: written(raster, data) };
      };
      expect(await run(model)).toEqual(await run(withoutExtra(model)));
    });
  }

  it('stays as it was beside a shadow the search box cut, which goes', async () => {
    const box: Box = { x: 36, y: 20, w: 24, h: 24 }, foot = box.y + box.h, near = { left: 3600, top: 1900, right: 6400, bottom: 5000 };
    const bands = (y: number): Rgb => ((y - box.y) % 9 < 4 ? [250, 214, 150] : [246, 246, 244]);
    const data = picture((x, y) => {
      if (inside(box, x, y)) return bands(y);
      const base = table(x, y).map(v => v * shadowOf(box, x, y)), k = y - foot;
      if (x < box.x || x >= box.x + box.w || k < 0 || k >= 20) return base as unknown as Rgb;
      return base.map((s, c) => s + 0.35 * (1 - k / 24) * (bands(foot - 1 - k)[c]! - s)) as unknown as Rgb;
    });
    const { model } = await grounded(data, [rect(box.x, box.y, box.w, box.h)], { ...find, near } as PartQuery);
    const now = written((await remove(data, picture(table), model, { part: 's1' }, { fill: [0, 255, 0] })).raster, data);
    const before = written((await remove(data, picture(table), withoutExtra(model), { part: 's1' }, { fill: [0, 255, 0] })).raster, data);
    let shadow = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (now[y * W + x] === before[y * W + x]) continue;
      expect(before[y * W + x], `${x},${y} was written before`).toBe(0);
      expect(shadowOf(box, x, y), `${x},${y} is shadow`).toBeLessThan(1);
      shadow++;
    }
    expect(shadow).toBeGreaterThan(20);
  });
});

describe('an object that has to stay', () => {
  const box: Box = { x: 38, y: 30, w: 20, h: 22 };
  const data = picture((x, y) => inside(box, x, y) ? [240, 240, 238] : table(x, y).map(v => v * shadowOf(box, x, y)) as unknown as Rgb);
  const truth = picture(table);
  /** The box with `grow` pixels around it, down to `rows` rows of the box. */
  const cover = (grow: number, rows = box.h + grow) => rect(box.x - grow, box.y - grow, box.w + 2 * grow, rows + grow);
  const unchanged = (raster: Raster) => written(raster, data).every(value => !value);

  async function covered(kind: 'person' | 'product' | 'label', mask: Uint8Array, first: boolean, picked = false) {
    const other = tight({ x: 4, y: 4, w: 14, h: 14 });
    let segments: Uint8Array[] = picked ? [other, tight(box)] : [tight(box)];
    const model = buildTier0SceneModel({ pixels: encodeGeneralImagePixels(W, H, data)!, nativeSize: size, documentRevision: 'extra',
      tools: { segmentText: async noun => (/person/.test(noun) ? [mask] : /box/.test(noun) ? segments : [])
        .map(alpha => ({ alpha, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' as const })) } })!;
    const add = async () => {
      if (kind === 'person') { await model.groundPartQuery('p1', { kind: 'auto-people' } as PartQuery); return; }
      segments = [mask];
      await model.groundPartQuery('p0', { kind: 'find', noun: 'box', count: 'one' });
      segments = picked ? [other, tight(box)] : [tight(box)];
      model.registerPart({ ...model.getPart('p0')!, name: 'p1', kind });
    };
    if (first) await add();
    const result = await model.groundPartQuery('s1', find, undefined, removal);
    if (!first) await add();
    const chosen = result.status === 'ambiguous' ? result.candidates.find(part => part.mask.resolveWorkingMask()[40 * W + 48]! >= 128)! : null;
    const where: MatteExpr = chosen ? { pick: model.getPickForPart(chosen.name)! } : { part: 's1' };
    return { model, where };
  }

  for (const kind of ['person', 'product', 'label'] as const) for (const first of [true, false]) for (const picked of [false, true]) {
    it(`keeps its shadow when a ${kind} found ${first ? 'before' : 'after'} it covers it, ${picked ? 'picked' : 'found'}`, async () => {
      for (const grow of [2, 4, 8, 20]) {
        const { model, where } = await covered(kind, cover(grow), first, picked);
        const main = await remove(data, truth, withoutExtra(model), where);
        const { status, raster } = await remove(data, truth, model, where);
        // Only a product can be what the object stands on; then the object goes whole.
        const gone = left(raster, truth, (x, y) => inside(box, x, y)) < 0.05;
        if (kind !== 'product') expect(gone, `${grow} px`).toBe(false);
        if (gone) continue;
        // Never "completed" with the object still there and only its shadow gone.
        expect(status, `${grow} px`).toBe(main.status);
        expect(unchanged(raster), `${grow} px`).toBe(true);
      }
    });
  }

  it('keeps its shadow when it is fenced by the layer, by a subtraction or by a painted or permitted area', async () => {
    const { model } = await grounded(data, [tight(box)]);
    const guard = model.registerPart({ ...model.getPart('s1')!, name: 'guard', kind: 'custom',
      mask: { ...model.getPart('s1')!.mask, resolveWorkingMask: () => cover(1) } });
    const away: Permission = { alpha: cover(1).map(value => value ? 0 : 255), size };
    const cases: readonly (readonly [string, MatteExpr, RemoveOptions])[] = [
      ['protect', { part: 's1' }, { protect: { part: guard.name } }],
      ['minus', { minus: [{ part: 's1' }, { part: guard.name }] }, {}],
      ['painted', { part: 's1' }, { painted: away }],
      ['permitted', { part: 's1' }, { allowed: away }],
    ];
    for (const [name, where, options] of cases) {
      const main = await remove(data, truth, withoutExtra(model), where, options);
      const { status, raster } = await remove(data, truth, model, where, options);
      expect(status, name).toBe(main.status);
      expect(unchanged(raster), name).toBe(true);
    }
  });

  it('is removed as before where only a part of it is covered', async () => {
    for (const [rows, name] of [[6, 'a quarter'], [18, 'most']] as const) {
      const { model } = await covered('person', cover(8, rows), true);
      const main = await remove(data, truth, withoutExtra(model), { part: 's1' });
      const { status, raster } = await remove(data, truth, model, { part: 's1' });
      const before = written(main.raster, data), now = written(raster, data);
      expect(status, name).toBe(main.status);
      let gone = 0;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inside(box, x, y)) {
        expect(now[y * W + x], `${name} ${x},${y}`).toBe(before[y * W + x]);
        if (now[y * W + x]) gone++;
      }
      expect(gone, name).toBeGreaterThan(20);
      // Most of the object stays: its shadow is taken no further than before.
      if (name === 'most') expect(now).toEqual(before);
    }
  });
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

describe('a removal beside another one', () => {
  const both = async () => {
    let mask = rect(LEFT.x, LEFT.y, LEFT.w, LEFT.h);
    const { model } = await grounded(twoBoxes, [], find, { segmentText: async noun => /box/.test(noun)
      ? [{ alpha: mask, width: W, height: H, score: 0.9, scoreKind: 'predicted-iou' as const }] : [] });
    mask = rect(RIGHT.x, RIGHT.y, RIGHT.w, RIGHT.h);
    await model.groundPartQuery('s2', find, undefined, removal);
    return model;
  };
  const shadowTaken = async (also: MatteExpr) => {
    const { raster } = await remove(twoBoxes, picture(table), await both(), { part: 's1' }, { fill: [0, 255, 0], also });
    const touched = written(raster, twoBoxes);
    let count = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!inside(LEFT, x, y) && shadowOf(LEFT, x, y) < 1 && touched[y * W + x]) count++;
    return count;
  };

  it('takes the shadow of its target when the other one only leaves that target out', async () => {
    const alone = await shadowTaken({ part: 's2' });
    expect(alone).toBeGreaterThan(400);
    for (const also of [{ minus: [{ part: 's2' }, { part: 's1' }] }, { intersect: [{ part: 's2' }, { not: { part: 's1' } }] }] as MatteExpr[]) {
      expect(await shadowTaken(also), JSON.stringify(also)).toBe(alone);
    }
  });
});

describe('a product part around the object', () => {
  const ring: Source = { fill: 'match-ring' };
  async function onProduct(product: Uint8Array, picked: boolean) {
    const { model, result } = await grounded(twoBoxes, picked ? [tight(LEFT), tight(RIGHT)] : [tight(RIGHT)], find, { segmentText: async noun =>
      (noun === 'product' ? [product] : /box/.test(noun) ? picked ? [tight(LEFT), tight(RIGHT)] : [tight(RIGHT)] : [])
        .map(alpha => ({ alpha, width: W, height: H, score: 0.95, scoreKind: 'predicted-iou' as const })) });
    await model.ensurePart({ kind: 'people-and-products' } as never);
    const where: MatteExpr = result.status === 'ambiguous' ? { pick: model.getPickForPart(result.candidates[1]!.name)! } : { part: 's1' };
    return { model, where };
  }

  it('never stops a removal that went through before', async () => {
    const seen = new Set<string>();
    for (const picked of [true, false]) for (const source of [undefined, ring]) for (const grow of [0, 1, 2, 3, 4, 5, 6, 8, 10]) {
      const { model, where } = await onProduct(rect(RIGHT.x - grow, RIGHT.y - grow, RIGHT.w + 2 * grow, RIGHT.h + 2 * grow), picked);
      const run = async (scene: SceneModel) => await remove(twoBoxes, picture(table), scene, where, { source });
      const before = await run(withoutExtra(model)), now = await run(model), name = `${picked ? 'pick' : 'part'} ${source ? 'ring' : 'lama'} ${grow}`;
      seen.add(before.status);
      if (before.status === 'completed') expect(now.status, name).toBe('completed');
    }
    expect([...seen].sort()).toEqual(['cannot-meet', 'completed']);
  });

  it('is still refused when the picked object takes most of that product, with and without competition', async () => {
    const large: Box = { x: 16, y: 16, w: 72, h: 72 }, small: Box = { x: 1, y: 1, w: 8, h: 8 };
    const data = picture((x, y) => inside(large, x, y) || inside(small, x, y) ? [240, 240, 238]
      : table(x, y).map(v => v * shadowOf(large, x, y)) as unknown as Rgb);
    const { model, result } = await grounded(data, [], find, { segmentText: async noun =>
      (noun === 'product' ? [rect(large.x, large.y, large.w, large.h)] : /box/.test(noun) ? [tight(small), tight(large)] : [])
        .map(alpha => ({ alpha, width: W, height: H, score: 0.95, scoreKind: 'predicted-iou' as const })) });
    await model.ensurePart({ kind: 'people-and-products' } as never);
    const chosen = (result as Extract<typeof result, { status: 'ambiguous' }>).candidates.find(part => part.mask.resolveWorkingMask()[50 * W + 50]! >= 128)!;
    const where: MatteExpr = { pick: model.getPickForPart(chosen.name)! };
    expect(model.getLocalRemovalExtra!({ part: chosen.name })?.some(Boolean)).toBe(true);
    for (const [source, bad] of [[undefined, 'inpaint:lama'], [ring, 'fill:match-ring']] as const) {
      for (const competeBadSource of [undefined, bad]) {
        const label = `${source ? 'ring' : 'lama'}${competeBadSource ? ' competing' : ''}`;
        const { status, raster, localVariants, sourceCalls } = await remove(data, picture(table), model, where, { source, competeBadSource });
        expect(status, label).toBe('cannot-meet');
        expect(localVariants, label).toBe(0);
        expect(sourceCalls, label).toBe(0);
        expect(written(raster, data).some(Boolean), label).toBe(false);
      }
    }
  });

  it('keeps local competition active for a picked object under the product-cover limit', async () => {
    const big: Box = { x: 30, y: 20, w: 36, h: 36 }, small: Box = { x: 2, y: 2, w: 10, h: 10 };
    const wideShadow = (b: Box, x: number, y: number) => {
      const d = Math.max(b.x - x, x - (b.x + b.w - 1), b.y - y, y - (b.y + b.h - 1));
      return d >= 1 && d <= 10 ? 0.55 + 0.45 * (d - 1) / 10 : 1;
    };
    const data = picture((x, y) => {
      if (inside(big, x, y) || inside(small, x, y)) {
        const shade = ((x * 5 + y * 11) % 30) - 15;
        return [225 + shade, 220 + shade, 215 + shade];
      }
      return table(x, y).map(v => v * wideShadow(big, x, y) * wideShadow(small, x, y)) as unknown as Rgb;
    });
    const product = rect(big.x - 6, big.y - 6, big.w + 12, big.h + 12);
    const { model, result } = await grounded(data, [], find, { segmentText: async noun =>
      (noun === 'product' ? [product] : /box/.test(noun) ? [tight(small), tight(big)] : [])
        .map(alpha => ({ alpha, width: W, height: H, score: 0.95, scoreKind: 'predicted-iou' as const })) });
    await model.ensurePart({ kind: 'people-and-products' } as never);
    const chosen = (result as Extract<typeof result, { status: 'ambiguous' }>).candidates.find(p => p.mask.resolveWorkingMask()[35 * W + 45]! >= 128)!;
    const where: MatteExpr = { pick: model.getPickForPart(chosen.name)! };
    const badPixels = (raster: Raster) => {
      let n = 0;
      for (let i = 0; i < W * H; i++) if (raster.data[i * 4] === 20 && raster.data[i * 4 + 1] === 220) n++;
      return n;
    };
    for (const [source, competeBadSource] of [[undefined, 'inpaint:lama'], [ring, 'fill:match-ring']] as const) {
      const before = await remove(data, picture(table), withoutExtra(model), where, { source, competeBadSource });
      expect(before.status, competeBadSource).toBe('completed');
      expect(before.localVariants, competeBadSource).toBe(1);
      expect(before.winner, competeBadSource).toEqual({ inpaint: 'donor' });
      expect(badPixels(before.raster), competeBadSource).toBe(0);

      const now = await remove(data, picture(table), model, where, { source, competeBadSource });
      expect(now.status, competeBadSource).toBe('completed');
      expect(now.localVariants, competeBadSource).toBe(1);
      expect(now.winner, competeBadSource).toEqual({ inpaint: 'donor' });
      expect(badPixels(now.raster), competeBadSource).toBe(0);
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

  it('sends the same area and picture as before for a shadow the search box cut', async () => {
    const box: Box = { x: 34, y: 20, w: 16, h: 12 }, foot = box.y + box.h, near = { left: 3400, top: 1950, right: 5420, bottom: 3540 };
    // A slanting shadow, so that taking it widens the area a repair would send.
    const data = picture((x, y) => {
      if (inside(box, x, y)) return [240, 240, 238];
      const k = y - foot, along = x - 10 * k / 14;
      const light = along >= box.x && along < box.x + box.w && k >= 0 && k < 18 ? 0.5 + 0.4 * k / 18 : 1;
      return table(x, y).map(v => v * light) as unknown as Rgb;
    });
    const { model } = await grounded(data, [rect(box.x, box.y, box.w, box.h)], { ...find, near } as PartQuery);
    expect(count(model.getLocalRemovalExtra!({ part: 's1' }))).toBeGreaterThan(count(model.getAttachedShadow!('s1')) + 100);
    const before = await sentFor(data, picture(table), withoutExtra(model), { part: 's1' });
    expect(await sentFor(data, picture(table), model, { part: 's1' })).toEqual(before);
  });

  it('sends nothing for a picked object it sent nothing for before', async () => {
    const { model, result } = await grounded(twoBoxes, [tight(LEFT), tight(RIGHT)]);
    const chosen = (result as Extract<typeof result, { status: 'ambiguous' }>).candidates[1]!;
    const where = { pick: model.getPickForPart(chosen.name)! };
    expect((await remove(twoBoxes, picture(table), withoutExtra(model), where, { paid: true })).sent).toHaveLength(0);
    expect((await remove(twoBoxes, picture(table), model, where, { paid: true })).sent).toHaveLength(0);
  });
});
