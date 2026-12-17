import { expect, it } from 'vitest';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import type { Layer, MatteExpr, Raster, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { withContainmentFence } from '@/lib/automation/generalImage/matteWriteScope';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { paidMarkSourceScope, paidRemovalZone } from '@/lib/automation/generalImage/paidMarkFootprint';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import type { GenerativeSourceRequest } from '@/lib/automation/generalImage/sources/types';
import { runLayerProgramFlow, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

// The paid regional layer writes over its whole removal zone (core and any attached shadow, halo, relight band, minus
// protected pixels), not only over the target matte's own write scope. Clipping it to the matte's scope left a straight
// edge where the plug's shadow crossed the planner's box hint (live check 10, watch L4–L7).

// The plug's cast shadow, rows 62–66: far past the box hint (rows 26–43); the scene model attaches it to the target.
const shadow = rect(40, 62, 16, 5);
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'lama' } };
const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
  queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };
/** The provider relights the surround a little: the source tone lifted by 6. */
const RELIT = 6;

function setup(protectedPixel?: number) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  const surround = (i: number) => 120 + (i * 7) % 31;
  for (let i = 0; i < mask.length; i++) if (!mask[i]) f.source.data.set([surround(i), surround(i) + 3, surround(i) - 5, 255], i * 4);
  const paid: Source[] = [];
  const permission = protectedPixel === undefined ? null : new Uint8Array(mask.length).fill(255);
  if (permission) permission[protectedPixel!] = 0;
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    sceneModel: { getAttachedShadow: (name: string) => name === 's1' ? shadow : null } as unknown as SceneModel,
    // A text find with a `near` box: its write scope is that box, a hint (sceneModelBuilder.makeWriteScope), here 4 px
    // around the cable. A paid zone may cross a hint; a containment fence is covered in layerProgramFlow.test ('query fence').
    atlas: { ...f.flowInput.atlas, getMarkCore: () => null,
      getWriteScope: ref => 'part' in ref && ref.part === 's1' ? withContainmentFence((_grid, roi) => {
        const allowed = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
          const gx = roi.x + x, gy = roi.y + y;
          if (gx >= 28 && gx < 68 && gy >= 26 && gy < 44) allowed[y * roi.width + x] = 255;
        }
        return allowed;
      }, null) : undefined },
    ...(permission ? { writePermissionMask: { alpha: permission, size } } : {}),
    groundQuery: query => ({ kind: 'resolved', id: query.id, reliable: true, unconfirmed: true as const, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const isPaid = 'generative' in operation;
      if (isPaid) paid.push(operation);
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        // The provider relights its whole crop; the local draft leaves a flat silhouette the witness flags.
        if (isPaid) { const t = surround(at) + (mask[at] ? 0 : RELIT); data.set([t, t + 3, t - 5, 255], (y * crop.width + x) * 4); }
        else if (mask[at]) data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
  };
  return { input, paid, source: f.source };
}

const finalRaster = (outcome: LayerProgramFlowOutcome): Raster | null => 'execution' in outcome ? outcome.execution?.raster ?? null : null;
const pixel = (raster: Raster, x: number, y: number) => [...raster.data.subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)];
const inZone = (source: Source, x: number, y: number) => {
  const scope = paidMarkSourceScope(source)!;
  const zx = x - scope.roi.x, zy = y - scope.roi.y;
  return zx >= 0 && zy >= 0 && zx < scope.roi.width && zy < scope.roi.height && scope.alpha[zy * scope.roi.width + zx]! > 0;
};

it('the paid layer writes the halo, relight band and attached shadow inside its removal zone, past the box hint', async () => {
  const { input, paid } = setup();
  const outcome = await runLayerProgramFlow(input);
  expect(paid).toHaveLength(1);
  const raster = finalRaster(outcome);
  expect(raster, outcome.status).not.toBeNull();
  // The paid patch won: the matte holds its surface, not the local flat silhouette.
  expect(pixel(raster!, 48, 35)).not.toEqual([92, 70, 50, 255]);
  for (const [x, y] of [[48, 44], [48, 50], [48, 56], [48, 64]] as const) {
    expect(inZone(paid[0]!, x, y), `(${x},${y}) is in the registered zone`).toBe(true);
    const t = 120 + ((y * size.width + x) * 7) % 31 + RELIT;
    expect(pixel(raster!, x, y), `(${x},${y}) carries the paid pixels`).toEqual([t, t + 3, t - 5, 255]);
  }
});

it('pixels outside the zone, and a pixel the person did not permit, keep the source', async () => {
  const protectedAt = 50 * size.width + 48;
  const { input, paid, source } = setup(protectedAt);
  const outcome = await runLayerProgramFlow(input);
  expect(paid).toHaveLength(1);
  const raster = finalRaster(outcome)!;
  expect(inZone(paid[0]!, 48, 50)).toBe(false);
  for (let i = 0; i < size.width * size.height; i++) {
    const x = i % size.width, y = Math.floor(i / size.width);
    if (inZone(paid[0]!, x, y)) continue;
    expect(pixel(raster, x, y), `(${x},${y}) outside the zone`).toEqual(pixel(source, x, y));
  }
});

// A combined target (a cable and its plug) whose parts were each found inside a search box. Main read the whole
// combination as one wall, so the paid zone was cut at both boxes (ADR 0228).
function combined(reply: (request: GenerativeSourceRequest) => RgbCrop, where: MatteExpr = { union: [{ part: 's1' }, { part: 's2' }] }, boxed: readonly string[] = ['s1', 's2']) {
  const base = setup();
  const boxes: Record<string, readonly [number, number, number, number]> = { s1: [28, 26, 68, 42], s2: [28, 40, 68, 54] };
  const label = rect(44, 80, 10, 12), mug = rect(68, 36, 12, 16);
  const mask = Uint8Array.from(rect(32, 30, 32, 10), (value, i) => value || rect(32, 42, 32, 10)[i]!);
  for (let i = 0; i < mask.length; i++) if (mask[i]) base.source.data.set([18, 28, 28, 255], i * 4);
  const masks: Record<string, Uint8Array> = { s1: rect(32, 30, 32, 10), s2: rect(32, 42, 32, 10), label, mug, shelf: rect(28, 40, 40, 14) };
  const read = (ref: Parameters<NonNullable<typeof base.input.atlas.getMask>>[0]) => 'part' in ref ? masks[ref.part] : undefined;
  const input: LayerProgramFlowInput = { ...base.input, sceneModel: undefined,
    atlas: { ...base.input.atlas, listParts: () => Object.keys(masks), listEdgeProtectedParts: () => ['label'],
      getMask: (ref, _grid, roi) => { const m = read(ref); return m ? roi ? projectWriteScope(m, size, size, roi) : m : null; },
      getWriteScope: ref => {
        const box = 'part' in ref && boxed.includes(ref.part) ? boxes[ref.part] : undefined;
        return box && withContainmentFence((_grid, roi) => Uint8Array.from({ length: roi.width * roi.height }, (_, i) => {
          const x = roi.x + i % roi.width, y = roi.y + Math.floor(i / roi.width);
          return x >= box[0] && x < box[2] && y >= box[1] && y < box[3] ? 255 : 0;
        }), null);
      } },
    propose: async context => context.mode === 'plan' ? { ...plan, pre: [{ ...removal, where }], queries: [...plan.queries, ...['s2', 'mug', 'shelf'].map(id => ({ ...plan.queries[0]!, id }))] }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    runSource: (operation, crop, alpha, ring) => {
      if ('generative' in operation) {
        base.paid.push(operation);
        return runSourceWithContext(operation, crop, alpha, ring, { runGenerative: async request => reply(request) });
      }
      const data = crop.data.slice();
      for (let i = 0; i < alpha.length; i++) {
        if (mask[(Math.floor(i / crop.width) + crop.roi.y) * size.width + i % crop.width + crop.roi.x]) data.set([92, 70, 50, 255], i * 4);
      }
      return { ...crop, data };
    } };
  return { input, paid: base.paid, source: base.source, label, mug };
}
const clean = (at: number) => { const t = 120 + (at * 7) % 31; return [t + RELIT, t + 3 + RELIT, t - 5 + RELIT, 255]; };
/**
 * A worker that answers where the request lets the reply be written (`paste` when it carries one, else the sent mask)
 * and, where it is told it may follow, on `follows` too. `strays` answers everywhere.
 */
const worker = (seen: GenerativeSourceRequest[], follows: (at: number) => boolean = () => false, strays = false) => (request: GenerativeSourceRequest): RgbCrop => {
  seen.push(request);
  const { rgbCrop: crop, alpha } = request, data = crop.data.slice();
  for (let i = 0; i < alpha.length; i++) {
    const at = (Math.floor(i / crop.width) + crop.roi.y) * size.width + i % crop.width + crop.roi.x;
    if (strays || (request.softZone?.paste ?? alpha)[i] || request.softZone?.follow?.[i] && follows(at)) data.set(clean(at), i * 4);
  }
  return { ...crop, data };
};

it('a combined target is written past the search boxes of its parts', async () => {
  const seen: GenerativeSourceRequest[] = [];
  const { input } = combined(worker(seen, () => false));
  const raster = finalRaster(await runLayerProgramFlow(input))!;
  expect(seen).toHaveLength(1);
  for (const [x, y] of [[48, 35], [22, 40], [74, 46], [48, 60]] as const) {
    expect(pixel(raster, x, y), `(${x},${y})`).toEqual(clean(y * size.width + x));
  }
});

/** Pixels of `mask` the run changed. */
const changed = (raster: Raster, source: Raster, mask: Uint8Array) =>
  mask.reduce((sum, value, i) => sum + (value && pixel(raster, i % size.width, Math.floor(i / size.width)).some((v, c) => v !== source.data[i * 4 + c]) ? 1 : 0), 0);

it('the request of a combined target still stops at the search boxes; only the paste-back goes past them', async () => {
  const seen: GenerativeSourceRequest[] = [];
  await runLayerProgramFlow(combined(worker(seen)).input);
  const { rgbCrop: { roi }, alpha, softZone } = seen[0]!;
  const bounds = (plane: Uint8Array) => {
    const at = [...plane.keys()].filter(i => plane[i]), xs = at.map(i => roi.x + i % roi.width), ys = at.map(i => roi.y + Math.floor(i / roi.width));
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1];
  };
  expect(bounds(alpha), 'sent').toEqual([28, 26, 68, 54]);
  const wide = bounds(softZone!.paste!);
  expect(wide[0]! < 22 && wide[2]! > 74 && wide[3]! > 60, `paste-back ${wide.join()}`).toBe(true);
});

it('a worker that knows no paste-back area, and answers inside the sent mask, leaves everything past it untouched', async () => {
  const { input, source } = combined(request => worker([])({ ...request, softZone: undefined }));
  const raster = finalRaster(await runLayerProgramFlow(input))!;
  expect(pixel(raster, 48, 35)).toEqual(clean(35 * size.width + 48));
  expect(pixel(raster, 22, 40)).toEqual(pixel(source, 22, 40));
});

it('a part the target leaves out keeps the photo, and is still sent as before', async () => {
  const union = { union: [{ part: 's1' }, { part: 's2' }] }, mug = { part: 'mug' };
  for (const where of [{ minus: [union, mug] }, { union: [{ minus: [{ part: 's1' }, mug] }, { part: 's2' }] }, { minus: [{ part: 's1' }, mug] }] satisfies MatteExpr[]) {
    const seen: GenerativeSourceRequest[] = [];
    const f = combined(worker(seen), where);
    const raster = finalRaster(await runLayerProgramFlow(f.input))!;
    expect(seen, JSON.stringify(where)).toHaveLength(1);
    expect(changed(raster, f.source, f.mug), JSON.stringify(where)).toBe(0);
    expect(pixel(raster, 24, 35), 'past the box, beside the cable').toEqual(clean(35 * size.width + 24));
  }
});

it('a part limited to another one keeps that limit beside a boxed part', async () => {
  const limited: MatteExpr = { union: [{ part: 's1' }, { intersect: [{ part: 's2' }, { part: 'shelf' }] }] };
  const f = combined(worker([]), limited, ['s1']);
  const raster = finalRaster(await runLayerProgramFlow(f.input))!;
  expect(changed(raster, f.source, rect(0, 54, size.width, size.height - 54)), 'below the shelf').toBe(0);
  expect(pixel(raster, 48, 47)).toEqual(clean(47 * size.width + 48));
  expect(pixel(raster, 24, 35)).toEqual(clean(35 * size.width + 24));
});

it('a followed shadow reaches the draft and Keep at native size; the mask sent, the protected part and a stray reply do not widen', async () => {
  const seen: GenerativeSourceRequest[] = [];
  const first = combined(worker(seen, () => false));
  await runLayerProgramFlow(first.input);
  const { alpha, rgbCrop: { roi }, softZone } = seen[0]!;
  const at = (i: number) => (Math.floor(i / roi.width) + roi.y) * size.width + i % roi.width + roi.x;
  const allowed = new Set([...softZone!.follow!.keys()].filter(i => softZone!.follow![i]).map(at));
  expect(allowed.size).toBeGreaterThan(100);
  const written = softZone!.paste ?? alpha;
  for (const i of alpha.keys()) if (alpha[i] || written[i]) expect(allowed.has(at(i)), 'the allowance is never in the mask').toBe(false);
  expect([...allowed].filter(i => first.label[i])).toEqual([]);

  const native = { width: size.width * 2, height: size.height * 2 };
  for (const strays of [false, true]) {
    const run = combined(worker(seen, i => i % size.width < 48, strays));
    const outcome = await runLayerProgramFlow({ ...run.input, scene: { ...run.input.scene, native }, atlas: { ...run.input.atlas, nativeSize: native } });
    const raster = finalRaster(outcome)!, execution = 'execution' in outcome ? outcome.execution! : null;
    const zones = new Map([...outcome.program!.pre].flatMap(layer => {
      const zone = layer.kind === 'patch' ? paidRemovalZone(layer.source) : undefined;
      return zone ? [[layer.id, zone] as const] : [];
    }));
    const data = new Uint8Array(native.width * native.height * 4);
    for (let i = 0; i < native.width * native.height; i++) {
      const from = (Math.floor(i / native.width / 2) * size.width + (i % native.width >> 1)) * 4;
      data.set(run.source.data.subarray(from, from + 4), i * 4);
    }
    const kept = renderLayerProgramPublication({ ...native, data }, buildLayerProgramOperationRaster(execution!, 0, native, zones).programSteps!).after;
    let followed = 0, followedNative = 0;
    for (let i = 0; i < size.width * size.height; i++) {
      const x = i % size.width, y = Math.floor(i / size.width), before = pixel(run.source, x, y), now = pixel(raster, x, y);
      const o = (y * 2 * native.width + x * 2) * 4, keptNow = [...kept.data.subarray(o, o + 4)];
      const changed = now.some((v, c) => v !== before[c]), keptChanged = keptNow.some((v, c) => v !== before[c]);
      const sent = written[(y - roi.y) * roi.width + x - roi.x];
      if (first.label[i] || !allowed.has(i) && !(x >= roi.x && y >= roi.y && x < roi.x + roi.width && y < roi.y + roi.height && sent)) {
        expect([changed, keptChanged], `(${x},${y}) is outside the zone, the allowance or on the protected label`).toEqual([false, false]);
      } else if (allowed.has(i)) { followed += Number(changed); followedNative += Number(keptChanged); }
    }
    expect(followed).toBeGreaterThan(50);
    expect(followedNative).toBeGreaterThan(followed * 0.8);
  }
  expect(seen.every(request => request.alpha.every((value, i) => value === alpha[i])), 'every request sends the same mask').toBe(true);
});
