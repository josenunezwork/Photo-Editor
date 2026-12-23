import { TEST_ORIGIN, TEST_TOKEN, createRealPythonRunner, makeStudioProductPhoto, startLoopbackWorker, originalFetch } from './service.layerSource.process.harness';
import { describe, expect, it, vi } from 'vitest';
import { buildTier0SceneModel, createScenePartMaskHandle, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { ScenePartKind } from '@/lib/automation/generalImage/sceneModelTypes';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import { issueLayerProgramFrameKeep } from '@/lib/automation/generalImage/layerProgramKeep';
import { renderRetainedOperationRaster } from '@/lib/automation/generalImage/operationPlanRunner';
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL, GENERAL_IMAGE_LAYER_SOURCES_HEADER, parseGeneralImageLayerSourceRequest } from '@/lib/automation/generalImage/layerSourceProtocol';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { bytesToBase64, decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import { IMAGE_SANDBOX_MEMORY_MESSAGE } from './dockerRunner';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageExperimentOutcome } from '@/lib/automation/generalImage/types';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { type GeneralImageComputeRunner } from './service';

describe('worker /v1/layer-source real loopback execution & refusal routing', () => {
  it('carries the sandbox memory remedy through the layer-source response', async () => {
    const runner = createRealPythonRunner({ qualified: true, includeLama: true });
    const experiment = vi.fn<GeneralImageComputeRunner['experiment']>(async () => ({
      kind: 'refused', diagnostic: { stage: 'runtime', code: 'resource-limit', exceptionClass: 'MemoryError', programLine: null },
    }));
    const { worker } = await startLoopbackWorker({ runner: { ...runner, experiment }, propose: vi.fn() });
    const photo = makeStudioProductPhoto(64, 64);
    const alpha = Buffer.alloc(64 * 64);
    alpha[24 * 64 + 24] = 255;
    await expect(worker.runLayerSource!({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'memory-limited-fill', kind: 'lama',
      crop: { width: photo.width, height: photo.height, rgbaBase64: photo.rgbaBase64 }, alpha8Base64: alpha.toString('base64'),
    }, new AbortController().signal)).resolves.toMatchObject({ kind: 'refused', reason: IMAGE_SANDBOX_MEMORY_MESSAGE });
    expect(experiment).toHaveBeenCalledOnce();
  });

  it('can return a fill after the old 90-second HTTP deadline', async () => {
    const runner = createRealPythonRunner({ qualified: true, includeLama: true });
    const { worker } = await startLoopbackWorker({
      propose: vi.fn(),
      runner: {
        ...runner,
        async experiment() {
          const elapsed = Date.now() + 91_000;
          vi.spyOn(Date, 'now').mockReturnValue(elapsed);
          return { kind: 'observation', report: { summary: 'Need a wider view of the surrounding area.', measurements: {} } };
        },
      },
    });
    const photo = makeStudioProductPhoto(64, 64);
    const alpha = Buffer.alloc(64 * 64);
    alpha[24 * 64 + 24] = 255;
    try {
      await expect(worker.runLayerSource!({
        version: GENERAL_IMAGE_PROTOCOL, taskId: 'long-fill', kind: 'lama',
        crop: { width: photo.width, height: photo.height, rgbaBase64: photo.rgbaBase64 }, alpha8Base64: alpha.toString('base64'),
      }, new AbortController().signal)).resolves.toMatchObject({ kind: 'refused', reason: 'Need a wider view of the surrounding area.' });
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('advertises only runnable worker Sources in X-Gimpshop-Layer-Sources and hides unbacked Sources from Plan', async () => {
    const seenScenes: Array<Record<string, unknown>> = [];
    const { worker, port } = await startLoopbackWorker({
      runner: createRealPythonRunner({ qualified: false }),
      propose: async req => {
        if (req.layerProgram) seenScenes.push(req.layerProgram.scene as unknown as Record<string, unknown>);
        return generalImageTestTurn(req, {
          kind: 'layer-program-cannot-meet',
          layerId: null,
          reason: 'No worker sources available.',
          deliverBestDraft: false,
          summary: 'Done.',
        });
      },
    });

    const statusRes = await originalFetch(`http://127.0.0.1:${port}/v1/status`, {
      headers: { Authorization: `Bearer ${TEST_TOKEN}`, Origin: TEST_ORIGIN },
    });
    expect(statusRes.status).toBe(200);
    expect(statusRes.headers.get(GENERAL_IMAGE_LAYER_SOURCES_HEADER)).toBeNull();

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas);
    await controller.start({
      goal: 'Recolour the cabinet to navy.',
      assets: [makeStudioProductPhoto(128, 128)],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: 'k1',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });
    expect(seenScenes).toHaveLength(1);
    expect(seenScenes[0]?.markRemoval).toBeUndefined();
    expect(seenScenes[0]?.localSkills).toBeUndefined();
    expect(seenScenes[0]?.inpaintLamaAvailable).toBeUndefined();
    expect(seenScenes[0]?.inpaintDonorAvailable).toBe(true);
    controller.dispose();
  });

  it('excludes a grounded competing sticker through the real donor wire and preserves protected pixels at native Keep', async () => {
    const size = { width: 252, height: 112 };
    const nativeSize = { width: size.width * 2, height: size.height * 2 };
    const target = { x: 111, y: 43, width: 28, height: 22 };
    const other = { x: 33, y: 47, width: 16, height: 14 };
    const neighbor = { x: 139, y: 55, width: 3, height: 2 };
    const inside = (x: number, y: number, box: PixelRect) =>
      x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
    const makePhoto = (scale: number) => {
      const width = size.width * scale;
      const height = size.height * scale;
      const data = new Uint8Array(width * height * 4);
      for (let j = 0; j < width * height; j += 1) {
        const x = Math.floor((j % width) / scale);
        const y = Math.floor(Math.floor(j / width) / scale);
        const phase = x % 84;
        const value = Math.round(148 + 12 * Math.sin(y / 4.1) + 10 * Math.cos(phase / 4.3))
          + (x >= 168 ? 8 : 0) - (phase >= 13 && phase < 17 ? 42 : 0);
        const rgb = inside(x, y, target) || inside(x, y, neighbor) ? [30, 175, 55] : inside(x, y, other) ? [250, 24, 224] : [value, value, value];
        data.set([...rgb, 255], j * 4);
      }
      return { width, height, data };
    };
    const working = makePhoto(1);
    const native = makePhoto(2);
    const source = { id: 'source', name: 'Repeated bays', role: 'source' as const,
      ...encodeGeneralImagePixels(size.width, size.height, working.data)! };
    const scene = buildTier0SceneModel({ pixels: source, nativeSize, documentRevision: 'donor-read-exclusion' })!;
    const template = scene.listParts()[0]!;
    const register = (name: string, kind: ScenePartKind, box: PixelRect, unreliable?: true) => {
      const alpha = Uint8Array.from({ length: size.width * size.height }, (_, i) =>
        inside(i % size.width, Math.floor(i / size.width), box) ? 255 : 0);
      const { unreliable: _unreliable, ...reliablePart } = template;
      return scene.registerPart({
        ...reliablePart, name, kind, label: name, tier: 1, provenance: 'tier1-mark-stroke',
        bounds: { working: box, native: { x: box.x * 2, y: box.y * 2, width: box.width * 2, height: box.height * 2 },
          normalized: pixelBoxToNormalizedBox(box, size) },
        markCore: alpha, mask: createScenePartMaskHandle({ workingAlpha: alpha, working: size, native: nativeSize }),
        ...(unreliable ? { unreliable } : {}),
      });
    };
    const selected = register('target-sticker', 'mark', target);
    scene.registerPart({ ...selected, name: 'target-alias', provenance: 'derived' });
    register('other-sticker', 'logo', other);
    register('adjacent-ink', 'text', neighbor);
    register('ordinary-vent', 'hardware', { ...other, x: other.x + 168 });
    register('uncertain-mark', 'mark', { ...other, x: other.x + 168 }, true);
    const runner = createRealPythonRunner();
    const experiment = vi.spyOn(runner, 'experiment');
    const { worker } = await startLoopbackWorker({
      runner,
      propose: async () => { throw new Error('A local donor edit needs no model turn.'); },
    });
    const wire = vi.fn(worker.runLayerSource!);
    const runSource = createGeneralImageProgramWorkerSources({ ...worker, runLayerSource: wire }, {
      source, workingBytes: working.data, nativeSize, assets: [source], layerSources: ['donor'], sceneModel: scene,
      taskId: 'donor-read-exclusion', signal: new AbortController().signal, dispatchGenerativeSource: vi.fn(),
    });
    const cache = createLayerRenderCache();
    const render = () => executeLayerProgram({
      program: {
        programId: 'donor-read-exclusion', sourceSha256: 'b'.repeat(64), steerEpoch: 0,
        intent: [{ id: 'remove', say: 'Remove the target sticker.', layerId: 'remove' }],
        queries: [], reframe: null, post: [], attempts: [],
        pre: [{ id: 'remove', kind: 'patch', where: { pick: scene.getPickForPart(selected.name)! }, protect: { part: 'adjacent-ink' },
          source: { inpaint: 'donor' }, detail: 'none' }],
      },
      atlas: scene.toPartAtlas(), cache, target: 'preview', workingSource: working,
      resolveMatte: adaptResolveMatteForRunner(), runSource,
    });
    const execution = await render();
    expect(wire).toHaveBeenCalledTimes(1);
    expect(experiment).toHaveBeenCalledTimes(1);
    const req = wire.mock.calls[0]![0];
    if (req.kind !== 'donor') throw new Error('Expected a donor request.');
    const { donorExclusion8Base64, ...legacy } = req;
    expect(parseGeneralImageLayerSourceRequest(legacy)).toEqual(legacy);
    expect(parseGeneralImageLayerSourceRequest({ ...legacy, donorExclusion8Base64: 'AA==' })).toBeNull();
    expect(parseGeneralImageLayerSourceRequest(req)).toEqual(req);
    expect(Buffer.from(donorExclusion8Base64!, 'base64')).toEqual(Buffer.from(
      Uint8Array.from({ length: size.width * size.height }, (_, i) =>
        inside(i % size.width, Math.floor(i / size.width), other) || inside(i % size.width, Math.floor(i / size.width), neighbor) ? 255 : 0)));
    const packed = experiment.mock.calls[0]![0].assets;
    expect(packed.map(a => a.role)).toEqual(['source', 'mask']);
    expect(decodeGeneralImagePixels(packed[1]!)!.slice(4 * (other.y * size.width + other.x), 4 * (other.y * size.width + other.x) + 4))
      .toEqual(Uint8Array.of(255, 0, 0, 0));
    const keep = issueLayerProgramFrameKeep({
      binding: { documentId: 'donor-read-exclusion', revision: 1, generation: 1 },
      execution, sourcePixels: source, nativeSize,
    })!;
    const kept = renderRetainedOperationRaster(native, keep.frameKeep.operationRaster!);
    const verify = (before: Raster, after: Raster, scale: number) => {
      let outsideChanges = 0;
      let cloned = 0;
      for (let i = 0; i < before.width * before.height; i++) {
        const x = Math.floor((i % before.width) / scale), y = Math.floor(Math.floor(i / before.width) / scale);
        const o = i * 4;
        if (inside(x, y, target)) cloned += Number(after.data[o + 2]! > 200);
        else outsideChanges += Number(!before.data.subarray(o, o + 4).every((v, k) => v === after.data[o + k]));
      }
      expect(outsideChanges).toBe(0);
      expect(cloned).toBe(0);
      expect(after.data[((target.y + 8) * scale * before.width + (target.x + 8) * scale) * 4]).toBeGreaterThan(100);
    };
    verify(working, execution.raster, 1);
    verify(native, kept, 2);

    await render();
    expect(wire).toHaveBeenCalledTimes(1);
    const lateMark = { x: 182, y: 4, width: 4, height: 4 };
    register('late-mark', 'mark', lateMark);
    await render();
    expect(wire).toHaveBeenCalledTimes(2);
    const updated = wire.mock.calls[1]![0];
    if (updated.kind !== 'donor') throw new Error('Expected a donor request.');
    expect(Buffer.from(updated.donorExclusion8Base64!, 'base64')[lateMark.y * size.width + lateMark.x]).toBe(255);
  });

  it.each([false, true])('runs the real causal donor in removal competition when the exterior repeats=%s', async periodic => {
    const width = 160, height = 96;
    const roi = { x: 0, y: 0, width, height };
    const alpha = new Uint8Array(width * height);
    const band = new Uint8Array(width * height).fill(255);
    const data = new Uint8Array(width * height * 4);
    let seed = 42;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        for (let channel = 0; channel < 3; channel += 1) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          data[offset + channel] = periodic ? (y % 10 < 4 ? 80 : 160) : seed >>> 24;
        }
        data[offset + 3] = 255;
        if (y >= 16 && y < 80 && x >= 24 && x < 136) {
          data.set([224, 42, 35], offset);
          alpha[offset / 4] = 255;
          band[offset / 4] = 0;
        }
      }
    }
    const source: GeneralImageAsset = { id: 'source', name: 'Marked texture', role: 'source',
      ...encodeGeneralImagePixels(width, height, data)! };
    const runner = createRealPythonRunner();
    const originalExperiment = runner.experiment.bind(runner);
    const reports: GeneralImageExperimentOutcome[] = [];
    const { worker } = await startLoopbackWorker({
      runner: { ...runner, async experiment(request, signal) {
        const result = await originalExperiment(request, signal);
        reports.push(result);
        return result;
      } },
      propose: async () => { throw new Error('Removal competition is local.'); },
    });
    const signal = new AbortController().signal;
    const runSource = createGeneralImageProgramWorkerSources(worker, {
      source, workingBytes: data, nativeSize: { width, height }, assets: [], layerSources: ['donor'], sceneModel: null,
      taskId: 'wide-texture', signal, dispatchGenerativeSource: async () => { throw new Error('Removal competition is local.'); },
    });
    const layer = { id: 'remove-mark', kind: 'patch', where: { part: 'mark' },
      source: { fill: 'match-ring' }, detail: 'none' } as const;
    const result = await runLayerCompetition({
      layer, intent: 'Remove the mark.', baseRaster: { width, height, data },
      matte: { roi, alpha, band, reliable: true },
      proposals: proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false }),
      runSource, sharePreviews: false, signal,
    });

    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ kind: 'candidate', report: {
      measurements: { donorPeriodic: 1, donorPhaseChecked: Number(periodic), donorApplied: Number(periodic), donorVerified: Number(periodic) },
    } });
    if (!periodic) {
      expect(reports[0]).toMatchObject({ pixels: { width, height, rgbaBase64: source.rgbaBase64 } });
      expect(result?.refused).toEqual([expect.objectContaining({ sourceKind: 'inpaint:donor' })]);
      expect(result?.winner.proposal.sourceKind).toBe('fill:match-ring');
      return;
    }

    const donor = result?.candidates.find(candidate => candidate.proposal.sourceKind === 'inpaint:donor');
    if (!donor) throw new Error('Expected the verified donor to compete.');
    for (let offset = 0; offset < data.length; offset += 1) {
      if (offset % 4 === 3 || !alpha[Math.floor(offset / 4)]) expect(donor.raster.data[offset]).toBe(data[offset]);
    }
    const native = { width: 321, height: 193, data: new Uint8Array(321 * 193 * 4) };
    const permission = new Uint8Array(native.width * native.height);
    const protectedColumn = 51;
    for (let y = 0; y < native.height; y += 1) {
      for (let x = 0; x < native.width; x += 1) {
        const input = Math.floor((y + 0.5) * height / native.height) * width + Math.floor((x + 0.5) * width / native.width);
        const index = y * native.width + x;
        native.data.set(data.subarray(input * 4, input * 4 + 4), index * 4);
        if (x !== protectedColumn) permission[index] = alpha[input]!;
      }
    }
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: { width, height }, roi, patch: donor.crop, workingSource: { width, height, data },
      mask: donor.alpha, band, detail: 'none', featherPx: 0, nativeReplay: donor.nativeReplay,
    }, permission);
    let nativeChanges = 0;
    let outsideChanges = 0;
    for (let offset = 0; offset < kept.data.length; offset += 1) {
      if (kept.data[offset] === native.data[offset]) continue;
      nativeChanges++;
      if (offset % 4 === 3 || !permission[Math.floor(offset / 4)]) outsideChanges++;
    }
    expect(nativeChanges).toBeGreaterThan(0);
    expect(outsideChanges).toBe(0);
  });

  it('carries a packed periodic phase refusal over the existing layer-source response', async () => {
    const width = 161, height = 111;
    const data = new Uint8Array(width * height * 4);
    const mask = new Uint8Array(width * height);
    const stripe = [156, 149, 138, 67, 63, 69, 138, 150, 153, 155];
    const columns = [12, 22, -34, 22, -2, 1, 9, -15, 34, -32, -16, -8, 5, -6, -26, -32, -35, -32, -25, 35,
      -22, 11, 18, -19, -15, -5, -17, 34, -23, 28, 21, 24, -27];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pixel = y * width + x, segment = Math.floor(x / 5), fraction = (x % 5) / 5;
        const tone = stripe[y % stripe.length]!
          + Math.round(columns[segment]! * (1 - fraction) + (columns[segment + 1] ?? columns[segment]!) * fraction);
        const marked = y >= 22 && y < 89 && x >= 24 && x < 137;
        const fastener = y >= 16 && y < 22 && x >= 74 && x < 79;
        mask[pixel] = marked ? 255 : 0;
        data.set(marked ? [20, 180, 90, 255] : fastener ? [235, 212, 54, 255] : [tone, tone, tone, 255], pixel * 4);
      }
    }
    const runner = createRealPythonRunner();
    const experiment = vi.spyOn(runner, 'experiment');
    const { worker } = await startLoopbackWorker({
      runner,
      propose: async () => { throw new Error('Donor verification is local.'); },
    });
    const source = encodeGeneralImagePixels(width, height, data)!;
    const reply = await worker.runLayerSource!({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'phase-conflict', kind: 'donor', fullPhoto: source,
      roi: { x: 0, y: 0, width, height }, alpha8Base64: bytesToBase64(mask), requireVerified: true,
    }, new AbortController().signal);
    expect(experiment).toHaveBeenCalledTimes(1);
    expect(await experiment.mock.results[0]!.value).toMatchObject({
      kind: 'candidate', pixels: source, report: { measurements: {
        donorPeriodic: 1, donorPhaseChecked: 1, donorApplied: 0, donorVerified: 0,
      } },
    });
    expect(reply).toEqual({ kind: 'refused', sourceKind: 'inpaint:donor', reason: GENERAL_IMAGE_DONOR_PHASE_REFUSAL });
  });

});
