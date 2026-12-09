import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Doubt, Layer, LayerProgram, PartAtlas, Raster, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { describeLayerProgramRejection, generalImageLayerProgramReplyAllowed, parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { applyHostRepairStep, spliceLayerProgramRepair } from '@/lib/automation/generalImage/layerProgramRepair';
import { paidMarkSourceScope } from '@/lib/automation/generalImage/paidMarkFootprint';
import * as paidPatchCompetition from '@/lib/automation/generalImage/sources/paidPatchCompetition';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import * as surgeryModule from '@/lib/automation/generalImage/surgicalRepair';
import { runLayerProgramFlow, type LayerProgramFlowInput } from './layerProgramFlow';
import { createFixture, rect, size, solid } from './layerProgramFlow.unionPaid.fixture';
import { createPaidPatchCache } from './paidPatchCache';

/**
 * The paid surgical route keeps one paid call per removal on a photo: it reads the session's spent set (the regional and
 * clean-plate routes write it) and follows a layer through a planner repair that replaced it under a new id.
 */
const SHA = 'a'.repeat(64);

function surgicalScene() {
  const size = { width: 64, height: 48 };
  const roi = { x: 0, y: 0, ...size };
  const pixel = (x: number, y: number) => y * size.width + x;
  const base = new Uint8Array(size.width * size.height * 4);
  const core = new Uint8Array(base.length / 4);
  const mask = new Uint8Array(base.length / 4);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const p = pixel(x, y);
    base.set([130, 130, 130, 255], p * 4);
    if (x >= 2 && x < 61 && y >= 2 && y < 45 && p !== pixel(39, 20)) mask[p] = 255;
    if (x === 8 && y >= 12 && y < 28) core[p] = 255;
  }
  // A dark rail crossing the matte that the local draft breaks: the detector's paid surgical finding.
  for (let y = 17; y < 22; y++) for (let x = 30; x < 59; x++) base.set([55, 57, 59, 255], pixel(x, y) * 4);
  const source: Raster = { ...size, data: base.slice() };
  const draft: Raster = { ...size, data: base.slice() };
  for (let p = 0; p < core.length; p++) if (core[p]) source.data.set([231, 31, 29, 255], p * 4);
  for (let y = 16; y < 23; y++) for (let x = 40; x < 48; x++) draft.data.set([130, 130, 130, 255], pixel(x, y) * 4);
  const atlas: PartAtlas = {
    workingSize: size, nativeSize: size,
    getMask: (_part, _grid, box = roi) => projectWriteScope(mask, size, size, box),
    getMarkCore: (_part, _grid, box = roi) => projectWriteScope(core, size, size, box),
    isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
  };
  const program: LayerProgram = { programId: 'paid-lineage', sourceSha256: SHA, steerEpoch: 0, queries: [], reframe: null, attempts: [],
    intent: [{ id: 'remove-intent', say: 'Remove the printed mark.', layerId: 'mark' }],
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' }], post: [] };
  return { size, source, draft, mask, atlas, program };
}

/** `mark` replaced by `markb` on the same part, as a planner repair turn splices it (the host-only op is kept, as on the original). */
function replacedProgram(program: LayerProgram): LayerProgram {
  const replaced = spliceLayerProgramRepair(program, 'mark', [{ ...program.pre[0]!, id: 'markb' }], [], null,
    { attemptId: 'repair-mark', layerId: 'mark', rung: 'model:repair-layer', sourceKind: 'op:remove-mark', outcome: 'applied', costMicros: 0,
      replacementLayerIds: ['markb'] });
  expect(replaced.pre.map(layer => layer.id)).toEqual(['markb']);
  return replaced;
}

afterEach(() => { vi.restoreAllMocks(); });

async function runSurgical(program: LayerProgram, spentPaidRemovals: Set<string>) {
  const { size, source, draft, mask, atlas } = surgicalScene();
  const repair = surgeryModule.repairSurgicalDamage;
  let detectorRuns = 0;
  // The real detector, with a local operator that cannot propose: the finding stays for the paid surgical route.
  vi.spyOn(surgeryModule, 'repairSurgicalDamage').mockImplementation(input => { detectorRuns++; return repair(input, { propose: () => null }); });
  type GenerativePort = NonNullable<NonNullable<Parameters<typeof runSourceWithContext>[4]>['runGenerative']>;
  // The image-edit port is a spy: it returns the crop unchanged, so nothing is ever sent anywhere.
  const service = vi.fn<GenerativePort>(async request => ({ ...request.rgbCrop, data: request.rgbCrop.data.slice() }));
  await runLayerProgramFlow({
    programId: program.programId, sourceSha256: SHA, goal: 'Remove the printed mark.', existingProgram: program, workingSource: source, atlas,
    pace: 'until-complete', sharePreviews: true, imageServicesAllowed: true, hasImageServiceCapacity: () => true,
    hasPaidComparisonCapacity: () => true, paidPatchCache: createPaidPatchCache(), spentPaidRemovals,
    checkPaidPatchPeople: async () => true, resolvePersonMask: () => new Uint8Array(mask.length),
    steerEpoch: 0, signal: new AbortController().signal, isSteerEpochCurrent: () => true,
    review: async () => ({ state: 'clean', doubts: [] }), propose: async () => null,
    scene: { working: size, native: size, backdrop: 'uncertain', subject: null, tilt: null, markRemoval: true,
      corners: [], parts: [], logoReference: false, upscale: false, generativeEditAvailable: true },
    writePermissionMask: { alpha: mask, size }, competitionConfig: { enabledKinds: { removal: false } },
    groundQuery: () => { throw new Error('The mark is already grounded.'); },
    runSource: (step, crop, alpha, ring) => ('generative' in step
      ? runSourceWithContext(step, crop, alpha, ring, { runGenerative: service })
      : { ...crop, data: sliceDestinationRoi(draft, crop.roi) }),
  });
  expect(detectorRuns, 'the surgical detector must run').toBeGreaterThan(0);
  return service.mock.calls.length;
}

it('a removal that already spent its call in this session gets no paid surgical call', async () => {
  const { program } = surgicalScene();
  expect(await runSurgical(program, new Set())).toBe(1);
  const paidCalls = await runSurgical(program, new Set([`${SHA}\u0000mark`]));
  console.info('paid lineage surgical spent', { paidCalls });
  expect(paidCalls).toBe(0);
});

it('the replacement of a layer that spent its call gets no paid surgical call', async () => {
  const replaced = replacedProgram(surgicalScene().program);
  const paidCalls = await runSurgical(replaced, new Set([`${SHA}\u0000mark`]));
  console.info('paid lineage surgical replaced-spent', { paidCalls });
  expect(paidCalls).toBe(0);
});

it('a replacement whose ancestor never spent, and a different spent removal, leave the one surgical call', async () => {
  const replaced = replacedProgram(surgicalScene().program);
  expect(await runSurgical(replaced, new Set())).toBe(1);
  expect(await runSurgical(replaced, new Set([`${SHA}\u0000other`, `${'b'.repeat(64)}\u0000mark`]))).toBe(1);
});

describe('one paid call per removal across the whole connected lineage (review round 1 breaks)', () => {
  it('Break 1 (split replacement lineage): one removal split by planner repair into [s1a, s1b] spends TWO paid calls', async () => {
    const masks: Record<string, Uint8Array> = {
      s1: new Uint8Array(size.width * size.height),
      q1: rect(8, 30, 14, 10),
      q2: rect(72, 30, 14, 10),
    };
    for (let i = 0; i < masks.s1!.length; i++) if (masks.q1![i] || masks.q2![i]) masks.s1![i] = 255;
    const source = solid(135);
    for (let i = 0; i < masks.s1!.length; i++) {
      if (masks.s1![i]) source.data.set([18, 28, 28, 255], i * 4);
      else {
        const tone = 120 + (i * 7) % 31;
        source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
      }
    }
    const base = createFixture('single');
    const paidCalls: Source[] = [];
    vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({
      winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better',
    });

    const initialLayer: Extract<Layer, { kind: 'patch' }> = {
      id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none', source: { inpaint: 'donor' },
    };
    const splitA: Extract<Layer, { kind: 'patch' }> = {
      id: 's1a', kind: 'patch', where: { part: 'q1' }, detail: 'none', source: { inpaint: 'lama' },
    };
    const splitB: Extract<Layer, { kind: 'patch' }> = {
      id: 's1b', kind: 'patch', where: { part: 'q2' }, detail: 'none', source: { inpaint: 'lama' },
    };
    const initialPlan = {
      kind: 'layer-program-plan' as const,
      queries: [],
      reframe: null,
      post: [],
      pre: [initialLayer],
      intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }],
      summary: 'Remove the cable.',
    };
    const doubtS1: Doubt = {
      findingId: 'f-s1', layerId: 's1', primitive: 'surface', about: 'what',
      box: null, from: 'review', gating: true, repairable: true, note: 'cable silhouette remains',
    };
    const doubtA: Doubt = {
      findingId: 'f-a', layerId: 's1a', primitive: 'surface', about: 'what',
      box: null, from: 'review', gating: true, repairable: true, note: 'left ghost remains',
    };
    const doubtB: Doubt = {
      findingId: 'f-b', layerId: 's1b', primitive: 'surface', about: 'what',
      box: null, from: 'review', gating: true, repairable: true, note: 'right ghost remains',
    };

    let splitDone = false;
    const spentPaidRemovals = new Set<string>();
    const paidPatchCache = createPaidPatchCache();

    let allowPaid = false;
    const input: LayerProgramFlowInput = {
      ...base.flowInput,
      workingSource: source,
      paidPatchCache,
      spentPaidRemovals,
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      atlas: {
        workingSize: size, nativeSize: size,
        getMask: (ref, _grid, roi) => {
          const m = 'part' in ref ? masks[ref.part] : undefined;
          return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
        },
        getMarkCore: (ref, _grid, roi) => {
          const m = 'part' in ref ? masks[ref.part] : undefined;
          return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
        },
        isReliable: () => true,
        listParts: () => Object.keys(masks),
        listPicks: () => [],
      },
      scene: {
        ...base.flowInput.scene,
        markRemoval: undefined,
        parts: [
          { id: 's1', kind: 'mark', label: 'cable', reliable: true, box: { left: 3300, top: 3000, right: 6700, bottom: 4200 } },
          { id: 'q1', kind: 'mark', label: 'cable left', reliable: true, box: { left: 3300, top: 3000, right: 5000, bottom: 4200 } },
          { id: 'q2', kind: 'mark', label: 'cable right', reliable: true, box: { left: 5000, top: 3000, right: 6700, bottom: 4200 } },
        ],
      },
      propose: async context => {
        if (context.mode === 'plan') return initialPlan;
        if (context.mode === 'repair' && !splitDone && context.repair?.targetLayerId === 's1') {
          splitDone = true;
          const reply = {
            kind: 'layer-program-repair' as const,
            targetLayerId: 's1',
            queries: [],
            reframe: null,
            replacementLayers: [splitA, splitB],
            summary: 'Split removal into two halves.',
          };
          expect(generalImageLayerProgramReplyAllowed(reply, context, false)).toBe(true);
          return reply;
        }
        return {
          kind: 'layer-program-cannot-meet' as const,
          layerId: context.repair?.targetLayerId ?? null,
          reason: 'No further local repair.',
          deliverBestDraft: true,
          summary: 'Retain.',
        };
      },
      review: async (_overview, _crops, intent) => {
        const hasSplit = intent.some(i => i.layerId === 's1a');
        if (!hasSplit) return { state: 'partial', doubts: [doubtS1] };
        if (!allowPaid) return { state: 'clean', doubts: [] };
        return { state: 'partial', doubts: [doubtA, doubtB] };
      },
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        const paid = 'generative' in operation;
        if (paid) paidCalls.push(operation);
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const at = (y + crop.roi.y) * size.width + x + crop.roi.x;
          if (!masks.s1![at]) continue;
          const tone = 120 + (at * 7) % 31;
          const delta = 'inpaint' in operation && operation.inpaint === 'lama' ? 2 : 0;
          data.set(paid ? [124, 127, 119, 255] : [tone + delta, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
        }
        return { ...crop, data };
      },
    };

    const localSplit = await runLayerProgramFlow({ ...input, imageServicesAllowed: false });
    expect(paidCalls).toHaveLength(0);
    expect(localSplit.program?.pre.map(l => l.id)).toEqual(['s1a', 's1b']);

    allowPaid = true;
    const afterFirstPaid = await runLayerProgramFlow({
      ...input,
      existingProgram: localSplit.program!,
      steerEpoch: 1,
    });
    expect(paidCalls).toHaveLength(1);

    await runLayerProgramFlow({
      ...input,
      existingProgram: afterFirstPaid.program!,
      steerEpoch: 2,
      steerDirection: 'Preserve surrounding texture',
      regionalRepairInstruction: 'Preserve surrounding texture',
    });
    expect(paidCalls).toHaveLength(1);
  });

  it('Break 2 (over touch-up descendant spends first, parent spends second): two paid calls on one removal', async () => {
    const masks: Record<string, Uint8Array> = {
      q1: rect(16, 30, 16, 10),
      s1_touchup_1: rect(56, 30, 16, 10),
    };
    const source = solid(135);
    for (let i = 0; i < size.width * size.height; i++) {
      if (masks.q1![i] || masks.s1_touchup_1![i]) source.data.set([18, 28, 28, 255], i * 4);
      else {
        const tone = 120 + (i * 7) % 31;
        source.data.set([tone, tone + 3, tone - 5, 255], i * 4);
      }
    }
    const base = createFixture('single');
    const paidCalls: string[] = [];
    const spentPaidRemovals = new Set<string>();
    const paidPatchCache = createPaidPatchCache();

    const baseProgram: LayerProgram = {
      programId: 'over-lineage',
      sourceSha256: base.flowInput.sourceSha256,
      steerEpoch: 0,
      queries: [],
      reframe: null,
      attempts: [],
      intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the cable.' }],
      pre: [{ id: 's1', kind: 'patch', where: { part: 'q1' }, detail: 'none', source: { inpaint: 'donor' } }],
      post: [],
    };
    const touchDoubt: Doubt = {
      findingId: 'f1', layerId: 's1', primitive: 'surface', about: 'what',
      box: { left: 5800, top: 3100, right: 7500, bottom: 4200 },
      from: 'review', gating: true, repairable: true, note: 'residual cable tip',
    };
    const withTouchUp = applyHostRepairStep(baseProgram, {
      kind: 'host-step',
      layerId: 's1',
      action: 'touch-up-over',
      rung: 'host:touch-up-over',
      patch: { source: { inpaint: 'lama' }, detail: 'none' },
    }, touchDoubt, 'att-touch');
    expect(parseLayerProgram(withTouchUp), describeLayerProgramRejection(withTouchUp)).not.toBeNull();
    expect(withTouchUp.pre.map(l => l.id)).toEqual(['s1', 's1_over_1']);

    const makeInput = (existingProgram: LayerProgram, steerEpoch: number): LayerProgramFlowInput => ({
      ...base.flowInput,
      workingSource: source,
      existingProgram,
      steerEpoch,
      steerDirection: 'Preserve surrounding texture',
      regionalRepairInstruction: 'Preserve surrounding texture',
      paidPatchCache,
      spentPaidRemovals,
      hasImageServiceCapacity: () => true,
      hasPaidComparisonCapacity: () => true,
      atlas: {
        workingSize: size, nativeSize: size,
        getMask: (ref, _grid, roi) => {
          const m = 'part' in ref ? masks[ref.part] : undefined;
          return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
        },
        getMarkCore: (ref, _grid, roi) => {
          const m = 'part' in ref ? masks[ref.part] : undefined;
          return m ? (roi ? projectWriteScope(m, size, size, roi) : m) : null;
        },
        isReliable: () => true,
        listParts: () => Object.keys(masks),
        listPicks: () => [],
      },
      scene: {
        ...base.flowInput.scene,
        markRemoval: undefined,
        parts: [
          { id: 'q1', kind: 'mark', label: 'cable', reliable: true, box: { left: 1600, top: 3000, right: 3300, bottom: 4200 } },
          { id: 's1_touchup_1', kind: 'mark', label: 'cable tip', reliable: true, box: { left: 5800, top: 3000, right: 7500, bottom: 4200 } },
        ],
      },
      review: async () => ({ state: 'clean', doubts: [] }),
      runSource: (operation, crop) => {
        const data = crop.data.slice();
        const paid = 'generative' in operation;
        const scope = paid ? paidMarkSourceScope(operation) : undefined;
        if (paid) paidCalls.push(JSON.stringify(crop.roi));
        const inZone = (gx: number, gy: number) => {
          if (!scope) return false;
          const zx = gx - scope.roi.x, zy = gy - scope.roi.y;
          return zx >= 0 && zy >= 0 && zx < scope.roi.width && zy < scope.roi.height && scope.alpha[zy * scope.roi.width + zx]! > 0;
        };
        for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
          const gx = x + crop.roi.x, gy = y + crop.roi.y, at = gy * size.width + gx;
          const inTarget = masks.q1![at] || masks.s1_touchup_1![at];
          if (paid) {
            if (inTarget && inZone(gx, gy)) data.set([124, 127, 119, 255], (y * crop.width + x) * 4);
          } else if (inTarget) {
            const tone = 120 + (at * 7) % 31;
            data.set([tone, tone + 3, tone - 5, 255], (y * crop.width + x) * 4);
          }
        }
        return { ...crop, data };
      },
    });

    vi.spyOn(paidPatchCompetition, 'paidPatchWins').mockResolvedValue({
      winner: 'paid', rankCalls: 0, reason: 'paid-measurably-better',
    });
    const turn1 = await runLayerProgramFlow(makeInput(withTouchUp, 1));
    expect(paidCalls).toHaveLength(1);
    await runLayerProgramFlow(makeInput(turn1.program!, 2));
    expect(paidCalls).toHaveLength(1);
  });

  it('Break 3 (clean-plate withRetainedLocalLayers renames spent layer to local-removal): follow-up spends a SECOND paid call', async () => {
    const f = createFixture('detail');
    const singleLayer: Layer = {
      id: 's1', kind: 'patch', where: { part: 's1' }, detail: 'none',
      source: { op: 'remove-mark', params: { left: 0, top: 0, right: 10000, bottom: 10000 } },
    };
    const spentPaidRemovals = new Set<string>();
    const paidPatchCache = createPaidPatchCache();

    const first = await runLayerProgramFlow({
      ...f.flowInput,
      paidPatchCache,
      spentPaidRemovals,
      propose: async context => context.mode === 'plan'
        ? {
            kind: 'layer-program-plan', queries: [], reframe: null, post: [], pre: [singleLayer],
            intent: [{ id: 'i-s1', layerId: 's1', say: 'Remove the mark.' }], summary: 'Remove mark.',
          }
        : { kind: 'layer-program-cannot-meet', layerId: 's1', reason: 'Retain.', deliverBestDraft: true, summary: 'Retain.' },
    });
    expect(f.dispatch).toHaveBeenCalledTimes(1);
    expect(first.program?.pre.map(l => l.id)).toEqual(['local-removal', 's1']);

    await runLayerProgramFlow({
      ...f.flowInput,
      paidPatchCache,
      spentPaidRemovals,
      existingProgram: first.program!,
      steerEpoch: 1,
      steerDirection: 'Preserve surrounding texture',
      regionalRepairInstruction: 'Preserve surrounding texture',
    });
    expect(f.dispatch).toHaveBeenCalledTimes(1);
  });
});
