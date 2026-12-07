import { describe, expect, it, vi } from 'vitest';
import type { Doubt, Layer, LayerProgram, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { removalHighPassStd, repairFlattensRemoval, runLayerProgramFlow, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';

const FINDING = 'cable left as flat brown silhouette with white fringe';
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true, note: FINDING };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };

interface Dispatch { readonly source: Source; readonly scope: ReturnType<typeof paidMarkSourceScope>; readonly crop: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } }

/** A synthetic photo: a grey panel with a dark cable; the local fill leaves a flat silhouette the critic names. */
function setup(overrides: Partial<LayerProgramFlowInput> = {}) {
  const f = createFixture('single');
  const mask = f.masks.s1!;
  // Texture outside the matte so any write there is visible byte for byte.
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) continue;
    const tone = 120 + (i * 7) % 31;
    f.source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
  }
  const dispatches: Dispatch[] = [];
  const trace: RegionalRepairTraceEvent[] = [];
  const input: LayerProgramFlowInput = {
    ...f.flowInput,
    goal: 'Remove the white charging cable.',
    scene: { ...f.flowInput.scene, markRemoval: undefined, parts: [{ id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } }] },
    hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true,
    onRegionalRepairTrace: event => { trace.push(event); },
    propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    // The critic names the silhouette on the local draft and again after the free rung, then passes the paid repair.
    review: async () => (dispatches.length === 0 ? { state: 'partial', doubts: [finding] } : { state: 'clean', doubts: [] }),
    runSource: (operation, crop) => {
      const data = crop.data.slice();
      const paid = 'generative' in operation;
      if (paid) dispatches.push({ source: operation, scope: paidMarkSourceScope(operation), crop: crop.roi });
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
        // The provider re-imagines its whole crop (inside and outside the mask); only the matte may land.
        if (paid) data.set(mask[at] ? [124, 127, 119, 255] : [250, 0, 250, 255], (y * crop.width + x) * 4);
        else if (mask[at]) data.set([92, 70, 50, 255], (y * crop.width + x) * 4);
      }
      return { ...crop, data };
    },
    ...overrides,
  };
  return { f, mask, input, dispatches, trace };
}

function finalRaster(outcome: LayerProgramFlowOutcome) {
  return 'execution' in outcome ? outcome.execution?.raster ?? null : null;
}

it('(a) a review finding on a removal layer, with capacity, dispatches exactly one matte-registered regional source', async () => {
  const { input, dispatches, trace, mask } = setup();
  await runLayerProgramFlow(input);
  expect(dispatches).toHaveLength(1);
  const [call] = dispatches;
  expect(call!.scope, 'the paid source must be registered with the layer matte').toBeDefined();
  expect(call!.source).toMatchObject({ generative: { kind: 'remove' } });
  expect(('generative' in call!.source) && call!.source.generative.prompt).toContain(FINDING);
  // The registered alpha is the removal matte, not the frame.
  const { roi, alpha } = call!.scope!;
  expect(roi.width * roi.height).toBeLessThan(size.width * size.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (alpha[y * roi.width + x]) expect(mask[(y + roi.y) * size.width + x + roi.x]).toBe(255);
  }
  expect(trace).toContainEqual(expect.objectContaining({ route: 'review-finding', layerId: 's1', admitted: true, gate: null }));
});

it('(b) bytes outside the matte equal the source after the paid patch lands', async () => {
  const { input, f, mask, dispatches } = setup();
  const outcome = await runLayerProgramFlow(input);
  expect(dispatches).toHaveLength(1);
  const raster = finalRaster(outcome);
  expect(raster, outcome.status).not.toBeNull();
  let outside = 0, changedOutside = 0, repairedInside = 0;
  for (let i = 0; i < mask.length; i++) {
    const same = [0, 1, 2, 3].every(c => raster!.data[i * 4 + c] === f.source.data[i * 4 + c]);
    if (!mask[i]) { outside++; if (!same) changedOutside++; } else if (raster!.data[i * 4] === 124) repairedInside++;
  }
  expect(outside).toBeGreaterThan(0);
  expect(changedOutside).toBe(0);
  expect(repairedInside, 'the paid patch should have won and landed inside the matte').toBeGreaterThan(0);
});

it('(c) a planner-authored full-frame generative source is never dispatched in removal repair', async () => {
  // The planner keeps the target id; its generative layer carries no host-registered matte.
  const wholeFrame: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none',
    source: { generative: { prompt: 'Re-imagine the dresser without the cable.', refs: [] } } };
  for (const allowed of [true, false]) {
    let repairTurns = 0;
    const { input, dispatches, mask, trace } = setup({
      imageServicesAllowed: allowed,
      // One free source retry first, then the planner turn instead of the ladder's own paid step.
      nextRepair: (_program: LayerProgram, doubt: Doubt) => (repairTurns++ === 0
        ? { kind: 'host-step', layerId: doubt.layerId, action: 'touch-up-over', patch: { over: doubt.layerId, source: { inpaint: 'donor' }, detail: 'none' }, rung: 'host:touch-up-over' }
        : { kind: 'model-prompt', layerId: doubt.layerId, mode: 'repair-layer', doubt, rung: 'model:repair-layer' }),
    });
    const propose: LayerProgramFlowInput['propose'] = async context => context.mode === 'plan' ? plan
      : context.mode === 'repair'
        ? { kind: 'layer-program-repair', targetLayerId: 's1', queries: [], reframe: null, replacementLayers: [wholeFrame], summary: 'Generate.' }
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' };
    const outcome = await runLayerProgramFlow({ ...input, propose });
    if (allowed) expect(dispatches, JSON.stringify({ trace, attempts: outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`) })).toHaveLength(1);
    // Every dispatched generative source is the host's matte-registered one; none spans the frame.
    for (const call of dispatches) {
      expect(call.scope).toBeDefined();
      expect(call.scope!.alpha.some((value, i) => value && !mask[(Math.floor(i / call.scope!.roi.width) + call.scope!.roi.y) * size.width
        + i % call.scope!.roi.width + call.scope!.roi.x])).toBe(false);
    }
    expect(dispatches, JSON.stringify(trace)).toHaveLength(allowed ? 1 : 0);
    if (allowed) expect(trace).toContainEqual(expect.objectContaining({ route: 'planner-repair', admitted: true }));
  }
});

it('(d) the follow-up words reach one regional dispatch instead of a diff, and stay refused without consent', async () => {
  // Local draft first, as the follow-up session holds it.
  const first = setup({ review: async () => ({ state: 'clean', doubts: [] }) });
  const local = await runLayerProgramFlow(first.input);
  expect(first.dispatches).toHaveLength(0);
  const existingProgram = local.program!;

  const followup = (imageServicesAllowed: boolean, available = true) => {
    const run = setup({ imageServicesAllowed, review: async () => ({ state: 'clean', doubts: [] }) });
    const proposeModes: string[] = [];
    const { generativeEditAvailable: _unused, ...withoutService } = run.input.scene;
    const scene = available ? run.input.scene : withoutService;
    return { run, proposeModes, go: () => runLayerProgramFlow({ ...run.input, scene, existingProgram, steerEpoch: 1,
      steerDirection: 'Preserve surrounding texture', regionalRepairInstruction: 'Preserve surrounding texture',
      propose: async context => { proposeModes.push(context.mode); return { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'No diff.', deliverBestDraft: true, summary: 'No diff.' }; } }) };
  };

  const allowed = followup(true);
  const outcome = await allowed.go();
  expect(allowed.proposeModes).not.toContain('diff');
  expect(allowed.run.dispatches).toHaveLength(1);
  expect(allowed.run.dispatches[0]!.scope).toBeDefined();
  expect(allowed.run.trace).toContainEqual(expect.objectContaining({ route: 'followup', admitted: true }));
  expect(outcome.status).toBe('completed');

  const noConsent = followup(false);
  await noConsent.go();
  expect(noConsent.run.dispatches).toHaveLength(0);
  expect(noConsent.run.trace).toContainEqual(expect.objectContaining({ route: 'followup', admitted: false, gate: 'consent' }));

  const unavailable = followup(true, false);
  await unavailable.go();
  expect(unavailable.run.dispatches).toHaveLength(0);
  expect(unavailable.run.trace).toContainEqual(expect.objectContaining({ route: 'followup', admitted: false, gate: 'service' }));
});

it('records why the paid step was refused when no regional call fits', async () => {
  const { input, dispatches, trace } = setup({ hasImageServiceCapacity: () => false });
  const onProgram = vi.fn();
  await runLayerProgramFlow({ ...input, onProgram });
  expect(dispatches).toHaveLength(0);
  // Without capacity the ladder never offers the paid step, so the trace stays silent and nothing is charged.
  expect(trace.every(event => !event.admitted)).toBe(true);
});

it('(f) the paid regional step comes only after one free rung left the same finding reported', async () => {
  const attempts: string[] = [];
  const { input, dispatches, trace } = setup({ onProgram: program => { attempts.splice(0, attempts.length, ...program.attempts.map(item => `${item.rung}/${item.outcome}/${item.reason ?? ''}`)); } });
  const outcome = await runLayerProgramFlow(input);
  expect(dispatches, JSON.stringify({ attempts, trace, status: outcome.status, reason: 'reason' in outcome ? outcome.reason : null })).toHaveLength(1);
  const paidAt = attempts.findIndex(item => item.startsWith('source:generative/'));
  expect(paidAt, attempts.join(',')).toBeGreaterThan(0);
  expect(attempts.slice(0, paidAt).some(rung => rung.startsWith('host:') || rung.startsWith('model:'))).toBe(true);
});

it('(g) with image-service consent off a persistent finding makes zero paid calls', async () => {
  const { input, dispatches } = setup({ imageServicesAllowed: false, review: async () => ({ state: 'partial', doubts: [finding] }) });
  await runLayerProgramFlow(input);
  expect(dispatches).toHaveLength(0);
});

it('(h) one paid call per removal layer holds across runs and repeated follow-up taps', async () => {
  const first = setup({ review: async () => ({ state: 'clean', doubts: [] }) });
  const existingProgram = (await runLayerProgramFlow(first.input)).program!;
  const spentPaidRemovals = new Set<string>();
  let total = 0;
  const traces: RegionalRepairTraceEvent[][] = [];
  for (let tap = 0; tap < 3; tap++) {
    // The paid patch loses every time (it repaints the matte with the flat silhouette), so nothing is cached.
    const run = setup({ review: async () => ({ state: 'clean', doubts: [] }) });
    const local = run.input.runSource!;
    let paidCalls = 0;
    await runLayerProgramFlow({ ...run.input, existingProgram, steerEpoch: tap + 1, spentPaidRemovals,
      steerDirection: 'Preserve surrounding texture', regionalRepairInstruction: 'Preserve surrounding texture',
      runSource: (operation, crop, ...rest) => {
        if (!('generative' in operation)) return local(operation, crop, ...rest);
        paidCalls++;
        return local({ inpaint: 'donor' }, crop, ...rest);
      } });
    total += paidCalls;
    traces.push(run.trace);
  }
  expect(total).toBe(1);
  expect(traces[1]).toContainEqual(expect.objectContaining({ route: 'followup', admitted: false, gate: 'spent' }));
  expect(traces[2]).toContainEqual(expect.objectContaining({ route: 'followup', admitted: false, gate: 'spent' }));
});

it('(i) method batch pipelines never reach the engine flow, so they cannot gain the paid regional route', async () => {
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = 'scripts/catalogue';
  const sources = readdirSync(dir).filter(name => name.endsWith('.ts') && !name.includes('.test.'));
  expect(sources.length).toBeGreaterThan(0);
  for (const name of sources) {
    expect(readFileSync(`${dir}/${name}`, 'utf8'), name).not.toMatch(/layerProgramFlow|generalImageTaskController|generalImageProgramTask/u);
  }
});

describe('live-run gaps (watch and sneaker)', () => {
  it('(j) a free model turn that answers cannot-meet keeps the finding open for the one regional call', async () => {
    const { input, dispatches, trace } = setup({
      nextRepair: (_program: LayerProgram, doubt: Doubt) => ({ kind: 'model-prompt', layerId: doubt.layerId, mode: 'repair-layer', doubt, rung: 'model:repair-layer' }),
    });
    const propose: LayerProgramFlowInput['propose'] = async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'No local tool can rebuild this texture.', deliverBestDraft: true, summary: 'Cannot.' };
    await runLayerProgramFlow({ ...input, propose });
    expect(dispatches, JSON.stringify(trace)).toHaveLength(1);
    expect(trace).toContainEqual(expect.objectContaining({ route: 'review-finding', admitted: true }));
  });

  it('(j) the same cannot-meet stays free with consent off', async () => {
    const { input, dispatches } = setup({ imageServicesAllowed: false,
      nextRepair: (_program: LayerProgram, doubt: Doubt) => ({ kind: 'model-prompt', layerId: doubt.layerId, mode: 'repair-layer', doubt, rung: 'model:repair-layer' }) });
    await runLayerProgramFlow({ ...input, propose: async context => context.mode === 'plan' ? plan
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'No.', deliverBestDraft: true, summary: 'No.' } });
    expect(dispatches).toHaveLength(0);
  });

  it('(m) a flat fill (std about 0.9) never replaces a textured removal (std about 4.4)', () => {
    const w = 40, h = 40;
    const make = (amp: number) => {
      const data = new Uint8Array(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        const noise = ((i * 7919) % 13) - 6; // deterministic, zero-mean texture
        const v = 128 + Math.round(noise * amp);
        data.set([v, v, v, 255], i * 4);
      }
      return { width: w, height: h, data };
    };
    const roi = { x: 5, y: 5, width: 30, height: 30 };
    const alpha = new Uint8Array(roi.width * roi.height);
    for (let y = 4; y < 26; y++) alpha.fill(255, y * roi.width + 4, y * roi.width + 26);
    const textured = make(1.5), flat = make(0.25);
    const texturedStd = removalHighPassStd(textured, roi, alpha), flatStd = removalHighPassStd(flat, roi, alpha);
    expect(texturedStd).toBeGreaterThan(3.5);
    expect(flatStd).toBeLessThan(1.2);
    const crop = (raster: { width: number; data: Uint8Array }) => {
      const data = new Uint8Array(roi.width * roi.height * 4);
      for (let y = 0; y < roi.height; y++) data.set(raster.data.subarray(((y + roi.y) * raster.width + roi.x) * 4, ((y + roi.y) * raster.width + roi.x + roi.width) * 4), y * roi.width * 4);
      return { width: roi.width, height: roi.height, data };
    };
    // A textured photo surround: the flat fill loses; the textured draft stays.
    expect(repairFlattensRemoval(textured, flat, roi, alpha, crop(textured))).toBe(true);
    expect(repairFlattensRemoval(textured, textured, roi, alpha, crop(textured))).toBe(false);
    expect(repairFlattensRemoval(flat, textured, roi, alpha, crop(textured))).toBe(false);
    // A flat photo surround: texture in the prior draft is residue, so a flat fill may replace it.
    expect(repairFlattensRemoval(textured, flat, roi, alpha, crop(flat))).toBe(false);
  });
});

it('the scene-model resolver passes a part\'s fringe growth into the grounded outcome', async () => {
  const { createSceneModelQueryResolver } = await import('./layerProgramFlow');
  const part = { name: 'p1', unreliable: false, bounds: { normalized: { left: 1, top: 2, right: 3, bottom: 4 } },
    metadata: { fringeGrownPx: 12, fringeRingBefore: 40, fringeRingAfter: 2 } };
  const model = { groundPartQuery: async () => ({ status: 'resolved', parts: [part] }) } as unknown as Parameters<typeof createSceneModelQueryResolver>[0];
  const outcome = await createSceneModelQueryResolver(model)({ id: 'q1', query: { kind: 'find', noun: 'sticker', count: 'one' } } as never, new AbortController().signal);
  expect(outcome).toMatchObject({ kind: 'resolved', fringeGrowth: { grownPx: 12, ringResidueBefore: 40, ringResidueAfter: 2 } });
});
