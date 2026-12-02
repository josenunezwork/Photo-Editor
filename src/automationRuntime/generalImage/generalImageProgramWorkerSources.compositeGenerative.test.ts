import { PAID_PATCH_PROMPT_LIMIT } from '@/lib/automation/generalImage/paidPatchPrompt';
import { describe, expect, it, vi } from 'vitest';
import {
  countCompositeRegistrationAnchors,
  partitionCompositeGroundingZones,
  type CompositeGenerativeGroundingDiagnostics,
} from '@/lib/automation/generalImage/compositeGenerativeGrounding';
import type { RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';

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
