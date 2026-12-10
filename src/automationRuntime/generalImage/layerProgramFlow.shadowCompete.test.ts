import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Layer, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { SceneModel } from '@/lib/automation/generalImage/sceneModelTypes';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size } from './layerProgramFlow.unionPaid.fixture';

// A competed local removal fences every candidate with the attached shadow its matte took in, so each competing
// source fills the shadow and the cached winner is the draft execution keeps (no second source call).
//
// Competition is on here on purpose: the shared fixture turns removal competition off
// (`competitionConfig: { enabledKinds: { removal: false } }`), which is why the shadow-union tests never saw the
// competed scopes leave the shadow out. Two proposals (lama, donor) keep the call count exact.

const W = size.width;
const cable = rect(32, 30, 32, 10);
// Rows 40–47, touching the cable's lower edge.
const cast = rect(36, 40, 24, 8);
// A protected neighbour inside the shadow, touching the cable's lower edge.
const neighbour = rect(44, 40, 6, 6);
const shadowPixels = cast.filter(Boolean).length;
const surface = (i: number): [number, number, number] => {
  const v = 120 + (i * 7) % 31;
  return [v, v + 3, v - 5];
};

type Call = Readonly<{ source: string; grid: string; shadow: number; neighbour: number; total: number }>;

function setup(options: Readonly<{ sceneModel: LayerProgramFlowInput['sceneModel']; protect?: boolean; nativeScale?: number; say?: string }>) {
  const scale = options.nativeScale ?? 1;
  const f = createFixture('single');
  if (options.protect) f.masks.neighbour = neighbour;
  const truth = new Uint8Array(W * size.height * 4);
  for (let i = 0; i < cable.length; i++) {
    const [r, g, b] = surface(i);
    truth.set([r, g, b, 255], i * 4);
    if (!cable[i]) {
      const k = cast[i] ? 0.6 : 1;
      f.source.data.set([Math.round(r * k), Math.round(g * k), Math.round(b * k), 255], i * 4);
    }
  }
  const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none',
    source: { inpaint: 'lama' }, ...(options.protect ? { protect: { part: 'neighbour' } } : {}) };
  const plan = { kind: 'layer-program-plan' as const, reframe: null, post: [], pre: [removal],
    queries: [{ id: 's1', query: { kind: 'find' as const, noun: 'white charging cable', count: 'one' as const } }],
    intent: [{ id: 'i-s1', layerId: 's1', say: options.say ?? 'Remove the cable.' }], summary: 'Remove the cable.' };
  const calls: Call[] = [];
  const nativeSize = { width: W * scale, height: size.height * scale };
  const base = { ...f.flowInput.atlas, getMarkCore: () => null };
  const atlas: PartAtlas = scale === 1 ? base : {
    ...base, nativeSize,
    getMask: ((ref, grid, roi) => {
      const working = base.getMask(ref, 'working');
      if (!working || grid === 'working') return base.getMask(ref, grid, roi);
      return projectWriteScope(working, size, nativeSize, roi ?? { x: 0, y: 0, ...nativeSize });
    }) satisfies typeof base.getMask,
    getPartMeta: (ref: Parameters<NonNullable<typeof base.getPartMeta>>[0]) => 'part' in ref && ref.part === 's1'
      ? { id: 's1', kind: 'object' as const, label: 'cable', reliable: true, nativeMarkGrounded: true as const, coverage: 0.035,
        dominantRgb: [18, 28, 28] as const, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } }
      : null,
  };
  let nativeSource = null as Raster | null;
  if (scale !== 1) {
    nativeSource = { ...nativeSize, data: new Uint8Array(nativeSize.width * nativeSize.height * 4) };
    for (let ny = 0; ny < nativeSize.height; ny++) for (let nx = 0; nx < nativeSize.width; nx++) {
      const wi = Math.floor(ny / scale) * W + Math.floor(nx / scale);
      nativeSource.data.set(f.source.data.subarray(wi * 4, wi * 4 + 4), (ny * nativeSize.width + nx) * 4);
    }
  }
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: options.say ?? 'Remove the white charging cable.',
    sceneModel: options.sceneModel,
    atlas,
    ...(nativeSource ? { nativeSource } : {}),
    competitionConfig: { maxCandidates: 2 },
    scene: { ...f.flowInput.scene, markRemoval: undefined, native: nativeSize, parts: [
      { id: 's1', kind: 'object', label: 'cable', reliable: true, box: { left: 3300, top: 3100, right: 6700, bottom: 4200 } },
      ...(options.protect ? [{ id: 'neighbour', kind: 'object' as const, label: 'neighbour', reliable: true,
        box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] : [])] },
    hasImageServiceCapacity: () => false,
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    review: async () => ({ state: 'clean', doubts: [] }),
    // A perfect local fill: every pixel its matte covers becomes the clean surface (sampled from the working truth).
    runSource: (operation, crop, alpha, _band, stage) => {
      const grid = stage?.grid ?? 'working';
      const k = grid === 'native-roi' ? scale : 1;
      const data = crop.data.slice();
      let shadow = 0, onNeighbour = 0, total = 0;
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        if (alpha[y * crop.width + x]! < 128) continue;
        const at = Math.floor((y + crop.roi.y) / k) * W + Math.floor((x + crop.roi.x) / k);
        total++;
        if (cast[at]) shadow++;
        if (options.protect && neighbour[at]) onNeighbour++;
        data.set(truth.subarray(at * 4, at * 4 + 4), (y * crop.width + x) * 4);
      }
      calls.push({ source: JSON.stringify(operation), grid, shadow, neighbour: onNeighbour, total });
      return { ...crop, data };
    },
  };
  return { input, truth, source: f.source, nativeSource, nativeSize, calls };
}

const model = (shadow: Uint8Array | null) => ({ getAttachedShadow: (name: string) => name === 's1' ? shadow : null } as unknown as SceneModel);

async function run(input: LayerProgramFlowInput) {
  const outcome = await runLayerProgramFlow(input) as { status: string; execution?: Parameters<typeof buildLayerProgramOperationRaster>[0] & { raster: Raster } | null };
  expect(outcome.execution, outcome.status).toBeTruthy();
  return outcome.execution!;
}

function truthError(raster: Raster, truth: Uint8Array, region: Uint8Array): number {
  let sum = 0, count = 0;
  for (let i = 0; i < region.length; i++) {
    if (!region[i]) continue;
    for (let c = 0; c < 3; c++) sum += Math.abs(raster.data[i * 4 + c]! - truth[i * 4 + c]!);
    count += 3;
  }
  return sum / count;
}

function writtenOn(after: Raster, before: Raster, region: Uint8Array, scale = 1): number {
  let written = 0;
  for (let y = 0; y < after.height; y++) for (let x = 0; x < after.width; x++) {
    if (!region[Math.floor(y / scale) * W + Math.floor(x / scale)]) continue;
    const o = (y * after.width + x) * 4;
    for (let c = 0; c < 4; c++) if (after.data[o + c] !== before.data[o + c]) { written++; break; }
  }
  return written;
}

const sources = (calls: readonly Call[]) => calls.map(call => call.source);

describe('competed local removal with an attached shadow', () => {
  it('fences every candidate with the shadow and reuses the cached winner at execution', async () => {
    const shadowed = setup({ sceneModel: model(cast) });
    const execution = await run(shadowed.input);
    // Main: lama 0/320, donor 0/320, then the winner ran again with the shadow (0 → 192 of 512): three calls.
    expect(sources(shadowed.calls)).toEqual(['{"inpaint":"lama"}', '{"inpaint":"donor"}']);
    for (const call of shadowed.calls) expect(call, call.source).toMatchObject({ shadow: shadowPixels, total: cable.filter(Boolean).length + shadowPixels });
    expect(execution.traces[0]?.fromCache).toBe(true);
    expect(truthError(execution.raster, shadowed.truth, cast)).toBeLessThan(1);
  });

  it('without a shadow it is byte-identical to main with the same call count', async () => {
    for (const sceneModel of [undefined, null, model(null)]) {
      const plain = setup({ sceneModel });
      const execution = await run(plain.input);
      expect(sources(plain.calls)).toEqual(['{"inpaint":"lama"}', '{"inpaint":"donor"}']);
      for (const call of plain.calls) expect(call).toMatchObject({ shadow: 0, total: cable.filter(Boolean).length });
      // sha256 of main's draft at b970cb84b on these inputs.
      expect(createHash('sha256').update(execution.raster.data).digest('hex')).toBe(MAIN_PLAIN_DIGEST);
    }
  });

  it('fences a candidate with no removal target (the plain write limit) with the shadow too', async () => {
    // A layer whose intent is not a removal has no local removal target, so competition limits it through
    // `writeLimit` rather than `localRemovalScope`. This path already kept the shadow on main (the resolved matte's
    // own write scope carries it); the pin keeps it that way now that it reads the shadow atlas.
    const say = 'Even out the surface under the cable.';
    const shadowed = setup({ sceneModel: model(cast), say });
    const execution = await run(shadowed.input);
    expect(sources(shadowed.calls)).toEqual(['{"inpaint":"lama"}', '{"inpaint":"donor"}']);
    for (const call of shadowed.calls) expect(call.shadow, call.source).toBe(shadowPixels);
    expect(truthError(execution.raster, shadowed.truth, cast)).toBeLessThan(1);
  });

  it('never writes a protected neighbour that touches the shadow at preview', async () => {
    const guarded = setup({ sceneModel: model(cast), protect: true });
    const execution = await run(guarded.input);
    expect(guarded.calls).toHaveLength(2);
    for (const call of guarded.calls) {
      expect(call.shadow, call.source).toBeGreaterThan(0);
      expect(call.neighbour, call.source).toBe(0);
    }
    expect(writtenOn(execution.raster, guarded.source, neighbour)).toBe(0);
  });

  it('the native ROI candidate takes the shadow and never writes the protected neighbour at native Keep', async () => {
    const guarded = setup({ sceneModel: model(cast), protect: true, nativeScale: 2 });
    const execution = await run(guarded.input);
    const native = guarded.calls.filter(call => call.grid === 'native-roi');
    expect(native.map(call => call.source)).toEqual(['{"inpaint":"lama"}']);
    expect(native[0]!.shadow).toBeGreaterThan(0);
    expect(native[0]!.neighbour).toBe(0);
    expect(guarded.calls).toHaveLength(2);
    const kept = renderLayerProgramPublication(guarded.nativeSource!,
      buildLayerProgramOperationRaster(execution, 0, guarded.nativeSize).programSteps!).after;
    expect(writtenOn(kept, guarded.nativeSource!, neighbour, 2)).toBe(0);
    expect(writtenOn(execution.raster, guarded.source, neighbour)).toBe(0);
  });
});

const MAIN_PLAIN_DIGEST = 'cc9cab9c08940f526da7e621193c4ed5a4be7ee0cf788efb0fb156d19d9a37f4';
