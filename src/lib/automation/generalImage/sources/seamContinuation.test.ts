import { describe, expect, it, vi } from 'vitest';
import type { LayerProgram, PartAtlas, Raster, ResolvedMatte, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { computeRing, projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { proposeLayerCandidates, runLayerCompetition } from './compete';
import { SourceUnavailableError } from './types';
import { fitSeamContinuation } from './seamContinuation';
import { layerSourceVerificationMatte, renderLayerSource } from './layerSourceComposite';
import { runSource } from './runSource';

const layer = {
  id: 'label', kind: 'patch', where: { part: 'label' },
  source: { op: 'remove-mark', params: {} }, detail: 'none',
} as const;
const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: false });

type Pattern = 'straight' | 'vertical' | 'angled' | 'mismatched' | 'highlight' | 'flat' | 'long';

function fixture(pattern: Pattern, width = 79, height = 61, handle = false) {
  const truth = { width, height, data: new Uint8Array(width * height * 4) };
  const marked = { ...truth, data: truth.data.slice() };
  const alpha = new Uint8Array(width * height);
  const protectedPixels = new Uint8Array(alpha.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const transpose = pattern === 'vertical';
      const u = transpose ? (y + 0.5) * 79 / height - 0.5 : (x + 0.5) * 79 / width - 0.5;
      const v = transpose ? (x + 0.5) * 61 / width - 0.5 : (y + 0.5) * 61 / height - 0.5;
      const start = pattern === 'long' ? 9 : 29, end = pattern === 'long' ? 69 : 49;
      const position = 30.5 + (pattern === 'angled' ? 0.35 * (u - 39) : pattern === 'mismatched' && u >= end ? 6 : 0);
      const f = Math.max(0, Math.min(1, (v - position) * (transpose ? width : height) / 61 + 0.5));
      const low = [72, 85, 97], high = [137, 150, 162], label = [209, 44, 100, 255];
      const i = y * width + x;
      const hardware = handle && u >= 29 && u < 33 && v >= 33 && v < 37;
      const beside = handle && u >= 27 && u < 29 && v >= 33 && v < 37;
      const target = u >= start && u < end && v >= 20 && v < 41;
      const amount = pattern === 'flat' ? 0 : pattern === 'highlight' ? Number(Math.abs(v - position) < 3) : f;
      truth.data.set(hardware || beside ? label : [...low.map((a, c) => Math.round(a + amount * (high[c]! - a))), 255], i * 4);
      marked.data.set(target ? label : truth.data.subarray(i * 4, i * 4 + 4), i * 4);
      if (hardware || beside) protectedPixels[i] = 255;
      if (target && !hardware) alpha[i] = 255;
    }
  }
  const matte: ResolvedMatte = {
    roi: { x: 0, y: 0, width, height }, alpha, band: computeRing(alpha, width, height, 4), reliable: true, edge: 'bounded',
  };
  return { truth, marked, matte, protectedPixels };
}

function error(actual: Raster, expected: Raster, alpha: Uint8Array, across?: 'x' | 'y') {
  let sum = 0, count = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    for (let c = 0; c < 3; c++) {
      const d = actual.data[i * 4 + c]! - expected.data[i * 4 + c]!;
      const neighbour = across === 'x'
        ? (i % actual.width === actual.width - 1 ? alpha.length : i + 1)
        : i + actual.width;
      const reference = !across || neighbour >= alpha.length ? 0
        : actual.data[neighbour * 4 + c]! - expected.data[neighbour * 4 + c]!;
      sum += Math.abs(d - reference);
      count++;
    }
  }
  return sum / count;
}

function exteriorWrites(before: Raster, after: Raster, permit: Uint8Array) {
  return after.data.reduce((count, byte, i) => count + Number((!permit[i >> 2] || i % 4 === 3) && byte !== before.data[i]), 0);
}

const localSource: RunSourceFn = (source, crop, alpha, band) => {
  if ('op' in source) throw new SourceUnavailableError('op:remove-mark', 'Opaque label refused by the measured source.');
  return runSource(source, crop, alpha, band);
};

describe('single witnessed seam continuation', () => {
  it.each(['straight', 'vertical', 'angled'] as const)('restores the %s edge across an opaque label at preview and native Keep', async (pattern) => {
    const vertical = pattern === 'vertical';
    const { marked, truth, matte } = vertical ? fixture(pattern, 61, 79) : fixture(pattern);
    const native = vertical ? fixture(pattern, 183, 239) : fixture(pattern, 239, 183);
    const across = vertical ? 'x' : 'y';
    expect(fitSeamContinuation({ ...marked, roi: matte.roi }, matte.alpha)?.transposed).toBe(vertical);
    const input = { layer, intent: 'Remove the label.', baseRaster: marked, matte, runSource: localSource, proposals, sharePreviews: false };
    const result = await runLayerCompetition(input);
    const winner = result!.winner;
    expect(winner.proposal.sourceKind).toBe('fill:continue-seam');
    expect(winner.score.passedHardChecks).toBe(true);
    expect(winner.nativeReplay?.kind).toBe('seam');
    expect(exteriorWrites(marked, winner.raster, matte.alpha)).toBe(0);
    expect(error(winner.raster, truth, matte.alpha)).toBeLessThan(2);
    expect(error(winner.raster, truth, matte.alpha, across)).toBeLessThan(2);

    const kept = applyRetainedMaskedPatch(native.marked, {
      sourceSize: marked, roi: matte.roi, patch: winner.crop, mask: winner.alpha,
      band: matte.band, detail: winner.proposal.detail, featherPx: 0, preserveCoverage: true, nativeReplay: winner.nativeReplay,
    }, native.matte.alpha);
    expect(exteriorWrites(native.marked, kept, native.matte.alpha)).toBe(0);
    expect(error(kept, native.truth, native.matte.alpha)).toBeLessThan(4);
    expect(error(kept, native.truth, native.matte.alpha, across)).toBeLessThan(3);
  });

  it('does not admit any extra band coverage for a witnessed seam', () => {
    const { matte } = fixture('straight');
    const open = { ...matte, edge: 'open' } as const;
    expect(layerSourceVerificationMatte({ fill: 'continue-seam' }, open)).toBe(open);
  });

  it('never publishes through fractional coverage next to a qualified seam', async () => {
    const { marked, matte } = fixture('straight');
    const uncertain = 36 * marked.width + 40;
    matte.alpha[uncertain] = 128;
    const result = await runLayerCompetition({
      layer, intent: 'Remove the label.', baseRaster: marked, matte, runSource: localSource, proposals, sharePreviews: false,
    });
    expect(result?.winner.proposal.sourceKind).toBe('fill:continue-seam');
    expect(result?.winner.alpha[uncertain]).toBe(0);
    expect(result?.winner.raster.data.subarray(uncertain * 4, uncertain * 4 + 4))
      .toEqual(marked.data.subarray(uncertain * 4, uncertain * 4 + 4));
  });

  it.each(['mismatched', 'highlight', 'flat', 'long'] as const)('keeps the existing route for a %s control', async pattern => {
    const { marked, matte } = fixture(pattern);
    const crop = { ...marked, roi: matte.roi };
    expect(fitSeamContinuation(crop, matte.alpha)).toBeNull();
    const ring = await renderLayerSource({ fill: 'match-ring' }, crop, matte, undefined, runSource, marked, 'none');
    const result = await runLayerCompetition({
      layer, intent: 'Remove the label.', baseRaster: marked, matte, runSource: localSource, proposals, sharePreviews: false,
    });
    expect(result?.winner.proposal.sourceKind).toBe('fill:match-ring');
    expect(result?.winner.raster.data).toEqual(ring.raster.data);
  });

  it('keeps a contender that already reconstructs the edge, even when a seam qualifies', async () => {
    const { marked, truth, matte } = fixture('straight');
    expect(fitSeamContinuation({ ...marked, roi: matte.roi }, matte.alpha)).not.toBeNull();
    const result = await runLayerCompetition({
      layer, intent: 'Remove the label.', baseRaster: marked, matte, proposals: proposals.slice(0, 1), sharePreviews: false,
      runSource: async cropSource => {
        expect(cropSource).toBe(layer.source);
        return { ...truth, roi: matte.roi };
      },
    });
    expect(result?.winner.proposal.sourceKind).toBe('op:remove-mark');
    expect(result?.winner.raster.data).toEqual(truth.data);
    expect(result?.candidates).toHaveLength(1);
  });

  it('keeps same-colour adjoining hardware, a protected handle, and the edge of the selection byte-exact', async () => {
    const working = fixture('straight', 79, 61, true);
    const native = fixture('straight', 239, 183, true);
    const restrict = ({ marked, matte }: ReturnType<typeof fixture>) => matte.alpha.map((a, i) => {
      const x = i % marked.width;
      return x + 0.5 >= 47.5 * marked.width / 79 ? 0 : a;
    });
    const allowed = restrict(working), nativeAllowed = restrict(native);
    const workingSource = working.marked;
    const interior = projectWriteScope(nativeAllowed, native.marked, workingSource, working.matte.roi)
      .map((value, i) => Math.min(value, allowed[i]!));
    const nativeInterior = projectWriteScope(interior, workingSource, native.marked, native.matte.roi)
      .map((value, i) => Math.min(value, nativeAllowed[i]!));
    const atlas: PartAtlas = {
      workingSize: workingSource, nativeSize: native.marked,
      getMask(ref, grid, roi) {
        if (!('part' in ref)) return null;
        const gridFixture = grid === 'working' ? working : native;
        const data = ref.part === 'label' ? gridFixture.matte.alpha
          : ref.part === 'handle' ? gridFixture.protectedPixels : null;
        if (!data || !roi) return data;
        const crop = new Uint8Array(roi.width * roi.height);
        for (let y = 0; y < roi.height; y++) {
          const start = (roi.y + y) * gridFixture.marked.width + roi.x;
          crop.set(data.subarray(start, start + roi.width), y * roi.width);
        }
        return crop;
      },
      isReliable: () => true,
      listPicks: () => [],
      listParts: () => ['label', 'handle'],
    };
    const program: LayerProgram = {
      programId: 'seam', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      queries: [], pre: [{ ...layer, protect: { part: 'handle' }, source: { inpaint: 'donor' } }],
      post: [], reframe: null, attempts: [], intent: [{ id: 'label-intent', layerId: layer.id, say: 'Remove the label.' }],
    };
    const draft = vi.fn();
    const result = await runLayerProgramFlow({
      programId: program.programId, sourceSha256: program.sourceSha256, existingProgram: program,
      workingSource, nativeSource: native.marked, atlas, scene: {
        native: native.marked, working: workingSource, backdrop: 'uncertain', subject: null, tilt: null, corners: [],
        logoReference: false, upscale: false, parts: [], markRemoval: true,
      },
      pace: 'until-accepted', sharePreviews: false, imageServicesAllowed: false, steerEpoch: 0,
      isSteerEpochCurrent: () => true, signal: new AbortController().signal,
      groundQuery: () => { throw new Error('All masks are already grounded.'); },
      runSource: (source, ...args) => {
        if ('inpaint' in source) throw new SourceUnavailableError('inpaint:donor', 'No repeating donor.');
        return localSource(source, ...args);
      },
      propose: () => { throw new Error('The structural fix must not need a model turn.'); },
      review: () => { throw new Error('Preview sharing is off.'); },
      onDraftArrived: draft,
      userPermissionMask: { alpha: allowed, size: workingSource },
      writePermissionMask: { alpha: nativeAllowed, size: native.marked },
    });
    expect(draft).toHaveBeenCalledOnce();
    if (result.status !== 'completed') throw new Error(`The draft did not complete: ${result.status}`);
    expect(result.program.pre[0]).toMatchObject({ source: { fill: 'continue-seam' } });
    expect(parseLayerProgram(result.program)).toEqual(result.program);
    expect(exteriorWrites(workingSource, result.execution.raster, allowed)).toBe(0);
    expect(exteriorWrites(workingSource, result.execution.raster, interior)).toBe(0);
    expect(error(result.execution.raster, working.truth, interior)).toBeLessThan(2);
    const steps = buildLayerProgramOperationRaster(result.execution).programSteps!;
    expect(steps[0]).toMatchObject({ kind: 'masked-patch', patch: { nativeReplay: { kind: 'seam' } } });
    const kept = renderLayerProgramPublication(native.marked, steps, nativeAllowed).after;
    expect(exteriorWrites(native.marked, kept, nativeAllowed)).toBe(0);
    expect(error(kept, native.truth, nativeInterior)).toBeLessThan(4);

    for (const [photo, permission] of [[workingSource, allowed], [native.marked, nativeAllowed]] as const) {
      const partial = permission.map((value, i) => value && i % 3 === 0 ? 128 : value);
      const fullyAdmitted = partial.map(value => value === 255 ? 255 : 0);
      const after = renderLayerProgramPublication(photo, steps, partial).after;
      expect(exteriorWrites(photo, after, fullyAdmitted)).toBe(0);
    }
  });

});
