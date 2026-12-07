import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import type { ResolvedMatte, RgbCrop, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { detectOpenBevelRim } from './bevelRimCleanup';
import { runLayerCompetition } from './compete';
import { executeLayerProgram, applyLayerPhotoResize, resolveNativeLayerRoi, createLayerRenderCache, computeMatteDigest, computeLayerHash, computeRasterDigest } from '@/lib/automation/generalImage/layerProgramRunner';
import * as writeScopes from '@/lib/automation/generalImage/matteWriteScope';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { resolveBevelRimExclusion } from '@/automationRuntime/generalImage/layerProgramFlow';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { parseLayer, parseGeneralImageLayerProgramReply, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { layerWriteScope, limitWriteAlpha, constrainMatteWrites } from '@/lib/automation/generalImage/matteWriteScope';
import { projectWriteScope } from '@/lib/automation/generalImage/matteExpr';
import type { LayerProgram, PartAtlas, Raster, ResolveMatteFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { inpaintSourcePlugin } from './inpaintSource';
import { SourceUnavailableError } from './types';
import { renderLayerSource } from './layerSourceComposite';

// Pure CPU work: a wall-clock timeout only guards a hang. A timed-out test keeps running and bleeds into the next one
// through `reach`, so the 30 s default turned one slow test into several failures under load.
vi.setConfig({ testTimeout: 120_000 });

const reach: Record<string, number> = {};
beforeEach(() => {
  for (const key of Object.keys(reach)) delete reach[key];
  const admit = writeScopes.admitBevelRim;
  const exclude = writeScopes.excludeBevelPerson;
  const eligible = writeScopes.admitsDonorBevelRim;
  vi.spyOn(writeScopes, 'admitsDonorBevelRim').mockImplementation((...args) => {
    const allowed = eligible(...args);
    const path = new Error().stack?.includes('renderNext') ? 'competition' : 'execution';
    const key = `${path}:${allowed ? 'eligible' : 'ineligible'}`;
    reach[key] = (reach[key] ?? 0) + 1;
    return allowed;
  });
  const count = () => {
    const stack = new Error().stack ?? '';
    for (const name of ['renderNext', 'runLayerList', 'resolveNativeLayerRoi', 'nativeBevelExclusions', 'resolveNativeMatte']) {
      if (stack.includes(name)) reach[name] = (reach[name] ?? 0) + 1;
    }
  };
  vi.spyOn(writeScopes, 'admitBevelRim').mockImplementation((...args) => { count(); return admit(...args); });
  vi.spyOn(writeScopes, 'excludeBevelPerson').mockImplementation((...args) => { count(); return exclude(...args); });
});
afterEach(() => {
  console.log(JSON.stringify({ bevelPathReach: reach }));
  vi.restoreAllMocks();
});

function makeRibbedStickerScene(options: {
  readonly withSticker: boolean;
  readonly bevelPx?: number;
  readonly maskExpandPx?: number;
  readonly touchingBar?: boolean;
  readonly card?: boolean;
}) {
  const width = options.card ? 168 : 140;
  const height = options.card ? 94 : 100;
  const roi = { x: 0, y: 0, width, height };
  const data = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  const bx0 = options.card ? 12 : 36, bx1 = options.card ? 156 : 104;
  const by0 = options.card ? 12 : 30, by1 = options.card ? 82 : 70;
  const bevel = options.bevelPx ?? 2;
  const expand = options.maskExpandPx ?? 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      // Vertical aluminum ribbing (period 4 px).
      const rib = 172 + Math.round(34 * Math.sin((x * Math.PI) / 2));
      let r = rib, g = rib, b = rib;

      const inSticker = x >= bx0 && x < bx1 && y >= by0 && y < by1;
      const inBevel = !inSticker
        && x >= bx0 - bevel && x < bx1 + bevel
        && y >= by0 - bevel && y < by1 + bevel;

      if (options.withSticker) {
        if (inSticker) {
          r = 244; g = 244; b = 244;
        } else if (inBevel) {
          const dist = Math.max(bx0 - x, x - (bx1 - 1), by0 - y, y - (by1 - 1));
          const bright = options.card && (x < bx0 || y < by0);
          const drop = options.card
            ? bright ? (dist === 1 ? -32 : dist === 2 ? -16 : 0) : (dist === 1 ? 62 : dist === 2 ? 32 : 6)
            : dist === 1 ? 62 : dist === 2 ? 32 : 16;
          r = Math.max(0, rib - drop);
          g = Math.max(0, rib - drop);
          b = Math.max(0, rib - drop);
        }
      }

      // Optional adversarial external dark strip continuing outward from the right side.
      if (options.touchingBar && y >= 42 && y < 58 && x >= bx1 && x < bx1 + 14) {
        r = 52; g = 52; b = 52;
      }

      data.set([r, g, b, 255], i * 4);
      if (x >= bx0 - expand && x < bx1 + expand && y >= by0 - expand && y < by1 + expand) {
        alpha[i] = 255;
      }
    }
  }

  const crop: RgbCrop = { ...roi, roi, data };
  const band = computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX);
  const matte: ResolvedMatte = { roi, alpha, band, reliable: true, edge: 'open' };
  return { crop, matte, bx0, bx1, by0, by1 };
}

describe('open-edge bevel rim cleanup', () => {
  it('detects and absorbs a 2-3 px sticker bevel rim inside matte.band', () => {
    const { crop, matte, bx0, bx1, by0, by1 } = makeRibbedStickerScene({ withSticker: true, bevelPx: 2 });
    const expanded = detectOpenBevelRim(crop, matte.alpha, matte.band);
    expect(expanded).not.toBeNull();

    // Every newly admitted pixel must stay strictly inside matte.band.
    for (let i = 0; i < expanded!.length; i++) {
      if (expanded![i] && !matte.alpha[i]) expect(matte.band[i]).toBeGreaterThan(0);
    }
    // Top and bottom 2-px bevel rows are absorbed; clean row at dist 4 stays untouched.
    expect(expanded![(by0 - 1) * crop.width + 70]).toBe(255);
    expect(expanded![(by0 - 2) * crop.width + 70]).toBe(255);
    expect(expanded![(by1 + 1) * crop.width + 70]).toBe(255);
    expect(expanded![(by0 - 4) * crop.width + 70]).toBe(0);
    expect(expanded![(by1 + 4) * crop.width + 70]).toBe(0);
    expect(expanded![50 * crop.width + (bx0 - 1)]).toBe(255);
    expect(expanded![50 * crop.width + (bx1 + 1)]).toBe(255);
  });

  it('returns null on a clean sham and on an already-wide mask', () => {
    const sham = makeRibbedStickerScene({ withSticker: false });
    expect(detectOpenBevelRim(sham.crop, sham.matte.alpha, sham.matte.band)).toBeNull();

    const wide = makeRibbedStickerScene({ withSticker: true, bevelPx: 2, maskExpandPx: 3 });
    expect(detectOpenBevelRim(wide.crop, wide.matte.alpha, wide.matte.band)).toBeNull();
  });

  it('never absorbs a continuing touching external neighbour at preview or native Keep', async () => {
    const { crop, matte, bx1 } = makeRibbedStickerScene({
      withSticker: true, bevelPx: 2, touchingBar: true,
    });
    const expanded = detectOpenBevelRim(crop, matte.alpha, matte.band);
    expect(expanded).not.toBeNull();

    // Continuing dark strip on the right must remain untouched in expanded alpha.
    for (let y = 44; y < 56; y++) {
      expect(expanded![y * crop.width + bx1]).toBe(0);
      expect(expanded![y * crop.width + bx1 + 1]).toBe(0);
    }

    const solver = vi.fn<RunSourceFn>((_source, srcCrop, mask) => {
      const out = srcCrop.data.slice();
      for (let i = 0; i < mask.length; i++) {
        if (mask[i]) out.set([172, 172, 172, 255], i * 4);
      }
      return { ...srcCrop, data: out };
    });

    const result = await renderLayerSource({ inpaint: 'donor' }, crop, matte, undefined, solver, crop, 'none');
    expect(solver).toHaveBeenCalledTimes(1);
    for (let y = 44; y < 56; y++) {
      for (const x of [bx1, bx1 + 1, bx1 + 2]) {
        const p = (y * crop.width + x) * 4;
        expect([...result.raster.data.subarray(p, p + 4)]).toEqual([52, 52, 52, 255]);
      }
    }

    // Native Keep with explicit permission must stay inside permission and protect the bar.
    const permission = new Uint8Array(crop.width * crop.height).fill(255);
    for (let y = 42; y < 58; y++) {
      for (let x = bx1; x < bx1 + 14; x++) permission[y * crop.width + x] = 0;
    }
    const kept = applyRetainedMaskedPatch(crop, {
      sourceSize: crop, roi: matte.roi, patch: result.patch, mask: result.alpha, band: matte.band,
      workingSource: crop, detail: 'none', nativeReplay: result.nativeReplay, featherPx: 0,
    }, permission);
    for (let y = 44; y < 56; y++) {
      const p = (y * crop.width + bx1) * 4;
      expect([...kept.data.subarray(p, p + 4)]).toEqual([52, 52, 52, 255]);
    }
  });

  it('does not expand a bounded removal matte', async () => {
    const { crop, matte } = makeRibbedStickerScene({ withSticker: true, bevelPx: 2 });
    const solver = vi.fn<RunSourceFn>((_source, srcCrop) => srcCrop);
    await renderLayerSource({ inpaint: 'donor' }, crop, { ...matte, edge: 'bounded' }, undefined, solver, crop, 'none');
    expect(solver).toHaveBeenCalledExactlyOnceWith({ inpaint: 'donor' }, crop, matte.alpha, matte.band, undefined);
  });
});


function makeBevelWriteFixture() {
  const { crop, matte } = makeRibbedStickerScene({ withSticker: true, bevelPx: 3, card: true });
  for (let y = 0; y < crop.height; y++) for (let x = 60; x < 63; x++) {
    crop.data.set([52, 52, 52, 255], (y * crop.width + x) * 4);
  }
  const bevel = detectOpenBevelRim(crop, matte.alpha, matte.band)!;
  expect(bevel).not.toBeNull();
  const excluded = new Uint8Array(matte.alpha.length);
  for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
    if ((x >= 60 && x < 63) || (x >= 70 && x < 80 && y >= 9 && y < 12)) excluded[y * crop.width + x] = 255;
  }
  const nativeSize = { width: crop.width * 3, height: crop.height * 3 };
  const atlas: PartAtlas = {
    workingSize: crop, nativeSize, listParts: () => ['mark', 'lock'], listPicks: () => [],
    listEdgeProtectedParts: () => ['lock'], isReliable: () => true,
    getMask: (ref, grid, roi) => {
      const alpha = 'part' in ref && ref.part === 'lock' ? excluded : matte.alpha;
      const size = grid === 'working' ? crop : nativeSize;
      return projectWriteScope(alpha, crop, size, roi ?? { x: 0, y: 0, ...size });
    },
    getMarkCore: (_ref, grid, roi) => {
      const size = grid === 'working' ? crop : nativeSize;
      return projectWriteScope(matte.alpha, crop, size, roi ?? { x: 0, y: 0, ...size });
    },
  };
  const layer = { id: 'remove', kind: 'patch', source: { inpaint: 'donor' }, where: { part: 'mark' }, detail: 'none' } as const;
  const program: LayerProgram = { programId: 'bevel', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [{ id: 'remove', layerId: layer.id, say: 'Remove the sticker.' }], queries: [], pre: [layer], post: [], reframe: null, attempts: [] };
  const limit = layerWriteScope(program, layer, matte, atlas, undefined, layer.where)!('working', matte.roi);
  const narrowed = { ...matte, alpha: limitWriteAlpha(matte.alpha, limit) };
  const solver: RunSourceFn = (_source, src, mask) => {
    const data = src.data.slice();
    for (let i = 0; i < mask.length; i++) if (mask[i]) data.set([171, 171, 171, 255], i * 4);
    return { ...src, data };
  };
  return { crop, matte, bevel, excluded, nativeSize, atlas, layer, program, limit, narrowed,
    solver: Object.assign(solver, { workerDonorAvailable: true }) };
}

it('admits the detected local rim through competition and native Keep without crossing exclusions', async () => {
  const { crop, matte, bevel, excluded, nativeSize, atlas, layer, program, limit, narrowed, solver } = makeBevelWriteFixture();
  const result = await runLayerCompetition({ bevelRimExclusion: { personMask: null, targetsPerson: () => false }, layer, intent: 'Remove the sticker.', baseRaster: crop, matte, sharePreviews: false,
    stage: { atlas, grid: 'working', frame: null, where: layer.where }, runSource: solver,
    proposals: [{ id: 'donor', label: 'A', source: layer.source, detail: 'none', sourceKind: 'inpaint:donor', rationale: 'baseline' }],
    localRemovalScope: () => ({ matte: narrowed, limit }),
    writeLimit: () => undefined,
  });
  const candidate = result!.candidates[0]!;
  const detected = detectOpenBevelRim(crop, narrowed.alpha, matte.band)!;
  let available = 0, written = 0, protectedWrites = 0;
  for (let i = 0; i < bevel.length; i++) {
    const changed = crop.data[i * 4] !== candidate.raster.data[i * 4];
    if (excluded[i] && changed) protectedWrites++;
    if (detected[i] && !matte.alpha[i] && !excluded[i]) { available++; if (changed) written++; }
  }
  console.log(JSON.stringify({ path: 'runLayerCompetition', available, written, protectedWrites }));
  expect(available).toBeGreaterThan(100);
  expect(written / available).toBeGreaterThanOrEqual(0.95);
  expect.soft(protectedWrites).toBe(0);
  const cache = createLayerRenderCache();
  const scope = candidate.writeScope;
  cache.set(await computeRasterDigest(crop), computeLayerHash(layer, await computeMatteDigest(scope.matte, scope.limit), 'preview'),
    { raster: candidate.raster, patch: candidate.crop, patchAlpha: candidate.alpha, nativeReplay: candidate.nativeReplay });
  const native: Raster = { ...nativeSize, data: new Uint8Array(nativeSize.width * nativeSize.height * 4) };
  for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
    const p = (Math.floor(y / 3) * crop.width + Math.floor(x / 3)) * 4;
    native.data.set(crop.data.subarray(p, p + 4), (y * native.width + x) * 4);
  }
  const resolve: ResolveMatteFn = (_where, _protect, _atlas, grid) => {
    if (grid === 'working') return matte;
    const roi = { x: 0, y: 0, ...nativeSize };
    const alpha = projectWriteScope(matte.alpha, crop, nativeSize, roi);
    return { ...matte, roi, alpha, band: computeRing(alpha, roi.width, roi.height, DEFAULT_MATTE_BAND_PX * 3) };
  };
  for (const cached of [false, true]) {
    const execution = await executeLayerProgram({ bevelRimExclusion: { personMask: null, targetsPerson: () => false }, program, atlas, target: 'preview', workingSource: crop,
      cache: cached ? cache : createLayerRenderCache(), runSource: solver,
      resolveMatte: resolve });
    expect(execution.cacheHits).toBe(cached ? 1 : 0);
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!).after;
    let nativeWritten = 0, nativeProtectedWrites = 0;
    for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
      const i = Math.floor(y / 3) * crop.width + Math.floor(x / 3);
      const p = (y * native.width + x) * 4;
      const changed = native.data[p] !== kept.data[p];
      if (excluded[i] && changed) nativeProtectedWrites++;
      if (detected[i] && !matte.alpha[i] && !excluded[i] && changed) nativeWritten++;
    }
    console.log(JSON.stringify({ path: 'native Keep', cached, nativeWritten, nativeProtectedWrites }));
    expect.soft(nativeProtectedWrites).toBe(0);
    expect(nativeWritten / (available * 9)).toBeGreaterThanOrEqual(0.95);
  }
  const refusingRim: RunSourceFn = async (...args) => {
    if (args[2].some((value, i) => value && !matte.alpha[i])) {
      throw new SourceUnavailableError('inpaint:donor', 'Synthetic failed rim solve');
    }
    return solver(...args);
  };
  const fallbackCache = createLayerRenderCache();
  for (const cached of [false, true]) {
    const execution = await executeLayerProgram({
      bevelRimExclusion: { personMask: null, targetsPerson: () => false }, program, atlas, target: 'preview',
      workingSource: crop, cache: fallbackCache,
      runSource: Object.assign(refusingRim, { workerDonorAvailable: true }), resolveMatte: resolve,
    });
    expect(execution.cacheHits).toBe(cached ? 1 : 0);
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(execution).programSteps!).after;
    for (let i = 0; i < native.width * native.height; i++) {
      const working = Math.floor(i / native.width / 3) * crop.width + Math.floor(i % native.width / 3);
      if (!matte.alpha[working]) expect(kept.data[i * 4]).toBe(native.data[i * 4]);
    }
  }
  const cold = await executeLayerProgram({ bevelRimExclusion: { personMask: null, targetsPerson: () => false }, program, atlas, target: 'native-keep', workingSource: crop,
    nativeSource: native, cache: createLayerRenderCache(), runSource: solver, resolveMatte: resolve });
  let coldProtectedWrites = 0, coldRimWrites = 0;
  for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
    const i = Math.floor(y / 3) * crop.width + Math.floor(x / 3), p = (y * native.width + x) * 4;
    if (native.data[p] === cold.raster.data[p]) continue;
    if (excluded[i]) coldProtectedWrites++;
    if (detected[i] && !matte.alpha[i] && !excluded[i]) coldRimWrites++;
  }
  console.log(JSON.stringify({ path: 'cold native first layer', coldProtectedWrites, coldRimWrites }));
  expect(coldProtectedWrites).toBe(0);
  expect(coldRimWrites).toBeGreaterThanOrEqual(available * 9 * 0.95);

  for (const control of ['sham', 'bounded', 'exact-scope'] as const) {
    const scene = makeRibbedStickerScene({ withSticker: control !== 'sham', bevelPx: 3, card: true });
    const controlled = { ...scene.matte,
      ...(control === 'bounded' ? { edge: 'bounded' as const } : {}),
      ...(control === 'exact-scope' ? { writeScope: () => limit } : {}),
    };
    const bound = layerWriteScope(program, layer, controlled, atlas, undefined, layer.where)!('working', matte.roi);
    const narrowedControl = { ...controlled, alpha: limitWriteAlpha(controlled.alpha, bound) };
    const generic = layerWriteScope(program, layer, controlled, atlas)?.('working', matte.roi);
    const result = await runLayerCompetition({ bevelRimExclusion: { personMask: null, targetsPerson: () => false }, layer, intent: 'Remove the sticker.', baseRaster: scene.crop,
      matte: controlled, sharePreviews: false, stage: { atlas, grid: 'working', frame: null, where: layer.where },
      proposals: [{ id: 'donor', label: 'A', source: layer.source, detail: 'none', sourceKind: 'inpaint:donor', rationale: 'control' }],
      runSource: solver, localRemovalScope: () => ({ matte: narrowedControl, limit: bound }), writeLimit: () => generic });
    const raw = await renderLayerSource(layer.source, scene.crop, narrowedControl,
      { raster: scene.crop, atlas, grid: 'working', frame: null, where: layer.where }, solver, scene.crop, 'none');
    const baseline = constrainMatteWrites(scene.crop, raw.raster, matte.roi, bound, true);
    expect(result!.candidates[0]!.writeScope.limit).toEqual(bound);
    expect(result!.candidates[0]!.raster.data).toEqual(baseline.data);
    console.log(JSON.stringify({ path: 'control', control, identical: true }));
  }
// About 5 s of CPU on a quiet machine (competition, native Keep, three control competitions): needs headroom under load.
}, 120_000);


it('preserves a caller person mask when executing a cached removal competition winner', async () => {
  const { crop, matte, excluded, atlas, layer, program, limit, narrowed, solver } = makeBevelWriteFixture();
  const detected = detectOpenBevelRim(crop, narrowed.alpha, matte.band)!;
  const protectedCell = detected.findIndex((value, i) => value > 0 && !matte.alpha[i] && !excluded[i] && crop.data[i * 4] !== 171);
  expect(protectedCell).toBeGreaterThanOrEqual(0);
  const personMask = new Uint8Array(matte.alpha.length);
  personMask[protectedCell] = 255;
  const personCandidate = (await runLayerCompetition({ bevelRimExclusion: { personMask, targetsPerson: () => false }, layer, intent: 'Remove the sticker.', baseRaster: crop,
    matte, sharePreviews: false, stage: { atlas, grid: 'working', frame: null, where: layer.where },
    proposals: [{ id: 'donor', label: 'A', source: layer.source, detail: 'none', sourceKind: 'inpaint:donor', rationale: 'person exclusion' }],
    runSource: solver, personMask, targetsPerson: false,
    localRemovalScope: () => ({ matte: narrowed, limit }), writeLimit: () => undefined }))!.candidates[0]!;
  expect(personCandidate.raster.data[protectedCell * 4]).toBe(crop.data[protectedCell * 4]);
  const personCache = createLayerRenderCache();
  personCache.set(await computeRasterDigest(crop), computeLayerHash(layer,
    await computeMatteDigest(personCandidate.writeScope.matte, personCandidate.writeScope.limit), 'preview'),
  { raster: personCandidate.raster, patch: personCandidate.crop, patchAlpha: personCandidate.alpha });
  const personExecution = await executeLayerProgram({ bevelRimExclusion: { personMask, targetsPerson: () => false }, program, atlas, target: 'preview', workingSource: crop,
    cache: personCache, runSource: solver, resolveMatte: () => matte });
  console.log(JSON.stringify({ path: 'caller person mask through competition cache', protectedCell,
    cacheHits: personExecution.cacheHits, before: crop.data[protectedCell * 4], after: personExecution.raster.data[protectedCell * 4] }));
  expect(personExecution.raster.data[protectedCell * 4]).toBe(crop.data[protectedCell * 4]);
  expect(personExecution.cacheHits).toBe(1);
  const cold = await executeLayerProgram({ program, atlas, target: 'preview', workingSource: crop,
    cache: createLayerRenderCache(), runSource: solver, resolveMatte: () => matte,
    bevelRimExclusion: { personMask, targetsPerson: () => false } });
  expect(cold.raster.data).toEqual(personExecution.raster.data);

});


function groundMarkAtlas(atlas: PartAtlas): PartAtlas {
  return { ...atlas, getPartMeta: ref => 'part' in ref && ref.part === 'mark'
    ? { id: 'mark', kind: 'mark', nativeMarkGrounded: true, label: 'Mark', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, coverage: 0.5, dominantRgb: [171, 171, 171], reliable: true } : null };
}

function makeNativePersonFixture() {
  const { crop, matte, excluded, atlas, layer, program, nativeSize, solver } = makeBevelWriteFixture();
  const detected = detectOpenBevelRim(crop, matte.alpha, matte.band)!;
  const personMask = detected.map((value, i) => value && !matte.alpha[i] && !excluded[i] ? 255 : 0);
  // Protect only one side so positive rim admission still exercises every native boundary.
  for (let i = 0; i < personMask.length; i++) if (i % crop.width > 20) personMask[i] = 0;
  const nativePerson = projectWriteScope(personMask, crop, nativeSize, { x: 0, y: 0, ...nativeSize });
  const native: Raster = { ...nativeSize, data: new Uint8Array(nativeSize.width * nativeSize.height * 4) };
  for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
    const p = (Math.floor(y / 3) * crop.width + Math.floor(x / 3)) * 4;
    native.data.set(crop.data.subarray(p, p + 4), (y * native.width + x) * 4);
  }
  const resolve: ResolveMatteFn = (_where, _protect, _atlas, grid) => {
    if (grid === 'working') return matte;
    const roi = { x: 0, y: 0, ...nativeSize };
    const alpha = projectWriteScope(matte.alpha, crop, nativeSize, roi);
    return { ...matte, roi, alpha, band: computeRing(alpha, roi.width, roi.height, DEFAULT_MATTE_BAND_PX * 3) };
  };
  const exclusion = { personMask, targetsPerson: () => false };
  const check = (after: Raster, path: string) => {
    let changed = 0;
    for (let i = 0; i < nativePerson.length; i++) if (nativePerson[i] && native.data[i * 4] !== after.data[i * 4]) changed++;
    console.log(JSON.stringify({ path, protectedPixels: nativePerson.filter(Boolean).length, changed }));
    expect.soft(changed).toBe(0);
  };
  return { crop, matte, atlas, layer, program, solver, detected, native, nativePerson, resolve, exclusion, check };
}

// Split in two so each half has its own 30 s budget: the second half runs the real device inpaint donor.
it('preserves the caller person on native Keep, cold native, native replay and donor-window fallback', async () => {
  const { crop, atlas, program, solver, native, nativePerson, resolve, exclusion, check } = makeNativePersonFixture();
  const cold = await executeLayerProgram({ program, atlas, target: 'native-keep', workingSource: crop,
    nativeSource: native, cache: createLayerRenderCache(), runSource: solver, resolveMatte: resolve, bevelRimExclusion: exclusion });
  check(cold.raster, 'cold native person');
  const cache = createLayerRenderCache();
  for (const cached of [false, true]) {
    const result = await executeLayerProgram({ program, atlas, target: 'preview', workingSource: crop,
      cache, runSource: solver, resolveMatte: resolve, bevelRimExclusion: exclusion });
    expect(result.cacheHits).toBe(cached ? 1 : 0);
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(result).programSteps!).after;
    check(kept, `native person cache ${cached}`);
    for (let i = 0; i < nativePerson.length; i++) if (nativePerson[i]) expect(kept.data[i * 4]).toBe(cold.raster.data[i * 4]);
  }
  const groundedAtlas = groundMarkAtlas(atlas);
  const window = await executeLayerProgram({ program, atlas: groundedAtlas, target: 'preview', workingSource: crop,
    nativeSource: native, cache: createLayerRenderCache(), runSource: solver, resolveMatte: resolve, bevelRimExclusion: exclusion });
  const keptWindow = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(window).programSteps!).after;
  check(keptWindow, 'donor preview with native source falls back to retained patch');
  for (const path of ['runLayerList', 'nativeBevelExclusions']) {
    expect(reach[path], path).toBeGreaterThan(0);
  }
  expect(reach.resolveNativeMatte ?? 0).toBe(0);
});

it('preserves the caller person on production device-donor native Keep and defensive native-window exclusions', async () => {
  const { crop, matte, atlas, layer, program, detected, native, nativePerson, resolve, exclusion, check } = makeNativePersonFixture();
  const groundedAtlas = groundMarkAtlas(atlas);
  const deviceSource: RunSourceFn = (source, image, alpha, ring, stage) =>
    inpaintSourcePlugin.execute(source, image, alpha, ring, { fullPhoto: stage?.raster });
  const devicePreview = await executeLayerProgram({ program, atlas, target: 'preview', workingSource: crop,
    cache: createLayerRenderCache(), runSource: deviceSource, resolveMatte: resolve, bevelRimExclusion: exclusion });
  expect(devicePreview.retainedPatches[0]?.nativeReplay?.kind).toBe('device-donor');
  const deviceKeep = await renderNativeLayerProgramPublication(native,
    buildLayerProgramOperationRaster(devicePreview).programSteps!, new AbortController().signal);
  const deviceCold = await executeLayerProgram({ program, atlas, target: 'native-keep', workingSource: crop,
    nativeSource: native, cache: createLayerRenderCache(), runSource: deviceSource, resolveMatte: resolve, bevelRimExclusion: exclusion });
  check(deviceKeep.after, 'production device donor native Keep');
  check(deviceCold.raster, 'production device donor cold native');
  let nativeDifferences = 0;
  for (let i = 0; i < native.data.length; i++) if (deviceKeep.after.data[i] !== deviceCold.raster.data[i]) nativeDifferences++;
  console.log(JSON.stringify({ path: 'production device native parity', nativeDifferences }));
  expect(nativeDifferences).toBe(0);
  // Donor sources cannot execute native windows; exercise the defensive helper explicitly.
  const windowMatte = resolveNativeLayerRoi(program, { ...layer, source: { op: 'remove-mark', params: {} } }, groundedAtlas,
    resolve, undefined, undefined, undefined, { rim: detected, roi: matte.roi, workingSize: crop }, exclusion)!;
  expect(windowMatte).not.toBeNull();
  for (let i = 0; i < nativePerson.length; i++) if (nativePerson[i]) expect(windowMatte.alpha[i]).toBe(0);
  expect(reach.resolveNativeLayerRoi, 'resolveNativeLayerRoi').toBeGreaterThan(0);
  expect(reach.resolveNativeMatte ?? 0).toBe(0);
// Measured: the native device-donor replay alone is ~16 s CPU (two native solves, Keep and cold, ~32 s total), so the
// default 30 s wall budget cannot hold under load; the publish call also no longer carries a 30 s wall-clock abort.
}, 240_000);


it.each(['no-context', 'fill', 'post', 'post-prefix', 'device-donor'] as const)('keeps main write limits and bytes for %s', async control => {
  const { crop, matte, atlas, layer, program, limit, narrowed, solver: workerSolver } = makeBevelWriteFixture();
  const solver: RunSourceFn = control === 'device-donor'
    ? (source, image, alpha, ring, stage) => inpaintSourcePlugin.execute(source, image, alpha, ring, { fullPhoto: stage?.raster })
    : workerSolver;
  const controlledLayer = control === 'fill' ? { ...layer, source: { fill: 'match-ring' as const } } : layer;
  const post = control === 'post' || control === 'post-prefix';
  const frame = control === 'post' ? applyLayerPhotoResize(crop, crop, crop)!.frame : null;
  const controlledProgram: LayerProgram = { ...program, pre: post ? [] : [controlledLayer], post: post ? [controlledLayer] : [],
    reframe: frame ? { kind: 'frame', width: crop.width, height: crop.height, square: false, margin: null, marginPixels: null, padding: 'transparent' } : null };
  const context = control === 'no-context' ? undefined : { personMask: null, targetsPerson: () => false };
  const result = await runLayerCompetition({ layer: controlledLayer, section: post ? 'post' : 'pre',
    bevelRimExclusion: context, intent: 'Remove the sticker.', baseRaster: crop, matte, sharePreviews: false,
    stage: { atlas, grid: 'working', frame, where: layer.where }, runSource: solver,
    proposals: [{ id: 'control', label: 'A', source: controlledLayer.source, detail: 'none',
      sourceKind: control === 'fill' ? 'fill:match-ring' : 'inpaint:donor', rationale: 'control' }],
    localRemovalScope: () => ({ matte: narrowed, limit }), writeLimit: () => undefined });
  const raw = await renderLayerSource(controlledLayer.source, crop, narrowed,
    { raster: crop, atlas, grid: 'working', frame: null, where: layer.where }, solver, crop, 'none');
  const baseline = constrainMatteWrites(crop, raw.raster, matte.roi, limit, true);
  expect.soft(result!.candidates[0]!.writeScope.limit).toEqual(limit);
  expect.soft(result!.candidates[0]!.raster.data).toEqual(baseline.data);
  const executed = await executeLayerProgram({ program: controlledProgram, atlas, target: 'preview', workingSource: crop,
    cache: createLayerRenderCache(), runSource: solver, retainedReframe: () => frame!, resolveMatte: () => matte, bevelRimExclusion: context });
  const withoutContext = await executeLayerProgram({ program: controlledProgram, atlas, target: 'preview', workingSource: crop,
    cache: createLayerRenderCache(), runSource: solver, retainedReframe: () => frame!, resolveMatte: () => matte });
  expect(executed.raster.data).toEqual(withoutContext.raster.data);
  if (control !== 'fill') expect(executed.raster.data).toEqual(baseline.data);
  expect(reach['competition:ineligible']).toBe(1);
  if (control === 'fill') expect(reach['execution:ineligible'] ?? 0).toBe(0);
  else expect(reach['execution:ineligible']).toBeGreaterThanOrEqual(2);
  expect(reach.renderNext ?? 0).toBe(0);
  expect(reach.runLayerList ?? 0).toBe(0);
});


it('retains an auto-people-only exclusion through Ask preview and program steering', async () => {
  const { crop, matte, atlas: originalAtlas, layer, solver } = makeBevelWriteFixture();
  const personMask = new Uint8Array(matte.alpha.length);
  const protectedCell = 1523;
  personMask[protectedCell] = 255;
  const atlas: PartAtlas = { ...originalAtlas, nativeSize: crop,
    listParts: () => [...originalAtlas.listParts(), 'people-query'],
    getMask: (ref, grid, roi) => 'part' in ref && ref.part === 'people-query'
      ? projectWriteScope(personMask, crop, crop, roi ?? matte.roi) : originalAtlas.getMask(ref, grid, roi) };
  const wire: LayerProgramWireScene = { native: crop, working: crop, backdrop: 'plain', subject: matte.roi,
    tilt: null, corners: [], logoReference: false, upscale: false, inpaintDonorAvailable: true,
    parts: [{ id: 'mark', pick: 1, kind: 'mark', label: 'Sticker', reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }] };
  const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(crop.width, crop.height, crop.data)! };
  const queries = [{ id: 'people-query', query: { kind: 'auto-people' as const } }];
  const adjust = { id: 'tone', kind: 'adjust' as const, where: layer.where,
    node: { type: 'exposure' as const, opacity: 0, params: { exposure: 0, blackLevel: 0 } } };
  expect(parseLayer(layer)).not.toBeNull();
  expect(parseLayer(adjust)).not.toBeNull();
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => {
    const reply = { kind: 'layer-program-plan' as const, queries, pre: [layer, adjust], reframe: null, post: [],
      intent: [{ id: 'remove', layerId: layer.id, say: 'Remove the sticker.' }], summary: 'Remove the sticker.' };
    expect(parseGeneralImageLayerProgramReply(reply)).not.toBeNull();
    return generalImageTestTurn(req, reply);
  });
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas = { publish: vi.fn(), capture: vi.fn() } as unknown as GeneralImageCanvasPort;
  const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const controller = createGeneralImageTaskController(worker, canvas, { layerProgramHooks: {
    buildSceneAndAtlas: () => ({ scene: wire, atlas }),
    groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: { left: 0, top: 0, right: 10000, bottom: 10000 } }),
    resolveMatte: () => matte,
    runSource: solver,
    review: async () => ({ state: 'clean', doubts: [] }),
  } });
  onTestFinished(() => controller.dispose());
  await controller.start({ goal: 'Remove the sticker.', assets: [source], binding, sharePreviews: false,
    requireInitialPlan: true, sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000 });
  const first = controller.getSnapshot();
  expect(first.phase, first.error ?? first.summary ?? undefined).toBe('ready');
  const selected = first.candidates.find(candidate => candidate.id === first.selectedCandidateId)!;
  expect(decodeGeneralImagePixels(selected.pixels)![protectedCell * 4]).toBe(crop.data[protectedCell * 4]);
  expect(resolveBevelRimExclusion(first.layerProgram!, wire, atlas).personMask?.[protectedCell]).toBe(255);
  const calls = propose.mock.calls.length;
  expect(await controller.steerLayerProgram!({ kind: 'adjust-opacity', layerId: 'tone', opacity: 0.5 })).toBe(true);
  const steered = controller.getSnapshot();
  const after = steered.candidates.find(candidate => candidate.id === steered.selectedCandidateId)!;
  expect(decodeGeneralImagePixels(after.pixels)![protectedCell * 4]).toBe(crop.data[protectedCell * 4]);
  expect(decodeGeneralImagePixels(after.pixels)).toEqual(decodeGeneralImagePixels(selected.pixels));
  expect(reach['competition:eligible']).toBeGreaterThan(0);
  expect(reach['execution:eligible']).toBeGreaterThan(1);
  expect(propose.mock.calls.length).toBe(calls);
  expect(canvas.publish).not.toHaveBeenCalled();
});
