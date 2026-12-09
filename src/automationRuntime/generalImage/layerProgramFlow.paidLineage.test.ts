import { afterEach, expect, it, vi } from 'vitest';
import type { LayerProgram, PartAtlas, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { spliceLayerProgramRepair } from '@/lib/automation/generalImage/layerProgramRepair';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';
import * as surgeryModule from '@/lib/automation/generalImage/surgicalRepair';
import { runLayerProgramFlow } from './layerProgramFlow';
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
