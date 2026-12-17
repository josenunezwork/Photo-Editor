import { describe, expect, it, vi } from 'vitest';
import type { Doubt, Layer, LayerProgram, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import { describeLayerProgramRejection, parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { spliceLayerProgramRepair } from '@/lib/automation/generalImage/layerProgramRepair';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { RegionalRepairTraceEvent } from '@/lib/automation/generalImage/types';
import { regionalAfterFreeTurnAllowed, removalHighPassStd, removalTargetNoun, repairFlattensRemoval, runLayerProgramFlow, surroundTextureStd, writtenAlphaCoverage, type LayerProgramFlowInput, type LayerProgramFlowOutcome } from './layerProgramFlow';
import { createFixture, size } from './layerProgramFlow.unionPaid.fixture';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';

const FINDING = 'cable left as flat brown silhouette with white fringe';
const removal: Extract<Layer, { kind: 'patch' }> = { id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' } };
const finding: Doubt = { findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true, note: FINDING };
const plan = { kind: 'layer-program-plan' as const, queries: [], reframe: null, post: [], pre: [removal],
  intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }], summary: 'Remove the cable.' };

interface Dispatch { readonly source: Source; readonly scope: ReturnType<typeof paidMarkSourceScope>; readonly crop: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } }

/**
 * A synthetic photo: a grey panel with a dark cable; the local fill leaves a flat silhouette the critic names. The flat
 * fill is one the pass-1 witness flags, so it takes the witness route; `'textured'` fills the matte with the surround's
 * own texture, which the witness calls clean, so the critic, planner and follow-up routes are the ones that decide.
 */
function setup(overrides: Partial<LayerProgramFlowInput> = {}, localFill: 'flat' | 'textured' = 'flat') {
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
      const scope = paid ? paidMarkSourceScope(operation) : undefined;
      if (paid) dispatches.push({ source: operation, scope, crop: crop.roi });
      const inZone = (gx: number, gy: number) => {
        if (!scope) return false;
        const zx = gx - scope.roi.x, zy = gy - scope.roi.y;
        return zx >= 0 && zy >= 0 && zx < scope.roi.width && zy < scope.roi.height && scope.alpha[zy * scope.roi.width + zx]! > 0;
      };
      for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
        const gx = x + crop.roi.x, gy = y + crop.roi.y, at = gy * size.width + gx;
        // The provider re-imagines its whole crop: the mask clean, the rest of the registered zone as it was, and
        // garbage outside the zone, which the pixel lock must keep off the photo.
        if (paid) { if (mask[at]) data.set([124, 127, 119, 255], (y * crop.width + x) * 4); else if (!inZone(gx, gy)) data.set([250, 0, 250, 255], (y * crop.width + x) * 4); }
        else if (mask[at] && localFill === 'textured') { const tone = 120 + (at * 7) % 31; data.set([tone, tone + 3, tone - 5, 255], (y * crop.width + x) * 4); }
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
  const { input, dispatches, trace, mask } = setup({}, 'textured');
  await runLayerProgramFlow(input);
  expect(dispatches).toHaveLength(1);
  const [call] = dispatches;
  expect(call!.scope, 'the paid source must be registered with the layer matte').toBeDefined();
  expect(call!.source).toMatchObject({ generative: { kind: 'remove' } });
  // This plan has no text find, so the part's label names the target; the critic's sentence and the typed request never do.
  const prompt = ('generative' in call!.source) ? call!.source.generative.prompt : '';
  expect(prompt).not.toContain(FINDING);
  expect(prompt).toBe('the surface continuing unbroken where the cable was');
  // The registered alpha is the removal zone around the matte (halo and relight band), not the frame.
  const { roi, alpha } = call!.scope!;
  expect(alpha.filter(Boolean).length).toBeLessThan(size.width * size.height);
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    if (mask[(y + roi.y) * size.width + x + roi.x]) expect(alpha[y * roi.width + x]).toBe(255);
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

/** What a regional call for the fixture's layer says: its part label, whatever prompted the call. */
const CABLE_BRIEF = { generative: { prompt: 'the surface continuing unbroken where the cable was' } };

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
    }, 'textured');
    const propose: LayerProgramFlowInput['propose'] = async context => context.mode === 'plan' ? plan
      : context.mode === 'repair'
        ? { kind: 'layer-program-repair', targetLayerId: 's1', queries: [], reframe: null, replacementLayers: [wholeFrame], summary: 'Generate.' }
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' };
    const outcome = await runLayerProgramFlow({ ...input, propose });
    if (allowed) expect(dispatches, JSON.stringify({ trace, attempts: outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`) })).toHaveLength(1);
    // Every dispatched generative source is the host's zone-registered one around the matte; none spans the frame.
    for (const call of dispatches) {
      expect(call.scope).toBeDefined();
      expect(call.scope!.alpha.filter(Boolean).length).toBeLessThan(size.width * size.height);
      expect(call.scope!.alpha.some((value, i) => value && mask[(Math.floor(i / call.scope!.roi.width) + call.scope!.roi.y) * size.width
        + i % call.scope!.roi.width + call.scope!.roi.x])).toBe(true);
    }
    expect(dispatches, JSON.stringify(trace)).toHaveLength(allowed ? 1 : 0);
    if (allowed) expect(trace).toContainEqual(expect.objectContaining({ route: 'planner-repair', admitted: true }));
    if (allowed) expect(dispatches[0]!.source, 'the planner\'s prompt is not sent').toMatchObject(CABLE_BRIEF);
  }
});

it('(d) a follow-up starts one regional dispatch without its words instead of a diff, and stay refused without consent', async () => {
  // Local draft first, as the follow-up session holds it.
  const first = setup({ review: async () => ({ state: 'clean', doubts: [] }) }, 'textured');
  const local = await runLayerProgramFlow(first.input);
  expect(first.dispatches).toHaveLength(0);
  const existingProgram = local.program!;

  const followup = (imageServicesAllowed: boolean, available = true) => {
    const run = setup({ imageServicesAllowed, review: async () => ({ state: 'clean', doubts: [] }) }, 'textured');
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
  expect(allowed.run.dispatches[0]!.source).toMatchObject(CABLE_BRIEF);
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
  const { input, dispatches, trace } = setup({ onProgram: program => { attempts.splice(0, attempts.length, ...program.attempts.map(item => `${item.rung}/${item.outcome}/${item.reason ?? ''}`)); } }, 'textured');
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
  const first = setup({ review: async () => ({ state: 'clean', doubts: [] }) }, 'textured');
  const existingProgram = (await runLayerProgramFlow(first.input)).program!;
  const spentPaidRemovals = new Set<string>();
  let total = 0;
  const traces: RegionalRepairTraceEvent[][] = [];
  for (let tap = 0; tap < 3; tap++) {
    // The paid patch loses every time (it repaints the matte with the flat silhouette), so nothing is cached.
    const run = setup({ review: async () => ({ state: 'clean', doubts: [] }) }, 'textured');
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
    }, 'textured');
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
    // A textured photo surround: the flat fill loses; the textured draft stays.
    expect(repairFlattensRemoval(textured, flat, roi, alpha, textured)).toBe(true);
    expect(repairFlattensRemoval(textured, textured, roi, alpha, textured)).toBe(false);
    expect(repairFlattensRemoval(flat, textured, roi, alpha, textured)).toBe(false);
    // A flat photo surround: texture in the prior draft is residue, so a flat fill may replace it.
    expect(repairFlattensRemoval(textured, flat, roi, alpha, flat)).toBe(false);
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

describe('review round 3', () => {
  const W = 64;
  const raster = (pixel: (x: number, y: number) => number) => {
    const data = new Uint8Array(W * W * 4);
    for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const v = pixel(x, y); data.set([v, v, v, 255], (y * W + x) * 4); }
    return { width: W, height: W, data };
  };
  const noise = (x: number, y: number, amp: number) => 128 + Math.round(((((y * W + x) * 7919) % 13) - 6) * amp);

  it('reads a flat wall with one hard edge as flat (block median, not one std)', () => {
    const wall = raster(x => (x < 32 ? 60 : 200));
    const roi = { x: 24, y: 24, width: 16, height: 16 };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);
    expect(surroundTextureStd(wall, roi, alpha)!).toBeLessThan(1.5);
    expect(surroundTextureStd(raster((x, y) => noise(x, y, 1.5)), roi, alpha)!).toBeGreaterThan(3);
  });

  it('measures a ring outside a tight rectangular matte that fills its crop', () => {
    const roi = { x: 20, y: 20, width: 20, height: 20 };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);
    const textured = raster((x, y) => noise(x, y, 1.5));
    const flatFill = raster((x, y) => (x >= 20 && x < 40 && y >= 20 && y < 40 ? 128 : noise(x, y, 1.5)));
    expect(repairFlattensRemoval(textured, flatFill, roi, alpha, textured)).toBe(true);
  });

  it('measures a touch-up\'s coverage on the written alpha, not its bounding box', () => {
    const roi = { x: 0, y: 0, width: 10, height: 10 };
    const alpha = new Uint8Array(100);
    for (let x = 0; x < 10; x++) alpha[x] = 255; // a thin top row only
    const size = { width: 10, height: 10 };
    expect(writtenAlphaCoverage(roi, alpha, size, { left: 0, top: 0, right: 10_000, bottom: 2_000 })).toBe(1);
    expect(writtenAlphaCoverage(roi, alpha, size, { left: 0, top: 5_000, right: 10_000, bottom: 10_000 })).toBe(0);
    expect(writtenAlphaCoverage(roi, new Uint8Array(100), size, { left: 0, top: 0, right: 10_000, bottom: 10_000 })).toBeNull();
  });

  it('a grouped assessment is not a free attempt; a single-finding turn or an earlier free rung is', () => {
    expect(regionalAfterFreeTurnAllowed(finding, { freeAttemptMade: false, assessTogether: true })).toBe(false);
    expect(regionalAfterFreeTurnAllowed(finding, { freeAttemptMade: true, assessTogether: true })).toBe(true);
    expect(regionalAfterFreeTurnAllowed(finding, { freeAttemptMade: false, assessTogether: false })).toBe(true);
    expect(regionalAfterFreeTurnAllowed({ ...finding, about: 'intent' }, { freeAttemptMade: true, assessTogether: false })).toBe(false);
  });

  it('the texture guard does not undo a paid patch that won the paid comparison', async () => {
    const { input, f, mask, dispatches } = setup();
    const local = input.runSource!;
    const outcome = await runLayerProgramFlow({ ...input, runSource: (operation, crop, ...rest) => {
      const result = local(operation, crop, ...rest);
      if ('generative' in operation) return result;
      // A textured local fill inside the matte that still shows the mark's block (so the $0 selection prefers the
      // paid patch, which removes it); the paid patch is flat. The texture guard must not undo that win.
      return Promise.resolve(result).then(out => {
        const data = out.data.slice();
        for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) {
          const gx = x + out.roi.x, gy = y + out.roi.y;
          if (mask[gy * size.width + gx]) { const v = noise(gx, gy, 3) - 50; data.set([v, v, v, 255], (y * out.width + x) * 4); }
        }
        return { ...out, data };
      });
    } });
    expect(dispatches).toHaveLength(1);
    const raster = finalRaster(outcome)!;
    let paidInside = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i] && raster.data[i * 4] === 124) paidInside++;
    expect(paidInside, JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`))).toBeGreaterThan(0);
    void f;
  });
});

it('a regional paid repair drops the replaced layer\'s earlier match-ring touch-up and keeps the cleaner paid draft', async () => {
  // The editor watch run: a flat match-ring touch-up was stamped over the unremoved plug, then the paid repair of the
  // parent layer kept that square on top of the provider's clean fill and lost the comparison to the local draft.
  const touchUp: Extract<Layer, { kind: 'patch' }> = { id: 's1_over_1', kind: 'patch', where: { part: 's1' }, over: 's1', detail: 'none', source: { fill: 'match-ring' } };
  const programs: LayerProgram[] = [];
  const { input, mask, dispatches } = setup({
    propose: async context => context.mode === 'plan'
      ? { ...plan, pre: [removal, touchUp], intent: [...plan.intent, { id: 'i-s1_over_1', layerId: 's1_over_1', say: 'Touch up the plug.' }] }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
    onProgram: program => { programs.push(program); },
  });
  const outcome = await runLayerProgramFlow(input);
  expect(dispatches).toHaveLength(1);
  const paidProgram = programs.find(program => [...program.pre, ...program.post].some(layer => layer.kind === 'patch' && 'generative' in layer.source));
  expect(paidProgram, 'the paid program was published').toBeDefined();
  expect([...paidProgram!.pre, ...paidProgram!.post].map(layer => layer.id)).not.toContain('s1_over_1');
  expect(outcome.program?.attempts.some(attempt => attempt.rung === 'source:generative' && attempt.outcome === 'superseded'),
    JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`))).toBe(false);
  const raster = finalRaster(outcome)!;
  let paidInside = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && raster.data[i * 4] === 124) paidInside++;
  expect(paidInside).toBe(mask.filter(Boolean).length);
});

it('a paid patch that won the measured paid comparison is not rolled back by a longer critic list', async () => {
  // The watch runs: the paid regional removal beat the local draft on measured evidence, then the critic listed a
  // seam and a texture note on it, outnumbering its one note on the local draft, and the flow restored the draft that
  // still showed the cable. Counting notes cannot overrule the measured comparison; only failed measured checks can.
  const seam: Doubt = { findingId: 'f2', layerId: 's1', primitive: 'seam', about: 'what', box: null, from: 'review', gating: true, repairable: true, note: 'Visible rectangular patch boundary.' };
  const surface: Doubt = { findingId: 'f3', layerId: 's1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: true, repairable: true, note: 'Smeared texture where the plug was.' };
  const { input, mask, dispatches } = setup();
  const outcome = await runLayerProgramFlow({ ...input,
    review: async () => (dispatches.length === 0 ? { state: 'partial', doubts: [finding] } : { state: 'partial', doubts: [seam, surface] }) });
  expect(dispatches).toHaveLength(1);
  const attempts = JSON.stringify(outcome.program?.attempts.map(a => `${a.rung}/${a.outcome}/${a.reason ?? ''}`));
  expect(outcome.program?.attempts.some(attempt => attempt.rung === 'source:generative' && attempt.outcome === 'superseded'), attempts).toBe(false);
  const raster = finalRaster(outcome)!;
  let paidInside = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && raster.data[i * 4] === 124) paidInside++;
  expect(paidInside, attempts).toBe(mask.filter(Boolean).length);
});

it('a dark grain fill that draws a light object\'s silhouette does not beat a paid patch that removes it', async () => {
  // The short watch goal: the local draft fills a white cable with a surround-matched dark fill and grain. The
  // same-sign contour reads 0 (the silhouette's step is inverted), so the paid comparison saw nothing of the object
  // and kept the cutout on the selection's soft margin. The seam witness on the same matte sees the silhouette.
  const softMargin = vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockImplementation(async evidence => evidence.localShowsObject
    ? { winner: 'paid', rankCalls: 0, reason: 'object-outline-removed' } : { winner: 'local', rankCalls: 0, reason: 'no-measurable-improvement' });
  const comparisons: RegionalRepairTraceEvent[] = [];
  const { input, f, mask, dispatches } = setup({ onRegionalRepairTrace: event => { if (event.stage === 'comparison') comparisons.push(event); } });
  // A smooth wood-like surround (a gentle ramp with fine grain) and a light object.
  const surround = (at: number) => 116 + Math.floor((at % size.width) / 6) + ((at * 7919) % 3);
  for (let i = 0; i < mask.length; i++) {
    const tone = surround(i);
    f.source.data.set(mask[i] ? [228, 222, 214, 255] : [tone, tone - 30, tone - 50, 255], i * 4);
  }
  const local = input.runSource!;
  const outcome = await runLayerProgramFlow({ ...input, runSource: (operation, crop, ...rest) => {
    const result = local(operation, crop, ...rest);
    return Promise.resolve(result).then(out => {
      const data = out.data.slice();
      for (let y = 0; y < out.height; y++) for (let x = 0; x < out.width; x++) {
        const gx = x + out.roi.x, gy = y + out.roi.y, at = gy * size.width + gx;
        if (!mask[at]) continue;
        // Paid: the surround's own texture. Local: a darker flat fill with grain.
        if ('generative' in operation) { const tone = surround(at); data.set([tone, tone - 30, tone - 50, 255], (y * out.width + x) * 4); }
        else { const v = 80 + ((at * 7919) % 13) - 6; data.set([v, v - 30, v - 50, 255], (y * out.width + x) * 4); }
      }
      return { ...out, data };
    });
  } });
  softMargin.mockRestore();
  expect(dispatches).toHaveLength(1);
  expect(comparisons.map(event => `${String(event.admitted)} ${event.reason}`)).toEqual([expect.stringMatching(/^true .*silhouette kept/)]);
  const raster = finalRaster(outcome)!;
  let paidInside = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] && raster.data[i * 4]! >= 110) paidInside++;
  expect(paidInside).toBe(mask.filter(Boolean).length);
});

it('the regional removal prompt names the grounded target instead of the critic sentence that says it remains', async () => {
  // Live 2026-12-07 (watch, long goal): the finding sentence went to the image model as "with no trace of The white
  // charging cable and both plugs remain clearly visible as ... ghosts", and the model redrew both plugs.
  const note = 'The white charging cable and both plugs remain clearly visible as translucent, wood-textured ghosts instead of being removed';
  // A draft the pass-1 witness calls clean, so the review-finding route makes the call (the witness route has its own brief).
  const ctx = setup({}, 'textured');
  const residue: Doubt = { ...finding, note };
  await runLayerProgramFlow({
    ...ctx.input,
    review: async () => (ctx.dispatches.length === 0 ? { state: 'partial', doubts: [residue] } : { state: 'clean', doubts: [] }),
    propose: async context => context.mode === 'plan'
      ? { ...plan, queries: [{ id: 's1', query: { kind: 'find', noun: 'white charging cable and plug', count: 'all' } }] }
      : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain the local result.', deliverBestDraft: true, summary: 'Retain result.' },
  });
  expect(ctx.dispatches).toHaveLength(1);
  const source = ctx.dispatches[0]!.source;
  const prompt = 'generative' in source ? source.generative.prompt : '';
  expect(prompt).toBe('the surface continuing unbroken where the white charging cable and plug was');
  expect(prompt).not.toMatch(/\b(?:remain|visible|ghosts?)\b/iu);
  // The compiled instruction the provider receives names the target exactly once.
  const compiled = paidPatchPrompt(prompt, { kind: 'remove', width: 64, height: 32 });
  expect(compiled.split('white charging cable and plug').length - 1).toBe(1);
});

it('a removal target built from several grounded parts names each one, and never an excluded part', () => {
  const program = { queries: [
    { id: 'cable', query: { kind: 'find', noun: 'white charging cable', count: 'all' } },
    { id: 'plugs', query: { kind: 'find', noun: 'USB plugs', count: 'all' } },
    { id: 'watch', query: { kind: 'find', noun: 'watch', count: 'one' } },
  ] } as unknown as LayerProgram;
  const layer = (where: Layer['where']) => ({ ...removal, where });
  expect(removalTargetNoun(program, layer({ union: [{ part: 'cable' }, { part: 'plugs' }] }))).toBe('white charging cable and USB plugs');
  expect(removalTargetNoun(program, layer({ minus: [{ part: 'cable' }, { part: 'watch' }] }))).toBe('white charging cable');
  expect(removalTargetNoun(program, layer({ part: 'unknown' }))).toBeNull();
});

describe('one paid call per removal follows a replaced layer (repair lineage)', () => {
  /** A local follow-up session whose removal `s1` a planner repair replaced with `s1b` (same part, new id). */
  async function replacedSession() {
    const first = setup({ review: async () => ({ state: 'clean', doubts: [] }) }, 'textured');
    const local = (await runLayerProgramFlow(first.input)).program!;
    // The planner's own splice, as a repair turn writes it: `s1` replaced by `s1b` on the same part.
    const replaced = spliceLayerProgramRepair(local, 's1', [{ ...removal, id: 's1b' }], [], null,
      { attemptId: 'repair-s1', layerId: 's1', rung: 'model:repair-layer', sourceKind: 'source:inpaint', outcome: 'applied', costMicros: 0, replacementLayerIds: ['s1b'] });
    expect(parseLayerProgram(replaced), describeLayerProgramRejection(replaced)).not.toBeNull();
    expect([...replaced.pre.map(layer => layer.id)]).toEqual(['s1b']);
    return { replaced, sha: first.input.sourceSha256 };
  }
  async function tap(existingProgram: LayerProgram, spentPaidRemovals: Set<string>) {
    const run = setup({ review: async () => ({ state: 'clean', doubts: [] }) }, 'textured');
    await runLayerProgramFlow({ ...run.input, existingProgram, steerEpoch: 1, spentPaidRemovals,
      steerDirection: 'Preserve surrounding texture', regionalRepairInstruction: 'Preserve surrounding texture' });
    return run;
  }

  it('a replacement of a layer that already spent its call is refused with the spent reason', async () => {
    const { replaced, sha } = await replacedSession();
    const spent = new Set([`${sha}\u0000s1`]);
    const run = await tap(replaced, spent);
    console.info('paid lineage regional replaced-spent', { paidCalls: run.dispatches.length });
    expect(run.dispatches).toHaveLength(0);
    expect(run.trace).toContainEqual(expect.objectContaining({ route: 'followup', layerId: 's1b', admitted: false, gate: 'spent',
      reason: 'This removal already used its regional image call.' }));
  });

  it('a replacement whose ancestor never spent, and an unrelated spent removal, leave the one call in place', async () => {
    const { replaced, sha } = await replacedSession();
    const fresh = await tap(replaced, new Set());
    expect(fresh.dispatches, JSON.stringify(fresh.trace)).toHaveLength(1);
    expect(fresh.trace).toContainEqual(expect.objectContaining({ route: 'followup', layerId: 's1b', admitted: true }));
    const other = await tap(replaced, new Set([`${sha}\u0000s2`, `${'b'.repeat(64)}\u0000s1`]));
    expect(other.dispatches).toHaveLength(1);
  });
});
