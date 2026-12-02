import { expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner, runLayerProgramFlow } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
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

function fixture(angle: number, width = 151, height = 137, pattern: 'rail' | 'corner' | 'terminated' | 'flat' | 'shifted' = 'rail') {
  const truth: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const marked = { ...truth, data: truth.data.slice() };
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = (x + 0.5) * 151 / width - 75.5;
      const py = (y + 0.5) * 137 / height - 68.5;
      const u = px * Math.cos(angle) + py * Math.sin(angle);
      const phase = pattern === 'shifted' ? 1.5 * Math.max(0, Math.min(1, (u + 31) / 62)) : 0.013 * u;
      const v = py * Math.cos(angle) - px * Math.sin(angle) - phase;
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

it('fits a fractional transverse shift between clean flanks', () => {
  const { marked, truth, matte } = fixture(0, 151, 137, 'shifted');
  const crop = { ...marked, roi: matte.roi };
  const model = railExtrusion.fitRailExtrusion(crop, matte.alpha);
  expect(model).not.toBeNull();
  expect(Math.abs(model!.shift)).toBeGreaterThan(1);
  expect(Math.abs(model!.shift)).toBeLessThan(2);
  expect(truthError(railExtrusion.renderRailExtrusion(crop, matte.alpha, model!), truth, matte.alpha)).toBeLessThan(3);
});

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
  const native = fixture(0, 607, 549, pattern);
  expect(() => railExtrusion.fillNativeRailExtrusion(
    { ...native.marked, roi: native.matte.roi }, native.matte.alpha, native.matte.alpha, native.marked,
    { width: native.marked.width / marked.width, height: native.marked.height / marked.height },
  )).toThrow(expect.objectContaining({ sourceKind: 'fill:extrude-rail' }));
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

it('scores and caches the permitted rail matte while retaining the full witness exclusion', async () => {
  const { marked, matte, truth } = fixture(0);
  const limit = matte.alpha.map((_value, i) => i % marked.width < 90 ? 255 : 128);
  const allowed = matte.alpha.map((value, i) => Math.min(value, limit[i]!));
  const permit = allowed.map(value => value === 255 ? 255 : 0);
  const result = await runLayerCompetition({
    layer, intent: 'Remove the label.', baseRaster: marked, matte, runSource: localSource, proposals,
    sharePreviews: false, writeLimit: () => limit,
  });
  expect(result?.winner.proposal.sourceKind).toBe('fill:extrude-rail');
  expect(result?.winner.writeScope.matte.alpha).toEqual(allowed);
  expect(result?.winner.writeScope.limit).toBe(limit);
  expect(result!.winner.nativeReplay).toMatchObject({ kind: 'rail', excluded: matte.alpha });
  expect(result?.winner.alpha).toEqual(permit);
  expect(exteriorWrites(marked, result!.winner.raster, permit)).toBe(0);
  expect(truthError(result!.winner.raster, truth, permit)).toBeLessThan(4);
});

it.each([
  { angle: Math.PI / 2, width: 114, height: 103, nativeWidth: 457, nativeHeight: 411 },
  { angle: 0.13, width: 151, height: 137, nativeWidth: 607, nativeHeight: 549 },
])('keeps touching neighbours unchanged in preview, retained Keep and cold replay at angle $angle', async ({
  angle, width, height, nativeWidth, nativeHeight,
}) => {
  const working = fixture(angle, width, height);
  const native = fixture(angle, nativeWidth, nativeHeight);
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
  expect(result.execution.traces[0]?.fromCache).toBe(true);
  const saved = parseLayerProgram(JSON.parse(JSON.stringify(result.program)));
  expect(saved).toEqual(result.program);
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
  const cold = await executeLayerProgram({
    program: saved!, cache: createLayerRenderCache(), target: 'native-keep',
    workingSource: working.marked, nativeSource: native.marked, atlas,
    resolveMatte: adaptResolveMatteForRunner(), runSource: localSource,
    writePermissionMask: { alpha: nativeMasks.permission, size: native.marked },
  });
  expect(cold.traces[0]?.fromCache).toBe(false);
  expect(cold.traces[0]!.changedPixels).toBeGreaterThan(0);
  expect(exteriorWrites(native.marked, cold.raster, nativePermit)).toBe(0);
  expect(truthError(cold.raster, native.truth, nativePermit)).toBeLessThan(7);
});

it('samples fresh native flanks when Keep has texture that the preview grid lost', () => {
  const working = fixture(0);
  const native = fixture(0, 607, 549);
  const model = railExtrusion.fitRailExtrusion({ ...working.marked, roi: working.matte.roi }, working.matte.alpha);
  expect(model).not.toBeNull();
  for (let y = 0; y < native.marked.height; y++) {
    // A narrow highlight has enough samples at full size but is lost on the preview grid.
    const v = (y + 0.5) * working.marked.height / native.marked.height - 68.5;
    if (v < 9 || v > 10.3) continue;
    for (let x = 0; x < native.marked.width; x++) {
      const i = y * native.marked.width + x;
      for (let c = 0; c < 3; c++) {
        const j = i * 4 + c;
        native.truth.data[j] = native.truth.data[j]! + 35;
        if (!native.matte.alpha[i]) native.marked.data[j] = native.truth.data[j]!;
      }
    }
  }
  const x = (i: number) => (i + 0.5) * working.marked.width / native.marked.width - 0.5;
  const y = (i: number) => (i + 0.5) * working.marked.height / native.marked.height - 0.5;
  const crop = { ...native.marked, roi: native.matte.roi };
  const previewProfile = railExtrusion.renderRailExtrusion(crop, native.matte.alpha, model!, x, y);
  const kept = railExtrusion.replayRailExtrusion(crop, native.matte.alpha, native.matte.alpha, model!, x, y, true);
  expect(truthError(kept, native.truth, native.matte.alpha))
    .toBeLessThan(truthError(previewProfile, native.truth, native.matte.alpha));
  expect(exteriorWrites(native.marked, kept, native.matte.alpha)).toBe(0);
});

it('interpolates flank illumination in linear light and preserves source alpha', () => {
  const crop = { width: 3, height: 1, roi: { x: 0, y: 0, width: 3, height: 1 },
    data: Uint8Array.of(100, 100, 100, 255, 0, 0, 0, 255, 29, 44, 80, 71) };
  const alpha = Uint8Array.of(0, 255, 255);
  const dark = SRGB8_TO_LINEAR[100]!, light = SRGB8_TO_LINEAR[200]!;
  const output = railExtrusion.renderRailExtrusion(crop, alpha, {
    tx: 1, ty: 0, left: 0, right: 2, first: 0, last: 1, spacing: 1, shift: 0,
    leftProfile: new Float64Array(6).fill(dark), rightProfile: new Float64Array(6).fill(light),
  });
  const mid = encodeLinear((dark + light) / 2);
  expect(output.data).toEqual(Uint8Array.of(100, 100, 100, 255, mid, mid, mid, 255, 29, 44, 80, 71));
});

type JunctionPattern = 'tee' | 'elbow' | 'cross' | 'mismatched';

function junctionFixture(pattern: JunctionPattern, width = 97, height = 95, turned = false) {
  const raster = { width, height, data: new Uint8Array(width * height * 4) };
  const clean = { ...raster, data: raster.data.slice() };
  const alpha = new Uint8Array(width * height), protect = new Uint8Array(width * height);
  const permission = new Uint8Array(width * height).fill(255);
  for (let i = 0; i < alpha.length; i++) {
    const sx = (i % width + 0.5) * 97 / width - 48.5;
    const sy = (Math.floor(i / width) + 0.5) * 95 / height - 47.5;
    const u = turned ? -sy : sx, v = turned ? sx : sy;
    const main = Math.abs(v) < 3 && (pattern !== 'elbow' || u < 3);
    const stem = Math.abs(u) < (pattern === 'mismatched' ? 7 : 3) && (pattern === 'cross' || v >= -3);
    const tone = main ? 192 : stem ? 192 : 75;
    const masked = Math.abs(u) < 17 && Math.abs(v) < 15;
    const hardware = masked && u > 7 && u < 9 && v > 9 && v < 15;
    const pixels = hardware ? [228, 34, 66, 255] : [tone, tone - 2, tone - 4, 255];
    clean.data.set(pixels, 4 * i);
    raster.data.set(masked ? [228, 34, 66, 255] : pixels, 4 * i);
    alpha[i] = masked ? 255 : 0;
    protect[i] = hardware ? 255 : 0;
    if (u < -13 && v < -9) permission[i] = 128;
  }
  const roi = { x: 0, y: 0, width, height };
  const matte = { roi, alpha, band: computeRing(alpha, width, height, 4), reliable: true } as const;
  return { raster, clean, matte, protect, permission };
}

it.each([
  { pattern: 'tee', turned: false },
  { pattern: 'tee', turned: true },
  { pattern: 'elbow', turned: false },
] as const)('reconstructs a $pattern junction (turned=$turned) in preview, retained and cold native Keep', async ({ pattern, turned }) => {
  const work = junctionFixture(pattern, 97, 95, turned);
  const native = junctionFixture(pattern, 391, 383, turned);
  const baseline = await runLayerCompetition({
    layer, intent: 'Remove the label.', baseRaster: work.raster, matte: work.matte, runSource: localSource,
    proposals, sharePreviews: false, writeLimit: () => work.permission,
  });
  expect(baseline?.winner.nativeReplay).toMatchObject({ kind: 'rail', extrusion: { junction: { kind: pattern } } });
  const atlas: PartAtlas = {
    workingSize: work.raster, nativeSize: native.raster,
    getMask(ref, grid, roi) {
      if (!('part' in ref)) return null;
      const { matte, protect, raster } = grid === 'working' ? work : native;
      const mask = ref.part === 'label' ? matte.alpha : ref.part === 'handle' ? protect : null;
      return mask && roi
        ? Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
          mask[(roi.y + Math.floor(i / roi.width)) * raster.width + roi.x + i % roi.width]!)
        : mask;
    },
    isReliable: () => true, listParts: () => ['label', 'handle'], listPicks: () => [],
  };
  const program: LayerProgram = {
    programId: 'junction', sourceSha256: 'a'.repeat(64), steerEpoch: 0, queries: [],
    pre: [{ ...layer, source: { fill: 'extrude-rail' }, protect: { part: 'handle' } }],
    post: [], reframe: null, attempts: [], intent: [],
  };
  const replay = (target: 'preview' | 'native-keep') => executeLayerProgram({
    program: parseLayerProgram(JSON.parse(JSON.stringify(program)))!, target, cache: createLayerRenderCache(),
    workingSource: work.raster, nativeSource: native.raster, atlas, resolveMatte: adaptResolveMatteForRunner(),
    runSource: localSource, writePermissionMask: { alpha: native.permission, size: native.raster },
  });
  const preview = await replay('preview');
  expect(preview.traces[0]?.changedPixels).toBeGreaterThan(0);
  const steps = buildLayerProgramOperationRaster(preview).programSteps!;
  const cold = await replay('native-keep');
  expect(cold.traces[0]?.fromCache).toBe(false);
  expect(cold.traces[0]?.changedPixels).toBeGreaterThan(0);
  const kept = renderLayerProgramPublication(native.raster, steps, native.permission).after;
  for (const [input, after, limit] of [
    [work, preview.raster, work.permission], [native, kept, native.permission], [native, cold.raster, native.permission],
  ] as const) {
    const permit = input.matte.alpha.map((a, i) => input.protect[i] || limit[i] !== 255 ? 0 : a);
    expect(exteriorWrites(input.raster, after, permit)).toBe(0);
    expect(truthError(after, input.clean, permit)).toBeLessThan(truthError(input.raster, input.clean, permit) * 0.6);
  }
});

it('requires a unique orthogonal termination and rejects a different-colour rim and a crossing', () => {
  const cases = [
    junctionFixture('tee'), junctionFixture('cross'), junctionFixture('mismatched'),
  ];
  const rim = cases[2]!;
  for (let i = 0; i < rim.matte.alpha.length; i++) {
    if (rim.matte.alpha[i] || Math.floor(i / rim.raster.width) < 62 || Math.abs(i % rim.raster.width - 48) >= 7) continue;
    rim.raster.data.set([35, 64, 190, 255], i * 4);
  }
  const evidence = vi.fn();
  const models = cases.map(({ raster, matte }) =>
    railExtrusion.fitRailExtrusion({ ...raster, roi: matte.roi }, matte.alpha, true, undefined, evidence));
  const triggered = models.filter(model => model?.junction).length;
  const adversarialRejected = models.slice(1).filter(model => !model?.junction).length;
  console.log('fitOrderedRails', { reached: evidence.mock.calls.length, triggered, adversarialRejected });
  expect(evidence).toHaveBeenCalledTimes(cases.length);
  expect(triggered).toBe(1);
  expect(adversarialRejected).toBe(2);
});

it('accepts quiet non-directional sensor variation on a closed arm', () => {
  const { raster, matte } = junctionFixture('tee');
  for (let y = 22; y < 32; y++) {
    for (let x = 24; x < 73; x++) {
      const offset = (y * raster.width + x) * 4;
      const variation = (x * x + 3 * y * x + 7 * y * y) % 7 - 3;
      for (let c = 0; c < 3; c++) raster.data[offset + c] = raster.data[offset + c]! + variation;
    }
  }
  const fit = railExtrusion.fitRailExtrusion({ ...raster, roi: matte.roi }, matte.alpha);
  expect(fit?.junction?.kind).toBe('tee');
});
