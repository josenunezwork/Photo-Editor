import { expect, it, vi, describe } from 'vitest';
import { computeRing, resolveMatte, rectMatteAlpha } from '@/lib/automation/generalImage/matteExpr';
import {
  encodeGeneralImagePixels,
  decodeGeneralImageBytes,
  decodeGeneralImagePixels,
} from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { PAID_PATCH_PROMPT_LIMIT, paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import {
  countCompositeRegistrationAnchors,
  partitionCompositeGroundingZones,
  type CompositeGenerativeGroundingDiagnostics,
} from '@/lib/automation/generalImage/compositeGenerativeGrounding';
import type { RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  buildTier0SceneModel,
  createScenePartMaskHandle,
  pixelBoxToNormalizedBox,
  analyzePartSurface,
  buildScenePartBounds,
} from '@/lib/automation/generalImage/sceneModel';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import {
  buildLayerProgramOperationRaster,
  renderNativeLayerProgramPublication,
} from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type {
  LayerProgram,
  PartAtlas,
  PartAtlasPartMeta,
  PixelRect,
  Raster,
} from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { adaptResolveMatteForRunner } from './layerProgramFlow';
import {
  repairCompressionArtefacts,
  repairCompressionArtefactsTiled,
} from '@/lib/automation/generalImage/compressionRepair';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { createHash } from 'node:crypto';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { GeneralImageCandidate, GeneralImageCanvasPort, GeneralImageModelRequest, GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';
import {
  createScenePartMaskHandle as createScenePartMaskHandle2,
} from '@/lib/automation/generalImage/sceneModelBuilder';
import { runSource } from '@/lib/automation/generalImage/sources/runSource';
import { normalizeLayerProgramUpscale } from '@/lib/automation/generalImage/upscale';
import type { GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';

type Dispatch = NonNullable<GeneralImageWorkerPort['runLayerSource']>;

it.each([[true, true], [true, false], [false, true]])(
  'advertises the dispatched donor in execution and competition (port %s, capability %s)',
  async (hasPort, advertised) => {
    const size = { width: 8, height: 8 };
    const crop = { ...size, roi: { x: 0, y: 0, ...size }, data: new Uint8Array(8 * 8 * 4).fill(255) };
    const alpha = new Uint8Array(8 * 8);
    alpha[27] = 255;
    const ring = computeRing(alpha, size.width, size.height, 2);
    const pixels = encodeGeneralImagePixels(8, 8, crop.data)!;
    const dispatch = vi.fn<Dispatch>(async () => ({ kind: 'pixels', pixels, summary: 'Local patch.', measurements: {} }));
    const render = createGeneralImageProgramWorkerSources({
      status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
      runLayerSource: hasPort ? dispatch : undefined,
    }, {
      source: { id: 'photo', name: 'Photo', role: 'source', ...pixels },
      workingBytes: crop.data, nativeSize: size, assets: [], layerSources: advertised ? ['donor'] : [],
      sceneModel: null, taskId: 'local-donor', signal: new AbortController().signal, dispatchGenerativeSource: vi.fn(),
    });
    const available = hasPort && advertised;
    for (const runner of [render, render.forCompetition!()]) {
      expect(runner.workerDonorAvailable).toBe(available);
      const patch = await runner({ inpaint: 'donor' }, crop, alpha, ring);
      expect(patch.deviceDonorReplay).toBe(available ? undefined : true);
    }
    expect(dispatch.mock.calls.map(([request]) => request.kind)).toEqual(available ? ['donor'] : []);
  },
);

it('shares local worker promises across plain and competition renders, without crossing request or abort boundaries', async () => {
  const size = { width: 32, height: 24 };
  const roi = { x: 0, y: 0, ...size };
  const data = Uint8Array.from({ length: size.width * size.height * 4 }, (_, i) =>
    i % 4 === 3 ? 255 : Math.floor(i / (size.width * 4)) % 8 < 4 ? 80 : 180);
  const pixels = encodeGeneralImagePixels(size.width, size.height, data)!;
  const crop = { ...size, roi, data };
  const alpha = new Uint8Array(size.width * size.height);
  alpha.fill(255, 100, 135);
  const ring = computeRing(alpha, size.width, size.height, 4);
  const task = new AbortController();
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  const dispatch = vi.fn<Dispatch>(async request => {
    await blocked;
    return { kind: 'pixels', pixels: 'crop' in request ? request.crop : pixels, summary: 'Local patch.', measurements: {} };
  });
  const start = (taskId: string) => createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(), runLayerSource: dispatch,
  }, {
    source: { id: 'source', name: 'Photograph', role: 'source', ...pixels },
    workingBytes: data, nativeSize: size, assets: [], layerSources: ['lama', 'remove-mark'], sceneModel: null,
    taskId, signal: task.signal, dispatchGenerativeSource: vi.fn(),
  });
  const run = start('one');
  const competition = run.forCompetition!();
  const lama = { inpaint: 'lama' } as const;
  const simultaneous = Promise.all([run(lama, crop, alpha, ring), competition(lama, crop, alpha.slice(), ring)]);
  await vi.waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
  release();
  const [first, second] = await simultaneous;
  expect(dispatch).toHaveBeenCalledOnce();
  expect(first.data).not.toBe(second.data);
  expect(first.data).toEqual(second.data);
  first.data[0] = 0;
  expect((await run(lama, crop, alpha, ring)).data).toEqual(second.data);
  expect(dispatch).toHaveBeenCalledOnce();
  console.log('memoizeWorkerSources duplicate requests=3 workerCalls=1 duplicateWorkerCalls=0');

  const otherMask = alpha.slice();
  otherMask[120] = 0;
  await run(lama, crop, otherMask, ring);
  const otherCrop = { ...crop, data: crop.data.slice() };
  otherCrop.data[0] = 124;
  await run(lama, otherCrop, alpha, ring);
  await run({ op: 'remove-mark', params: { ventGuard: true } }, crop, alpha, ring);
  await start('two')(lama, crop, alpha, ring);
  await run(lama, crop, alpha, ring, undefined, new AbortController().signal);
  expect(dispatch.mock.calls.map(([request]) => [request.taskId, request.kind])).toEqual([
    ['one', 'lama'], ['one', 'lama'], ['one', 'lama'], ['one', 'remove-mark'], ['two', 'lama'], ['one', 'lama'],
  ]);
  task.abort();
  await expect(run(lama, crop, alpha, ring)).rejects.toMatchObject({ name: 'AbortError' });
  expect(dispatch).toHaveBeenCalledTimes(6);
  console.log('memoizeWorkerSources isolation reached=6 triggered=5 adversarialRejected=1');
});

it('leaves the paid source port unavailable to competition even when there is no local worker', async () => {
  const size = { width: 8, height: 8 };
  const crop = { ...size, roi: { x: 0, y: 0, ...size }, data: new Uint8Array(8 * 8 * 4).fill(255) };
  const alpha = new Uint8Array(8 * 8).fill(255);
  const ring = new Uint8Array(alpha.length);
  const dispatchGenerativeSource = vi.fn(async () => crop);
  const run = createGeneralImageProgramWorkerSources({
    status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
  }, {
    source: { id: 'photo', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(8, 8, crop.data)! },
    workingBytes: crop.data, nativeSize: size, assets: [], layerSources: [], sceneModel: null,
    taskId: 'local-only-contest', signal: new AbortController().signal, dispatchGenerativeSource,
  });
  const source = { generative: { prompt: 'Restore the surface.', refs: [] } } as const;
  await expect(run.forCompetition!()(source, crop, alpha, ring)).rejects.toMatchObject({ sourceKind: 'generative' });
  expect(dispatchGenerativeSource).not.toHaveBeenCalled();
  await run(source, crop, alpha, ring);
  expect(dispatchGenerativeSource).toHaveBeenCalledOnce();
  console.log('worker competition paid port reached=2 triggered=1 adversarialRejected=1');
});

describe('generalImageProgramWorkerSources.compositeGenerative', () => {
  function buildSceneFixture(options: { readonly withShadow?: boolean } = {}) {
    const size = { width: 112, height: 96 };
    const roi = { x: 0, y: 0, ...size };
    const pixels = size.width * size.height;
    const sourceData = new Uint8Array(pixels * 4);
    const truthData = new Uint8Array(pixels * 4);
    const subject = new Uint8Array(pixels);
    const floor = new Uint8Array(pixels);

    const sx0 = 22;
    const sx1 = size.width - 22;
    const sy0 = 12;
    const sy1 = size.height - 30;
    const fy0 = sy1 - 1;
    const fy1 = size.height - 6;
    const plateLin = SRGB8_TO_LINEAR[246]!;

    for (let y = 0; y < size.height; y++) {
      for (let x = 0; x < size.width; x++) {
        const i = y * size.width + x;
        const p = i * 4;
        const inSubj = x >= sx0 && x < sx1 && y >= sy0 && y < sy1;
        subject[i] = inSubj ? 255 : 0;
        const inFloor = !inSubj && y >= fy0 && y < fy1 && x >= 6 && x < size.width - 6;
        floor[i] = inFloor ? 255 : 0;

        const upperPanel = y < sy0 + Math.floor((sy1 - sy0) * 0.5);
        const stripe = ((x >> 1) + (y >> 1)) % 2 === 0 ? 1 : 0;
        const macro = upperPanel ? 0.16 : 0.04;
        const fgR = 0.10 + macro + 0.09 * stripe;
        const fgG = 0.15 + macro * 0.85 + 0.07 * (1 - stripe);
        const fgB = 0.22 + macro * 0.6 + 0.08 * stripe;

        let shadowAtten = 1;
        if (inFloor && x >= sx0 - 4 && x < sx1 + 10) {
          const dy = Math.max(0, y - sy1);
          const dx = Math.max(sx0 - x, 0, x - sx1);
          shadowAtten = 1 - 0.38 * Math.exp(-dy / 6.5) * Math.exp(-(dx * dx) / 28);
        }

        if (inSubj) {
          truthData[p] = encodeLinear(fgR);
          truthData[p + 1] = encodeLinear(fgG);
          truthData[p + 2] = encodeLinear(fgB);
          sourceData[p] = encodeLinear(Math.min(1, fgR * 1.38));
          sourceData[p + 1] = encodeLinear(Math.min(1, fgG * 1.28));
          sourceData[p + 2] = encodeLinear(Math.min(1, fgB * 1.15));
        } else {
          truthData[p] = encodeLinear(plateLin * shadowAtten);
          truthData[p + 1] = encodeLinear(plateLin * shadowAtten);
          truthData[p + 2] = encodeLinear(plateLin * shadowAtten);
          const bgAtten = options.withShadow ? shadowAtten : 1;
          sourceData[p] = encodeLinear(plateLin * bgAtten);
          sourceData[p + 1] = encodeLinear(plateLin * bgAtten);
          sourceData[p + 2] = encodeLinear(plateLin * bgAtten);
        }
        truthData[p + 3] = 255;
        sourceData[p + 3] = 255;
      }
    }

    const photo = { ...size, data: sourceData };
    const source = { id: 'source', name: 'Composite', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, sourceData)! };
    const scene = buildTier0SceneModel({ pixels: source, nativeSize: size, documentRevision: 'composite-g07' })!;
    const template = scene.listParts()[0]!;
    const { unreliable: _unreliable, ...basePart } = template;
    scene.registerPart({
      ...basePart,
      name: 'product',
      kind: 'product',
      label: 'Product',
      tier: 1,
      provenance: 'derived',
      bounds: { working: roi, native: roi, normalized: pixelBoxToNormalizedBox(roi, size) },
      coverage: 0.4,
      mask: createScenePartMaskHandle({ workingAlpha: subject, working: size, native: size }),
    });
    scene.registerPart({
      ...basePart,
      name: 'floor',
      kind: 'floor',
      label: 'Floor',
      tier: 1,
      provenance: 'derived',
      bounds: { working: roi, native: roi, normalized: pixelBoxToNormalizedBox(roi, size) },
      coverage: 0.2,
      mask: createScenePartMaskHandle({ workingAlpha: floor, working: size, native: size }),
    });
    const alpha = Uint8Array.from(subject, (v, i) => Math.max(v, floor[i]!));
    const stage = {
      raster: photo,
      atlas: scene.toPartAtlas(),
      grid: 'working',
      frame: null,
      where: { union: [{ part: 'product' }, { part: 'floor' }] },
    } as const satisfies NonNullable<Parameters<RunSourceFn>[4]>;

    return { size, roi, photo, source, truthData, subject, floor, alpha, scene, stage };
  }

  function createNoopLocalWorker(): GeneralImageWorkerPort {
    const unavailable = vi.fn();
    const runLayerSource = vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
      if (request.kind !== 'ground-composite') throw new Error('Expected ground-composite request.');
      // Local solver leaves the flat unshadowed floor unchanged, triggering Sandwich Mode B escalation.
      return { kind: 'pixels', pixels: request.crop, summary: 'No local shadow added', measurements: { groundApplied: 1 } };
    });
    return {
      status: unavailable,
      propose: unavailable,
      experiment: unavailable,
      imageEdit: unavailable,
      cancel: unavailable,
      runLayerSource,
    };
  }

  describe('generalImageProgramWorkerSources Sandwich Mode B composite-relight integration', () => {
    it('stays strictly local ($0) when allowCompositeRelight is omitted or when local output is already grounded', async () => {
      const ungrounded = buildSceneFixture({ withShadow: false });
      const worker = createNoopLocalWorker();
      const dispatchGen = vi.fn();

      const runDefault = createGeneralImageProgramWorkerSources(worker, {
        source: ungrounded.source,
        workingBytes: ungrounded.photo.data,
        nativeSize: ungrounded.size,
        assets: [ungrounded.source],
        layerSources: ['ground-composite'],
        sceneModel: ungrounded.scene,
        taskId: 'default-local',
        signal: new AbortController().signal,
        dispatchGenerativeSource: dispatchGen,
      });
      const defaultOut = await runDefault(
        { op: 'ground-composite', params: {} },
        { ...ungrounded.photo, roi: ungrounded.roi },
        ungrounded.alpha,
        new Uint8Array(ungrounded.alpha.length),
        ungrounded.stage,
      );
      expect(dispatchGen).not.toHaveBeenCalled();
      expect(defaultOut.data).toEqual(ungrounded.photo.data);

      // Even with allowCompositeRelight=true, an already-grounded photo stays byte-identical with 0 paid calls.
      const grounded = buildSceneFixture({ withShadow: true });
      const runClean = createGeneralImageProgramWorkerSources(createNoopLocalWorker(), {
        source: grounded.source,
        workingBytes: grounded.photo.data,
        nativeSize: grounded.size,
        assets: [grounded.source],
        layerSources: ['ground-composite'],
        sceneModel: grounded.scene,
        taskId: 'already-grounded',
        signal: new AbortController().signal,
        allowCompositeRelight: true,
        dispatchGenerativeSource: dispatchGen,
      });
      const cleanOut = await runClean(
        { op: 'ground-composite', params: {} },
        { ...grounded.photo, roi: grounded.roi },
        grounded.alpha,
        new Uint8Array(grounded.alpha.length),
        grounded.stage,
      );
      expect(dispatchGen).not.toHaveBeenCalled();
      expect(cleanOut.data).toEqual(grounded.photo.data);
    });

    it('escalates failed local composites with locked subject-interior registration anchors and fuses via Sandwich Mode B', async () => {
      const fixture = buildSceneFixture({ withShadow: false });
      const worker = createNoopLocalWorker();
      const zones = partitionCompositeGroundingZones(
        fixture.size.width, fixture.size.height, fixture.subject, fixture.floor, fixture.alpha,
      );

      // Mock composite-relight provider that corrupts interior high frequencies and writes garbage outside authorized.
      const mockGenerated = fixture.truthData.slice();
      for (let y = 0; y < fixture.size.height; y++) {
        for (let x = 0; x < fixture.size.width; x++) {
          const i = y * fixture.size.width + x;
          const p = i * 4;
          if (!fixture.alpha[i]) {
            mockGenerated[p] = 10;
            mockGenerated[p + 1] = 250;
            mockGenerated[p + 2] = 20;
            mockGenerated[p + 3] = 100;
          } else if (zones.erodedSubject[i]) {
            const corrupt = 20 * Math.sin(x * 0.8) * Math.cos(y * 0.6);
            mockGenerated[p] = Math.max(0, Math.min(255, Math.round(fixture.truthData[p]! + corrupt)));
            mockGenerated[p + 1] = Math.max(0, Math.min(255, Math.round(fixture.truthData[p + 1]! - corrupt)));
          }
        }
      }

      const dispatchGen = vi.fn(async (req: Parameters<NonNullable<import('@/lib/automation/generalImage/sources/types').SourceExecutionContext['runGenerative']>>[0]) => {
        expect(req.cropOnly).toBe(true);
        expect(req.prompt.length).toBeLessThanOrEqual(PAID_PATCH_PROMPT_LIMIT);
        expect(req.patchKind).toBe('composite-relight');
        expect(req.prompt).toContain('contact occlusion');
        // Verify eroded subject interior is locked as unmasked (0) registration anchor so anchorCount > 0.
        const sentAnchors = countCompositeRegistrationAnchors(req.rgbCrop.data, req.alpha, req.rgbCrop.width, req.rgbCrop.height);
        expect(sentAnchors).toBeGreaterThan(100);
        for (let i = 0; i < zones.erodedSubject.length; i++) {
          if (zones.erodedSubject[i]) expect(req.alpha[i]).toBe(0);
        }
        return { width: req.rgbCrop.width, height: req.rgbCrop.height, roi: req.rgbCrop.roi, data: mockGenerated };
      });

      const diagnostics: CompositeGenerativeGroundingDiagnostics[] = [];
      const run = createGeneralImageProgramWorkerSources(worker, {
        source: fixture.source,
        workingBytes: fixture.photo.data,
        nativeSize: fixture.size,
        assets: [fixture.source],
        layerSources: ['ground-composite'],
        sceneModel: fixture.scene,
        taskId: 'sandwich-mode-b',
        signal: new AbortController().signal,
        allowCompositeRelight: () => true,
        onCompositeRelightDiagnostics: d => diagnostics.push(d),
        dispatchGenerativeSource: dispatchGen,
      });

      const localContender = await run.forCompetition!()(
        { op: 'ground-composite', params: {} },
        { ...fixture.photo, roi: fixture.roi },
        fixture.alpha,
        new Uint8Array(fixture.alpha.length),
        fixture.stage,
      );
      expect(dispatchGen).not.toHaveBeenCalled();
      expect(diagnostics).toHaveLength(0);
      expect(localContender.data).toEqual(fixture.photo.data);
      console.log('composite worker competition reached=1 triggered=1 adversarialRejected=1');

      const result = await run(
        { op: 'ground-composite', params: {} },
        { ...fixture.photo, roi: fixture.roi },
        fixture.alpha,
        new Uint8Array(fixture.alpha.length),
        fixture.stage,
      );

      expect(dispatchGen).toHaveBeenCalledTimes(1);
      expect(diagnostics).toHaveLength(1);
      const diag = diagnostics[0]!;
      expect(diag.registrationAnchorCount).toBeGreaterThan(100);
      expect(diag.interiorHfNcc).toBeGreaterThanOrEqual(0.995);
      expect(diag.b13BoundarySamples).toBeGreaterThan(0);
      expect(diag.floorShadowPixels).toBeGreaterThan(0);
      expect(diag.outsideAuthorizedMaxDelta).toBe(0);
      expect(diag.alphaMaxDelta).toBe(0);

      // Double-check outside-authorized bytes directly on the returned crop.
      for (let i = 0; i < fixture.alpha.length; i++) {
        const p = i * 4;
        expect(result.data[p + 3]).toBe(fixture.photo.data[p + 3]);
        if (!fixture.alpha[i]) {
          expect(result.data.subarray(p, p + 4)).toEqual(fixture.photo.data.subarray(p, p + 4));
        }
      }

      console.info('workerSources composite-relight', {
        reached: 1,
        triggered: 1,
        registrationAnchorCount: diag.registrationAnchorCount,
        interiorHfNcc: diag.interiorHfNcc,
        floorShadowPixels: diag.floorShadowPixels,
      });
    });

    it('falls back cleanly to the local result on provider refusal or adversarial misaligned output, and respects compositeSubject lock', async () => {
      const fixture = buildSceneFixture({ withShadow: false });

      // 1. Provider refusal (consent off / cap reached) falls back verbatim to local result.
      const refusingGen = vi.fn(async () => {
        throw new SourceUnavailableError('source:generative', 'Spending cap reached.');
      });
      const runRefused = createGeneralImageProgramWorkerSources(createNoopLocalWorker(), {
        source: fixture.source,
        workingBytes: fixture.photo.data,
        nativeSize: fixture.size,
        assets: [fixture.source],
        layerSources: ['ground-composite'],
        sceneModel: fixture.scene,
        taskId: 'refused-fallback',
        signal: new AbortController().signal,
        allowCompositeRelight: true,
        dispatchGenerativeSource: refusingGen,
      });
      const refusedOut = await runRefused(
        { op: 'ground-composite', params: {} },
        { ...fixture.photo, roi: fixture.roi },
        fixture.alpha,
        new Uint8Array(fixture.alpha.length),
        fixture.stage,
      );
      expect(refusingGen).toHaveBeenCalledTimes(1);
      expect(refusedOut.data).toEqual(fixture.photo.data);

      // 2. Adversarial misaligned / garbage interior output is rejected by registration and falls back verbatim.
      const garbageGen = vi.fn(async (req: Parameters<NonNullable<import('@/lib/automation/generalImage/sources/types').SourceExecutionContext['runGenerative']>>[0]) => {
        const bad = new Uint8Array(req.rgbCrop.data.length).fill(255);
        for (let i = 0; i < bad.length; i += 4) {
          bad[i] = ((i * 37) % 255);
          bad[i + 1] = ((i * 91) % 255);
          bad[i + 2] = ((i * 13) % 255);
        }
        return { width: req.rgbCrop.width, height: req.rgbCrop.height, roi: req.rgbCrop.roi, data: bad };
      });
      const diagnostics: CompositeGenerativeGroundingDiagnostics[] = [];
      const runBad = createGeneralImageProgramWorkerSources(createNoopLocalWorker(), {
        source: fixture.source,
        workingBytes: fixture.photo.data,
        nativeSize: fixture.size,
        assets: [fixture.source],
        layerSources: ['ground-composite'],
        sceneModel: fixture.scene,
        taskId: 'misaligned-fallback',
        signal: new AbortController().signal,
        allowCompositeRelight: true,
        onCompositeRelightDiagnostics: d => diagnostics.push(d),
        dispatchGenerativeSource: garbageGen,
      });
      const badOut = await runBad(
        { op: 'ground-composite', params: {} },
        { ...fixture.photo, roi: fixture.roi },
        fixture.alpha,
        new Uint8Array(fixture.alpha.length),
        fixture.stage,
      );
      expect(garbageGen).toHaveBeenCalledTimes(1);
      expect(diagnostics).toHaveLength(0);
      expect(badOut.data).toEqual(fixture.photo.data);

      // 3. Protected compositeSubject keeps every subject pixel byte-identical while applying generative floor shadow.
      const goodGen = vi.fn(async (req: Parameters<NonNullable<import('@/lib/automation/generalImage/sources/types').SourceExecutionContext['runGenerative']>>[0]) => ({
        width: req.rgbCrop.width,
        height: req.rgbCrop.height,
        roi: req.rgbCrop.roi,
        data: fixture.truthData.slice(),
      }));
      const protectedDiag: CompositeGenerativeGroundingDiagnostics[] = [];
      const runProtected = createGeneralImageProgramWorkerSources(createNoopLocalWorker(), {
        source: fixture.source,
        workingBytes: fixture.photo.data,
        nativeSize: fixture.size,
        assets: [fixture.source],
        layerSources: ['ground-composite'],
        sceneModel: fixture.scene,
        taskId: 'protected-subject',
        signal: new AbortController().signal,
        allowCompositeRelight: true,
        onCompositeRelightDiagnostics: d => protectedDiag.push(d),
        dispatchGenerativeSource: goodGen,
      });
      const protectedOut = await runProtected(
        { op: 'ground-composite', params: {} },
        { ...fixture.photo, roi: fixture.roi },
        fixture.alpha,
        new Uint8Array(fixture.alpha.length),
        { ...fixture.stage, compositeSubject: { part: 'product' } },
      );
      expect(protectedDiag).toHaveLength(1);
      expect(protectedDiag[0]!.irradianceRatioMode).toBe('locked-verbatim');
      expect(protectedDiag[0]!.floorShadowPixels).toBeGreaterThan(0);
      for (let i = 0; i < fixture.subject.length; i++) {
        if (!fixture.subject[i]) continue;
        const p = i * 4;
        expect(protectedOut.data.subarray(p, p + 4)).toEqual(fixture.photo.data.subarray(p, p + 4));
      }

      console.info('workerSources composite-relight fallbacks', {
        reached: 3,
        triggered: 1,
        adversarialRejected: 2,
      });
    });
  });
});

describe('generalImageProgramWorkerSources.markReplace', () => {
function makeNoopWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return {
    status: unused,
    propose: unused,
    imageEdit: unused,
    experiment: unused,
    cancel: unused,
  };
}

function makeFlatRemoveMarkWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return {
    status: unused,
    propose: unused,
    imageEdit: unused,
    experiment: unused,
    cancel: unused,
    async runLayerSource(req) {
      if (req.kind !== 'remove-mark') throw new Error(`Unexpected layer source ${req.kind}`);
      const rgba = decodeGeneralImagePixels(req.crop)!;
      const mask = decodeGeneralImageBytes(req.alpha8Base64, req.crop.width * req.crop.height)!;
      const out = rgba.slice();
      // Flat gray fill inside oldMark leaves crossing stripes broken so measuredRemovalNeedsPaidPatch fires.
      for (let i = 0; i < mask.length; i++) {
        if (mask[i]) out.set([118, 118, 118, 255], i * 4);
      }
      return {
        kind: 'pixels',
        pixels: encodeGeneralImagePixels(req.crop.width, req.crop.height, out)!,
        summary: 'Flat test removal.',
        measurements: {},
      };
    },
  };
}

function makeReplacementLogoAsset(): GeneralImageAsset {
  const width = 36, height = 20;
  const data = new Uint8Array(width * height * 4);
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      if (x < 8 || y < 6 || y >= height - 6 || (x >= 20 && x < 26)) {
        data.set([32, 84, 168, 255], (y * width + x) * 4);
      }
    }
  }
  return {
    id: 'replacement-logo',
    name: 'Replacement logo',
    role: 'reference',
    ...encodeGeneralImagePixels(width, height, data)!,
  };
}

function makeTiltedMarkScene(options: {
  readonly scale?: number;
  readonly striped?: boolean;
  readonly includePersonOverlap?: boolean;
} = {}) {
  const scale = options.scale ?? 1;
  const width = Math.round(144 * scale);
  const height = Math.round(112 * scale);
  const corners: QuadCorners = [
    { x: 18 * scale, y: 18 * scale },
    { x: 124 * scale, y: 26 * scale },
    { x: 118 * scale, y: 88 * scale },
    { x: 24 * scale, y: 94 * scale },
  ];
  const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
  const panel = new Uint8Array(width * height);
  const oldMark = new Uint8Array(width * height);
  const person = new Uint8Array(width * height);
  const cleanData = new Uint8Array(width * height * 4);
  const stripePeriod = Math.max(2, Math.round(14 * scale));
  const stripeHalf = Math.max(1, Math.round(7 * scale));

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const pos = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
      if (pos && pos.x >= 0 && pos.x < 1 && pos.y >= 0 && pos.y < 1) panel[i] = 255;
      const tone = options.striped
        ? Math.max(0, Math.min(255, ((y % stripePeriod < stripeHalf) ? 55 : 180) + ((x + y) % 2 === 0 ? 2 : -2)))
        : encodeLinear(Math.max(0.04, Math.min(0.95, 0.30 + (x / width - 0.5) * 0.10 + ((x + y) % 2 === 0 ? 0.008 : -0.008))));
      cleanData.set(panel[i] ? [tone, tone, tone, 255] : [62, 74, 88, 255], i * 4);
    }
  }

  const markedData = cleanData.slice();
  const ox0 = Math.round(44 * scale), ox1 = Math.round(88 * scale);
  const oy0 = Math.round(32 * scale), oy1 = Math.round(76 * scale);
  for (let y = oy0; y < oy1; y++) {
    for (let x = ox0; x < ox1; x++) {
      const i = y * width + x;
      oldMark[i] = 255;
      const p = i * 4;
      if (options.striped) {
        markedData[p] = Math.min(255, Math.round(cleanData[p]! * 0.8 + 44));
        markedData[p + 1] = Math.max(0, Math.round(cleanData[p + 1]! * 0.8 + 8));
        markedData[p + 2] = Math.max(0, Math.round(cleanData[p + 2]! * 0.8 + 8));
      } else {
        markedData.set([212, 36, 32, 255], p);
      }
    }
  }

  if (options.includePersonOverlap) {
    for (let y = Math.round(30 * scale); y < Math.round(46 * scale); y++) {
      for (let x = Math.round(40 * scale); x < Math.round(52 * scale); x++) {
        person[y * width + x] = 255;
      }
    }
  }

  return {
    raster: { width, height, data: markedData } as Raster,
    clean: { width, height, data: cleanData } as Raster,
    panel,
    oldMark,
    person,
  };
}

function cropMask(mask: Uint8Array, width: number, roi?: PixelRect): Uint8Array {
  if (!roi) return mask;
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * width + roi.x;
    out.set(mask.subarray(start, start + roi.width), y * roi.width);
  }
  return out;
}

function makeAtlas(working: ReturnType<typeof makeTiltedMarkScene>, native: ReturnType<typeof makeTiltedMarkScene>, includePerson = false): PartAtlas {
  const parts = ['panel', 'old-badge', ...(includePerson ? ['person'] : [])];
  const metas: Record<string, PartAtlasPartMeta> = {
    panel: {
      id: 'panel', kind: 'surface', label: 'Panel',
      box: { left: 1000, top: 1000, right: 9000, bottom: 9000 },
      coverage: 0.5, dominantRgb: [140, 140, 140], reliable: true,
    },
    'old-badge': {
      id: 'old-badge', kind: 'mark', label: 'Old badge',
      box: { left: 3000, top: 3000, right: 6200, bottom: 7000 },
      coverage: 0.15, dominantRgb: [212, 36, 32], reliable: true,
    },
    ...(includePerson ? {
      person: {
        id: 'person', kind: 'person', label: 'Person',
        box: { left: 2500, top: 2500, right: 4000, bottom: 4500 },
        coverage: 0.05, dominantRgb: [180, 140, 120], reliable: true,
      },
    } : {}),
  };
  return {
    workingSize: working.raster,
    nativeSize: native.raster,
    listParts: () => parts,
    listPicks: () => [],
    isReliable: ref => 'part' in ref && parts.includes(ref.part),
    getPartMeta: ref => 'part' in ref ? metas[ref.part] ?? null : null,
    getMask: (ref, grid, roi) => {
      if (!('part' in ref)) return null;
      const scene = grid === 'working' ? working : native;
      const mask = ref.part === 'panel' ? scene.panel : ref.part === 'old-badge' ? scene.oldMark : ref.part === 'person' ? scene.person : null;
      return mask ? cropMask(mask, scene.raster.width, roi) : null;
    },
  };
}

describe('generalImageProgramWorkerSources Ask mark-replace Sandwich Mode A wiring', () => {
  it('places the one attached reference when the planner names it by its file name instead of its asset id', async () => {
    const working = makeTiltedMarkScene({ scale: 1, striped: false });
    const native = makeTiltedMarkScene({ scale: 2.15, striped: false });
    const atlas = makeAtlas(working, native);
    const logo = makeReplacementLogoAsset();
    const sourceAsset: GeneralImageAsset = {
      id: 'source', name: 'Source', role: 'source',
      ...encodeGeneralImagePixels(working.raster.width, working.raster.height, working.raster.data)!,
    };
    const draftFor = async (asset: string) => {
      const runSource = createGeneralImageProgramWorkerSources(makeNoopWorker(), {
        source: sourceAsset, workingBytes: working.raster.data, nativeSize: native.raster,
        assets: [sourceAsset, { ...logo, id: 'ref-7f3a', name: 'label-unit2.png' }], layerSources: [], sceneModel: null,
        taskId: 'ask-ref-name', signal: AbortSignal.timeout(15_000), allowMarkReplaceCleanPlate: () => true,
        dispatchGenerativeSource: vi.fn(async () => { throw new Error('No paid call expected.'); }),
      });
      return executeLayerProgram({
        program: {
          programId: `ask-ref-${asset}`, sourceSha256: 'c'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
          pre: [{ id: 'replace-logo', kind: 'patch', where: { part: 'panel' }, source: { asset, fit: 'contain' }, detail: 'none' }],
        },
        atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster, cache: createLayerRenderCache(),
        resolveMatte: adaptResolveMatteForRunner(), runSource, writePermissionMask: { size: native.raster, alpha: native.panel },
      });
    };
    const byId = await draftFor('ref-7f3a');
    const byName = await draftFor('label-unit2.png');
    expect(byId.raster.data).not.toEqual(working.raster.data);
    expect(byName.raster.data).toEqual(byId.raster.data);

    // Machine-made references (collection-reference, edit_result, REPAIR, REPAIR_PARENT) never resolve as artwork to place.
    for (const machineId of ['collection-reference', 'edit_result', 'REPAIR', 'REPAIR_PARENT']) {
      const runMachineOnly = createGeneralImageProgramWorkerSources(makeNoopWorker(), {
        source: sourceAsset, workingBytes: working.raster.data, nativeSize: native.raster,
        assets: [sourceAsset, { ...logo, id: machineId, name: 'Reference' }], layerSources: [], sceneModel: null,
        taskId: `ask-machine-ref-${machineId}`, signal: AbortSignal.timeout(15_000), allowMarkReplaceCleanPlate: () => true,
        dispatchGenerativeSource: vi.fn(async () => { throw new Error('No paid call expected.'); }),
      });
      for (const requested of ['logo', 'unknown-label.png', machineId]) {
        await expect(executeLayerProgram({
          program: {
            programId: `ask-machine-${machineId}-${requested}`, sourceSha256: 'c'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
            pre: [{ id: 'replace-logo', kind: 'patch', where: { part: 'panel' }, source: { asset: requested, fit: 'contain' }, detail: 'none' }],
          },
          atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster, cache: createLayerRenderCache(),
          resolveMatte: adaptResolveMatteForRunner(), runSource: runMachineOnly, writePermissionMask: { size: native.raster, alpha: native.panel },
        })).rejects.toThrow(/could not be resolved/i);
      }
    }
  });

  it('routes single-layer Ask mark-replace through executeMarkReplaceSandwich at $0 with exact Keep-vs-cold-native parity', async () => {
    const working = makeTiltedMarkScene({ scale: 1, striped: false });
    const native = makeTiltedMarkScene({ scale: 2.15, striped: false });
    const atlas = makeAtlas(working, native);
    const logo = makeReplacementLogoAsset();
    const sourceAsset: GeneralImageAsset = {
      id: 'source',
      name: 'Source',
      role: 'source',
      ...encodeGeneralImagePixels(working.raster.width, working.raster.height, working.raster.data)!,
    };
    const diagnostics: Readonly<Record<string, unknown>>[] = [];
    const dispatchGenerativeSource = vi.fn(async () => {
      throw new Error('Paid escalation must not fire when local removal is clean.');
    });
    const runSource = createGeneralImageProgramWorkerSources(makeNoopWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: native.raster,
      assets: [sourceAsset, logo],
      layerSources: [],
      sceneModel: null,
      taskId: 'ask-mr-local',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      onMarkReplaceDiagnostics: d => diagnostics.push(d),
      dispatchGenerativeSource,
    });
    const program: LayerProgram = {
      programId: 'ask-mark-replace-local',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      reframe: null,
      post: [],
      pre: [{
        id: 'replace-logo',
        kind: 'patch',
        where: { part: 'panel' },
        source: { asset: 'replacement-logo', fit: 'contain' },
        detail: 'none',
      }],
    };

    const draft = await executeLayerProgram({
      program,
      atlas,
      target: 'preview',
      workingSource: working.raster,
      nativeSource: native.raster,
      cache: createLayerRenderCache(),
      resolveMatte: adaptResolveMatteForRunner(),
      runSource,
      writePermissionMask: { size: native.raster, alpha: native.panel },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const publication = await renderNativeLayerProgramPublication(
      native.raster,
      retained.programSteps!,
      AbortSignal.timeout(15_000),
      native.panel,
    );
    const cold = await executeLayerProgram({
      program,
      atlas,
      target: 'native-keep',
      workingSource: working.raster,
      nativeSource: native.raster,
      cache: createLayerRenderCache(),
      resolveMatte: adaptResolveMatteForRunner(),
      runSource,
      writePermissionMask: { size: native.raster, alpha: native.panel },
    });

    expect(dispatchGenerativeSource).not.toHaveBeenCalled();
    expect(diagnostics.length).toBeGreaterThanOrEqual(2);
    expect(diagnostics[0]).toMatchObject({
      substrateSource: 'local-donor',
      counters: { reached: 1, localCleanWins: 1, paidEscalated: 0 },
    });
    // Retained native Keep matches cold native execution byte-for-byte with zero outside writes.
    expect(publication.after.data).toEqual(cold.raster.data);
    for (let i = 0; i < native.panel.length; i++) {
      const p = i * 4;
      expect(publication.after.data[p + 3]).toBe(native.raster.data[p + 3]);
      if (!native.panel[i]) {
        expect(publication.after.data.subarray(p, p + 4)).toEqual(native.raster.data.subarray(p, p + 4));
      }
    }
    console.log(`ask markReplace local reached=${diagnostics.length} localWins=2 paidCalls=0 keepVsColdMaxDelta=0`);
  });

  it('enforces consent, competition, and person guards on clean-plate escalation and skips when an earlier layer removed the mark', async () => {
    const working = makeTiltedMarkScene({ scale: 1, striped: true });
    const logo = makeReplacementLogoAsset();
    const sourceAsset: GeneralImageAsset = {
      id: 'source',
      name: 'Source',
      role: 'source',
      ...encodeGeneralImagePixels(working.raster.width, working.raster.height, working.raster.data)!,
    };
    const program: LayerProgram = {
      programId: 'ask-mark-replace-guards',
      sourceSha256: 'd'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      reframe: null,
      post: [],
      pre: [{
        id: 'replace-logo',
        kind: 'patch',
        where: { part: 'panel' },
        source: { asset: 'replacement-logo', fit: 'contain' },
        detail: 'none',
      }],
    };
    const atlas = makeAtlas(working, working);

    // 1. Consent/service disabled (allowMarkReplaceCleanPlate=false) -> 0 paid calls even when local removal fails.
    const deniedGen = vi.fn(async (req: Parameters<NonNullable<Parameters<typeof createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource']>>[0]) => req.rgbCrop);
    const runDenied = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: working.raster,
      assets: [sourceAsset, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-denied',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => false,
      dispatchGenerativeSource: deniedGen,
    });
    await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: runDenied,
    });
    expect(deniedGen).not.toHaveBeenCalled();

    // 2. Competition mode (forCompetition) -> 0 paid calls even when allowMarkReplaceCleanPlate=true.
    const compGen = vi.fn(async (req: Parameters<NonNullable<Parameters<typeof createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource']>>[0]) => req.rgbCrop);
    const runAllowed = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: working.raster,
      assets: [sourceAsset, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-comp',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      dispatchGenerativeSource: compGen,
    });
    await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(),
      runSource: runAllowed.forCompetition!(),
    });
    expect(compGen).not.toHaveBeenCalled();

    // 3. Person overlapping old mark -> 0 paid calls, fail-closed refusal when placement collides with person.
    const withPerson = makeTiltedMarkScene({ scale: 1, striped: true, includePersonOverlap: true });
    const personAtlas = makeAtlas(withPerson, withPerson, true);
    const personSource: GeneralImageAsset = {
      ...sourceAsset,
      ...encodeGeneralImagePixels(withPerson.raster.width, withPerson.raster.height, withPerson.raster.data)!,
    };
    const personGen = vi.fn(async (req: Parameters<NonNullable<Parameters<typeof createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource']>>[0]) => req.rgbCrop);
    const runPerson = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: personSource,
      workingBytes: withPerson.raster.data,
      nativeSize: withPerson.raster,
      assets: [personSource, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-person',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      dispatchGenerativeSource: personGen,
    });
    await expect(executeLayerProgram({
      program, atlas: personAtlas, target: 'preview', workingSource: withPerson.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: runPerson,
    })).rejects.toThrow(/overlaps protected pixels/i);
    expect(personGen).not.toHaveBeenCalled();

    // 4. Two-layer program where remove-old already cleared old-badge -> downstream asset skips sandwich re-removal.
    const twoLayerDiag: Readonly<Record<string, unknown>>[] = [];
    const modelPainted: unknown[] = [];
    const onModelPainted = (painted: unknown) => modelPainted.push(painted);
    const runTwoLayer = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: working.raster,
      assets: [sourceAsset, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-twolayer',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      onMarkReplaceDiagnostics: d => twoLayerDiag.push(d),
      onModelPainted,
      dispatchGenerativeSource: compGen,
    });
    await executeLayerProgram({
      program: {
        ...program,
        pre: [
          { id: 'remove-old', kind: 'patch', where: { part: 'old-badge' }, source: { fill: 'match-ring' }, detail: 'none' },
          ...program.pre,
        ],
      },
      atlas,
      target: 'preview',
      workingSource: working.raster,
      cache: createLayerRenderCache(),
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: runTwoLayer,
    });
    expect(twoLayerDiag).toHaveLength(0);
    expect(modelPainted).toEqual([]);

    // 5. Authorized clean-plate escalation when local removal fails -> sends patchKind='clean-plate' with refs=[].
    const paidCalls: Parameters<NonNullable<Parameters<typeof createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource']>>[0][] = [];
    const paidDiag: Readonly<Record<string, unknown>>[] = [];
    const runPaid = createGeneralImageProgramWorkerSources(makeFlatRemoveMarkWorker(), {
      source: sourceAsset,
      workingBytes: working.raster.data,
      nativeSize: working.raster,
      assets: [sourceAsset, logo],
      layerSources: ['remove-mark'],
      sceneModel: null,
      taskId: 'ask-mr-paid',
      signal: AbortSignal.timeout(15_000),
      allowMarkReplaceCleanPlate: () => true,
      onMarkReplaceDiagnostics: d => paidDiag.push(d),
      onModelPainted,
      dispatchGenerativeSource: async req => {
        paidCalls.push(req);
        const out = req.rgbCrop.data.slice();
        for (let y = 0; y < req.rgbCrop.height; y++) {
          for (let x = 0; x < req.rgbCrop.width; x++) {
            const ci = y * req.rgbCrop.width + x;
            if (!req.alpha[ci]) continue;
            const si = ((req.rgbCrop.roi.y + y) * working.clean.width + req.rgbCrop.roi.x + x) * 4;
            for (let c = 0; c < 3; c++) {
              out[ci * 4 + c] = encodeLinear(Math.min(1, SRGB8_TO_LINEAR[working.clean.data[si + c]!]! * 1.03));
            }
          }
        }
        return { ...req.rgbCrop, data: out };
      },
    });
    await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: runPaid,
    });
    expect(paidCalls).toHaveLength(1);
    expect(paidCalls[0]?.patchKind).toBe('clean-plate');
    expect(paidCalls[0]?.cropOnly).toBe(true);
    expect(paidCalls[0]?.refs).toEqual([]);
    expect(modelPainted).toEqual([program.pre[0]?.kind === 'patch' && program.pre[0].source]);
    expect(paidDiag[0]).toMatchObject({
      substrateSource: 'paid-clean-plate',
      counters: { reached: 1, needsPaidTriggered: 1, paidEscalated: 1, paidAccepted: 1 },
    });
    console.log('ask markReplace guards reached=5 triggered=4 adversarialRejected=3 paidCleanPlate=1');
  });
});
});

describe('generalImageProgramWorkerSources.nativeRoiGate', () => {
// Native 880×660 previewed at 400×300: an exact 2.2× factor, so the preview has lost the 8×8 grid.
const NW = 880, NH = 660, WW = 400, WH = 300;
// The planted object, on both grids (11 native px = 5 working px).
const OBJ_N: PixelRect = { x: 330, y: 220, width: 220, height: 220 };
const OBJ_W: PixelRect = { x: 150, y: 100, width: 100, height: 100 };

/** A smooth gradient with a textured dark object, then JPEG-like 8×8 block offsets (strongest on the object). */
function blockyScene(): Raster {
  const data = new Uint8Array(NW * NH * 4);
  for (let y = 0; y < NH; y++) for (let x = 0; x < NW; x++) {
    const inObject = x >= OBJ_N.x && x < OBJ_N.x + OBJ_N.width && y >= OBJ_N.y && y < OBJ_N.y + OBJ_N.height;
    let r = 90 + x * 0.08 + y * 0.04, g = 100 + x * 0.06 + y * 0.05, b = 120 + x * 0.04 + y * 0.03;
    if (inObject) { r = 40 + ((x >> 4) & 1) * 30; g = 45 + ((y >> 4) & 1) * 30; b = 60; }
    const offset = ((x >> 3) * 7 + (y >> 3) * 3) % 5 - 2;
    const o = (y * NW + x) * 4;
    const k = inObject ? 4 : 1;
    data[o] = clamp(r + offset * k); data[o + 1] = clamp(g + offset * k); data[o + 2] = clamp(b + offset * k); data[o + 3] = 255;
  }
  return { width: NW, height: NH, data };
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/** Box downscale, each native pixel to one cell (non-integer factors as for real photos). */
function shrink(image: Raster, width = WW, height = WH): Raster {
  const sums = new Float64Array(width * height * 4), counts = new Uint32Array(width * height);
  for (let sy = 0; sy < image.height; sy++) {
    const y = Math.floor((sy + 0.5) * height / image.height);
    for (let sx = 0; sx < image.width; sx++) {
      const cell = y * width + Math.floor((sx + 0.5) * width / image.width);
      counts[cell]!++;
      for (let c = 0; c < 4; c++) sums[cell * 4 + c]! += image.data[(sy * image.width + sx) * 4 + c]!;
    }
  }
  return { width, height, data: Uint8Array.from(sums, (v, i) => Math.round(v / counts[i >> 2]!)) };
}

function slice(image: Raster, roi: PixelRect): Uint8Array {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const from = ((roi.y + y) * image.width + roi.x) * 4;
    data.set(image.data.subarray(from, from + roi.width * 4), y * roi.width * 4);
  }
  return data;
}

const equal = (a: Uint8Array, b: Uint8Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength)
  .equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));

function noopWorker(): GeneralImageWorkerPort {
  const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
  return { status: unused, propose: unused, imageEdit: unused, experiment: unused, cancel: unused };
}

function rectMask(rect: (grid: 'working' | 'native') => PixelRect, size: (grid: 'working' | 'native') => { width: number; height: number }) {
  return (grid: string, roi?: PixelRect): Uint8Array => {
    const g = grid === 'working' ? 'working' : 'native';
    const full = size(g), r = rect(g);
    const area = roi ?? { x: 0, y: 0, width: full.width, height: full.height };
    const out = new Uint8Array(area.width * area.height);
    for (let y = 0; y < area.height; y++) for (let x = 0; x < area.width; x++) {
      const px = area.x + x, py = area.y + y;
      if (px >= r.x && px < r.x + r.width && py >= r.y && py < r.y + r.height) out[y * area.width + x] = 255;
    }
    return out;
  };
}

function atlasFor(working: Raster, native: Raster): PartAtlas {
  const size = (g: 'working' | 'native') => g === 'working' ? working : native;
  const masks: Record<string, (grid: string, roi?: PixelRect) => Uint8Array> = {
    'whole-photo': rectMask(g => ({ x: 0, y: 0, width: size(g).width, height: size(g).height }), size),
    object: rectMask(g => g === 'working' ? OBJ_W : OBJ_N, size),
  };
  const meta = (id: string) => id === 'whole-photo'
    ? { id, kind: 'surface' as const, label: 'Whole photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 },
      coverage: 1, dominantRgb: [128, 128, 128] as const, reliable: true }
    : { id, kind: 'object' as const, label: 'Object', box: { left: 3750, top: 3333, right: 6250, bottom: 6667 },
      coverage: 0.083, dominantRgb: [50, 55, 60] as const, reliable: true };
  return {
    workingSize: { width: working.width, height: working.height },
    nativeSize: { width: native.width, height: native.height },
    listParts: () => Object.keys(masks),
    listPicks: () => [],
    isReliable: ref => 'part' in ref && ref.part in masks,
    getPartMeta: ref => 'part' in ref && ref.part in masks ? meta(ref.part) : null,
    getMask: (ref, grid, roi) => 'part' in ref && ref.part in masks ? masks[ref.part]!(grid, roi) : null,
  } as PartAtlas;
}

function programOf(pre: LayerProgram['pre']): LayerProgram {
  return { programId: 'native-roi-gate', sourceSha256: 'e'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [],
    reframe: null, post: [], pre };
}

const REMOVE = { id: 'remove', kind: 'patch', where: { part: 'object' }, source: { fill: 'match-ring' }, detail: 'none' } as const;
const repairOn = (part: string) =>
  ({ id: 'jpeg', kind: 'patch', where: { part }, source: { op: 'repair-compression', params: {} }, detail: 'none' }) as const;

function sourcesFor(working: Raster, native: Raster, reads: PixelRect[]) {
  const sourceAsset: GeneralImageAsset = {
    id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(working.width, working.height, working.data)!,
  };
  return createGeneralImageProgramWorkerSources(noopWorker(), {
    source: sourceAsset, workingBytes: working.data, nativeSize: { width: native.width, height: native.height },
    readNativeRoi: async roi => { reads.push(roi); return slice(native, roi); },
    assets: [sourceAsset], layerSources: [], sceneModel: null, taskId: 'native-roi-gate', signal: AbortSignal.timeout(60_000),
    dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
  });
}

/** Preview through the production Source factory with the native reader, then the native Keep. */
async function previewAndKeep(native: Raster, pre: LayerProgram['pre']) {
  const working = shrink(native);
  const reads: PixelRect[] = [];
  const runSource = sourcesFor(working, native, reads);
  const program = programOf(pre);
  const preview = await executeLayerProgram({
    program, atlas: atlasFor(working, native), target: 'preview', workingSource: working, nativeSource: native,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource,
  });
  const retained = buildLayerProgramOperationRaster(preview, 0, { width: native.width, height: native.height });
  const keep = retained.programSteps
    ? (await renderNativeLayerProgramPublication(native, retained.programSteps, AbortSignal.timeout(60_000))).after
    : native;
  return { working, preview: preview.raster, keep, reads };
}

/** Worst channel gap between the preview and the downscaled Keep inside `rect` (shrunk by `inset` working px). */
function worstGap(preview: Raster, keep: Raster, rect: PixelRect, inset: number): number {
  const shrunk = shrink(keep);
  let worst = 0;
  for (let y = rect.y + inset; y < rect.y + rect.height - inset; y++) for (let x = rect.x + inset; x < rect.x + rect.width - inset; x++) {
    for (let c = 0; c < 3; c++) {
      const i = (y * WW + x) * 4 + c;
      worst = Math.max(worst, Math.abs(shrunk.data[i]! - preview.data[i]!));
    }
  }
  return worst;
}

describe('op:repair-compression native reader after an earlier edit', () => {
  it('previews what Keep writes inside a region an earlier removal changed', async () => {
    const native = blockyScene();
    const removalOnly = await previewAndKeep(native, [REMOVE]);
    const both = await previewAndKeep(native, [REMOVE, repairOn('object')]);
    // Removal alone sets how closely a working preview can match its own native Keep; the repair may not widen it.
    const base = worstGap(removalOnly.preview, removalOnly.keep, OBJ_W, 2);
    const gap = worstGap(both.preview, both.keep, OBJ_W, 2);
    console.log(`native-roi-gate removal-only gap=${base} removal+repair gap=${gap} reads=${both.reads.length}`);
    // Main measured the repair on the native object Keep no longer has: an 11-level gap here.
    expect(gap).toBeLessThanOrEqual(base + 1);
    expect(both.reads).toEqual([]);
  }, 120_000);

  it('keeps the repair as the first or only layer exactly as before: native read, preview and Keep', async () => {
    const native = blockyScene();
    const only = await previewAndKeep(native, [repairOn('whole-photo')]);
    expect(only.reads).toEqual([{ x: 0, y: 0, width: NW, height: NH }]);
    expect(equal(only.keep.data, repairCompressionArtefactsTiled(native).data)).toBe(true);
    expect(equal(only.preview.data, only.working.data)).toBe(false);

    const first = await previewAndKeep(native, [repairOn('whole-photo'), REMOVE]);
    expect(first.reads).toEqual([{ x: 0, y: 0, width: NW, height: NH }]);
    // Outside the removed object the first-layer preview is the only-layer preview, byte for byte.
    const outside = { x: 0, y: 0, width: WW, height: OBJ_W.y - 4 };
    expect(equal(slice(first.preview, outside), slice(only.preview, outside))).toBe(true);
  }, 120_000);

  it('reads natively when the earlier edit lies outside what the repair reads', async () => {
    const native = blockyScene();
    const working = shrink(native);
    const reads: PixelRect[] = [];
    const runSource = sourcesFor(working, native, reads);
    const atlas = atlasFor(working, native);
    const roi: PixelRect = { x: 0, y: 0, width: 60, height: 60 };
    const crop: RgbCrop = { width: roi.width, height: roi.height, roi, data: slice(working, roi) };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);
    const ring = new Uint8Array(roi.width * roi.height);
    const source = { op: 'repair-compression', params: {} } as const;
    const edited = (rect: PixelRect): Raster => {
      const data = working.data.slice();
      for (let y = rect.y; y < rect.y + rect.height; y++) for (let x = rect.x; x < rect.x + rect.width; x++) data[(y * WW + x) * 4] ^= 1;
      return { width: WW, height: WH, data };
    };
    const stage = (raster: Raster, frame: unknown = null) =>
      ({ raster, atlas, grid: 'working' as const, frame: frame as never, where: { part: 'whole-photo' } });

    await runSource(source, crop, alpha, ring, stage(working));
    expect(reads).toHaveLength(1);
    // The native window is the region plus 16 native px: an edit 9 working px (≈20 native px) away is outside it.
    await runSource(source, crop, alpha, ring, stage(edited({ x: 69, y: 0, width: 10, height: 10 })));
    expect(reads).toHaveLength(2);
    // An edit in the collar the repair reads, though outside the region it writes, withholds the reader.
    const inCollar = await runSource(source, crop, alpha, ring, stage(edited({ x: 62, y: 0, width: 2, height: 2 })));
    expect(reads).toHaveLength(2);
    expect(inCollar.compressionRepairReplay).toBeUndefined();
    expect(equal(inCollar.data, repairCompressionArtefacts({ width: roi.width, height: roi.height, data: crop.data }).data)).toBe(true);
    // A reframed stage never reads native pixels, as before.
    await runSource(source, crop, alpha, ring, stage(working, { requestedSize: { width: NW, height: NH } }));
    expect(reads).toHaveLength(2);
  }, 60_000);
});
});

describe('generalImageProgramWorkerSources.paidRemoval', () => {
  const createScenePartMaskHandle = createScenePartMaskHandle2;
  const GEMINI_SERVICE = {
    provider: 'gemini',
    model: 'gemini-nano-banana-2.1',
    executionRevision: 'gemini-image-jpeg-full-frame-auto-v4',
    maxCostMicrosPerCall: 1_500_000,
  } as const;

  function sha256(bytes: Uint8Array): string {
    return createHash('sha256').update(bytes).digest('hex');
  }

  function makeStructuredScene(structured: boolean): {
    readonly width: number;
    readonly height: number;
    readonly clean: Raster;
    readonly marked: Raster;
    readonly markBox: PixelRect;
    readonly markAlpha: Uint8Array;
  } {
    const width = 160;
    const height = 160;
    const cleanData = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const louver = structured ? (y % 10 < 4 ? 48 : 196) : 162;
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        cleanData[p] = louver;
        cleanData[p + 1] = louver;
        cleanData[p + 2] = louver;
        cleanData[p + 3] = 255;
      }
    }
    const clean: Raster = { width, height, data: cleanData };
    const markedData = cleanData.slice();
    const markBox: PixelRect = { x: 56, y: 60, width: 48, height: 36 };
    const markAlpha = new Uint8Array(width * height);
    for (let y = markBox.y; y < markBox.y + markBox.height; y += 1) {
      for (let x = markBox.x; x < markBox.x + markBox.width; x += 1) {
        const idx = y * width + x;
        markAlpha[idx] = 255;
        const p = idx * 4;
        markedData[p] = 224;
        markedData[p + 1] = 32;
        markedData[p + 2] = 40;
        markedData[p + 3] = 255;
      }
    }
    return {
      width,
      height,
      clean,
      marked: { width, height, data: markedData },
      markBox,
      markAlpha,
    };
  }

  function buildAskHarness(options: {
    readonly structured: boolean;
    readonly paidEnabled: boolean;
    readonly maxImageCostMicros: number;
    readonly providerOutcome: 'clean' | 'worse-flat' | 'cap-refusal';
    readonly rankerEnabled?: boolean;
    readonly openEdge?: boolean;
    /** The check of products and people passes the on-device draft and doubts the clean paid picture. */
    readonly gateDoubtsPaid?: boolean;
  }) {
    const fixture = makeStructuredScene(options.structured);
    const { width, height, clean, marked, markBox, markAlpha } = fixture;
    const sourcePixels = encodeGeneralImagePixels(width, height, marked.data)!;
    const sourceAsset = { id: 'photo', name: 'Panel.png', role: 'source' as const, ...sourcePixels };
    const sceneModel = buildTier0SceneModel({
      pixels: sourceAsset,
      nativeSize: { width, height },
      documentRevision: 'paid-removal-e2e',
      tools: { segmentText: async () => [] },
    })!;
    sceneModel.registerPart({
      name: 'overlay-mark',
      kind: 'mark',
      label: 'Red mark',
      tier: 1,
      confidence: 0.96,
      scoreKind: 'predicted-iou',
      provenance: 'tier1-mark-stroke',
      coverage: (markBox.width * markBox.height) / (width * height),
      bounds: buildScenePartBounds(markBox, { width, height }, { width, height }),
      surface: analyzePartSurface(marked, markAlpha, markBox),
      markCore: markAlpha,
      mask: createScenePartMaskHandle({
        working: { width, height },
        native: { width, height },
        workingAlpha: markAlpha,
      }),
    });
    const baseAtlas = sceneModel.toPartAtlas();
    const atlas: PartAtlas = {
      ...baseAtlas,
      getMarkCore: (ref, grid, roi) => baseAtlas.getMarkCore?.(ref, grid, roi) ?? baseAtlas.getMask(ref, grid, roi),
    };
    const wireScene: LayerProgramWireScene = {
      native: { width, height },
      working: { width, height },
      backdrop: 'uncertain',
      subject: null,
      tilt: null,
      corners: [],
      logoReference: false,
      upscale: false,
      ...(options.paidEnabled ? { generativeEditAvailable: true as const } : {}),
      markRemoval: true,
      parts: [
        {
          id: 'overlay-mark',
          pick: 1,
          label: 'Red mark',
          kind: 'mark',
          reliable: true,
          box: {
            left: Math.round((markBox.x / width) * 10_000),
            top: Math.round((markBox.y / height) * 10_000),
            right: Math.round(((markBox.x + markBox.width) / width) * 10_000),
            bottom: Math.round(((markBox.y + markBox.height) / height) * 10_000),
          },
        },
      ],
    };

    // Real Ask worker layer source: returns flat gray inside the mark (clean on uniform, floor collapse on louvers).
    const runLayerSource = vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
      if (request.kind === 'donor' || request.kind === 'lama') {
        return { kind: 'refused', sourceKind: request.kind, reason: 'Unavailable in local fixture.' };
      }
      if (request.kind !== 'remove-mark') {
        return { kind: 'refused', sourceKind: request.kind, reason: 'Unsupported.' };
      }
      const decoded = decodeGeneralImagePixels(request.crop)!;
      const alpha = Buffer.from(request.alpha8Base64, 'base64');
      const fill = options.structured ? 124 : 162;
      for (let i = 0; i < alpha.length; i += 1) {
        if (!alpha[i]) continue;
        decoded[i * 4] = fill;
        decoded[i * 4 + 1] = fill;
        decoded[i * 4 + 2] = fill;
        decoded[i * 4 + 3] = 255;
      }
      return {
        kind: 'pixels',
        pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, decoded)!,
        summary: 'Local removal completed.',
        measurements: {},
      };
    });

    const providerCalls: GeneralImageServiceRequest[] = [];
    const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async request => {
      providerCalls.push(request);
      if (options.providerOutcome === 'cap-refusal') {
        throw new GeneralImageImageServiceError('billing', 'notSent', undefined, 'allowance-insufficient');
      }
      const maskBytes = request.mask ? decodeGeneralImagePixels(request.mask)! : null;
      const out = marked.data.slice();
      for (let i = 0; i < width * height; i += 1) {
        if (maskBytes && maskBytes[i * 4 + 3] === 0) continue;
        if (options.providerOutcome === 'clean') {
          out[i * 4] = clean.data[i * 4]!;
          out[i * 4 + 1] = clean.data[i * 4 + 1]!;
          out[i * 4 + 2] = clean.data[i * 4 + 2]!;
        } else {
          // Worse flat pink smear inside the edit mask.
          out[i * 4] = 188;
          out[i * 4 + 1] = 96;
          out[i * 4 + 2] = 104;
        }
        out[i * 4 + 3] = 255;
      }
      return {
        pixels: encodeGeneralImagePixels(width, height, out)!,
        summary: 'Mock Gemini G06 clean-plate candidate received.',
        chargedMicros: 38_000,
        costStatus: 'actual',
        reservedMicros: request.maxCostMicros,
        disclosure: {
          scope: 'crop',
          cropRect: markBox,
          referenceCount: 0,
          outboundBytes: 4096,
        },
        measurements: { outsideFeatherMaxDelta: 0 },
      };
    });

    const propose = vi.fn<GeneralImageWorkerPort['propose']>(async (request: GeneralImageModelRequest) => {
      if (request.layerProgram?.mode === 'plan') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan',
          intent: [{ id: 'remove-intent', layerId: 'mark', say: 'Remove the red mark.' }],
          queries: [],
          reframe: null,
          pre: [{
            id: 'mark',
            kind: 'patch',
            where: { part: 'overlay-mark' },
            detail: 'none',
            source: {
              op: 'remove-mark',
              params: { left: 3500, top: 3750, right: 6500, bottom: 6000 },
            },
          }],
          post: [],
          summary: 'Remove the red mark.',
        });
      }
      // A second try fails the way it does when the model's answer cannot be read.
      if (request.layerProgram?.mode === 'diff') throw new GeneralImageModelTurnError('invalid-json');
      return generalImageTestTurn(request, {
        kind: 'layer-program-review',
        findings: [],
        summary: 'Reviewed.',
      });
    });

    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({
      status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'replacement',
      binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: 'louver-photo',
    }));
    const gate = async (candidate: GeneralImageCandidate) => {
      const paid = sha256(decodeGeneralImagePixels(candidate.pixels)!) === sha256(clean.data);
      return { pass: !paid, failures: paid ? ['product-identity'] : [], measured: ['product-identity', 'person-identity'] };
    };
    const controller = createGeneralImageTaskController(
      {
        status: async () => ({
          ...candidateFixtureStatus,
          imageService: options.paidEnabled ? GEMINI_SERVICE : null,
          layerSources: ['remove-mark'],
          ...(options.rankerEnabled ? { layerCandidateRanking: true as const } : {}),
        }),
        propose,
        imageEdit,
        runLayerSource,
        experiment: vi.fn(),
        cancel: vi.fn(),
      },
      { capture: vi.fn(), publish },
      {
        ...(options.gateDoubtsPaid ? { deliveryPolicy: { gate, gateVetoesAccept: true } } : {}),
        layerProgramHooks: {
          buildSceneAndAtlas: () => ({ scene: wireScene, atlas, sceneModel }),
          resolveMatte: (where, protect, activeAtlas, grid, context) => {
            const base = resolveMatte(where, protect, activeAtlas, grid, { ...context, confirmedQuery: true });
            return options.openEdge ? { ...base, edge: 'open' as const } : base;
          },
          review: async () => ({ state: 'clean', doubts: [] }),
        },
      },
    );

    return { fixture, controller, imageEdit, runLayerSource, providerCalls, sourceAsset, publish };
  }

  describe('Ask production paid-removal route (worker sources + removalFloorTrigger + clean-plate + selector)', () => {
    it('triggers on structured louver collapse, dispatches one G06 clean-plate draft, and selects it without a model ranker', async () => {
      const harness = buildAskHarness({
        structured: true,
        paidEnabled: true,
        maxImageCostMicros: 500_000,
        providerOutcome: 'clean',
      });
      try {
        await harness.controller.start({
          goal: 'Remove the red mark.',
          assets: [harness.sourceAsset],
          binding: { documentId: 'doc', revision: 1, generation: 1 },
          sourceKey: 'louver-photo',
          sharePreviews: true,
          requireInitialPlan: true,
          maxImageCostMicros: 500_000,
          maxModelCostMicros: 5_000_000,
        });
        const snapshot = harness.controller.getSnapshot();
        expect(harness.providerCalls).toHaveLength(1);
        const req = harness.providerCalls[0]!;
        expect(req.cropOnly).toBe(true);
        expect(req.quality).toBe('low');
        expect(req.patchKind).toBe('clean-plate');
        expect(req.maxCostMicros).toBe(150_000);
        expect(req.prompt).toContain('rebuild a blank, unmarked substrate');
        expect(req.prompt).toBe(paidPatchPrompt(req.prompt, { kind: 'clean-plate' }));
        expect(snapshot.imageCostMicros).toBe(38_000);
        const selected = snapshot.candidates.find(c => c.id === snapshot.selectedCandidateId)!;
        const selectedPixels = decodeGeneralImagePixels(selected.pixels)!;
        // Clean-plate restored the exact horizontal louvers inside the mark box with zero outside writes.
        const centerPixel = (70 * harness.fixture.width + 80) * 4;
        expect(selectedPixels[centerPixel]).toBe(harness.fixture.clean.data[centerPixel]);
        expect(sha256(selectedPixels)).toBe(sha256(harness.fixture.clean.data));
      } finally {
        harness.controller.dispose();
      }
    });

    it('shows a worse clean-plate draft with its doubt, and the on-device one stays a version beside it', async () => {
      const paidOff = buildAskHarness({
        structured: true,
        paidEnabled: false,
        maxImageCostMicros: 0,
        providerOutcome: 'clean',
      });
      const worsePaid = buildAskHarness({
        structured: true,
        paidEnabled: true,
        maxImageCostMicros: 500_000,
        providerOutcome: 'worse-flat',
      });
      try {
        await paidOff.controller.start({
          goal: 'Remove the red mark.',
          assets: [paidOff.sourceAsset],
          binding: { documentId: 'doc', revision: 1, generation: 1 },
          sourceKey: 'louver-photo',
          sharePreviews: true,
          requireInitialPlan: true,
          maxImageCostMicros: 0,
          maxModelCostMicros: 5_000_000,
        });
        await worsePaid.controller.start({
          goal: 'Remove the red mark.',
          assets: [worsePaid.sourceAsset],
          binding: { documentId: 'doc', revision: 1, generation: 1 },
          sourceKey: 'louver-photo',
          sharePreviews: true,
          requireInitialPlan: true,
          maxImageCostMicros: 500_000,
          maxModelCostMicros: 5_000_000,
        });
        expect(paidOff.providerCalls).toHaveLength(0);
        expect(worsePaid.providerCalls).toHaveLength(1);
        const localSnap = paidOff.controller.getSnapshot();
        const paidSnap = worsePaid.controller.getSnapshot();
        const localPixels = decodeGeneralImagePixels(
          localSnap.candidates.find(c => c.id === localSnap.selectedCandidateId)!.pixels,
        )!;
        const chosen = paidSnap.candidates.find(c => c.id === paidSnap.selectedCandidateId)!;
        expect(chosen.verificationNotes?.[0]).toMatch(/Look closely\.$/u);
        expect(chosen.review).toBe('revise');
        expect(paidSnap.candidates.filter(c => c.id !== chosen.id).map(c => sha256(decodeGeneralImagePixels(c.pixels)!))).toContain(sha256(localPixels));
      } finally {
        paidOff.controller.dispose();
        worsePaid.controller.dispose();
      }
    });

    it('leaves a paid picture in front when the check of products and people doubts it, and only the person keeps it', async () => {
      const harness = buildAskHarness({
        structured: true, paidEnabled: true, maxImageCostMicros: 500_000, providerOutcome: 'clean', gateDoubtsPaid: true,
      });
      try {
        await harness.controller.start({
          goal: 'Remove the red mark.', assets: [harness.sourceAsset], binding: { documentId: 'doc', revision: 1, generation: 1 },
          sourceKey: 'louver-photo', sharePreviews: true, requireInitialPlan: true, maxImageCostMicros: 500_000, maxModelCostMicros: 5_000_000,
        });
        const view = harness.controller.getSnapshot();
        const chosen = view.candidates.find(c => c.id === view.selectedCandidateId)!;
        expect(sha256(decodeGeneralImagePixels(chosen.pixels)!)).toBe(sha256(harness.fixture.clean.data));
        expect(view.layerProgramVerdict?.doubts[0]?.note).toBe('A product or a person may look different from before. Look closely.');
        expect(view.selectedKeepCheck).toBeUndefined();
        expect((await harness.controller.keep()).status).toBe('invalid');
        expect(harness.publish).not.toHaveBeenCalled();
        // A second try that ends with nothing leaves the picture where it was, with its doubt, for the person to keep.
        await harness.controller.correct('Try the wall again.');
        const after = harness.controller.getSnapshot();
        expect([after.phase, after.selectedCandidateId, after.layerProgramVerdict?.doubts[0]?.note]).toEqual(['partial', chosen.id, view.layerProgramVerdict?.doubts[0]?.note]);
        expect((await harness.controller.keep('human')).status).toBe('published');
      } finally {
        harness.controller.dispose();
      }
    });

    it('refuses cleanly when the spending cap is zero or provider refuses allowance, staying byte-identical to local', async () => {
      const paidOff = buildAskHarness({
        structured: true,
        paidEnabled: false,
        maxImageCostMicros: 0,
        providerOutcome: 'clean',
      });
      const zeroCap = buildAskHarness({
        structured: true,
        paidEnabled: true,
        maxImageCostMicros: 0,
        providerOutcome: 'clean',
      });
      const refusedCap = buildAskHarness({
        structured: true,
        paidEnabled: true,
        maxImageCostMicros: 500_000,
        providerOutcome: 'cap-refusal',
      });
      try {
        for (const [h, cap] of [[paidOff, 0], [zeroCap, 0], [refusedCap, 500_000]] as const) {
          await h.controller.start({
            goal: 'Remove the red mark.',
            assets: [h.sourceAsset],
            binding: { documentId: 'doc', revision: 1, generation: 1 },
            sourceKey: 'louver-photo',
            sharePreviews: true,
            requireInitialPlan: true,
            maxImageCostMicros: cap,
            maxModelCostMicros: 5_000_000,
          });
        }
        expect(zeroCap.providerCalls).toHaveLength(0);
        expect(refusedCap.providerCalls).toHaveLength(1);
        expect(refusedCap.controller.getSnapshot().imageCostMicros).toBe(0);
        const digestOf = (h: ReturnType<typeof buildAskHarness>) => {
          const snap = h.controller.getSnapshot();
          return sha256(decodeGeneralImagePixels(snap.candidates.find(c => c.id === snap.selectedCandidateId)!.pixels)!);
        };
        expect(digestOf(zeroCap)).toBe(digestOf(paidOff));
        expect(digestOf(refusedCap)).toBe(digestOf(paidOff));
      } finally {
        paidOff.controller.dispose();
        zeroCap.controller.dispose();
        refusedCap.controller.dispose();
      }
    });

    it('does not trigger on a uniform surface and stays byte-identical to paid-off with zero provider calls', async () => {
      const paidOff = buildAskHarness({
        structured: false,
        paidEnabled: false,
        maxImageCostMicros: 0,
        providerOutcome: 'clean',
      });
      const paidOn = buildAskHarness({
        structured: false,
        paidEnabled: true,
        maxImageCostMicros: 500_000,
        providerOutcome: 'clean',
      });
      try {
        await paidOff.controller.start({
          goal: 'Remove the red mark.',
          assets: [paidOff.sourceAsset],
          binding: { documentId: 'doc', revision: 1, generation: 1 },
          sourceKey: 'uniform-photo',
          sharePreviews: true,
          requireInitialPlan: true,
          maxImageCostMicros: 0,
          maxModelCostMicros: 5_000_000,
        });
        await paidOn.controller.start({
          goal: 'Remove the red mark.',
          assets: [paidOn.sourceAsset],
          binding: { documentId: 'doc', revision: 1, generation: 1 },
          sourceKey: 'uniform-photo',
          sharePreviews: true,
          requireInitialPlan: true,
          maxImageCostMicros: 500_000,
          maxModelCostMicros: 5_000_000,
        });
        expect(paidOn.providerCalls).toHaveLength(0);
        const offSnap = paidOff.controller.getSnapshot();
        const onSnap = paidOn.controller.getSnapshot();
        const offPixels = decodeGeneralImagePixels(offSnap.candidates.find(c => c.id === offSnap.selectedCandidateId)!.pixels)!;
        const onPixels = decodeGeneralImagePixels(onSnap.candidates.find(c => c.id === onSnap.selectedCandidateId)!.pixels)!;
        expect(sha256(onPixels)).toBe(sha256(offPixels));
      } finally {
        paidOff.controller.dispose();
        paidOn.controller.dispose();
      }
    });

    it('still fires the removal-floor trigger when an open-edge matte admits edge writes into its band', async () => {
      const harness = buildAskHarness({
        structured: true,
        paidEnabled: true,
        maxImageCostMicros: 500_000,
        providerOutcome: 'clean',
        openEdge: true,
      });
      try {
        await harness.controller.start({
          goal: 'Remove the red mark.',
          assets: [harness.sourceAsset],
          binding: { documentId: 'doc', revision: 1, generation: 1 },
          sourceKey: 'louver-open-edge',
          sharePreviews: true,
          requireInitialPlan: true,
          maxImageCostMicros: 500_000,
          maxModelCostMicros: 5_000_000,
        });
        expect(harness.providerCalls).toHaveLength(1);
        expect(harness.providerCalls[0]!.patchKind).toBe('clean-plate');
      } finally {
        harness.controller.dispose();
      }
    });
  });
});

describe('generalImageProgramWorkerSources.rect', () => {
  const W = 96, H = 64;
  const RECT = { left: 2500, top: 2500, right: 6000, bottom: 7500 };

  function scene(): Raster {
    const data = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      data[o] = 60 + x; data[o + 1] = 80 + y; data[o + 2] = (x * 3 + y * 5) % 200; data[o + 3] = 255;
    }
    return { width: W, height: H, data };
  }

  function atlasFor(): PartAtlas {
    return {
      workingSize: { width: W, height: H }, nativeSize: { width: W, height: H },
      listParts: () => [], listPicks: () => [], isReliable: () => false, getPartMeta: () => null, getMask: () => null,
    } as PartAtlas;
  }

  function noopWorker(): GeneralImageWorkerPort {
    const unused = async (): Promise<never> => { throw new Error('Unexpected worker call'); };
    return { status: unused, propose: unused, imageEdit: unused, experiment: unused, cancel: unused };
  }

  function programOf(pre: LayerProgram['pre']): LayerProgram {
    return { programId: 'rect-parity', sourceSha256: 'e'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [], pre };
  }

  const LAYERS: Record<string, LayerProgram['pre']> = {
    adjust: [{ id: 'a', kind: 'adjust', where: { rect: RECT }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } }] as unknown as LayerProgram['pre'],
    fill: [{ id: 'f', kind: 'patch', where: { rect: RECT }, source: { fill: 'match-ring' }, detail: 'none' }] as unknown as LayerProgram['pre'],
  };

  async function run(pre: LayerProgram['pre'], viaWorker: boolean) {
    const working = scene();
    const asset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodeGeneralImagePixels(W, H, working.data)! };
    const sources = viaWorker
      ? createGeneralImageProgramWorkerSources(noopWorker(), {
        source: asset, workingBytes: working.data, nativeSize: { width: W, height: H }, assets: [asset], layerSources: [],
        sceneModel: null, taskId: 'rect-parity', signal: AbortSignal.timeout(60_000),
        dispatchGenerativeSource: async () => { throw new Error('No paid call.'); },
      })
      : runSource;
    const result = await executeLayerProgram({
      program: programOf(pre), atlas: atlasFor(), target: 'preview', workingSource: working, nativeSource: working,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: sources,
    });
    return { before: working, after: result.raster };
  }

  describe('rect matte on the paired program worker (rec-rectrun)', () => {
    it.each(Object.keys(LAYERS))('%s: worker and main thread write the same pixels, only inside the rect', async (kind) => {
      const main = await run(LAYERS[kind]!, false);
      const worker = await run(LAYERS[kind]!, true);
      expect(Buffer.from(worker.after.data).equals(Buffer.from(main.after.data))).toBe(true);
      const alpha = rectMatteAlpha(RECT, { width: W, height: H }, { x: 0, y: 0, width: W, height: H });
      let inside = 0, outside = 0;
      for (let i = 0; i < W * H; i++) {
        const changed = [0, 1, 2, 3].some(c => worker.after.data[i * 4 + c] !== worker.before.data[i * 4 + c]);
        if (changed && alpha[i] === 0) outside++;
        if (changed && alpha[i] === 255) inside++;
      }
      expect(outside).toBe(0);
      expect(inside).toBeGreaterThan(0);
    });
  });
});

describe('generalImageProgramWorkerSources.upscale', () => {
  it('honors the scale-only upscale operation and refuses restricted or oversized requests before inference', async () => {
    const size = { width: 16, height: 12 };
    const roi = { x: 0, y: 0, ...size };
    const data = new Uint8Array(size.width * size.height * 4).fill(255);
    const source = { id: 'source', name: 'Photo', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, data)! };
    const signal = new AbortController().signal;
    const upscale = vi.fn<GeneralImageUpscaler>(async (_source, target) =>
      encodeGeneralImagePixels(target.width, target.height, new Uint8Array(target.width * target.height * 4).fill(222))!);
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
    };
    const run = createGeneralImageProgramWorkerSources(worker, {
      source, workingBytes: data, nativeSize: size, assets: [source], layerSources: [], sceneModel: null,
      taskId: 'upscale', signal, upscale, dispatchGenerativeSource: vi.fn(),
    });
    const crop = { ...size, roi, data };
    const full = new Uint8Array(size.width * size.height).fill(255);
    const band = new Uint8Array(full.length);
    const op = { op: 'upscale', params: { scale: 2, width: 0, height: 0 } } as const;
    const result = await run(op, crop, full, band);
    const expected = { width: 32, height: 24 };
    expect(upscale).toHaveBeenCalledWith(expect.objectContaining(size), expected, signal);
    expect(result).toMatchObject({ ...expected, roi: { x: 0, y: 0, ...expected } });
    const restricted = full.slice();
    restricted[0] = 0;
    await expect(run(op, crop, restricted, band)).rejects.toThrow();
    await expect(run({ ...op, params: { scale: 5, width: 0, height: 0 } }, crop, full, band)).rejects.toThrow();
    expect(upscale).toHaveBeenCalledTimes(1);
  });

  it('moves a legacy whole-photo upscale onto the geometry path without widening a protected operation', () => {
    const layer = { id: 'resize', kind: 'patch', where: { part: 'whole-photo' }, detail: 'none',
      source: { op: 'upscale', params: { scale: 2, width: 0, height: 0 } } } as const;
    const program: LayerProgram = {
      programId: 'upscale', sourceSha256: 'a'.repeat(64), steerEpoch: 0, pre: [layer], post: [],
      reframe: null, intent: [{ id: 'i', layerId: 'resize', say: 'Double the photo.' }], queries: [], attempts: [],
    };
    expect(normalizeLayerProgramUpscale(program)).toMatchObject({
      pre: [], reframe: { kind: 'upscale', scale: 2, width: 0, height: 0 }, intent: [{ layerId: 'reframe' }],
    });
    const protectedProgram = { ...program, pre: [{ ...layer, protect: { part: 'person' } }] };
    expect(normalizeLayerProgramUpscale(protectedProgram)).toBe(protectedProgram);
  });
});
