import { expect, it, vi } from 'vitest';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import * as railExtrusion from './railExtrusion';
import type { LayerProgram, PartAtlas, Raster, ResolvedMatte, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { proposeLayerCandidates, runLayerCompetition } from './compete';
import { runSource } from './runSource';
import { SourceUnavailableError } from './types';

const layer = {
  id: 'label', kind: 'patch', where: { part: 'label' },
  source: { op: 'remove-mark', params: {} }, detail: 'none',
} as const;
const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: false });

function fixture(angle: number, width = 151, height = 137, pattern: 'rail' | 'corner' | 'terminated' | 'flat' = 'rail') {
  const truth: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const marked = { ...truth, data: truth.data.slice() };
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = (x + 0.5) * 151 / width - 75.5;
      const py = (y + 0.5) * 137 / height - 68.5;
      const u = px * Math.cos(angle) + py * Math.sin(angle);
      const v = py * Math.cos(angle) - px * Math.sin(angle) - 0.013 * u;
      const section = 104 + 106 * Math.exp(-((v + 5) ** 2) / 6)
        - 66 * Math.exp(-((v - 1) ** 2) / 8) + 45 * Math.exp(-((v - 8) ** 2) / 5);
      const hasRail = pattern !== 'flat' && (pattern !== 'terminated' || u < 4);
      const tone = Math.round((hasRail ? section : 104) + (pattern === 'corner' && u > 37 ? 24 : 0));
      const i = y * width + x;
      const target = Math.abs(u) < 31 && Math.abs(v) < 16;
      truth.data.set([tone + 5, tone, tone - 7, 255], i * 4);
      marked.data.set(target ? [219, 30, 80, 255] : truth.data.subarray(i * 4, i * 4 + 4), i * 4);
      if (target) alpha[i] = 255;
    }
  }
  const matte: ResolvedMatte = {
    roi: { x: 0, y: 0, width, height }, alpha, band: computeRing(alpha, width, height, 6), reliable: true, edge: 'bounded',
  };
  return { marked, truth, matte };
}

function truthError(actual: Raster, truth: Raster, alpha: Uint8Array) {
  let error = 0, count = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] !== 255) continue;
    for (let c = 0; c < 3; c++) error += Math.abs(actual.data[i * 4 + c]! - truth.data[i * 4 + c]!);
    count += 3;
  }
  return error / count;
}

const localSource: RunSourceFn = (source, ...args) => {
  if ('op' in source) throw new SourceUnavailableError('op:remove-mark', 'Opaque label refused by the measured source.');
  return runSource(source, ...args);
};

it.each([0, 0.41, Math.PI / 2])('continues a multi-band moulding at angle %s in removal competition', async angle => {
  const { marked, matte, truth } = fixture(angle);
  const result = await runLayerCompetition({
    layer, intent: 'Remove the label.', baseRaster: marked, matte, runSource: localSource, proposals, sharePreviews: false,
  });
  expect(result?.winner.proposal.sourceKind).toBe('fill:extrude-rail');
  expect(result?.winner.nativeReplay?.kind).toBe('rail');
  expect(truthError(result!.winner.raster, truth, matte.alpha)).toBeLessThan(4);
  expect(exteriorWrites(marked, result!.winner.raster, matte.alpha)).toBe(0);
});

function exteriorWrites(before: Raster, after: Raster, permit: Uint8Array) {
  return after.data.reduce((count, byte, index) =>
    count + Number((permit[index >> 2] !== 255 || index % 4 === 3) && byte !== before.data[index]), 0);
}

it('rejects a perpendicular corner with a bilateral profile that would otherwise qualify', async () => {
  const { marked, matte } = fixture(0, 151, 137, 'corner');
  const crop = { ...marked, roi: matte.roi };
  expect(railExtrusion.fitRailExtrusion(crop, matte.alpha, false)).not.toBeNull();
  expect(railExtrusion.fitRailExtrusion(crop, matte.alpha)).toBeNull();
  const result = await runLayerCompetition({
    layer, intent: 'Remove the label.', baseRaster: marked, matte, runSource: localSource, proposals, sharePreviews: false,
  });
  expect(result?.winner.proposal.sourceKind).toBe('fill:match-ring');
});

it.each(['terminated', 'flat'] as const)('declines a %s profile', pattern => {
  const { marked, matte } = fixture(0, 151, 137, pattern);
  expect(railExtrusion.fitRailExtrusion({ ...marked, roi: matte.roi }, matte.alpha)).toBeNull();
});

it('preserves a passing draft that already continues the moulding', async () => {
  const { marked, truth, matte } = fixture(0);
  const fit = vi.spyOn(railExtrusion, 'fitRailExtrusion');
  try {
    const result = await runLayerCompetition({
      layer, intent: 'Remove the label.', baseRaster: marked, matte, proposals, sharePreviews: false,
      runSource: (source, ...args) => 'op' in source ? { ...truth, roi: matte.roi } : localSource(source, ...args),
    });
    expect(fit).toHaveReturnedWith(expect.objectContaining({ shift: expect.any(Number) }));
    expect(result?.winner.proposal.sourceKind).toBe('op:remove-mark');
    expect(result?.winner.raster.data).toEqual(truth.data);
  } finally {
    fit.mockRestore();
  }
});

it('keeps protected and partially permitted neighbours unchanged through Ask and native publication', async () => {
  const working = fixture(0.13);
  const native = fixture(0.13, 457, 411);
  const masks = ({ marked, truth, matte }: ReturnType<typeof fixture>) => {
    const protect = new Uint8Array(matte.alpha.length);
    const permission = new Uint8Array(matte.alpha.length);
    for (let i = 0; i < protect.length; i++) {
      const x = (i % marked.width + 0.5) * 151 / marked.width;
      const y = (Math.floor(i / marked.width) + 0.5) * 137 / marked.height;
      const hardware = x > 72 && x < 76 && y > 78 && y < 89;
      if (hardware) {
        protect[i] = 255;
        marked.data.set([219, 30, 80, 255], i * 4);
        truth.data.set([219, 30, 80, 255], i * 4);
      }
      permission[i] = x < 103 ? 255 : x < 104 ? 128 : 0;
    }
    return { protect, permission };
  };
  const workMasks = masks(working), nativeMasks = masks(native);
  const atlas: PartAtlas = {
    workingSize: working.marked, nativeSize: native.marked,
    getMask(ref, grid, roi) {
      if (!('part' in ref)) return null;
      const { marked, matte } = grid === 'working' ? working : native;
      const { protect } = grid === 'working' ? workMasks : nativeMasks;
      const data = ref.part === 'label' ? matte.alpha : ref.part === 'handle' ? protect : null;
      if (!data || !roi) return data;
      const result = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const start = (roi.y + y) * marked.width + roi.x;
        result.set(data.subarray(start, start + roi.width), y * roi.width);
      }
      return result;
    },
    isReliable: () => true, listParts: () => ['label', 'handle'], listPicks: () => [],
  };
  const program: LayerProgram = {
    programId: 'rail', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [],
    pre: [{ ...layer, protect: { part: 'handle' } }], post: [], reframe: null, attempts: [],
    intent: [{ id: 'remove-label', layerId: layer.id, say: 'Remove the label.' }],
  };
  const draft = vi.fn();
  const result = await runLayerProgramFlow({
    programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
    workingSource: working.marked, nativeSource: native.marked, atlas,
    scene: { native: native.marked, working: working.marked, backdrop: 'uncertain', subject: null, tilt: null,
      corners: [], logoReference: false, upscale: false, parts: [], markRemoval: true },
    pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
    isSteerEpochCurrent: () => true, signal: new AbortController().signal,
    groundQuery: () => { throw new Error('The mask is already grounded.'); },
    runSource: localSource,
    propose: () => { throw new Error('The fill must not need a model turn.'); },
    review: () => { throw new Error('Preview sharing is off.'); },
    onDraftArrived: draft,
    userPermissionMask: { alpha: workMasks.permission, size: working.marked },
    writePermissionMask: { alpha: nativeMasks.permission, size: native.marked },
  });
  expect(draft).toHaveBeenCalledOnce();
  if (result.status !== 'completed') throw new Error(`Draft did not complete: ${result.status}`);
  expect(result.program.pre[0]).toMatchObject({ source: { fill: 'extrude-rail' } });
  expect(parseLayerProgram(result.program)).toEqual(result.program);
  const permit = (grid: ReturnType<typeof fixture>, scope: ReturnType<typeof masks>) =>
    grid.matte.alpha.map((value, index) => scope.permission[index] === 255 && !scope.protect[index] ? value : 0);
  const workingPermit = permit(working, workMasks);
  expect(exteriorWrites(working.marked, result.execution.raster, workingPermit)).toBe(0);
  expect(truthError(result.execution.raster, working.truth, workingPermit)).toBeLessThan(6);
  const steps = buildLayerProgramOperationRaster(result.execution).programSteps!;
  expect(steps[0]).toMatchObject({ kind: 'masked-patch', patch: { nativeReplay: { kind: 'rail' } } });
  const nativePermit = permit(native, nativeMasks);
  const kept = renderLayerProgramPublication(native.marked, steps, nativeMasks.permission).after;
  expect(exteriorWrites(native.marked, kept, nativePermit)).toBe(0);
  expect(truthError(kept, native.truth, nativePermit)).toBeLessThan(7);
});
