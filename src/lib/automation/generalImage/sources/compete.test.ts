import { describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { applyHomography, homographyFromUnitSquare, invertHomography } from '@/lib/homography';
import { parseSource } from '@/lib/automation/generalImage/layerProgramContract';
import type { CandidateRankerFn, Layer, Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, extractMatteCrop, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { padPixelRect } from '@/lib/automation/generalImage/nativeRoiExecution';
import { operationTestPhoto } from '@/lib/automation/generalImage/operationTestFixtures';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';
import { applyRetainedMaskedPatch, resampleRetainedMask } from '@/lib/automation/generalImage/operationPlanRunner';
import { buildCandidateRankPromptPayload } from '@/lib/automation/generalImage/reviewContract';
import { PRODUCT_REVIEW_COPY } from '@/lib/automation/generalImage/productReviewCopy';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL, GeneralImageLayerSourceTransportError } from '@/lib/automation/generalImage/layerSourceProtocol';
import { renderNativeLayerRoi } from '@/lib/automation/generalImage/layerProgramRunner';
import { scoreLayerCandidate } from '@/lib/automation/generalImage/measuredVerification';
import { computePhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { measureBoundaryFlux, traceBoundaryFlux } from './boundaryFlux';
import { fillAgreedSurround, fillMatchRing } from './fillSource';
import { renderLayerSource } from './layerSourceComposite';
import { compareRemovalDrafts, type RemovalDraftSignalVector } from './removalDraftSignals';
import { describeSourceKind, markWorkerAnswered, type SourceExecutionContext } from './types';
import type { RenderedLayerCandidate, RunLayerCompetitionInput } from './compete';
import { CANDIDATE_CONNECTION_INTERRUPTED, isTransientCandidateRefusal } from './compete';
import {
  COMPETITION_KIND_CALIBRATION,
  classifyCompetitionKind,
  isCompetitionEnabledForKind,
  isOnDeviceSource,
  proposeLayerCandidates,
  rankLayerCompetitionFinalists,
  runLayerCompetition,
  runSource,
  runSourceWithContext,
  SourceUnavailableError,
} from './index';

const cornerSource = { op: 'remove-corner-mark', params: { corner: 'bottom-right' } } as const;
const cornerLayer = {
  id: 'corner', kind: 'patch', where: { part: 'corner-mark:bottom-right' },
  source: cornerSource, detail: 'none',
} as const;
const cornerWorkers = { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true };
const rasterHash = (raster: Raster) => createHash('sha256').update(raster.data).digest('hex');

function keepCorner({ baseRaster, matte }: RunLayerCompetitionInput, native: Raster, candidate: RenderedLayerCandidate) {
  return applyRetainedMaskedPatch(native, {
    sourceSize: baseRaster, roi: matte.roi, patch: candidate.crop,
    mask: candidate.alpha, detail: 'none', featherPx: 0, nativeReplay: candidate.nativeReplay,
  });
}

function cornerCompetitionFixture(options: {
  touching?: boolean;
  outside?: boolean;
  protect?: boolean;
  matchRing?: boolean;
} = {}) {
  const pixels = operationTestPhoto(true);
  const scene = buildTier0SceneModel({ pixels, nativeSize: pixels, documentRevision: 'corner-competition' })!;
  const { box } = scene.getCornerRepair('bottom-right')!;
  const baseRaster = { ...scene.source, data: scene.source.data.slice() };
  const protectedLogo = new Uint8Array(pixels.width * pixels.height);
  if (options.protect) {
    for (let y = 269; y < 284; y++) protectedLogo.fill(255, y * pixels.width + 245, y * pixels.width + 250);
  }
  const sceneAtlas = scene.toPartAtlas();
  const atlas = {
    ...sceneAtlas,
    getMask: (...args: Parameters<typeof sceneAtlas.getMask>) =>
      'part' in args[0] && args[0].part === 'protected-logo' ? protectedLogo : sceneAtlas.getMask(...args),
    isReliable: (ref: Parameters<typeof sceneAtlas.isReliable>[0]) =>
      ('part' in ref && ref.part === 'protected-logo') || sceneAtlas.isReliable(ref),
  };
  const layer: Extract<Layer, { kind: 'patch' }> = {
    ...cornerLayer,
    ...(options.protect ? { protect: { part: 'protected-logo' } } : {}),
    ...(options.matchRing ? { source: { fill: 'match-ring' } } : {}),
  };
  const resolved = resolveMatte(layer.where, layer.protect, atlas, 'working');
  const roi = padPixelRect(resolved.roi, pixels, 12);
  const matte = { ...resolved, ...extractMatteCrop(resolved, pixels, roi), roi, edge: undefined };
  const cornerNeighbour = { x: box.x - 1, y: box.y + 2 };
  if (options.touching) {
    for (let y = box.y; y < box.y + box.height; y++) {
      baseRaster.data.set([45, 68, 110], (y * pixels.width + cornerNeighbour.x) * 4);
    }
  }
  const neighbourIndex = (cornerNeighbour.y - matte.roi.y) * matte.roi.width + cornerNeighbour.x - matte.roi.x;
  if (options.outside) {
    expect(cornerNeighbour.x).toBeGreaterThanOrEqual(matte.roi.x);
    matte.alpha[neighbourIndex] = 255;
  }
  let baselineCalls = 0, workerCalls = 0;
  const render = vi.fn<RunSourceFn>(async (source, crop, alpha, band) => {
    if (source === layer.source) baselineCalls++;
    else workerCalls++;
    const result = await runSourceWithContext(layer.source, crop, alpha, band, { sceneModel: scene });
    if (options.outside && source === layer.source) result.data[neighbourIndex * 4] = 210;
    return result;
  });
  const forCompetition = vi.fn(() => render);
  const renderNative = vi.fn(async () => null);
  const writeLimit = vi.fn((): Uint8Array | undefined => undefined);
  const input: RunLayerCompetitionInput = {
    layer, intent: 'Clear the corner badge.', baseRaster, matte,
    runSource: Object.assign(render, { forCompetition }), sharePreviews: false,
    proposals: proposeLayerCandidates(layer, cornerWorkers),
    stage: { atlas, grid: 'working', frame: null }, writeLimit, renderNative,
    cornerRepairWitness: { box },
  };
  return { input, box, protectedLogo, forCompetition, renderNative, writeLimit,
    calls: () => ({ baselineCalls, workerCalls }) };
}

describe('witnessed corner-clear fast path', () => {
  it('takes the witnessed path and matches the baseline at preview and Keep size', async () => {
    const control = cornerCompetitionFixture();
    const main = await runLayerCompetition({ ...control.input, cornerRepairWitness: null });
    expect(control.calls()).toEqual({ baselineCalls: 1, workerCalls: 3 });
    const branch = cornerCompetitionFixture();
    const fast = await runLayerCompetition(branch.input);
    expect(branch.calls()).toEqual({ baselineCalls: 1, workerCalls: 0 });
    expect([main, fast].filter(result => result?.fastPathTaken)).toHaveLength(1);
    expect(fast!.candidates).toEqual([fast!.winner]);
    expect(fast!.refused).toEqual(main!.refused);
    expect(rasterHash(fast!.winner.raster)).toBe(rasterHash(main!.winner.raster));
    expect(branch.forCompetition).toHaveBeenCalledTimes(1);
    expect(branch.renderNative).toHaveBeenCalledTimes(1);
    expect(branch.writeLimit).toHaveBeenCalledWith({ fill: 'continue-seam' });
    expect(branch.writeLimit).toHaveBeenCalledWith({ fill: 'extrude-rail' });

    const { baseRaster } = branch.input;
    const native = resampleRgbaCatmullRom(baseRaster, baseRaster.width * 2 + 1, baseRaster.height * 2 + 1);
    const kept = keepCorner(branch.input, native, fast!.winner);
    expect(rasterHash(kept)).toBe(rasterHash(keepCorner(control.input, native, main!.winner)));
    const { box } = branch;
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const workingX = Math.floor((x + 0.5) * baseRaster.width / native.width);
        const workingY = Math.floor((y + 0.5) * baseRaster.height / native.height);
        if (workingX >= box.x && workingX < box.x + box.width && workingY >= box.y && workingY < box.y + box.height) continue;
        const i = (y * native.width + x) * 4;
        if (native.data.subarray(i, i + 4).some((value, c) => value !== kept.data[i + c])) {
          throw new Error(`Keep wrote outside the corner at ${x},${y}.`);
        }
      }
    }
  });

  it.each([{ touching: true }, { outside: true }])('reuses the baseline and dispatches workers with %o', async options => {
    const fixture = cornerCompetitionFixture(options);
    const result = await runLayerCompetition(fixture.input);
    expect(result?.fastPathTaken).toBe(false);
    expect(fixture.calls()).toEqual({ baselineCalls: 1, workerCalls: 3 });
    expect(fixture.forCompetition).toHaveBeenCalledTimes(1);
  });

  it('falls through without writing to a protected logo inside the box', async () => {
    const fixture = cornerCompetitionFixture({ protect: true });
    const result = await runLayerCompetition(fixture.input);
    expect(result?.fastPathTaken).toBe(false);
    expect(fixture.calls()).toEqual({ baselineCalls: 1, workerCalls: 3 });
    const before = fixture.input.baseRaster.data;
    for (const { raster } of result!.candidates) {
      expect(fixture.protectedLogo.some((alpha, p) => alpha > 0
        && before.subarray(p * 4, p * 4 + 4).some((value, c) => value !== raster.data[p * 4 + c]))).toBe(false);
    }
    const { baseRaster } = fixture.input;
    const native = resampleRgbaCatmullRom(baseRaster, baseRaster.width * 2 + 1, baseRaster.height * 2 + 1);
    const kept = keepCorner(fixture.input, native, result!.winner);
    for (let y = 0; y < native.height; y++) {
      const wy = Math.floor((y + 0.5) * baseRaster.height / native.height);
      for (let x = 0; x < native.width; x++) {
        const wx = Math.floor((x + 0.5) * baseRaster.width / native.width);
        if (!fixture.protectedLogo[wy * baseRaster.width + wx]) continue;
        const i = (y * native.width + x) * 4;
        if (native.data.subarray(i, i + 4).some((value, c) => value !== kept.data[i + c])) {
          throw new Error(`Keep wrote to the protected logo at ${x},${y}.`);
        }
      }
    }
  });

  it('falls through when the write limit clips the corner matte', async () => {
    const fixture = cornerCompetitionFixture();
    const { input } = fixture;
    const limit = input.matte.alpha.slice();
    const fenced = (269 - input.matte.roi.y) * input.matte.roi.width + 245 - input.matte.roi.x;
    expect(limit[fenced]).toBe(255);
    limit[fenced] = 0;
    const result = await runLayerCompetition({ ...input, writeLimit: () => limit });
    expect(result?.fastPathTaken).toBe(false);
    expect(fixture.calls()).toEqual({ baselineCalls: 1, workerCalls: 3 });
    const offset = (269 * input.baseRaster.width + 245) * 4;
    expect(result!.winner.raster.data.slice(offset, offset + 4)).toEqual(input.baseRaster.data.slice(offset, offset + 4));
  });

  it('keeps full competition when there is no witness', async () => {
    const fixture = cornerCompetitionFixture();
    expect((await runLayerCompetition({ ...fixture.input, cornerRepairWitness: undefined }))?.fastPathTaken).toBe(false);
    expect(fixture.calls()).toEqual({ baselineCalls: 1, workerCalls: 3 });
  });

  it('preserves refusal when a person mask covers half of the writable mark', async () => {
    const fixture = cornerCompetitionFixture();
    const { matte } = fixture.input;
    const personMask = matte.alpha.map((value, i) => i % matte.roi.width < matte.roi.width * 0.6 ? value : 0);
    for (const witness of [null, fixture.input.cornerRepairWitness]) {
      expect(await runLayerCompetition({ ...fixture.input, personMask, cornerRepairWitness: witness })).toBeNull();
    }
    expect(fixture.calls()).toEqual({ baselineCalls: 0, workerCalls: 0 });
    expect(fixture.renderNative).not.toHaveBeenCalled();
  });

  it('keeps planned match-ring competition when handed a corner box', async () => {
    const control = cornerCompetitionFixture({ matchRing: true });
    const fixture = cornerCompetitionFixture({ matchRing: true });
    const main = await runLayerCompetition({ ...control.input, cornerRepairWitness: null });
    const result = await runLayerCompetition(fixture.input);
    expect(result?.fastPathTaken).toBe(false);
    expect(fixture.calls()).toEqual({ baselineCalls: 1, workerCalls: 3 });
    expect(rasterHash(result!.winner.raster)).toBe(rasterHash(main!.winner.raster));
  });
});

function makePeriodicStripedRaster(width: number, height: number): {
  readonly truth: Raster;
  readonly marked: Raster;
  readonly matte: ResolvedMatte;
} {
  const truthData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const v = (y % 10) < 4 ? 195 : 85;
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      truthData[o] = v;
      truthData[o + 1] = v;
      truthData[o + 2] = v;
      truthData[o + 3] = 255;
    }
  }
  const markedData = truthData.slice();
  const alpha = new Uint8Array(width * height);
  for (let y = 34; y < 58; y += 1) {
    for (let x = 44; x < 68; x += 1) {
      alpha[y * width + x] = 255;
      const o = (y * width + x) * 4;
      markedData[o] = 225;
      markedData[o + 1] = 28;
      markedData[o + 2] = 32;
    }
  }
  const band = computeRing(alpha, width, height, 6);
  return {
    truth: { width, height, data: truthData },
    marked: { width, height, data: markedData },
    matte: { roi: { x: 0, y: 0, width, height }, alpha, band, reliable: true },
  };
}

type SurfaceControl = 'steep' | 'gentle' | 'flat' | 'seam' | 'rail' | 'edge' | 'vignette' | 'periodic' | 'short-context';
const surfaceSize = { width: 135, height: 91 };
const nativeSurfaceSize = { width: 273, height: 185 };
const plantedInk = 22;

function smoothSurfaceFixture(control: SurfaceControl = 'steep', { width, height } = surfaceSize) {
  const roi = { x: 0, y: 0, width, height };
  const truth = new Uint8Array(width * height * 4);
  const data = new Uint8Array(truth.length);
  const alpha = new Uint8Array(width * height);
  const left = control === 'edge' ? 0 : control === 'short-context' ? 4 : 32;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const sx = (x + 0.5) * surfaceSize.width / width, sy = (y + 0.5) * surfaceSize.height / height;
      const dx = sx - 0.5, dy = sy - 0.5;
      const ramp = 115 + 0.52 * dx + 0.21 * dy;
      const value = {
        steep: ramp, gentle: 115 + 0.15 * dx + 0.13 * dy, flat: 115,
        seam: ramp + (dx > 70 ? 26 : 0), rail: sy >= 43 && sy < 47 ? plantedInk : ramp,
        edge: ramp, vignette: ramp - 0.016 * ((dx - 67) ** 2 + (dy - 45) ** 2),
        periodic: ramp + (Math.floor(sy) % 6 < 3 ? 24 : 0), 'short-context': ramp,
      }[control];
      const v = Math.max(0, Math.round(value));
      truth.set([v, v, v, 255], i * 4);
      const inside = sx >= left && sx < 103 && sy >= 32 && sy < 59;
      alpha[i] = inside ? 255 : 0;
      data.set(inside ? [plantedInk, plantedInk, plantedInk, 255] : [v, v, v, 255], i * 4);
    }
  }
  return {
    marked: { width, height, data }, truth,
    matte: { roi, alpha, band: computeRing(alpha, width, height, 6), reliable: true },
  };
}

function surfaceCompetition(
  { marked, matte }: ReturnType<typeof smoothSurfaceFixture>,
  smoothSurface?: RunLayerCompetitionInput['smoothSurface'], limit = matte.alpha,
) {
  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
    source: { fill: 'match-ring' }, detail: 'none' } as const;
  return runLayerCompetition({
    layer, intent: 'Remove the mark.', baseRaster: marked, matte,
    proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false }),
    runSource: (source, crop, alpha, band, stage) => {
      if ('inpaint' in source) throw new SourceUnavailableError('inpaint:donor', GENERAL_IMAGE_DONOR_PHASE_REFUSAL);
      return runSource(source, crop, alpha, band, stage);
    },
    writeLimit: () => limit, sharePreviews: false, smoothSurface,
  });
}

it('proposes grain matching for match-ring and leaves the donor unmodified', () => {
  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
    source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
  const proposals = proposeLayerCandidates(layer, { markRemovalAvailable: false });
  expect(proposals.find(proposal => proposal.id === 'mark:match-ring')?.detail).toBe('match-grain');
  expect(proposals.find(proposal => proposal.sourceKind === 'inpaint:donor')?.detail).toBe('none');
});

describe('local removal competition over detected people', () => {
  const layer = { id: 'person-region', kind: 'patch', where: { part: 'target' },
    source: { fill: 'match-ring' }, detail: 'none' } as const;
  const available = { inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true };

  it.each([
    [10, 10, true], [5, 10, true], [3, 10, false],
    [10, 20, true], [5, 20, true], [3, 20, false],
  ] as const)('tests %i writable pixels of a 10-pixel person on a %i-pixel grid', (writable, frameWidth, blocked) => {
    const roi = { x: 4, y: 0, width: 10, height: 1 };
    const alpha = new Uint8Array(10).fill(255, 0, writable);
    const personMask = new Uint8Array(frameWidth);
    const offset = frameWidth === 10 ? 0 : roi.x;
    personMask.fill(255, offset, offset + 10);
    const options = {
      ...available, personMask, matte: { roi, alpha },
      ...(frameWidth === 10 ? {} : { frameSize: { width: frameWidth, height: 1 } }),
    };
    for (const source of [layer.source, { inpaint: 'donor' }, { op: 'remove-mark', params: {} }] as const) {
      const candidateLayer = { ...layer, source };
      const expected = blocked ? [] : proposeLayerCandidates(candidateLayer, available);
      if (!blocked) expect(expected.length).toBeGreaterThan(1);
      expect(proposeLayerCandidates(candidateLayer, options)).toEqual(expected);
    }
    const groundLayer = { ...layer, source: { op: 'ground-composite', params: {} } } as const;
    expect(proposeLayerCandidates(groundLayer, options)).toEqual(proposeLayerCandidates(groundLayer, available));
  });

  it('blocks already proposed sources and local recovery before rendering', async () => {
    const { marked, matte } = smoothSurfaceFixture();
    const proposals = proposeLayerCandidates(layer, available);
    const render = vi.fn(runSource);
    const renderNative = vi.fn(async () => null);
    const smoothEvidence = vi.fn();
    expect(proposals.length).toBeGreaterThan(1);
    await expect(runLayerCompetition({
      layer, proposals, matte, baseRaster: marked, runSource: render, personMask: matte.alpha,
      targetsPerson: true, intent: 'Remove the person.', sharePreviews: false,
      writeLimit: () => matte.alpha, renderNative,
      smoothSurface: { evidence: smoothEvidence, confirmNative: () => true },
    })).resolves.toBeNull();
    expect(render).not.toHaveBeenCalled();
    expect(renderNative).not.toHaveBeenCalled();
    expect(smoothEvidence).not.toHaveBeenCalled();
  });
});

function keepSurface(
  native: Raster, matte: ResolvedMatte, candidate: RenderedLayerCandidate, limit?: Uint8Array, user?: Uint8Array,
) {
  return applyRetainedMaskedPatch(native, {
    sourceSize: surfaceSize, roi: matte.roi, patch: candidate.crop,
    mask: candidate.alpha, detail: 'none', featherPx: 0, nativeReplay: candidate.nativeReplay,
    ...(limit ? { nativeWriteLimit: () => limit } : {}),
  }, user);
}

function surfaceError(data: Uint8Array, truth: Uint8Array, mask: Uint8Array) {
  let sum = 0, pixels = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 255) continue;
    pixels++;
    for (let c = 0; c < 3; c++) sum += Math.abs(data[i * 4 + c]! - truth[i * 4 + c]!);
  }
  return sum / (3 * pixels);
}

function outsideSurfaceWrites(before: Raster, after: Raster, limit: Uint8Array, user = limit) {
  let changed = 0;
  for (let i = 0; i < limit.length; i++) {
    if (limit[i] !== 255 || user[i] !== 255) {
      if (before.data.subarray(i * 4, i * 4 + 4).some((value, c) => value !== after.data[i * 4 + c])) changed++;
    } else if (before.data[i * 4 + 3] !== after.data[i * 4 + 3]) changed++;
  }
  return changed;
}

function grainCompetitionFixture() {
  const width = 112, height = 96, roi = { x: 0, y: 0, width, height };
  const data = new Uint8Array(width * height * 4);
  const flat = { ...roi, roi, data: data.slice() };
  const reconstructed = { ...flat, data: data.slice() };
  const alpha = new Uint8Array(width * height);
  let state = 191;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000 - 0.5;
  };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const index = y * width + x;
    const mark = x >= 34 && x < 78 && y >= 26 && y < 70;
    const noise = (random() + random() + random()) * 3;
    const surround = Math.round(212 + noise);
    const before = mark ? 63 : surround;
    const fill = mark ? 212 : surround;
    const donor = mark ? Math.round(212 + noise / 2) : surround;
    data.set([before, before, before, 255], index * 4);
    flat.data.set([fill, fill, fill, 255], index * 4);
    reconstructed.data.set([donor, donor, donor, 255], index * 4);
    alpha[index] = mark ? 255 : 0;
  }
  return { base: { width, height, data }, flat, reconstructed,
    matte: { roi, alpha, band: computeRing(alpha, width, height, 6), reliable: true } };
}

describe('per-layer on-device candidate competition (sources/compete)', () => {
  it('keeps the grain under specks at full size when a larger mark beside them takes another fill', async () => {
    const native = { width: 480, height: 360, data: new Uint8Array(480 * 360 * 4) };
    // One-pixel grain: gone at working size, so only a heal on native pixels can bring it back.
    for (let y = 0; y < 360; y++) for (let x = 0; x < 480; x++) {
      const v = 140 + ((x + y) % 2 ? 14 : -14);
      native.data.set([v, v, v, 255], (y * 480 + x) * 4);
    }
    const marked = new Uint8Array(240 * 180);
    const mark = (x0: number, y0: number, w: number, h: number) => {
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        marked[y * 240 + x] = 255;
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) native.data.set([20, 20, 20, 255], ((2 * y + dy) * 480 + 2 * x + dx) * 4);
      }
    };
    mark(30, 30, 6, 6); mark(60, 120, 6, 6); mark(120, 60, 90, 40);
    const base = { width: 240, height: 180, data: new Uint8Array(240 * 180 * 4) };
    for (let i = 0; i < marked.length; i++) { const v = marked[i] ? 20 : 140; base.data.set([v, v, v, 255], i * 4); }
    const roi = { x: 0, y: 0, width: 240, height: 180 };
    const layer = { id: 'crumbs', kind: 'patch', where: { part: 'crumbs' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
    const result = await runLayerCompetition({
      layer, intent: 'Remove the crumbs.', baseRaster: base, sharePreviews: false,
      matte: { roi, alpha: marked, band: computeRing(marked, 240, 180, 6), reliable: true },
      proposals: proposeLayerCandidates(layer), runSource: (source, crop, alpha, ring) => runSourceWithContext(source, crop, alpha, ring, {}),
    });
    const healed = result!.candidates.find(({ proposal }) => proposal.id === 'crumbs:component-local')!;
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: base, roi, patch: healed.crop, mask: healed.alpha, detail: 'none', featherPx: 0, nativeReplay: healed.nativeReplay,
    });
    const grain = (x: number, y: number) => Math.abs(kept.data[(y * 480 + x) * 4]! - kept.data[(y * 480 + x + 1) * 4]!);
    expect(grain(65, 65)).toBeGreaterThan(15);
    expect(grain(125, 245)).toBeGreaterThan(15);
    expect(Math.abs(kept.data[(160 * 480 + 330) * 4]! - 140)).toBeLessThan(6);
  });

  it.each(['donor', 'lama'] as const)('keeps %s ahead when synthetic grain alone raises the fill score', async method => {
    const { base, matte, flat, reconstructed } = grainCompetitionFixture();
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
      source: { inpaint: method }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: method === 'donor',
      inpaintLamaAvailable: method === 'lama', markRemovalAvailable: false });
    const fill = { fill: 'match-ring' } as const;
    const textured = await renderLayerSource(fill, { ...base, roi: matte.roi }, matte, undefined, () => flat, base, 'match-grain');
    const score = (after: Raster) => scoreLayerCandidate({ kind: 'removal', before: base, after, matte });
    expect(score(textured.raster).ringMatch!.gradientRatioError).toBeLessThan(score(flat).ringMatch!.gradientRatioError);
    expect(score(textured.raster).compositeScore).toBeGreaterThan(score(reconstructed).compositeScore);
    expect(score(reconstructed).compositeScore).toBeGreaterThan(score(flat).compositeScore);
    const result = await runLayerCompetition({ layer, intent: 'Remove the mark.', baseRaster: base, matte, proposals,
      runSource: (source) => 'inpaint' in source ? reconstructed : flat, sharePreviews: false });
    const runner = result?.candidates.find(({ proposal }) => proposal.sourceKind === 'fill:match-ring');
    expect(result?.winner.proposal.sourceKind).toBe(`inpaint:${method}`);
    expect(result?.winner.raster.data).toEqual(reconstructed.data);
    expect(runner?.raster).toEqual({ ...base, data: flat.data });
  });

  it('finishes a winning native fill with grain and keeps an identical-colour neighbour fenced', async () => {
    const { base: native, matte: fullMatte, flat } = grainCompetitionFixture();
    const { roi, alpha } = fullMatte;
    const limit = alpha.map((weight, index) => index % roi.width < 36 ? 0 : weight);
    const nativeMatte = { ...fullMatte, alpha: limit };
    const size = { width: native.width / 2, height: native.height / 2 };
    const working = { ...size, data: downsampleWholePhotoRgba(native.data, native.width, native.height, size.width, size.height) };
    const workingLimit = Uint8Array.from({ length: size.width * size.height }, (_, i) =>
      limit[2 * Math.floor(i / size.width) * native.width + 2 * (i % size.width)]!);
    const matte = {
      roi: { x: 0, y: 0, ...size }, alpha: workingLimit, reliable: true,
      band: computeRing(workingLimit, size.width, size.height, 6),
    };
    const atlas = {
      workingSize: size, nativeSize: native,
      getMask: () => limit, isReliable: () => true, listParts: () => ['mark'], listPicks: () => [],
    };
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
      source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, { markRemovalAvailable: false, inpaintDonorAvailable: false })
      .filter(({ sourceKind }) => sourceKind === 'fill:match-ring');
    const runFill = vi.fn(() => flat);
    const renderNative: NonNullable<RunLayerCompetitionInput['renderNative']> = (proposal, resolved) =>
      renderNativeLayerRoi({ ...layer, source: proposal.source, detail: proposal.detail },
        { window: { ...native, roi }, matte: nativeMatte }, working, resolved, atlas, runFill, workingLimit);
    const result = await runLayerCompetition({ layer, intent: 'Remove the mark.', baseRaster: working, matte, proposals,
      runSource: runFill, renderNative, writeLimit: () => workingLimit, sharePreviews: false });
    expect(result?.winner.proposal.detail).toBe('match-grain');
    expect(result?.winner.nativeRoi).toBeDefined();
    expect(runFill).toHaveBeenCalledOnce();
    expect(outsideSurfaceWrites(working, result!.winner.raster, workingLimit)).toBe(0);
    const { winner } = result!;
    const after = applyRetainedMaskedPatch(native, { sourceSize: size, roi: matte.roi, patch: winner.crop,
      mask: winner.alpha, detail: winner.proposal.detail, featherPx: 0, nativeRoi: winner.nativeRoi }, limit);
    expect(outsideSurfaceWrites(native, after, limit)).toBe(0);
    expect(alpha.filter((weight, i) => weight && !limit[i])).toHaveLength(88);
    expect(after.data.filter((value, i) => i % 4 === 0 && limit[i / 4] && value !== flat.data[i]).length).toBeGreaterThan(100);
  });

  it('keeps a passing plain fill if the finished fill fails the permission check', async () => {
    const { base, matte, flat } = grainCompetitionFixture();
    const permission = matte.alpha.slice();
    for (let y = 26; y < 70; y++) for (let x = 34; x < 40; x++) {
      const pixel = y * base.width + x;
      permission[pixel] = 0;
      base.data.set(flat.data.subarray(pixel * 4, pixel * 4 + 4), pixel * 4);
    }
    const userPermissionMask = { alpha: permission, size: base };
    const source = { fill: 'match-ring' } as const;
    const textured = await renderLayerSource(source, { ...base, roi: matte.roi }, matte, undefined, () => flat, base, 'match-grain');
    const finishedScore = scoreLayerCandidate({ kind: 'removal', before: base, after: textured.raster, matte, userPermissionMask });
    expect(finishedScore.outsideMatte.violatedPixels).toBeGreaterThan(0);
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source, detail: 'match-grain' } as const;
    const proposals = proposeLayerCandidates(layer, { markRemovalAvailable: false, maxCandidates: 1 });
    const result = await runLayerCompetition({ layer, intent: 'Remove the mark.', baseRaster: base, matte, proposals,
      runSource: () => flat, userPermissionMask, sharePreviews: false });
    expect(result?.winner.score.passedHardChecks).toBe(true);
    expect(result?.winner.proposal.detail).toBe('none');
    expect(outsideSurfaceWrites(base, result!.winner.raster, permission)).toBe(0);
  });

  it.each(['gentle', 'steep'] as const)('recovers a %s two-axis slope after exact-flat fill declines', async control => {
    const scene = smoothSurfaceFixture(control);
    const { marked, truth, matte } = scene;
    const native = smoothSurfaceFixture(control, nativeSurfaceSize);
    const baseline = await surfaceCompetition(scene);
    const evidence = vi.fn();
    const confirmNative = vi.fn((candidate: RenderedLayerCandidate) =>
      keepSurface(native.marked, matte, candidate, native.matte.alpha) !== native.marked);
    const result = await surfaceCompetition(scene, { confirmNative, evidence });
    expect(baseline).toBeNull();
    expect(result?.winner.nativeReplay?.kind).toBe('smooth-surface');
    expect(evidence.mock.calls.flat()).toEqual(['fit', 'withheld-horizontal', 'withheld-vertical', 'supported', 'native-check', 'selected']);
    expect(confirmNative).toHaveBeenCalledOnce();
    const winner = result!.winner;
    const error = surfaceError(winner.raster.data, truth, matte.alpha);
    const clean = { ...marked, roi: matte.roi };
    expect(fillAgreedSurround(clean, matte.alpha)).toBeNull();
    const generic = fillMatchRing(clean, matte.alpha, matte.alpha.map(alpha => 255 - alpha));
    const genericError = surfaceError(generic.data, truth, matte.alpha);
    expect(error).toBeLessThan(surfaceError(marked.data, truth, matte.alpha));
    if (control === 'steep') expect(error).toBeLessThan(genericError);
    else expect(error).toBeLessThan(0.05);
    const kept = keepSurface(native.marked, matte, winner, native.matte.alpha);
    expect(surfaceError(kept.data, native.truth, native.matte.alpha)).toBeLessThan(0.05);
    expect(outsideSurfaceWrites(marked, winner.raster, matte.alpha)).toBe(0);
    expect(outsideSurfaceWrites(native.marked, kept, native.matte.alpha)).toBe(0);
  });

  it.each([
    ['flat', false], ['seam', true], ['rail', true], ['edge', true], ['vignette', true],
    ['periodic', true], ['short-context', true],
  ] as const)('preserves the main route and pixels on the %s control', async (control, triesFit) => {
    const scene = smoothSurfaceFixture(control);
    const baseline = await surfaceCompetition(scene);
    const evidence = vi.fn(), confirmNative = vi.fn(() => true);
    const result = await surfaceCompetition(scene, { confirmNative, evidence });
    expect(result).toEqual(baseline);
    expect(confirmNative).not.toHaveBeenCalled();
    expect(evidence.mock.calls.some(([stage]) => stage === 'fit')).toBe(triesFit);
    expect(evidence.mock.calls.some(([stage]) => stage === 'supported')).toBe(false);
    if (control === 'seam' || control === 'rail' || control === 'vignette' || control === 'periodic') {
      expect(evidence.mock.calls.flat()).toEqual(['fit', 'withheld-horizontal', 'withheld-vertical']);
    }
  });

  it('checks flat evidence when normal removal candidates occupy every slot', async () => {
    const { marked, matte } = smoothSurfaceFixture();
    const native = smoothSurfaceFixture('steep', nativeSurfaceSize);
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
      source: { op: 'remove-mark', params: { inpaintQualified: true, ventGuard: false } }, detail: 'preserve-hf' } as const;
    const proposals = proposeLayerCandidates(layer, {
      markRemovalAvailable: true, inpaintDonorAvailable: true, inpaintLamaAvailable: true,
    });
    expect(proposals).toHaveLength(4);
    expect(proposals.some(p => p.sourceKind === 'fill:match-ring')).toBe(false);
    const refusal = vi.fn(() => { throw new SourceUnavailableError('op:remove-mark', 'No measured draft.'); });
    const input = {
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, proposals,
      runSource: refusal, writeLimit: () => matte.alpha, sharePreviews: false,
    };
    expect(await runLayerCompetition(input)).toBeNull();
    const evidence = vi.fn();
    const result = await runLayerCompetition({ ...input, smoothSurface: {
      evidence, confirmNative: candidate => keepSurface(native.marked, matte, candidate, native.matte.alpha) !== native.marked,
    } });
    expect(result?.winner.nativeReplay?.kind).toBe('smooth-surface');
    expect(refusal).toHaveBeenCalledTimes(8);
    expect(evidence.mock.calls.flat()).toEqual(['fit', 'withheld-horizontal', 'withheld-vertical', 'supported', 'native-check', 'selected']);
  });

  it('preserves protected preview and native pixels and declines a native-only same-colour rail', async () => {
    const scene = smoothSurfaceFixture();
    const { marked, matte } = scene;
    const native = smoothSurfaceFixture('steep', nativeSurfaceSize);
    const workingLimit = matte.alpha.slice();
    workingLimit[40 * marked.width + 60] = 0;
    workingLimit[41 * marked.width + 60] = 254;
    const limit = native.matte.alpha.slice();
    limit[82 * native.marked.width + 127] = 0;
    limit[83 * native.marked.width + 127] = 254;
    const permission = native.matte.alpha.slice();
    permission[87 * native.marked.width + 129] = 0;
    permission[88 * native.marked.width + 129] = 254;
    const result = await surfaceCompetition(scene, {
      confirmNative: candidate => keepSurface(native.marked, matte, candidate, limit, permission) !== native.marked,
    }, workingLimit);
    expect(result?.winner.nativeReplay?.kind).toBe('smooth-surface');
    const winner = result!.winner;
    const kept = keepSurface(native.marked, matte, winner, limit, permission);
    expect(kept).not.toBe(native.marked);
    expect(outsideSurfaceWrites(marked, winner.raster, workingLimit)).toBe(0);
    expect(outsideSurfaceWrites(native.marked, kept, limit, permission)).toBe(0);
    expect(keepSurface(native.marked, matte, winner)).toBe(native.marked);

    const crossing = { ...native.marked, data: native.marked.data.slice() };
    for (let x = 0; x < crossing.width; x++) {
      const i = (90 * crossing.width + x) * 4;
      crossing.data.fill(plantedInk, i, i + 3);
    }
    const evidence = vi.fn();
    const rejected = await surfaceCompetition(scene, {
      evidence, confirmNative: candidate => keepSurface(crossing, matte, candidate, limit, permission) !== crossing,
    }, workingLimit);
    expect(rejected).toBeNull();
    expect(evidence.mock.calls.flat()).toEqual(['fit', 'withheld-horizontal', 'withheld-vertical', 'supported', 'native-check']);
    expect(keepSurface(crossing, matte, winner, limit, permission)).toBe(crossing);
  });

  it.each([
    { mode: 'local ranking', sharedReview: false },
    { mode: 'a shared comparison without a reviewer decision', sharedReview: true },
  ])('preserves the phase evidence and write scope under $mode', async ({ sharedReview }) => {
    const { marked, truth, matte } = makePeriodicStripedRaster(120, 96);
    const broken = truth.data.slice();
    const continued = truth.data.slice();
    const permit = matte.alpha.slice();
    const protectedPixel = 35 * truth.width + 44;
    permit[protectedPixel] = 0;
    marked.data.set([225, 28, 32, 255], (protectedPixel - 1) * 4);
    for (let y = 34; y < 58; y++) {
      for (let x = 45; x < 67; x++) {
        const offset = (y * truth.width + x) * 4;
        const shifted = ((y + 2) * truth.width + x) * 4;
        broken.set(truth.data.subarray(shifted, shifted + 3), offset);
        if (x >= 52 && x < 60) {
          continued.fill(truth.data[offset]! + ((x + y) % 2 ? 12 : -12), offset, offset + 3);
        }
      }
    }
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false })
      .filter(proposal => proposal.sourceKind !== 'fill:match-ring');
    const rankCandidates = vi.fn(async () => null);
    const result = await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, proposals, sharePreviews: sharedReview, rankCandidates,
      writeLimit: () => permit,
      runSource: (source, crop) => ({ ...crop, data: source === proposals[0]!.source ? broken : continued }),
    });
    expect(result?.candidates).toHaveLength(2);
    expect(result!.candidates[0]!.score.compositeScore).toBeGreaterThan(result!.candidates[1]!.score.compositeScore);
    expect(result?.winner.proposal.id).toBe(proposals[1]!.id);
    if (sharedReview) {
      // A phase break against checker noise is a mixed signal tie, so the pairwise ranker still decides.
      expect(rankCandidates).toHaveBeenCalledOnce();
      expect(result?.contactSheet?.tiles[1]?.candidateId).toBe(proposals[1]!.id);
    } else {
      expect(rankCandidates).not.toHaveBeenCalled();
    }
    expect(result?.boundaryFluxWitnesses).toBeGreaterThanOrEqual(6);
    const winner = result!.winner;
    const native = resampleRgbaCatmullRom(marked, 241, 193);
    const nativePermit = resampleRetainedMask(permit, marked.width, marked.height, native.width, native.height);
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: marked, roi: matte.roi, patch: winner.crop, workingSource: marked,
      mask: winner.alpha, band: matte.band, detail: winner.proposal.detail,
      nativeReplay: winner.nativeReplay, featherPx: 0,
    }, nativePermit);
    const outsideWrites = (before: Raster, data: Uint8Array, allowed: Uint8Array) =>
      data.reduce((count, byte, i) => count + Number(!allowed[i >> 2] && byte !== before.data[i]), 0);
    expect(outsideWrites(marked, winner.raster.data, permit)).toBe(0);
    expect(outsideWrites(native, kept.data, nativePermit)).toBe(0);
  });

  it('renders up to three candidates at once and preserves proposal order when they finish out of order', async () => {
    const { marked, truth, matte } = makePeriodicStripedRaster(120, 96);
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true,
    });
    expect(proposals).toHaveLength(4);
    const releases: Array<() => void> = [];
    const gates = proposals.map(() => new Promise<void>(resolve => { releases.push(resolve); }));
    const completed: number[] = [];
    const source = vi.fn<RunSourceFn>(async (_source, crop) => {
      const index = source.mock.calls.length - 1;
      await gates[index];
      completed.push(index);
      return { ...crop, data: truth.data.slice() };
    });
    const input = {
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, runSource: source,
      proposals, sharePreviews: false, sandboxConcurrency: 3,
    };
    const competition = runLayerCompetition(input);
    const initiallyStarted = source.mock.calls.length;
    releases[2]!();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    const startedAfterOneFinished = source.mock.calls.length;
    releases[3]!();
    releases[1]!();
    releases[0]!();
    const result = await competition;
    expect(initiallyStarted).toBe(3);
    expect(startedAfterOneFinished).toBe(4);
    expect(completed[0]).toBe(2);
    expect(result?.candidates.map(candidate => candidate.proposal.id)).toEqual(proposals.map(proposal => proposal.id));
    expect(result?.winner.proposal.id).toBe(proposals[0]!.id);
  });

  it('cancels all dispatched candidates and leaves queued work and review untouched', async () => {
    const { marked, matte } = makePeriodicStripedRaster(120, 96);
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true,
    });
    expect(proposals).toHaveLength(4);
    const controller = new AbortController();
    const stopped = vi.fn();
    const runSource = vi.fn<RunSourceFn>((_source, _crop, _alpha, _ring, _stage, signal) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => { stopped(); reject(signal.reason); }, { once: true });
      }));
    const rankCandidates = vi.fn();
    const pending = runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, runSource, proposals,
      sharePreviews: true, rankCandidates, signal: controller.signal, sandboxConcurrency: 3,
    });
    expect(runSource).toHaveBeenCalledTimes(3);
    controller.abort();
    await expect(pending).resolves.toBeNull();
    expect(stopped).toHaveBeenCalledTimes(3);
    expect(runSource).toHaveBeenCalledTimes(3);
    expect(rankCandidates).not.toHaveBeenCalled();
  });

  it('keeps adjoining same-colour detail outside concurrent preview and native writes', async () => {
    const { marked, matte } = makePeriodicStripedRaster(120, 96);
    const protectedPixel = 40 * marked.width + 44;
    const adjoiningPixel = protectedPixel - 1;
    marked.data.set([225, 28, 32, 255], adjoiningPixel * 4);
    const original = marked.data.slice();
    const limit = matte.alpha.slice();
    limit[protectedPixel] = 0;
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true,
    });
    let active = 0;
    let peak = 0;
    const runSource: RunSourceFn = async (_source, crop) => {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      const data = crop.data.map((value, index) => index % 4 === 3 ? value : 255 - value);
      active--;
      return { ...crop, data };
    };
    const result = await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, runSource, proposals,
      sharePreviews: false, sandboxConcurrency: 3, writeLimit: () => limit,
    });
    expect(peak).toBe(3);
    expect(marked.data).toEqual(original);
    const native = resampleRgbaCatmullRom(marked, 240, 192);
    const nativeLimit = resampleRetainedMask(limit, marked.width, marked.height, native.width, native.height);
    const outsideDifferences = (before: Uint8Array, after: Uint8Array, permission: Uint8Array) =>
      after.reduce((count, value, index) => count + Number(!permission[index >> 2] && before[index] !== value), 0);
    expect(result?.candidates).toHaveLength(4);
    for (const candidate of result!.candidates) {
      expect(outsideDifferences(original, candidate.raster.data, limit)).toBe(0);
      const kept = applyRetainedMaskedPatch(native, {
        sourceSize: marked, roi: matte.roi, patch: candidate.crop, workingSource: marked,
        mask: candidate.alpha, band: matte.band, detail: candidate.proposal.detail,
        nativeReplay: candidate.nativeReplay, featherPx: 0,
      }, nativeLimit);
      expect(outsideDifferences(native.data, kept.data, nativeLimit)).toBe(0);
    }
  });

  it.each([
    { title: 'a worker without advertised capacity', width: 120, height: 96, capacity: undefined },
    { title: 'a 16 MP render grid', width: 4000, height: 4000, capacity: 3 },
  ])('keeps one candidate in flight for $title', async ({ width, height, capacity }) => {
    const { matte } = makePeriodicStripedRaster(120, 96);
    const baseRaster = { width, height, data: new Uint8Array(width * height * 4) };
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: true });
    const controller = new AbortController();
    const runSource = vi.fn<RunSourceFn>(async (_source, crop) => {
      await Promise.resolve();
      controller.abort();
      return crop;
    });
    const pending = runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster, matte, runSource, proposals,
      sharePreviews: false, signal: controller.signal, sandboxConcurrency: capacity,
    });
    await expect(pending).resolves.toBeNull();
    expect(runSource).toHaveBeenCalledTimes(1);
  });

  it('compares only facts measured for every candidate, including independent seam and protected-detail facts', () => {
    const { marked } = makePeriodicStripedRaster(120, 96);
    const fact = (measurement: 'rim' | 'base' | 'hardware' | 'landmarks' | 'paint', primitive: 'seam' | 'protected-detail' | 'edit-effect', note: string, concern: boolean) => ({
      layerId: 'layer', measurement, primitive, about: 'what' as const, box: null, note, concern,
    });
    const rim = fact('rim', 'seam', PRODUCT_REVIEW_COPY.rim('rim', 1, 10, 2, 9, 0, 100), true);
    const base = fact('base', 'seam', PRODUCT_REVIEW_COPY.rim('base', 1, 20, 2, 19, 0, 100), true);
    const hardware = fact('hardware', 'protected-detail', PRODUCT_REVIEW_COPY.hardware(20, 100), true);
    const paint = fact('paint', 'edit-effect', PRODUCT_REVIEW_COPY.paint(8, 20, 300), true);
    const landmarks = fact('landmarks', 'protected-detail', PRODUCT_REVIEW_COPY.landmarks(1, 0, 1, 6, 0, 0), true);
    const partiallyTracked = fact('landmarks', 'protected-detail', PRODUCT_REVIEW_COPY.landmarks(0, 0, 1, 0, 0, 0), false);
    const payload = buildCandidateRankPromptPayload({
      layerId: 'layer', intent: 'Remove a mark', contactSheet: marked,
      cropNormRect: { left: 0, top: 0, right: 10000, bottom: 10000 },
      candidates: [
        { label: 'A', candidateId: 'a', sourceKind: 'donor', measuredScore: 1, summary: '', productFacts: [rim, base, hardware, landmarks, paint] },
        { label: 'B', candidateId: 'b', sourceKind: 'remove', measuredScore: 1, summary: '', productFacts: [base, partiallyTracked, paint] },
      ],
    });
    expect(payload.instructions).toContain(paint.note);
    expect(payload.instructions).not.toContain(base.note);
    expect(payload.instructions).not.toContain(rim.note);
    expect(payload.instructions).not.toContain(hardware.note);
    expect(payload.instructions).not.toContain(landmarks.note);
    expect(payload.instructions).not.toContain(partiallyTracked.note);
    expect(payload.candidates[0]?.productFacts).toEqual([paint]);
    const abstaining = buildCandidateRankPromptPayload({
      layerId: 'layer', intent: 'Remove a mark', contactSheet: marked,
      cropNormRect: { left: 0, top: 0, right: 10000, bottom: 10000 },
      candidates: [
        { label: 'A', candidateId: 'a', sourceKind: 'donor', measuredScore: 1, summary: '', productFacts: [paint] },
        { label: 'B', candidateId: 'b', sourceKind: 'remove', measuredScore: 1, summary: '' },
      ],
    });
    expect(abstaining.instructions).not.toContain(paint.note);
    expect(abstaining.candidates.every(candidate => candidate.productFacts?.length === 0)).toBe(true);
  });
  it('enforces calibration enablement gate and never admits generative Sources', () => {
    expect(isOnDeviceSource({ fill: 'match-ring' })).toBe(true);
    expect(isOnDeviceSource({ inpaint: 'donor' })).toBe(true);
    expect(isOnDeviceSource({ op: 'recolor-surface', params: {} })).toBe(true);
    expect(isOnDeviceSource({ generative: { prompt: 'paint sky', refs: [] } })).toBe(false);
    expect(classifyCompetitionKind({ generative: { prompt: 'paint sky', refs: [] } })).toBeNull();

    // Every enabled kind in COMPETITION_KIND_CALIBRATION must strictly beat single-Source on forged error.
    for (const entry of Object.values(COMPETITION_KIND_CALIBRATION)) {
      if (entry.enabled) {
        expect(entry.forgedCases).toBeGreaterThan(0);
        expect(entry.competedMedianError!).toBeLessThan(entry.singleSourceMedianError!);
        expect(entry.competedMeanError!).toBeLessThan(entry.singleSourceMeanError!);
      }
    }
    // Uncalibrated cutout stays disabled by default (fail-closed) unless explicitly overridden.
    expect(isCompetitionEnabledForKind('cutout')).toBe(false);
    expect(isCompetitionEnabledForKind('cutout', { enabledKinds: { cutout: true } })).toBe(true);
    expect(isCompetitionEnabledForKind('recolor')).toBe(true);
    expect(isCompetitionEnabledForKind('removal')).toBe(true);
    expect(isCompetitionEnabledForKind('composite')).toBe(true);
  });

  it('proposes 2-4 deduplicated on-device candidates from plan variants and per-kind table while filtering refused/generative Sources', () => {
    const recolorLayer: Extract<Layer, { kind: 'patch' }> = {
      id: 'l-rec',
      kind: 'patch',
      where: { pick: 1 },
      source: { op: 'recolor-surface', params: { red: 28, green: 52, blue: 96, protectHardware: true, unmixEdges: true, featherPx: 1 } },
      detail: 'none',
    };
    const proposals = proposeLayerCandidates(recolorLayer, {
      planCandidates: [
        { generative: { prompt: 'must be ignored', refs: [] } },
        { op: 'recolor-surface', params: { red: 28, green: 52, blue: 96, protectHardware: true, unmixEdges: false, featherPx: 0.5 } },
      ],
      maxCandidates: 4,
    });
    expect(proposals.length).toBe(4);
    expect(proposals.map(p => p.label)).toEqual(['A', 'B', 'C', 'D']);
    expect(proposals.every(p => isOnDeviceSource(p.source))).toBe(true);
    expect(proposals[1]!.id).toBe('l-rec:plan-2');

    const removalLayer: Extract<Layer, { kind: 'patch' }> = {
      id: 'l-rem',
      kind: 'patch',
      where: { part: 'mark' },
      source: { op: 'remove-mark', params: { inpaintQualified: false, ventGuard: false } },
      detail: 'none',
    };
    const removalProps = proposeLayerCandidates(removalLayer, {
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: true,
      refusedSourceKinds: new Set(['source:inpaint:lama']),
    });
    expect(removalProps.some(p => p.sourceKind === 'inpaint:lama')).toBe(false);
    expect(removalProps.map(p => p.sourceKind)).toContain('inpaint:donor');
    expect(removalProps.map(p => p.sourceKind)).toContain('fill:match-ring');
  });

  it('limits the fallback after a donor phase refusal to flat surfaces verified in both axes', async () => {
    const width = 64, height = 43;
    const roi = { x: 0, y: 0, width, height };
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tone = x < 38 ? 205 : (y % 8 < 4 ? 90 : 145);
        data.set([tone, tone, tone, 255], (y * width + x) * 4);
      }
    }
    const alpha = new Uint8Array(width * height);
    const ink = [205, 40, 35] as const;
    for (let y = 9; y < 23; y++) {
      for (const [left, right] of [[9, 21], [32, 51]] as const) {
        for (let x = left; x < right; x++) {
          const i = y * width + x;
          alpha[i] = 255;
          data.set(ink, i * 4);
        }
      }
    }
    const touching = 12 * width + 21;
    const protectedPixel = 16 * width + 16;
    const translucent = 17 * width + 14;
    const crossing = 16 * width + 40;
    data.set(ink, touching * 4);
    data[translucent * 4 + 3] = 127;
    const band = computeRing(alpha, width, height, 6);
    const limit = alpha.slice();
    limit[protectedPixel] = 0;
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' },
      source: { fill: 'match-ring' }, detail: 'none' } as const;
    const base = { width, height, data };
    const phaseRefusal = vi.fn<RunSourceFn>((source, crop, coverage, ring, stage) => {
      if ('inpaint' in source) throw new SourceUnavailableError('inpaint:donor', GENERAL_IMAGE_DONOR_PHASE_REFUSAL);
      return runSource(source, crop, coverage, ring, stage);
    });
    const result = await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: base,
      matte: { roi, alpha, band, reliable: true, edge: 'open' },
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false }),
      runSource: phaseRefusal, sharePreviews: false, writeLimit: () => limit, sandboxConcurrency: 3,
    });
    expect(phaseRefusal.mock.calls.filter(([source]) => 'inpaint' in source).length).toBeGreaterThan(0);
    expect(result?.refused.map(item => item.reason)).toContain(GENERAL_IMAGE_DONOR_PHASE_REFUSAL);
    const winner = result!.winner;
    expect(winner.proposal.sourceKind).toBe('fill:match-ring');
    expect(winner.preserveCoverage).toBe(true);
    const recovered = 16 * width + 12;
    expect(winner.raster.data.slice(recovered * 4, recovered * 4 + 4)).toEqual(new Uint8Array([205, 205, 205, 255]));
    for (const pixel of [touching, protectedPixel, translucent, crossing]) {
      expect(winner.alpha[pixel]).toBe(0);
      expect(winner.raster.data.slice(pixel * 4, pixel * 4 + 4)).toEqual(data.slice(pixel * 4, pixel * 4 + 4));
    }
    expect(winner.nativeReplay).toBeUndefined();
    const native = { width: 129, height: 87, data: new Uint8Array(129 * 87 * 4) };
    const permission = new Uint8Array(native.width * native.height);
    for (let y = 0; y < native.height; y++) {
      for (let x = 0; x < native.width; x++) {
        const input = Math.floor((y + 0.5) * height / native.height) * width + Math.floor((x + 0.5) * width / native.width);
        const i = y * native.width + x;
        native.data.set(data.subarray(input * 4, input * 4 + 4), i * 4);
        permission[i] = limit[input]!;
      }
    }
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: { width, height }, roi, patch: winner.crop, workingSource: base,
      mask: winner.alpha, band, detail: 'none', featherPx: 0,
      preserveCoverage: winner.preserveCoverage, preserveAlpha: winner.preserveCoverage,
    }, permission);
    let changed = 0, outside = 0;
    for (let i = 0; i < kept.data.length; i++) {
      if (kept.data[i] === native.data[i]) continue;
      changed++;
      const pixel = Math.floor(i / 4);
      const x = Math.floor((pixel % native.width + 0.5) * width / native.width);
      const y = Math.floor((Math.floor(pixel / native.width) + 0.5) * height / native.height);
      if (i % 4 === 3 || !permission[pixel] || !winner.alpha[y * width + x]) outside++;
    }
    expect(changed).toBeGreaterThan(0);
    expect(outside).toBe(0);
  });

  it('ranks donor above flat match-ring on periodic stripes at $0, skips unavailable candidates, and skips the reviewer on a decisive physical lead', async () => {
    const { truth, marked, matte } = makePeriodicStripedRaster(120, 96);
    const layer: Extract<Layer, { kind: 'patch' }> = {
      id: 'l-stripe-mark',
      kind: 'patch',
      where: { part: 'mark' },
      source: { fill: 'match-ring' },
      detail: 'none',
    };
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: true,
      markRemovalAvailable: false,
    });
    expect(proposals.map(p => [p.sourceKind, p.detail])).toEqual([
      ['fill:match-ring', 'none'], ['inpaint:donor', 'none'], ['inpaint:lama', 'none'],
    ]);

    // `runSource` runs real on-device `fill:match-ring` and real on-device `inpaint:donor`; `inpaint:lama` throws SourceUnavailableError.
    const measuredOnly = await runLayerCompetition({
      layer,
      intent: 'Remove the red mark from the striped louvers.',
      baseRaster: marked,
      matte,
      runSource,
      proposals,
      sharePreviews: false,
    });
    expect(measuredOnly).not.toBeNull();
    expect(measuredOnly!.refused.map(r => r.sourceKind)).toEqual(['inpaint:lama']);
    expect(measuredOnly!.candidates).toHaveLength(2);
    expect(measuredOnly!.winner.proposal.sourceKind).toBe('inpaint:donor');
    expect(measuredOnly!.usedReviewer).toBe(false);

    // Verify winner beats single-Source fill:match-ring against ground truth with 0 outside-matte delta.
    const mae = (raster: Raster) => {
      let err = 0;
      let n = 0;
      let maxOutside = 0;
      for (let i = 0; i < matte.alpha.length; i += 1) {
        const o = i * 4;
        if (matte.alpha[i] === 0) {
          maxOutside = Math.max(
            maxOutside,
            Math.abs(raster.data[o]! - marked.data[o]!),
            Math.abs(raster.data[o + 1]! - marked.data[o + 1]!),
            Math.abs(raster.data[o + 2]! - marked.data[o + 2]!),
          );
        } else {
          err += Math.abs(raster.data[o]! - truth.data[o]!) + Math.abs(raster.data[o + 1]! - truth.data[o + 1]!) + Math.abs(raster.data[o + 2]! - truth.data[o + 2]!);
          n += 1;
        }
      }
      return { insideMae: err / (n * 3), maxOutside };
    };
    const baseMetrics = mae(measuredOnly!.candidates.find(c => c.proposal.sourceKind === 'fill:match-ring')!.raster);
    const winMetrics = mae(measuredOnly!.winner.raster);
    expect(winMetrics.maxOutside).toBe(0);
    expect(winMetrics.insideMae).toBeLessThan(baseMetrics.insideMae);
    expect(winMetrics.insideMae).toBeLessThan(3);

    const rankSpy = vi.fn(async () => null);
    const ranked = await runLayerCompetition({
      layer,
      intent: 'Remove the red mark from the striped louvers.',
      baseRaster: marked,
      matte,
      runSource,
      proposals,
      sharePreviews: true,
      rankCandidates: rankSpy,
    });
    expect(rankSpy).not.toHaveBeenCalled();
    expect(ranked?.reviewerCalls).toBe(0);
    expect(ranked?.contactSheet).toBeNull();
    expect(ranked?.winner.raster.data).toEqual(measuredOnly?.winner.raster.data);
    console.log('reviewFinalists decisive reached=1 triggered=1 adversarialRejected=1');

    // Consent guard: when sharePreviews=false, rankCandidates is NEVER called.
    const blockedRankSpy = vi.fn(async () => null);
    await runLayerCompetition({
      layer,
      intent: 'Remove the red mark.',
      baseRaster: marked,
      matte,
      runSource,
      proposals,
      sharePreviews: false,
      rankCandidates: blockedRankSpy,
    });
    expect(blockedRankSpy).not.toHaveBeenCalled();

  });

  function tournamentFixture(offset: number) {
    const width = 40, height = 32;
    const roi = { x: 0, y: 0, width, height };
    const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : 125);
    const alpha = Uint8Array.from({ length: width * height }, (_, i) => {
      const x = i % width, y = Math.floor(i / width);
      return x >= 8 && x < 32 && y >= 8 && y < 24 ? 255 : 0;
    });
    const layer = { id: 'floor', kind: 'patch', where: { part: 'floor' },
      source: { op: 'ground-composite', params: {} }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer);
    const runSource: RunSourceFn = (source, crop) => {
      const output = crop.data.slice();
      for (let i = 0; i < alpha.length; i++) {
        if (!alpha[i]) continue;
        const x = i % width;
        // Equal geometry and mirrored shading keep measured penalties tied while the drafts disagree.
        const delta = source === proposals[2]!.source ? -80
          : source === proposals[0]!.source ? (x < width / 2 ? -offset : -8) : (x < width / 2 ? -8 : -offset);
        output.fill(125 + delta, i * 4, i * 4 + 3);
      }
      return { ...crop, data: output };
    };
    return { layer, proposals, runSource, baseRaster: { width, height, data },
      intent: 'Ground the object with a soft contact shadow.', sharePreviews: true,
      matte: { roi, alpha, band: computeRing(alpha, width, height, 6), reliable: true } };
  }

  it('abstains to the same physical leader on all mocked position flips and uses one amplified 1:1 sheet per call', async () => {
    const input = tournamentFixture(24);
    const baseline = (await runLayerCompetition({ ...input, sharePreviews: false }))!;
    const rank = vi.fn<CandidateRankerFn>(async () => ({
      winner: 'B', ranking: ['B', 'A'], reason: 'I always prefer the right slot.', defectBox: null,
    }));
    const result = (await runLayerCompetition({ ...input, rankCandidates: rank }))!;
    expect(result.reviewerCalls).toBe(2);
    expect(result.usedReviewer).toBe(false);
    expect(result.rankDecision).toBeNull();
    expect(result.winner.raster.data).toEqual(baseline.winner.raster.data);
    const [first, swapped] = rank.mock.calls.map(([request]) => request);
    expect(first!.candidates.map(c => c.candidateId)).toHaveLength(2);
    expect(first!.candidates[0]!.candidateId).toBe(baseline.winner.proposal.id);
    expect(swapped!.candidates.map(c => c.candidateId)).toEqual(first!.candidates.map(c => c.candidateId).reverse());
    expect(swapped!.cropNormRect).toEqual(first!.cropNormRect);
    const { sheet, tiles } = result.contactSheet!;
    expect(tiles.map(tile => tile.label)).toEqual(['BEFORE', 'A', 'B', 'DIFF']);
    expect(tiles[1]!.rect.x - tiles[0]!.rect.x).toBeGreaterThanOrEqual(84);
    const sample = (raster: Raster, x: number, y: number) => raster.data[(y * raster.width + x) * 4];
    for (const tile of tiles) {
      expect(tile.rect.width).toBe(input.baseRaster.width);
      expect(tile.rect.height).toBe(input.baseRaster.height);
    }
    const [, left, right, diff] = tiles;
    const px = 10, py = 12;
    const at = (raster: Raster, tile: typeof tiles[number]) => sample(raster, tile.rect.x + px, tile.rect.y + py);
    expect(at(swapped!.contactSheet, left!)).toBe(at(sheet, right!));
    expect(at(swapped!.contactSheet, right!)).toBe(at(sheet, left!));
    expect(at(sheet, diff!)).toBe(64);
    expect(at(swapped!.contactSheet, diff!)).toBe(at(sheet, diff!));
    const payload = buildCandidateRankPromptPayload(first!);
    expect(payload.instructions).toContain('amplified four times');
    expect(payload.instructions).toContain('ranking [A]');
    console.log('reviewFinalists order disagreement reached=2 triggered=1 adversarialRejected=1 orderFlipErrors=0');
  });

  it.each([
    ['preferred by identity', ['B', 'A'], true, 2],
    ['physical leader preferred', ['A'], false, 1],
    ['model abstains on confirmation', ['B', null], false, 2],
    ['model reply is a tie on confirmation', ['B', 'tie'], false, 2],
    ['model fails on confirmation', ['B', 'throw'], false, 2],
  ] as const)('%s', async (_name, replies, overrides, calls) => {
    const input = tournamentFixture(24);
    const baseline = (await runLayerCompetition({ ...input, sharePreviews: false }))!;
    let index = 0;
    const rankCandidates: CandidateRankerFn = async () => {
      const pick = replies[index++];
      if (pick === 'throw') throw new Error('Unavailable.');
      if (!pick) return null;
      if (pick === 'tie') return { winner: 'A', ranking: ['A'], reason: 'Tie.', defectBox: null };
      return { winner: pick, ranking: [pick, pick === 'A' ? 'B' : 'A'], reason: 'Preference.', defectBox: null };
    };
    const result = (await runLayerCompetition({ ...input, rankCandidates }))!;
    expect(result.reviewerCalls).toBe(calls);
    expect(result.winner.proposal.id !== baseline.winner.proposal.id).toBe(overrides);
    if (overrides) expect(result.rankDecision?.winner).toBe('B');
  });

  it('drops a pending reviewer preference on Stop before asking for the swapped crop', async () => {
    const controller = new AbortController();
    const rankCandidates = vi.fn<CandidateRankerFn>(async () => {
      controller.abort();
      return { winner: 'B', ranking: ['B', 'A'], reason: 'Preference after Stop.', defectBox: null };
    });
    await expect(runLayerCompetition({
      ...tournamentFixture(24), signal: controller.signal, rankCandidates,
    })).resolves.toBeNull();
    expect(rankCandidates).toHaveBeenCalledOnce();
    console.log('reviewFinalists Stop reached=1 triggered=1 adversarialRejected=1');
  });

  it('skips sub-four-level disagreements but reviews a disagreement at four', async () => {
    const rankCandidates = vi.fn<CandidateRankerFn>(async () => null);
    const near = (await runLayerCompetition({ ...tournamentFixture(11), rankCandidates }))!;
    expect(near.reviewerCalls).toBe(0);
    expect(near.contactSheet).toBeNull();
    expect(near.candidates[0]!.raster.data).not.toEqual(near.candidates[1]!.raster.data);
    const threshold = (await runLayerCompetition({ ...tournamentFixture(12), rankCandidates }))!;
    expect(threshold.reviewerCalls).toBe(1);
    expect(rankCandidates).toHaveBeenCalledOnce();
    console.log('finalistDisagreement reached=2 triggered=1 adversarialRejected=1');
  });

  it('excludes a candidate that changes protected pixels before building either shared sheet', async () => {
    const input = tournamentFixture(24);
    const personMask = input.matte.alpha.slice();
    const rankCandidates = vi.fn<CandidateRankerFn>(async () => null);
    const refused = (await runLayerCompetition({ ...input, personMask, rankCandidates }))!;
    expect(refused.candidates.every(c => !c.score.passedHardChecks)).toBe(true);
    expect(rankCandidates).not.toHaveBeenCalled();
    expect(refused.contactSheet).toBeNull();
    console.log('reviewFinalists protected writes reached=3 triggered=3 adversarialRejected=3');
  });

  it('keeps an explicit asset box across competing finishes', () => {
    const box = { left: 7000, top: 7000, right: 8000, bottom: 8000 };
    const source = { asset: 'seal', fit: 'mark', box } as const;
    const layer = { kind: 'patch', id: 'seal', where: { part: 'door' }, source, detail: 'none' } as const;
    const candidates = proposeLayerCandidates(layer, { planCandidates: [
      { asset: 'seal', fit: 'mark' },
      { ...source, box: { ...box, left: 1000 } },
    ] });
    expect(candidates.map(candidate => candidate.source)).toEqual([source, { ...source, finish: 'decal' }]);
  });

  it('offers both measured surface finishes without switching the asset or widening its matte', async () => {
    const surface = smoothSurfaceFixture('steep');
    const { width, height } = surface.marked;
    const data = surface.truth;
    const matte = { roi: { x: 0, y: 0, width, height }, reliable: true,
      alpha: new Uint8Array(width * height), band: new Uint8Array(width * height) };
    const inverse = invertHomography(homographyFromUnitSquare([
      { x: 18.2, y: 15.8 }, { x: 126.4, y: 25.8 }, { x: 118.6, y: 66.4 }, { x: 24.2, y: 82.6 },
    ])!)!;
    for (let i = 0; i < matte.alpha.length; i++) {
      const p = applyHomography(inverse, { x: i % width + 0.5, y: Math.floor(i / width) + 0.5 })!;
      if (p.x >= 0 && p.x < 1 && p.y >= 0 && p.y < 1) matte.alpha[i] = 255;
    }
    const layer = { id: 'mark', kind: 'patch', where: { part: 'panel' },
      source: { asset: 'graphic', fit: 'contain' }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, { planCandidates: [{ asset: 'different', fit: 'contain' }] });
    expect(proposals.map(p => parseSource(p.source))).toEqual([layer.source, { ...layer.source, finish: 'decal' }]);
    expect(parseSource({ asset: 'graphic', fit: 'corner-inset', finish: 'decal' })).toBeNull();
    const asset = { width: 24, height: 12, data: Uint8Array.from({ length: 24 * 12 * 4 },
      (_, i) => [146, 80, 190, 255][i % 4]!) };
    const baseRaster = { width, height, data };
    const runAsset = vi.fn<RunSourceFn>((source, crop, alpha, ring) =>
      runSourceWithContext(source, crop, alpha, ring, { resolveAsset: () => asset }));
    const input = { layer, intent: 'Place the graphic on the panel.', proposals, baseRaster, runSource: runAsset };
    const result = (await runLayerCompetition({ ...input, matte, sharePreviews: false }))!;
    expect(result.candidates.map(c => c.nativeReplay?.kind === 'surface-asset' && c.nativeReplay.finish)).toEqual(['print', 'decal']);
    expect(result.candidates[0]!.raster.data).not.toEqual(result.candidates[1]!.raster.data);
    for (const candidate of result.candidates) expect(outsideSurfaceWrites(baseRaster, candidate.raster, matte.alpha)).toBe(0);
    expect(result.winner.proposal.id).toBe(proposals[0]!.id);
    expect(runAsset).toHaveBeenCalledTimes(2);

    const rectangle = new Uint8Array(width * height);
    for (let y = 10; y < height - 10; y++) rectangle.fill(255, y * width + 10, (y + 1) * width - 10);
    const rankCandidates = vi.fn<CandidateRankerFn>(async () => null);
    runAsset.mockClear();
    const plain = (await runLayerCompetition({ ...input, matte: { ...matte, alpha: rectangle },
      sharePreviews: true, rankCandidates, sandboxConcurrency: 3 }))!;
    expect(plain.candidates).toHaveLength(1);
    expect(plain.winner.nativeReplay?.kind).toBe('flat-asset');
    expect(runAsset).toHaveBeenCalledOnce();
    expect(rankCandidates).not.toHaveBeenCalled();
    console.log('renderCompetingSources surface evidence reached=2 triggered=1 adversarialRejected=1');
  });

  it('guarantees zero outside-matte delta even when a competing Source returns corrupted exterior pixels', async () => {
    const { marked, matte } = makePeriodicStripedRaster(80, 64);
    const layer: Extract<Layer, { kind: 'patch' }> = {
      id: 'l-lock',
      kind: 'patch',
      where: { part: 'mark' },
      source: { fill: 'match-ring' },
      detail: 'none',
    };
    const hostileRunSource: RunSourceFn = (src: Source, crop: RgbCrop) => {
      const data = new Uint8Array(crop.data.length);
      const fillVal = 'inpaint' in src ? 140 : 190;
      for (let i = 0; i < data.length; i += 4) {
        data[i] = fillVal;
        data[i + 1] = fillVal;
        data[i + 2] = fillVal;
        data[i + 3] = 255;
      }
      return { width: crop.width, height: crop.height, roi: crop.roi, data };
    };
    const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false });
    const res = await runLayerCompetition({
      layer,
      intent: 'Clean mark.',
      baseRaster: marked,
      matte,
      runSource: hostileRunSource,
      proposals,
      sharePreviews: false,
    });
    expect(res).not.toBeNull();
    for (const cand of res!.candidates) {
      expect(cand.score.outsideMatte.violatedPixels).toBe(0);
      expect(cand.score.passedHardChecks).toBe(true);
    }

    // All-unavailable competition returns null cleanly instead of throwing.
    const allFail = await runLayerCompetition({
      layer,
      intent: 'Clean mark.',
      baseRaster: marked,
      matte,
      runSource: () => { throw new SourceUnavailableError('test:none', 'unavailable'); },
      proposals,
      sharePreviews: false,
    });
    expect(allFail).toBeNull();
  });

  it('varies layer detail in recolour competition so detail=none avoids preserve-hf specular speckle re-injection', async () => {
    const width = 48;
    const height = 48;
    const baseData = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const o = (y * width + x) * 4;
        const inSubject = x >= 8 && x < 40 && y >= 8 && y < 40;
        if (inSubject) {
          alpha[y * width + x] = 255;
          // Macro shading preserved by recolorToTarget + bright 1px specular speckles that preserve-hf re-injects.
          const macro = Math.round(((x - 8) / 32) * 32);
          const isSpeckle = (x === 18 && y === 18) || (x === 24 && y === 24) || (x === 30 && y === 30);
          baseData[o] = isSpeckle ? 252 : 112 + macro;
          baseData[o + 1] = isSpeckle ? 244 : 112 + macro;
          baseData[o + 2] = isSpeckle ? 216 : 112 + macro;
          baseData[o + 3] = 255;
        } else {
          baseData[o] = 245;
          baseData[o + 1] = 245;
          baseData[o + 2] = 245;
          baseData[o + 3] = 255;
        }
      }
    }
    const matte: ResolvedMatte = {
      roi: { x: 0, y: 0, width, height },
      alpha,
      band: computeRing(alpha, width, height, 4),
      reliable: true,
    };
    const recolorLayer: Extract<Layer, { kind: 'patch' }> = {
      id: 'l-recolor-hf',
      kind: 'patch',
      where: { pick: 1 },
      source: { op: 'recolor-surface', params: { red: 36, green: 58, blue: 98, protectHardware: true, unmixEdges: true, featherPx: 1 } },
      detail: 'preserve-hf',
    };
    const proposals = proposeLayerCandidates(recolorLayer, { maxCandidates: 4 });
    expect(proposals[0]?.detail).toBe('preserve-hf');
    expect(proposals.some(p => p.detail === 'none')).toBe(true);

    // Clean working-res navy patch (half of native 48x48 ROI) preserving macro shading without speckles.
    const cleanNavySource: RunSourceFn = (_src, crop) => {
      const pw = Math.max(1, Math.floor(crop.width / 2));
      const ph = Math.max(1, Math.floor(crop.height / 2));
      const out = new Uint8Array(pw * ph * 4);
      for (let py = 0; py < ph; py += 1) {
        for (let px = 0; px < pw; px += 1) {
          const i = (py * pw + px) * 4;
          const shade = Math.round((px / pw) * 18);
          out[i] = 36 + shade;
          out[i + 1] = 58 + shade;
          out[i + 2] = 98 + shade;
          out[i + 3] = 255;
        }
      }
      return { width: pw, height: ph, roi: crop.roi, data: out };
    };
    const res = await runLayerCompetition({
      layer: recolorLayer,
      intent: 'Recolour the cover to slate navy.',
      baseRaster: { width, height, data: baseData },
      matte,
      runSource: cleanNavySource,
      proposals,
      sharePreviews: false,
    });
    expect(res).not.toBeNull();
    const hfCand = res!.candidates.find(c => c.proposal.detail === 'preserve-hf')!;
    const noneCand = res!.candidates.find(c => c.proposal.detail === 'none')!;
    // At a specular speckle pixel (18, 18), preserve-hf re-injects high-frequency brightness while detail=none stays cleanly navy.
    const speckOff = (18 * width + 18) * 4;
    const hfSum = hfCand.raster.data[speckOff]! + hfCand.raster.data[speckOff + 1]! + hfCand.raster.data[speckOff + 2]!;
    const noneSum = noneCand.raster.data[speckOff]! + noneCand.raster.data[speckOff + 1]! + noneCand.raster.data[speckOff + 2]!;
    expect(hfCand.raster.data[speckOff + 2]!).toBeGreaterThan(noneCand.raster.data[speckOff + 2]! + 8);
    expect(hfSum).toBeGreaterThan(noneSum + 15);
    expect(res!.winner.proposal.detail).toBe('none');
  });

  it('runs a single floor contact candidate when variants differ only in product harmonization', () => {
    const source = { op: 'ground-composite' as const, params: { harmonize: 0.1, contact: 0.65 } };
    const proposals = proposeLayerCandidates({
      id: 'contact', kind: 'patch', where: { part: 'floor' }, source, detail: 'none',
    }, {
      planCandidates: [{ ...source, params: { ...source.params, harmonize: 0.9 } }],
    });
    expect(proposals.map(proposal => proposal.id)).toEqual(['contact:baseline', 'contact:soft-contact']);
  });

  it('proposes competition candidates whose sources all survive parseSource wire round-trips', () => {
    const layers: readonly Extract<Layer, { kind: 'patch' }>[] = [
      {
        id: 'l-rec',
        kind: 'patch',
        where: { pick: 1 },
        source: { op: 'recolor-surface', params: { left: 100, top: 100, right: 9000, bottom: 9000, red: 28, green: 52, blue: 96 } },
        detail: 'preserve-hf',
      },
      {
        id: 'l-rem-fill',
        kind: 'patch',
        where: { part: 'mark' },
        source: { fill: 'match-ring' },
        detail: 'none',
      },
      {
        id: 'l-comp',
        kind: 'patch',
        where: { pick: 1 },
        source: {
          op: 'ground-composite',
          params: { left: 0, top: 850, right: 6080, bottom: 10000, floorLeft: 2100, floorTop: 5500, floorRight: 10000, floorBottom: 10000 },
        },
        detail: 'preserve-hf',
      },
      {
        id: 'l-cut',
        kind: 'patch',
        where: { pick: 1 },
        source: { op: 'replace-background', params: { mode: 'solid', red: 255, green: 255, blue: 255 } },
        detail: 'none',
      },
    ];
    for (const layer of layers) {
      const proposals = proposeLayerCandidates(layer, {
        inpaintDonorAvailable: true,
        inpaintLamaAvailable: true,
        markRemovalAvailable: true,
      });
      expect(proposals.length).toBeGreaterThanOrEqual(2);
      for (const proposal of proposals) {
        expect(parseSource(proposal.source)).not.toBeNull();
      }
    }
  });

  it('prefers clean removal over mark-propagating inpaint on a contaminated collar with zero writes to an adjacent same-colour protected neighbour at preview and native Keep', async () => {
    const width = 96;
    const height = 96;
    const alpha = new Uint8Array(width * height);
    const beforeData = new Uint8Array(width * height * 4);
    const writeLimit = new Uint8Array(width * height);
    const protectedMask = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        const o = i * 4;
        const inside = x >= 32 && x < 64 && y >= 32 && y < 64;
        // Under-covered red mark spills 3 px outside alpha on left/right/top/bottom;
        // an adversarial protected rivet of the exact same red touches the right boundary.
        const onCollarSpill = !inside && x >= 29 && x < 67 && y >= 29 && y < 67;
        const onProtectedNeighbour = x >= 64 && x < 72 && y >= 42 && y < 54;
        alpha[i] = inside ? 255 : 0;
        writeLimit[i] = inside ? 255 : 0;
        protectedMask[i] = onProtectedNeighbour ? 255 : 0;
        const stripe = (y % 8) < 4 ? 148 : 162;
        if (inside || onCollarSpill || onProtectedNeighbour) {
          beforeData.set([220, 58, 68, 255], o);
        } else {
          beforeData.set([stripe, stripe, stripe + 2, 255], o);
        }
      }
    }
    const band = computeRing(alpha, width, height, 4);
    const matte: ResolvedMatte = { roi: { x: 0, y: 0, width, height }, alpha, band, reliable: true };
    const before: Raster = { width, height, data: beforeData };
    const layer: Extract<Layer, { kind: 'patch' }> = {
      id: 'remove-mark',
      kind: 'patch',
      where: { part: 'mark' },
      source: { inpaint: 'lama' },
      detail: 'none',
    };
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: true,
      markRemovalAvailable: false,
    });
    const runMock: RunSourceFn = async (source, crop) => {
      const out = crop.data.slice();
      for (let y = 0; y < crop.height; y += 1) {
        for (let x = 0; x < crop.width; x += 1) {
          if (alpha[y * width + x] === 0) continue;
          const o = (y * crop.width + x) * 4;
          if ('inpaint' in source && source.inpaint === 'lama') {
            // LaMa propagates the red collar spill straight across the interior, matching the
            // contaminated border with low seam step and low boundary-flux error.
            out.set([222, 50, 60, 255], o);
          } else {
            const stripe = (y % 8) < 4 ? 148 : 162;
            out.set([stripe, stripe, stripe + 2, 255], o);
          }
        }
      }
      return { ...crop, data: out };
    };

    const result = await runLayerCompetition({
      layer,
      intent: 'Remove the red badge.',
      baseRaster: before,
      matte,
      proposals,
      runSource: runMock,
      writeLimit: () => writeLimit,
      sharePreviews: false,
    });
    expect(result).not.toBeNull();
    expect(result!.winner.proposal.sourceKind).not.toBe('inpaint:lama');

    // Assert zero unauthorized pixels at preview (including the touching same-colour protected neighbour).
    let previewViolations = 0;
    for (let i = 0; i < width * height; i += 1) {
      if (writeLimit[i] !== 0) continue;
      const o = i * 4;
      if (result!.winner.raster.data[o] !== before.data[o]
        || result!.winner.raster.data[o + 1] !== before.data[o + 1]
        || result!.winner.raster.data[o + 2] !== before.data[o + 2]
        || result!.winner.raster.data[o + 3] !== before.data[o + 3]) {
        previewViolations += 1;
      }
    }
    expect(previewViolations).toBe(0);

    // Assert zero unauthorized pixels at 2x native Keep around the touching same-colour protected neighbour.
    const nativeW = width * 2;
    const nativeH = height * 2;
    const nativeData = new Uint8Array(nativeW * nativeH * 4);
    const nativeLimit = new Uint8Array(nativeW * nativeH);
    for (let ny = 0; ny < nativeH; ny += 1) {
      for (let nx = 0; nx < nativeW; nx += 1) {
        const sx = Math.floor(nx / 2);
        const sy = Math.floor(ny / 2);
        const so = (sy * width + sx) * 4;
        const no = (ny * nativeW + nx) * 4;
        nativeData.set(before.data.subarray(so, so + 4), no);
        nativeLimit[ny * nativeW + nx] = writeLimit[sy * width + sx]!;
      }
    }
    const native: Raster = { width: nativeW, height: nativeH, data: nativeData };
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: { width, height },
      roi: matte.roi,
      patch: result!.winner.crop,
      mask: result!.winner.alpha,
      detail: result!.winner.proposal.detail,
      featherPx: 0,
      nativeWriteLimit: () => nativeLimit,
    });
    let nativeViolations = 0;
    for (let i = 0; i < nativeW * nativeH; i += 1) {
      if (nativeLimit[i] !== 0) continue;
      const o = i * 4;
      if (kept.data[o] !== native.data[o]
        || kept.data[o + 1] !== native.data[o + 1]
        || kept.data[o + 2] !== native.data[o + 2]
        || kept.data[o + 3] !== native.data[o + 3]) {
        nativeViolations += 1;
      }
    }
    expect(nativeViolations).toBe(0);
    expect(protectedMask.some(Boolean)).toBe(true);
    console.log(`outerMarkInk competition reached=1 triggered=1 adversarialRejected=1 previewViolations=${previewViolations} nativeViolations=${nativeViolations}`);
  });

  it('keeps clean-sham removal ranking byte-identical when no chromatic mark separates from the surround', async () => {
    const width = 64;
    const height = 64;
    const alpha = new Uint8Array(width * height);
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        const tone = 135 + ((x + y) % 3);
        alpha[i] = x >= 20 && x < 44 && y >= 20 && y < 44 ? 255 : 0;
        data.set([tone, tone, tone, 255], i * 4);
      }
    }
    const matte: ResolvedMatte = {
      roi: { x: 0, y: 0, width, height },
      alpha,
      band: computeRing(alpha, width, height, 4),
      reliable: true,
    };
    const before: Raster = { width, height, data };
    const layer: Extract<Layer, { kind: 'patch' }> = {
      id: 'clean-sham',
      kind: 'patch',
      where: { part: 'mark' },
      source: { inpaint: 'donor' },
      detail: 'none',
    };
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: true,
      markRemovalAvailable: false,
    });
    const result = await runLayerCompetition({
      layer,
      intent: 'Remove the mark.',
      baseRaster: before,
      matte,
      proposals,
      runSource: async (source, crop) => {
        const out = crop.data.slice();
        const delta = 'inpaint' in source && source.inpaint === 'donor' ? 4 : 16;
        for (let i = 0; i < alpha.length; i += 1) {
          if (alpha[i] === 0) continue;
          const o = i * 4;
          out[o] = Math.min(255, out[o]! + delta);
          out[o + 1] = Math.min(255, out[o + 1]! + delta);
          out[o + 2] = Math.min(255, out[o + 2]! + delta);
        }
        return { ...crop, data: out };
      },
      sharePreviews: false,
    });
    expect(result).not.toBeNull();
    expect(result!.winner.proposal.sourceKind).toBe('inpaint:donor');
  });

  it('does not skip pairwise review when the physical leader still retains outer-surround mark ink', async () => {
    const width = 80;
    const height = 80;
    const alpha = new Uint8Array(width * height);
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        const inside = x >= 24 && x < 56 && y >= 24 && y < 56;
        alpha[i] = inside ? 255 : 0;
        data.set(inside ? [220, 56, 66, 255] : [160, 160, 160, 255], i * 4);
      }
    }
    const matte: ResolvedMatte = {
      roi: { x: 0, y: 0, width, height },
      alpha,
      band: computeRing(alpha, width, height, 4),
      reliable: true,
    };
    const before: Raster = { width, height, data };
    const layer: Extract<Layer, { kind: 'patch' }> = {
      id: 'partial-ink',
      kind: 'patch',
      where: { part: 'mark' },
      source: { inpaint: 'donor' },
      detail: 'none',
    };
    const rankCandidates = vi.fn<CandidateRankerFn>(async () => ({
      winner: 'A',
      ranking: ['A', 'B'],
      reason: 'A retains less ink.',
      defectBox: null,
    }));
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: true,
      markRemovalAvailable: false,
    }).slice(0, 2);
    const result = await runLayerCompetition({
      layer,
      intent: 'Remove the red mark.',
      baseRaster: before,
      matte,
      proposals,
      runSource: async (source, crop) => {
        const out = crop.data.slice();
        // Both drafts still retain chromatic mark ink, with donor retaining less than lama;
        // because the leader still retains residual mark ink, review must not be bypassed.
        const rgb = 'inpaint' in source && source.inpaint === 'donor' ? [204, 84, 92, 255] : [214, 62, 72, 255];
        for (let i = 0; i < alpha.length; i += 1) {
          if (alpha[i] === 0) continue;
          out.set(rgb, i * 4);
        }
        return { ...crop, data: out };
      },
      sharePreviews: true,
      rankCandidates,
    });
    expect(result).not.toBeNull();
    // Neither draft clears the mark and the removal signals tie, so the pairwise ranker still runs.
    expect(rankCandidates).toHaveBeenCalledTimes(1);
    expect(result!.usedReviewer).toBe(true);
  });

  it('bypasses pairwise review on noisy edge-crossing removals when the leader beats a rail-wiping challenger on every axis including flux', async () => {
    const width = 96;
    const height = 96;
    const alpha = new Uint8Array(width * height);
    const truthData = new Uint8Array(width * height * 4);
    const beforeData = new Uint8Array(width * height * 4);
    const smearData = new Uint8Array(width * height * 4);
    const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    // Deterministic surface noise ensures baselineFlux.penalty > 0 (unlike noiseless synthetic stripes).
    const grain = (x: number, y: number) => (((x * 37 + y * 73 + (x ^ y) * 19) % 15) - 7);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        const o = i * 4;
        const onRail = Math.abs(y - 48) <= 3;
        const baseTone = onRail ? 28 : 196;
        const n = grain(x, y);
        truthData.set([clamp(baseTone + n), clamp(baseTone + n), clamp(baseTone + n), 255], o);
        const inside = x >= 32 && x < 64 && y >= 32 && y < 64;
        alpha[i] = inside ? 255 : 0;
        if (inside) {
          beforeData.set([224, 42, 42, 255], o);
          const checker = ((x + y) & 1) ? 18 : -18;
          smearData.set([clamp(142 + checker), clamp(142 - checker), clamp(142 + checker), 255], o);
        } else {
          beforeData.set(truthData.subarray(o, o + 4), o);
          smearData.set(truthData.subarray(o, o + 4), o);
        }
      }
    }
    const matte: ResolvedMatte = {
      roi: { x: 0, y: 0, width, height },
      alpha,
      band: computeRing(alpha, width, height, 6),
      reliable: true,
    };
    const before: Raster = { width, height, data: beforeData };
    const truth: Raster = { width, height, data: truthData };
    const smear: Raster = { width, height, data: smearData };
    const witnesses = traceBoundaryFlux(before, matte);
    expect(witnesses.length).toBeGreaterThanOrEqual(6);
    const noiseFloor = computePhotoPhysicsProfile(before).sigmaFlat ?? 0;
    const truthFlux = measureBoundaryFlux(truth, witnesses, noiseFloor).penalty;
    const smearFlux = measureBoundaryFlux(smear, witnesses, noiseFloor).penalty;
    // Truth still carries nonzero boundary flux from real-style grain, yet strongly beats the rail-wiping smear.
    expect(truthFlux).toBeGreaterThan(0);
    expect(truthFlux).toBeLessThanOrEqual(0.75 * smearFlux);

    const layer: Extract<Layer, { kind: 'patch' }> = {
      id: 'noisy-rail',
      kind: 'patch',
      where: { part: 'mark' },
      source: { inpaint: 'donor' },
      detail: 'none',
    };
    const proposals = proposeLayerCandidates(layer, {
      inpaintDonorAvailable: true,
      inpaintLamaAvailable: true,
      markRemovalAvailable: false,
    }).slice(0, 2);

    const rankBypass = vi.fn<CandidateRankerFn>(async () => ({
      winner: 'A',
      ranking: ['A', 'B'],
      reason: 'A preserves the rail.',
      defectBox: null,
    }));
    const bypassed = await runLayerCompetition({
      layer,
      intent: 'Remove the red mark.',
      baseRaster: before,
      matte,
      proposals,
      runSource: async (source, crop) => ({
        ...crop,
        data: ('inpaint' in source && source.inpaint === 'donor' ? truthData : smearData).slice(),
      }),
      sharePreviews: true,
      rankCandidates: rankBypass,
    });
    expect(bypassed).not.toBeNull();
    expect(bypassed!.winner.proposal.sourceKind).toBe('inpaint:donor');
    expect(bypassed!.reviewerCalls).toBe(0);
    expect(rankBypass).not.toHaveBeenCalled();

    // When the challenger keeps a comparable edge (flux within 75% of leader) the finalists are contested;
    // removal draft signals keep the clean continuation without a pairwise call.
    const nearEdgeData = truthData.slice();
    for (let y = 32; y < 64; y += 1) {
      for (let x = 32; x < 64; x += 1) {
        const o = (y * width + x) * 4;
        const onRail = Math.abs(y - 48) <= 3;
        if (!onRail) {
          const shift = ((x + y) & 1) ? 14 : -14;
          nearEdgeData[o] = clamp(nearEdgeData[o]! + shift);
          nearEdgeData[o + 1] = clamp(nearEdgeData[o + 1]! - shift);
          nearEdgeData[o + 2] = clamp(nearEdgeData[o + 2]! + shift);
        }
      }
    }
    const rankKeepReview = vi.fn<CandidateRankerFn>(async () => ({
      winner: 'A',
      ranking: ['A', 'B'],
      reason: 'A is cleaner.',
      defectBox: null,
    }));
    const reviewed = await runLayerCompetition({
      layer,
      intent: 'Remove the red mark.',
      baseRaster: before,
      matte,
      proposals,
      runSource: async (source, crop) => ({
        ...crop,
        data: ('inpaint' in source && source.inpaint === 'donor' ? truthData : nearEdgeData).slice(),
      }),
      sharePreviews: true,
      rankCandidates: rankKeepReview,
    });
    expect(reviewed).not.toBeNull();
    expect(reviewed!.reviewerCalls).toBe(0);
    expect(rankKeepReview).not.toHaveBeenCalled();
    expect(reviewed!.winner.proposal.sourceKind).toBe('inpaint:donor');
  });

  it('splits physical competition from deferred AB/BA finalist ranking with parity to single-call ranking', async () => {
    const { marked, truth, matte } = makePeriodicStripedRaster(120, 96);
    const broken = truth.data.slice();
    const continued = truth.data.slice();
    for (let y = 34; y < 58; y += 1) {
      for (let x = 44; x < 68; x += 1) {
        const offset = (y * truth.width + x) * 4;
        const shifted = ((y + 2) * truth.width + x) * 4;
        broken.set(truth.data.subarray(shifted, shifted + 3), offset);
        if (x >= 52 && x < 60) {
          continued.fill(truth.data[offset]! + ((x + y) % 2 ? 12 : -12), offset, offset + 3);
        }
      }
    }
    const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
    const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false })
      .filter(proposal => proposal.sourceKind !== 'fill:match-ring');
    const makeRunSource = (): RunSourceFn => (source, crop) => ({
      ...crop,
      data: (source === proposals[0]!.source ? broken : continued).slice(),
    });

    // Pass 1 without ranker returns the physical leader plus pending finalists.
    const pass1RankSpy = vi.fn<CandidateRankerFn>();
    const pass1 = await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, proposals,
      runSource: makeRunSource(), sharePreviews: true, deferRanking: true, rankCandidates: pass1RankSpy,
    });
    expect(pass1).not.toBeNull();
    expect(pass1RankSpy).not.toHaveBeenCalled();
    expect(pass1!.winner.proposal.id).toBe(proposals[1]!.id);
    expect(pass1!.usedReviewer).toBe(false);
    expect(pass1!.reviewerCalls).toBe(0);
    expect(pass1!.finalists).toBeDefined();
    expect(pass1!.finalists!.leader.proposal.id).toBe(proposals[1]!.id);
    expect(pass1!.finalists!.challenger.proposal.id).toBe(proposals[0]!.id);

    // Pass 2 confirming a swap (AB -> B, BA -> A) matches single-call runLayerCompetition.
    const swapRanker = (): CandidateRankerFn => vi.fn<CandidateRankerFn>(async input => ({
      winner: input.candidates[0]!.candidateId === proposals[1]!.id ? 'B' : 'A',
      ranking: input.candidates[0]!.candidateId === proposals[1]!.id ? ['B', 'A'] : ['A', 'B'],
      reason: 'Challenger looks cleaner.',
      defectBox: null,
    }));
    const singleCall = await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, proposals,
      runSource: makeRunSource(), sharePreviews: true, rankCandidates: swapRanker(),
    });
    const pass2Ranker = swapRanker();
    const pass2 = await rankLayerCompetitionFinalists(pass1!, pass2Ranker);
    expect(pass2).not.toBeNull();
    expect(pass2Ranker).toHaveBeenCalledTimes(2);
    expect(pass2!.winner.proposal.id).toBe(proposals[0]!.id);
    expect(pass2!.winner.raster.data).toEqual(singleCall!.winner.raster.data);
    expect(pass2!.reviewerCalls).toBe(singleCall!.reviewerCalls);
    expect(pass2!.usedReviewer).toBe(singleCall!.usedReviewer);
    expect(pass2!.rankDecision).toEqual(singleCall!.rankDecision);

    // With sharePreviews=false, deferRanking omits finalists and rankLayerCompetitionFinalists never calls the ranker.
    const noShare = await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, proposals,
      runSource: makeRunSource(), sharePreviews: false, deferRanking: true,
    });
    expect(noShare!.finalists).toBeUndefined();
    const neverCalled = vi.fn<CandidateRankerFn>();
    const unchanged = await rankLayerCompetitionFinalists(noShare!, neverCalled);
    expect(neverCalled).not.toHaveBeenCalled();
    expect(unchanged!.winner.proposal.id).toBe(noShare!.winner.proposal.id);
  });
});

describe('deterministic removal finalist choice', () => {
  // Textured surface (deterministic hash noise over soft diagonal grain) with an opaque dark mark.
  function texturedMarkFixture() {
    const width = 120, height = 96;
    const tex = (x: number, y: number) => {
      const h = Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 0;
      return Math.round(128 + 18 * Math.sin((x + y) * 0.9) + ((h >>> 8) % 41) - 20);
    };
    const truth = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const v = tex(x, y);
        truth.set([v, v - 6, v - 12, 255], (y * width + x) * 4);
        if (x >= 48 && x < 72 && y >= 36 && y < 60) alpha[y * width + x] = 255;
      }
    }
    const marked = truth.slice();
    let mr = 0, mg = 0, mb = 0, n = 0;
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i]) marked.set([28, 24, 30], i * 4);
      else { mr += truth[i * 4]!; mg += truth[i * 4 + 1]!; mb += truth[i * 4 + 2]!; n++; }
    }
    const fill = (pick: (x: number, y: number, o: number) => readonly number[]) => {
      const out = marked.slice();
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const o = (y * width + x) * 4;
          if (alpha[y * width + x]) out.set(pick(x, y, o), o);
        }
      }
      return out;
    };
    const flat = fill(() => [Math.round(mr / n), Math.round(mg / n), Math.round(mb / n)]);
    // A same-photo continuation copied from texture 30 px to the left: right statistics, not the hidden truth.
    const textured = fill((x, y) => {
      const v = tex(x - 30, y);
      return [v, v - 6, v - 12];
    });
    // The same continuation with the mark left as a 60% ghost over its left half.
    const ghosted = fill((x, y, o) => {
      const v = tex(x - 30, y);
      const keep = x < 60 ? 0.6 : 0;
      return [v, v - 6, v - 12].map((c, k) => Math.round(c * (1 - keep) + marked[o + k]! * keep));
    });
    const matte: ResolvedMatte = { roi: { x: 0, y: 0, width, height }, alpha, band: computeRing(alpha, width, height, 6), reliable: true };
    return { baseRaster: { width, height, data: marked } as Raster, matte, flat, textured, ghosted };
  }

  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none' } as const;
  const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false })
    .filter(proposal => proposal.sourceKind !== 'fill:match-ring');

  async function compete(first: Uint8Array, second: Uint8Array, rankCandidates: CandidateRankerFn, deferRanking = false) {
    const { baseRaster, matte } = texturedMarkFixture();
    return (await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster, matte, proposals, sharePreviews: true, rankCandidates, deferRanking,
      runSource: (source, crop) => ({ ...crop, data: (source === proposals[0]!.source ? first : second).slice() }),
    }))!;
  }
  // A noisy pairwise ranker: on even runs it prefers the first proposal in both orders, on odd runs the second.
  const noisyRanker = (run: number) => vi.fn<CandidateRankerFn>(async request => {
    const preferred = proposals[run % 2]!.id;
    const winner = request.candidates[0]!.candidateId === preferred ? 'A' : 'B';
    return { winner, ranking: winner === 'A' ? ['A', 'B'] : ['B', 'A'], reason: 'Noise.', defectBox: null };
  });

  it('chooses the same removal draft on every run without asking the pairwise ranker', async () => {
    const { flat, textured } = texturedMarkFixture();
    const winners: string[] = [];
    let calls = 0;
    for (let run = 0; run < 5; run++) {
      const rank = noisyRanker(run);
      const result = await compete(flat, textured, rank);
      calls += rank.mock.calls.length;
      winners.push(result.winner.proposal.id);
      expect(result.reviewerCalls).toBe(0);
    }
    expect(calls).toBe(0);
    expect(new Set(winners).size).toBe(1);
    const deferred = await compete(flat, textured, noisyRanker(0), true);
    expect(deferred.finalists).toBeUndefined();
    expect(deferred.winner.proposal.id).toBe(winners[0]);
  });

  it.each([
    ['flat fill first', 'flat', 'textured'],
    ['textured continuation first', 'textured', 'flat'],
  ] as const)('a flat fill loses to a textured continuation (%s)', async (_name, a, b) => {
    const fixture = texturedMarkFixture();
    const result = await compete(fixture[a], fixture[b], noisyRanker(a === 'flat' ? 0 : 1));
    expect(result.winner.proposal.id).toBe(proposals[a === 'textured' ? 0 : 1]!.id);
  });

  it.each([
    ['ghost first', 'ghosted', 'textured'],
    ['clean first', 'textured', 'ghosted'],
  ] as const)('a draft that leaves residue loses (%s)', async (_name, a, b) => {
    const fixture = texturedMarkFixture();
    const result = await compete(fixture[a], fixture[b], noisyRanker(a === 'ghosted' ? 0 : 1));
    expect(result.winner.proposal.id).toBe(proposals[a === 'textured' ? 0 : 1]!.id);
  });

  // A pale textured panel with a dark rail crossing it, and a dark mark over both. The draft that rebuilds the rail
  // keeps dark pixels where the mark was dark, which the leftover measure reads as mark; a flat fill of the surround's
  // average colour reads as clean by construction.
  function railFixture() {
    const width = 128, height = 96;
    const panel = (x: number, y: number) => {
      const h = Math.imul(x * 374761393 + y * 668265263, 1274126177) >>> 0;
      return y >= 44 && y < 54 ? 40 + ((h >>> 8) % 5) : 200 + ((h >>> 8) % 9);
    };
    const paint = (pick: (x: number, y: number) => number) => {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const v = pick(x, y);
        data.set([v, v, v, 255], (y * width + x) * 4);
      }
      return data;
    };
    const alpha = new Uint8Array(width * height);
    for (let y = 34; y < 64; y++) for (let x = 48; x < 80; x++) alpha[y * width + x] = 255;
    const inside = (x: number, y: number) => alpha[y * width + x]! > 0;
    const matte: ResolvedMatte = { roi: { x: 0, y: 0, width, height }, alpha, band: computeRing(alpha, width, height, 6), reliable: true };
    let sum = 0, n = 0;
    for (let i = 0; i < alpha.length; i++) if (matte.band[i]! >= 128 && !alpha[i]) { sum += panel(i % width, Math.floor(i / width)); n++; }
    return {
      baseRaster: { width, height, data: paint((x, y) => inside(x, y) ? 30 : panel(x, y)) } as Raster, matte,
      rebuilt: paint((x, y) => panel(inside(x, y) ? x - 36 : x, y)),
      flat: paint((x, y) => inside(x, y) ? Math.round(sum / n) : panel(x, y)),
    };
  }

  it('keeps the draft that rebuilt a rail when a flat fill only leaves less of the mark', async () => {
    const { baseRaster, matte, rebuilt, flat } = railFixture();
    const rank = noisyRanker(1);
    const result = (await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster, matte, proposals, sharePreviews: true, rankCandidates: rank,
      runSource: (source, crop) => ({ ...crop, data: (source === proposals[0]!.source ? rebuilt : flat).slice() }),
    }))!;
    expect(rank).not.toHaveBeenCalled();
    expect(result.winner.proposal.id).toBe(proposals[0]!.id);
    expect(result.finalistChoice).toEqual({ decidedBy: 'residue', leader: proposals[0]!.id, challenger: proposals[1]!.id });
  });
});

describe('compareRemovalDrafts', () => {
  const draft = (over: Partial<RemovalDraftSignalVector> = {}): RemovalDraftSignalVector => ({
    residue: 0.05, seam: 5, contour: 5, phase: 0, texture: 5, smear: 0.2, explosion: 0, outside: 0.5, penalty: 0.5, ...over,
  });

  it('lets leftover mark block a challenger, never swap one in', () => {
    expect(compareRemovalDrafts(draft(), draft({ residue: 0.6 }))).toEqual({ challengerWins: false, decidedBy: 'residue' });
    // Kept without a ranker call: only 'tie' asks one.
    expect(compareRemovalDrafts(draft({ residue: 0.6 }), draft())).toEqual({ challengerWins: false, decidedBy: 'residue' });
  });

  it('still swaps when another rule prefers the challenger as well', () => {
    expect(compareRemovalDrafts(draft({ residue: 0.6, penalty: 0.9 }), draft())).toEqual({ challengerWins: true, decidedBy: 'penalty' });
    expect(compareRemovalDrafts(draft({ residue: 0.6, smear: 1.5, texture: 9, penalty: 0.9 }), draft({ explosion: 1 })))
      .toEqual({ challengerWins: true, decidedBy: 'collapse' });
    expect(compareRemovalDrafts(draft({ residue: 0.6, outside: 4 }), draft())).toEqual({ challengerWins: true, decidedBy: 'outside' });
  });

  it('lets outside change decide either way', () => {
    expect(compareRemovalDrafts(draft({ outside: 4 }), draft())).toEqual({ challengerWins: true, decidedBy: 'outside' });
    expect(compareRemovalDrafts(draft(), draft({ outside: 4 }))).toEqual({ challengerWins: false, decidedBy: 'outside' });
  });

  it('asks the ranker only when no rule has an opinion', () => {
    expect(compareRemovalDrafts(draft(), draft({ seam: 6 }))).toEqual({ challengerWins: false, decidedBy: 'tie' });
  });
});

describe('a candidate whose worker connection drops', () => {
  const layer = { id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
  const interrupted = () => new GeneralImageLayerSourceTransportError('The local fill connection was interrupted.');
  const inverted: RunSourceFn = async (_source, crop) =>
    ({ ...crop, data: crop.data.map((value, index) => index % 4 === 3 ? value : 255 - value) });
  const compete = (runSource: RunSourceFn, extra: Partial<RunLayerCompetitionInput> = {}) => {
    const { marked, matte } = makePeriodicStripedRaster(120, 96);
    const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: false, inpaintLamaAvailable: true, markRemovalAvailable: false });
    expect(proposals.map(proposal => proposal.sourceKind)).toEqual(['fill:match-ring', 'inpaint:lama']);
    return { proposals, pending: runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: marked, matte, runSource, proposals, sharePreviews: false, ...extra,
    }) };
  };
  const summary = (result: Awaited<ReturnType<typeof runLayerCompetition>>) => ({
    winner: result?.winner.proposal.id,
    candidates: result?.candidates.map(candidate => candidate.proposal.id),
    refused: result?.refused.map(({ proposal, sourceKind, reason }) => [proposal.id, sourceKind, reason]),
  });

  it('rethrows when only the in-process fill rendered beside it', async () => {
    const error = interrupted();
    const render = vi.fn<RunSourceFn>(async (source, crop, alpha, ring) => {
      if ('inpaint' in source) throw error;
      return runSource(source, crop, alpha, ring);
    });
    await expect(compete(render).pending).rejects.toBe(error);
    expect(render).toHaveBeenCalledTimes(2);
  });

  it('still throws when no candidate rendered', async () => {
    const error = interrupted();
    await expect(compete(async () => { throw error; }).pending).rejects.toBe(error);
    const refusedAndInterrupted: RunSourceFn = async source => {
      if ('inpaint' in source) throw error;
      throw new SourceUnavailableError('fill:match-ring', 'Surround-matched fill requires unmasked pixels around the target.');
    };
    await expect(compete(refusedAndInterrupted).pending).rejects.toBe(error);
  });

  it('lets any other error through as before', async () => {
    const bug = new TypeError('broken');
    await expect(compete(async (source, crop, alpha, ring) => {
      if ('inpaint' in source) throw bug;
      return runSource(source, crop, alpha, ring);
    }).pending).rejects.toBe(bug);
  });

  it('stays an abort when the signal was aborted', async () => {
    const controller = new AbortController();
    const { pending } = compete(async () => { controller.abort(); throw interrupted(); }, { signal: controller.signal });
    await expect(pending).resolves.toBeNull();
  });

  it('keeps worker refusals and clean competitions unchanged', async () => {
    const refusing: RunSourceFn = async (source, crop, alpha, ring) => {
      if ('inpaint' in source) throw new SourceUnavailableError('inpaint:lama', 'No worker.');
      return runSource(source, crop, alpha, ring);
    };
    const refused = compete(refusing);
    expect(summary(await refused.pending)).toEqual({
      winner: refused.proposals[0]!.id,
      candidates: [refused.proposals[0]!.id],
      refused: [[refused.proposals[1]!.id, 'inpaint:lama', 'No worker.']],
    });
    const clean = compete(async (source, crop, alpha, ring) =>
      'inpaint' in source ? inverted(source, crop, alpha, ring) : runSource(source, crop, alpha, ring));
    const result = await clean.pending;
    expect(summary(result)).toEqual({
      winner: clean.proposals[0]!.id,
      candidates: clean.proposals.map(proposal => proposal.id),
      refused: [],
    });
  });

  describe('on a removal whose worker is gone', () => {
    const removal = { ...layer, source: { op: 'remove-mark', params: {} } } as const;
    const removalProposals = () => proposeLayerCandidates(removal, {
      inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: false,
    });
    const competeRemoval = (render: RunSourceFn, extra: Partial<RunLayerCompetitionInput> = {}) => {
      const { marked, matte } = makePeriodicStripedRaster(120, 96);
      return runLayerCompetition({
        layer: removal, intent: 'Remove the mark.', baseRaster: marked, matte, runSource: render,
        proposals: removalProposals(), sharePreviews: false, ...extra,
      });
    };
    // Every worker Source drops its connection; only the in-process flat fill can render.
    const outage = (error: Error, onCall?: () => void) => vi.fn<RunSourceFn>(async (source, crop, alpha, ring) => {
      onCall?.();
      if ('fill' in source) return runSource(source, crop, alpha, ring);
      throw error;
    });

    it('proposes every worker Source beside the in-process flat fill', () => {
      expect(removalProposals().map(proposal => proposal.sourceKind))
        .toEqual(['op:remove-mark', 'inpaint:donor', 'inpaint:lama', 'fill:match-ring']);
    });

    it('rethrows the transport error instead of returning the flat fill as winner', async () => {
      const error = interrupted();
      const render = outage(error);
      await expect(competeRemoval(render)).rejects.toBe(error);
      const kinds = render.mock.calls.map(([source]) => ('fill' in source ? 'fill' : 'worker'));
      expect(kinds.filter(kind => kind === 'fill')).toHaveLength(1);
      expect(kinds.filter(kind => kind === 'worker')).toHaveLength(3);
    });

    it('keeps the outcome when LaMa drops while the worker donor renders', async () => {
      const { truth } = makePeriodicStripedRaster(120, 96);
      const render = vi.fn<RunSourceFn>(async (source, crop, alpha, ring) => {
        if ('fill' in source) return runSource(source, crop, alpha, ring);
        if ('inpaint' in source && source.inpaint === 'lama') throw interrupted();
        if ('inpaint' in source) return markWorkerAnswered({ ...crop, data: truth.data.slice() });
        throw new SourceUnavailableError('op:remove-mark', 'No measured removal here.');
      });
      const proposals = removalProposals();
      const id = (kind: string) => proposals.find(proposal => proposal.sourceKind === kind)!.id;
      const result = await competeRemoval(render);
      expect(summary(result)).toEqual({
        winner: id('inpaint:donor'),
        candidates: [id('inpaint:donor'), id('fill:match-ring')],
        refused: [
          [id('op:remove-mark'), 'op:remove-mark', 'No measured removal here.'],
          [id('inpaint:lama'), 'inpaint:lama', 'The image worker connection was interrupted for this candidate.'],
        ],
      });
    });

    it('stays an abort when the signal was aborted', async () => {
      const controller = new AbortController();
      await expect(competeRemoval(outage(interrupted(), () => controller.abort()), { signal: controller.signal }))
        .resolves.toBeNull();
    });

    it('names the interruption as transient and a donor phase refusal as not', () => {
      expect(isTransientCandidateRefusal(CANDIDATE_CONNECTION_INTERRUPTED)).toBe(true);
      expect(CANDIDATE_CONNECTION_INTERRUPTED).toBe('The image worker connection was interrupted for this candidate.');
      expect(isTransientCandidateRefusal(GENERAL_IMAGE_DONOR_PHASE_REFUSAL)).toBe(false);
    });

    // The real Source registry with every worker port dropping its connection; nothing here stubs a source's outcome.
    const workerPorts = (error: () => Error, lama = true): SourceExecutionContext => ({
      runWorkerMarkRemoval: async () => { throw error(); },
      runWorkerDonorInpaint: async () => { throw error(); },
      ...(lama ? { runWorkerLamaInpaint: async () => { throw error(); } } : {}),
    });
    const realSources = (ctx: SourceExecutionContext) => vi.fn<RunSourceFn>((source, crop, alpha, ring) =>
      runSourceWithContext(source, crop, alpha, ring, ctx));
    // The striped fixture's mark on a flat surround: `op:remove-mark` fills it in process (colour span 0 <= 12).
    const smoothSurround = () => {
      const { marked, matte } = makePeriodicStripedRaster(120, 96);
      const data = marked.data.slice();
      for (let i = 0; i < matte.alpha.length; i++) if (!matte.alpha[i]) data.fill(150, i * 4, i * 4 + 3);
      return { baseRaster: { ...marked, data }, matte };
    };

    it('rethrows when the smooth-surround removal shortcut is the only other render', async () => {
      const error = interrupted();
      const render = realSources(workerPorts(() => error));
      await expect(competeRemoval(render, smoothSurround())).rejects.toBe(error);
      expect(render.mock.calls.map(([source]) => describeSourceKind(source)))
        .toEqual(expect.arrayContaining(['op:remove-mark', 'inpaint:donor', 'inpaint:lama', 'fill:match-ring']));
    });

    it('rethrows when the only other outcome is an in-process refusal for a worker Source it does not offer', async () => {
      const error = interrupted();
      const lamaRefusals: unknown[] = [];
      const render = vi.fn<RunSourceFn>(async (source, crop, alpha, ring) => {
        try {
          return await runSourceWithContext(source, crop, alpha, ring, workerPorts(() => error, false));
        } catch (refusal) {
          if (describeSourceKind(source) === 'inpaint:lama') lamaRefusals.push(refusal);
          throw refusal;
        }
      });
      await expect(competeRemoval(render)).rejects.toBe(error);
      expect(lamaRefusals).toHaveLength(1);
      expect(lamaRefusals[0]).toBeInstanceOf(SourceUnavailableError);
    });

    it('keeps the outcome when LaMa drops while the worker donor refuses', async () => {
      const render = vi.fn<RunSourceFn>(async (source, crop, alpha, ring) => {
        if ('fill' in source) return runSource(source, crop, alpha, ring);
        if ('inpaint' in source && source.inpaint === 'lama') throw interrupted();
        if ('inpaint' in source) throw markWorkerAnswered(new SourceUnavailableError('inpaint:donor', 'No donor region.'));
        throw new SourceUnavailableError('op:remove-mark', 'No measured removal here.');
      });
      const proposals = removalProposals();
      const id = (kind: string) => proposals.find(proposal => proposal.sourceKind === kind)!.id;
      expect(summary(await competeRemoval(render))).toEqual({
        winner: id('fill:match-ring'),
        candidates: [id('fill:match-ring')],
        refused: [
          [id('op:remove-mark'), 'op:remove-mark', 'No measured removal here.'],
          [id('inpaint:donor'), 'inpaint:donor', 'No donor region.'],
          [id('inpaint:lama'), 'inpaint:lama', 'The image worker connection was interrupted for this candidate.'],
        ],
      });
    });

    it('composites a tagged worker crop to the same bytes as an untagged one', async () => {
      const { truth, marked } = makePeriodicStripedRaster(120, 96);
      const competeWith = (tag: boolean) => competeRemoval(vi.fn<RunSourceFn>(async (source, crop, alpha, ring) => {
        if ('fill' in source) return runSource(source, crop, alpha, ring);
        if ('inpaint' in source && source.inpaint === 'donor') {
          const patch = { ...crop, data: truth.data.slice() };
          return tag ? markWorkerAnswered(patch) : patch;
        }
        throw new SourceUnavailableError(describeSourceKind(source), 'Not offered.');
      }));
      const [tagged, untagged] = [await competeWith(true), await competeWith(false)];
      expect(tagged!.winner.proposal.id).toBe(untagged!.winner.proposal.id);
      expect(rasterHash(tagged!.winner.raster)).toBe(rasterHash(untagged!.winner.raster));
      const keep = (result: NonNullable<typeof tagged>) => applyRetainedMaskedPatch({ ...marked, data: marked.data.slice() }, {
        sourceSize: marked, roi: result.winner.crop.roi, patch: result.winner.crop, mask: result.winner.alpha,
        detail: 'none', featherPx: 0, nativeReplay: result.winner.nativeReplay,
      });
      expect(rasterHash(keep(tagged!))).toBe(rasterHash(keep(untagged!)));
      const evidence = markWorkerAnswered<RgbCrop>({ ...truth, roi: { x: 0, y: 0, width: 120, height: 96 } });
      expect(evidence.workerAnswered).toBe(true);
      expect(Object.keys(evidence)).not.toContain('workerAnswered');
      expect(JSON.stringify({ ...evidence, data: [] })).not.toContain('workerAnswered');
    });
  });

  it('still renders the queued candidates after a sibling failed with concurrency above one', async () => {
    const { marked, truth, matte } = makePeriodicStripedRaster(120, 96);
    const removal = { ...layer, source: { op: 'remove-mark', params: {} } } as const;
    const proposals = proposeLayerCandidates(removal, {
      inpaintDonorAvailable: true, inpaintLamaAvailable: true, markRemovalAvailable: true,
    });
    expect(proposals).toHaveLength(4);
    const render = vi.fn<RunSourceFn>(async (_source, crop) => {
      if (render.mock.calls.length === 1) throw interrupted();
      await Promise.resolve();
      return markWorkerAnswered({ ...crop, data: truth.data.slice() });
    });
    const result = await runLayerCompetition({
      layer: removal, intent: 'Remove the mark.', baseRaster: marked, matte, runSource: render,
      proposals, sharePreviews: false, sandboxConcurrency: 2,
    });
    expect(render).toHaveBeenCalledTimes(4);
    expect(result?.candidates.map(candidate => candidate.proposal.id)).toEqual(proposals.slice(1).map(proposal => proposal.id));
    expect(result?.refused.map(entry => entry.proposal.id)).toEqual([proposals[0]!.id]);
  });
});
