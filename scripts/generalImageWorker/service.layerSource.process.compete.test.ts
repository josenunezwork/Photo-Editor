import { createRealPythonRunner, makePeriodicStripedPhoto, makeStudioProductPhoto, startLoopbackWorker } from './service.layerSource.process.harness';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { CANDIDATE_CONTACT_SHEET_ID } from '@/lib/automation/generalImage/reviewContract';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageExperimentRequest, type GeneralImageModelRequest, type GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract, validateGeneralImageModelProposal } from './modelContract';
import { executeWorkerLayerSource } from './layerSourceExecutor';
import { forge } from '../engine-eval/forge';
import { type GeneralImageComputeRunner } from './service';


describe('worker /v1/layer-source real loopback execution & refusal routing (competition)', () => {
  it('converts an unavailable/refused Source into a refused Attempt and routes repair around it instead of failing the task', async () => {
    const source = makeStudioProductPhoto(128, 128);
    // Put a textured multi-color sticker on the cabinet so remove-mark without LaMa cannot flat-fill or unmix it.
    const raw = decodeGeneralImagePixels(source)!;
    for (let y = 40; y < 60; y += 1) {
      for (let x = 44; x < 64; x += 1) {
        const o = (y * 128 + x) * 4;
        raw[o] = ((x + y) % 2) ? 230 : 35;
        raw[o + 1] = 20;
        raw[o + 2] = 210;
      }
    }
    const markedAsset: GeneralImageAsset = { ...source, ...encodeGeneralImagePixels(128, 128, raw)! };

    let repairSeenRefusedRungs: readonly string[] = [];
    const { worker } = await startLoopbackWorker({
      // Runner is NOT qualified -> /v1/layer-source returns { kind: 'refused' } if called; test also exercises unavailable source in flow.
      runner: createRealPythonRunner({ qualified: false }),
      propose: async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        }
        if (req.layerProgram?.mode === 'repair') {
          repairSeenRefusedRungs = req.layerProgram.refusedRungs;
          return generalImageTestTurn(req, {
            kind: 'layer-program-repair',
            targetLayerId: 'l-mark',
            queries: [],
            replacementLayers: [{ id: 'l-mark', kind: 'patch', where: { pick: 1 }, source: { fill: 'match-ring' }, detail: 'none' }],
            reframe: null,
            summary: 'Fell back to match-ring after worker source refusal.',
          });
        }
        const plan: GeneralImageProposal = {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Remove the sticker.', layerId: 'l-mark' }],
          queries: [],
          pre: [{ id: 'l-mark', kind: 'patch', where: { pick: 1 }, source: { inpaint: 'lama' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Try LaMa.',
        };
        return generalImageTestTurn(req, plan);
      },
    });

    const stickerMask = new Uint8Array(128 * 128);
    for (let y = 40; y < 60; y += 1) for (let x = 44; x < 64; x += 1) stickerMask[y * 128 + x] = 255;

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        // Deliberately supply a scene claiming inpaintLamaAvailable so the model proposes lama,
        // proving that when the real runtime lacks LaMa it becomes a refused Attempt (NEVER `failed`)!
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 128, height: 128 },
            working: { width: 128, height: 128 },
            backdrop: 'plain',
            subject: { x: 28, y: 20, width: 72, height: 88 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            inpaintDonorAvailable: true,
            inpaintLamaAvailable: true,
            parts: [{ pick: 1, id: 'sticker', kind: 'mark', label: 'Sticker', box: { left: 3437, top: 3125, right: 5000, bottom: 4687 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 128, height: 128 },
            nativeSize: { width: 128, height: 128 },
            getMask: () => stickerMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['sticker'],
          },
        }),
      },
    });

    await controller.start({
      goal: 'Remove the sticker.',
      assets: [markedAsset],
      binding: { documentId: 'doc-refuse', revision: 1, generation: 1 },
      sourceKey: 'k-refuse',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    // Must NEVER abort as `failed` — repair routed around the unavailable `inpaint:lama` Source cleanly!
    expect(snap.phase).toBe('ready');
    expect(snap.layerProgram?.attempts.some(att => att.sourceKind === 'source:inpaint:lama' && att.outcome === 'refused')).toBe(true);
    // Either host-step routed to donor (0 extra repair calls) or model repair saw `source:inpaint:lama` refused.
    expect(
      snap.layerProgram?.attempts.some(att => att.rung === 'host:retry-source:inpaint:donor' && att.outcome === 'applied')
      || repairSeenRefusedRungs.includes('source:inpaint:lama'),
    ).toBe(true);
    controller.dispose();
  });

  it('returns the measured absence of a mark as a refusal without a source draft', async () => {
    const width = 128, height = 128;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    const mask = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const shade = 110 + Math.floor(y / 12);
        rgba.set([shade, shade, shade, 255], i * 4);
        if (x >= 40 && x < 88 && y >= 40 && y < 88) mask[i] = 255;
      }
    }
    const result = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'unmarked-surface',
      kind: 'remove-mark',
      crop: encodeGeneralImagePixels(width, height, rgba)!,
      alpha8Base64: Buffer.from(mask).toString('base64'),
      inpaintQualified: true,
      ventGuard: false,
    }, createRealPythonRunner(), AbortSignal.timeout(10_000));
    expect(result).toEqual({
      kind: 'refused', sourceKind: 'op:remove-mark', reason: 'No mark found to remove.',
    });
  });

  it('removes a faint mark beside matching print without writing through the native scope edge', async () => {
    function raster(width: number, height: number) {
      const data = new Uint8Array(width * height * 4);
      const mask = new Uint8Array(width * height);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const sx = Math.floor((x + 0.5) * 100 / width);
          const sy = Math.floor((y + 0.5) * 100 / height);
          const index = y * width + x;
          const inside = sx >= 33 && sx < 66 && sy >= 33 && sy < 66;
          const ink = inside && sx >= 61 && sy < 62;
          const print = sx >= 66 && sx < 84 && sy >= 33 && sy < 35;
          const shade = ink || print ? 146 : 160;
          data.set([shade, shade, shade, 255], index * 4);
          mask[index] = inside ? 255 : 0;
        }
      }
      return { width, height, data, mask };
    }

    const preview = raster(100, 100);
    const native = raster(201, 203);
    const removal = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: 'faint-mark-beside-print',
      kind: 'remove-mark',
      crop: encodeGeneralImagePixels(preview.width, preview.height, preview.data)!,
      alpha8Base64: Buffer.from(preview.mask).toString('base64'),
      inpaintQualified: false,
      ventGuard: false,
    }, createRealPythonRunner(), AbortSignal.timeout(10_000));
    expect(removal.kind).toBe('pixels');
    if (removal.kind !== 'pixels') throw new Error(removal.reason);
    expect(removal.measurements.removalMethod).toBe(1);
    const draft = decodeGeneralImagePixels(removal.pixels)!;
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: preview,
      patch: { width: preview.width, height: preview.height, data: draft },
      mask: preview.mask,
      detail: 'none',
      featherPx: 0,
      preserveCoverage: true,
    }, native.mask);
    for (const [before, after] of [[preview, draft], [native, kept.data]] as const) {
      expect(after.some((value, index) => value !== before.data[index])).toBe(true);
      expect(after.some((value, index) => value !== before.data[index]
        && (!before.mask[index >>> 2] || index % 4 === 3))).toBe(false);
    }
  });

  it('executes real measuredMarkRemoval.py (op:remove-mark) and ground-composite (op:ground-composite) via /v1/layer-source', async () => {
    const source = makeStudioProductPhoto(128, 128);
    // Stamp a small dark sticker onto the white studio margin (clean fill) and test op:remove-mark through the real worker.
    const raw = decodeGeneralImagePixels(source)!;
    for (let y = 10; y < 22; y += 1) {
      for (let x = 104; x < 116; x += 1) {
        const o = (y * 128 + x) * 4;
        raw[o] = 200; raw[o + 1] = 25; raw[o + 2] = 25;
      }
    }
    const markedAsset: GeneralImageAsset = { ...source, ...encodeGeneralImagePixels(128, 128, raw)! };
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner({ qualified: true }),
      propose: async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        }
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [
            { id: 'i-mark', say: 'Remove the red sticker.', layerId: 'l-mark' },
            { id: 'i-ground', say: 'Ground the cabinet on the floor.', layerId: 'l-ground' },
          ],
          queries: [],
          pre: [
            {
              id: 'l-mark',
              kind: 'patch',
              where: { pick: 2 },
              source: { op: 'remove-mark', params: { left: 8125, top: 781, right: 9062, bottom: 1718 } },
              detail: 'none',
            },
            {
              id: 'l-ground',
              kind: 'patch',
              where: { union: [{ pick: 1 }, { pick: 3 }] },
              source: {
                op: 'ground-composite',
                params: {
                  left: 2187, top: 1562, right: 7812, bottom: 8437,
                  floorLeft: 0, floorTop: 8437, floorRight: 10000, floorBottom: 10000,
                },
              },
              detail: 'none',
            },
          ],
          reframe: null,
          post: [],
          summary: 'Remove sticker and ground cabinet.',
        });
      },
    });

    const prodMask = new Uint8Array(128 * 128);
    for (let y = 20; y < 108; y += 1) for (let x = 28; x < 100; x += 1) prodMask[y * 128 + x] = 255;
    const markMask = new Uint8Array(128 * 128);
    for (let y = 10; y < 22; y += 1) for (let x = 104; x < 116; x += 1) markMask[y * 128 + x] = 255;
    const floorMask = new Uint8Array(128 * 128);
    for (let y = 108; y < 128; y += 1) for (let x = 0; x < 128; x += 1) floorMask[y * 128 + x] = 255;

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 128, height: 128 },
            working: { width: 128, height: 128 },
            backdrop: 'plain',
            subject: { x: 28, y: 20, width: 72, height: 88 },
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            markRemoval: true,
            localSkills: 'evaluation',
            localSkillSegmentation: true,
            parts: [
              { pick: 1, id: 'product', kind: 'product', label: 'Cabinet', box: { left: 2187, top: 1562, right: 7812, bottom: 8437 }, reliable: true },
              { pick: 2, id: 'mark', kind: 'mark', label: 'Sticker', box: { left: 8125, top: 781, right: 9062, bottom: 1718 }, reliable: true },
              { pick: 3, id: 'floor', kind: 'floor', label: 'Floor', box: { left: 0, top: 8437, right: 10000, bottom: 10000 }, reliable: true },
            ],
          },
          atlas: {
            workingSize: { width: 128, height: 128 },
            nativeSize: { width: 128, height: 128 },
            getMask: ref => {
              if (('pick' in ref && ref.pick === 2) || ('part' in ref && ref.part === 'mark')) return markMask;
              if (('pick' in ref && ref.pick === 3) || ('part' in ref && ref.part === 'floor')) return floorMask;
              return prodMask;
            },
            isReliable: () => true,
            listPicks: () => [1, 2, 3],
            listParts: () => ['product', 'mark', 'floor'],
          },
        }),
      },
    });

    await controller.start({
      goal: 'Remove the red sticker and ground the cabinet onto the floor.',
      assets: [markedAsset],
      binding: { documentId: 'doc-mark-ground', revision: 1, generation: 1 },
      sourceKey: 'k-mg',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('ready');
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    // Red sticker at (110, 16) was cleaned to white backdrop (252,252,252).
    const stickerOff = (16 * 128 + 110) * 4;
    expect(out[stickerOff]!).toBeGreaterThan(240);
    expect(out[stickerOff + 1]!).toBeGreaterThan(240);
    expect(out[stickerOff + 2]!).toBeGreaterThan(240);
    // Floor beneath cabinet (y=110, x=64) received subtle contact darkening (< 252).
    const floorShadowOff = (110 * 128 + 64) * 4;
    expect(out[floorShadowOff]!).toBeLessThan(252);
    // Top-left studio corner outside all mattes stayed byte-identical.
    expect(Array.from(out.slice(0, 4))).toEqual([252, 252, 252, 255]);
    controller.dispose();
  });

  it('delivers forged product tone through the real scene, worker, diff, and retained-adjustment Keep paths', async () => {
    const fixture = makeStudioProductPhoto(128, 128);
    const forged = forge({ width: 128, height: 128, data: decodeGeneralImagePixels(fixture)! }, {
      id: 'known-answer-tone',
      photoPath: 'procedural-studio-product',
      family: 'masked-tone',
      params: { exposureMilliEv: -650 },
      seed: 42,
    });
    const source = { ...fixture, ...encodeGeneralImagePixels(128, 128, forged.source.data)! };
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner(),
      propose: async request => {
        const context = request.layerProgram;
        if (context?.mode === 'review') return generalImageTestTurn(request, {
          kind: 'layer-program-review', findings: [], summary: 'The target is brighter.',
        });
        const layer = {
          id: 'product-tone',
          kind: 'adjust' as const,
          where: { part: 'product' },
          node: { type: 'exposure' as const, params: { exposure: context?.mode === 'diff' ? 0.65 : 0.4 } },
        };
        const intent = [{ id: 'tone', layerId: layer.id, say: forged.request }];
        if (context?.mode === 'diff') {
          expect(context.currentProgram?.pre.map(item => item.id)).toEqual([layer.id]);
          return generalImageTestTurn(request, {
            kind: 'layer-program-diff', intent, queries: [], removeLayerIds: [], upsertPre: [layer],
            reframe: null, keepReframe: true, upsertPost: [], summary: 'Corrected product exposure.',
          });
        }
        expect(context?.scene.parts.some(part => part.id === 'product')).toBe(true);
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan', intent, queries: [], pre: [layer], reframe: null, post: [], summary: 'Lift product exposure.',
        });
      },
    });
    const publish = vi.fn<GeneralImageCanvasPort['publish']>(async ({ binding, form }) => ({
      status: 'published', binding, form, historyEntryId: 'kept-tone', layerId: 'adjustment', sourceKey: null,
    }));
    const controller = createGeneralImageTaskController(worker, { capture: async () => null, publish });
    try {
      await controller.start({
        goal: forged.request, assets: [source], binding: { documentId: 'forged-tone', revision: 1, generation: 1 },
        sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 600_000, sourceKey: null,
      });
      const first = controller.getSnapshot();
      expect(first.selectedCandidateId).not.toBeNull();
      await controller.correct('Use the target exposure from the measurement.');
      const refined = controller.getSnapshot();
      expect(refined.layerProgram).toMatchObject({ programId: first.layerProgram?.programId, steerEpoch: 1 });
      const selected = refined.candidates.find(candidate => candidate.id === refined.selectedCandidateId);
      expect(selected?.id).not.toBe(first.selectedCandidateId);
      const output = decodeGeneralImagePixels(selected!.pixels)!;
      const center = 4 * (64 * 128 + 64);
      for (let channel = 0; channel < 3; channel++) {
        expect(Math.abs(output[center + channel]! - forged.truth.data[center + channel]!)).toBeLessThanOrEqual(2);
      }
      expect(output.subarray(0, 4)).toEqual(forged.source.data.subarray(0, 4));
      expect(publish).not.toHaveBeenCalled();
      expect((await controller.keep('human')).status).toBe('published');
      expect(publish).toHaveBeenCalledOnce();
      expect(publish.mock.calls[0]?.[0].frameKeep?.operationRaster?.adjustments).toHaveLength(1);
    } finally {
      controller.dispose();
    }
  });

  it('advertises and dispatches inpaint:lama over /v1/layer-source only when inpaintRegion is qualified', async () => {
    const source = makeStudioProductPhoto(64, 64);
    const runner = createRealPythonRunner({ qualified: true, includeLama: true });
    // Wrap experiment so we verify the real worker builds the `inpaint_local_region` program and dispatches it.
    let sawLamaCall = false;
    const wrappedRunner: GeneralImageComputeRunner = {
      available: runner.available,
      qualifiedPythonTools: runner.qualifiedPythonTools,
      cancel: runner.cancel,
      async experiment(req, signal) {
        if (req.program.includes('inpaint_local_region')) {
          sawLamaCall = true;
          // Execute a real Python patch inside the same harness providing `inpaint_local_region`.
          const withLama: GeneralImageExperimentRequest = {
            ...req,
            program: [
              'def inpaint_local_region(src, mask):',
              '    out = src.copy()',
              '    out[mask, :3] = [252, 252, 252]',
              '    return {"pixels": out, "measurements": {"lamaApplied": 1}}',
              req.program,
            ].join('\n'),
          };
          return runner.experiment(withLama, signal);
        }
        return runner.experiment(req, signal);
      },
    };
    const { worker } = await startLoopbackWorker({
      runner: wrappedRunner,
      propose: async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        }
        expect(req.layerProgram?.scene.inpaintLamaAvailable).toBe(true);
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-lama', say: 'Inpaint mark with LaMa.', layerId: 'l-lama' }],
          queries: [],
          pre: [{ id: 'l-lama', kind: 'patch', where: { pick: 1 }, source: { inpaint: 'lama' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Inpaint with LaMa.',
        });
      },
    });

    const st = await worker.status(new AbortController().signal);
    expect(st.layerSources).toEqual(['recolor-surface', 'remove-mark', 'donor', 'lama', 'ground-composite']);

    const markMask = new Uint8Array(64 * 64);
    for (let y = 24; y < 36; y += 1) for (let x = 24; x < 36; x += 1) markMask[y * 64 + x] = 255;

    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 64, height: 64 },
            working: { width: 64, height: 64 },
            backdrop: 'plain',
            subject: null,
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            inpaintLamaAvailable: true,
            parts: [{ pick: 1, id: 'mark', kind: 'mark', label: 'Mark', box: { left: 3750, top: 3750, right: 5625, bottom: 5625 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 64, height: 64 },
            nativeSize: { width: 64, height: 64 },
            getMask: () => markMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['mark'],
          },
        }),
      },
    });

    await controller.start({
      goal: 'Inpaint the mark with LaMa.',
      assets: [source],
      binding: { documentId: 'doc-lama', revision: 1, generation: 1 },
      sourceKey: 'k-lama',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    expect(sawLamaCall).toBe(true);
    expect(controller.getSnapshot().phase).toBe('ready');
    const out = decodeGeneralImagePixels(controller.getSnapshot().candidates[0]!.pixels)!;
    const innerOff = (30 * 64 + 30) * 4;
    expect(Array.from(out.slice(innerOff, innerOff + 3))).toEqual([252, 252, 252]);
    controller.dispose();
  });

  it('keeps the physical winner after a real-worker comparison flips and attaches a concrete look fix', async () => {
    // Subtle surface grain keeps donor's micro-texture above flat match-ring's zero speckle so both finalists reach swapped review.
    const { asset, cleanData, markBox } = makePeriodicStripedPhoto(140, 140, 4);
    const rankingRequests: GeneralImageModelRequest[] = [];
    let preferPlannedSource = false;
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner({ qualified: true, includeLama: false }),
      propose: async req => {
        const labels = req.layerProgram?.review?.candidateLabels;
        if (labels) {
          rankingRequests.push(req);
          const planned = req.layerProgram?.review?.instructions.match(/^- ([AB]) \(fill:match-ring,/m)?.[1];
          const winner = preferPlannedSource ? labels.find(label => label === planned)! : 'B';
          const proposal = validateGeneralImageModelProposal({ proposal: {
            kind: 'layer-program-rank',
            decision: { winner, ranking: [winner, ...labels.filter(label => label !== winner)], reason: 'Choose this variant.', defectBox: null },
          } }, req);
          return generalImageTestTurn(req, proposal);
        }
        if (req.layerProgram?.mode === 'review') {
          // Return an advisory 'look' doubt with a localized box to verify concrete fix attachment.
          return generalImageTestTurn(req, {
            kind: 'layer-program-review',
            findings: [{
              layerId: 'l-mark',
              primitive: 'seam',
              about: 'what',
              result: 'unclear',
              box: { left: 3800, top: 3400, right: 5500, bottom: 5100 },
              preExisting: false,
              matchesControl: false,
              note: 'Faint edge seam around the removed mark.',
            }],
            summary: 'Check the removed mark edge.',
          });
        }
        // Plan proposes flat match-ring baseline; per-layer competition must run real worker donorInpaint.py alongside it and pick donor!
        return generalImageTestTurn(req, {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Remove the red mark from the louvers.', layerId: 'l-mark' }],
          queries: [],
          pre: [{ id: 'l-mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Remove red mark.',
        });
      },
    });

    const markMask = new Uint8Array(140 * 140);
    for (let y = markBox.y; y < markBox.y + markBox.height; y += 1) {
      for (let x = markBox.x; x < markBox.x + markBox.width; x += 1) {
        markMask[y * 140 + x] = 255;
      }
    }
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width: 140, height: 140 },
            working: { width: 140, height: 140 },
            backdrop: 'uncertain',
            subject: null,
            tilt: null,
            corners: [],
            logoReference: false,
            upscale: false,
            markRemoval: true,
            inpaintDonorAvailable: true,
            parts: [{ pick: 1, id: 'mark', kind: 'mark', label: 'Red mark', box: { left: 3857, top: 3428, right: 5428, bottom: 5000 }, reliable: true }],
          },
          atlas: {
            workingSize: { width: 140, height: 140 },
            nativeSize: { width: 140, height: 140 },
            getMask: () => markMask,
            isReliable: () => true,
            listPicks: () => [1],
            listParts: () => ['mark'],
          },
        }),
      },
    });

    const task = {
      goal: 'Remove the red mark from the louvered panel.',
      assets: [asset],
      binding: { documentId: 'doc-compete-real', revision: 1, generation: 1 },
      sourceKey: 'k-compete-real',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    };
    await controller.start(task);

    const snap = controller.getSnapshot();
    expect(rankingRequests).toHaveLength(2);
    const rankRequest = rankingRequests[0]!;
    const rankContract = prepareGeneralImageModelContract(rankRequest);
    expect(rankRequest.shareEvidence).toBe(true);
    expect(rankRequest.previews.map(preview => preview.assetId)).toEqual([CANDIDATE_CONTACT_SHEET_ID]);
    expect(parseGeneralImageModelRequest({ ...rankRequest, shareEvidence: false })).toBeNull();
    expect(parseGeneralImageModelRequest({ ...rankRequest, previews: [...rankRequest.previews, ...rankRequest.previews] })).toBeNull();
    expect(rankContract.previews).toHaveLength(1);
    expect(rankContract.instructions).toContain('Compare A (left finalist) and B (right finalist)');
    const finalistOrder = (request: GeneralImageModelRequest) => request.layerProgram?.review?.instructions
      .split('\n').filter(line => /^- [AB] \(/.test(line)).map(line => line.slice(4));
    expect(finalistOrder(rankingRequests[1]!)).toEqual(finalistOrder(rankRequest)?.reverse());
    // Competition promoted a real worker source over the planned fill:match-ring baseline. Removal sources replace
    // exactly their matte (englama), so the measured mark removal now beats the donor patch on this panel.
    const wonLayer = snap.layerProgram?.pre[0];
    expect(wonLayer?.kind === 'patch' && wonLayer.source).toMatchObject({ op: 'remove-mark' });
    // Advisory `'look'` verdict MUST carry a concrete, person-choosable touch-up fix!
    expect(snap.layerProgramVerdict?.state).toBe('look');
    const lookDoubt = snap.layerProgramVerdict?.doubts[0];
    expect(lookDoubt?.suggestedFix).toBeDefined();
    expect(lookDoubt?.suggestedFix?.action).toBe('touch-up-over');
    expect(lookDoubt?.suggestedFix?.onDevice).toBe(true);
    expect(lookDoubt?.suggestedFix?.box).toEqual({ left: 3800, top: 3400, right: 5500, bottom: 5100 });

    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    const orig = decodeGeneralImagePixels(asset)!;
    let maxOutside = 0;
    let insideErr = 0;
    let insideN = 0;
    for (let i = 0; i < markMask.length; i += 1) {
      const o = i * 4;
      if (markMask[i] === 0) {
        for (let ch = 0; ch < 4; ch += 1) {
          maxOutside = Math.max(maxOutside, Math.abs(out[o + ch]! - orig[o + ch]!));
        }
      } else {
        insideErr += Math.abs(out[o]! - cleanData[o]!) + Math.abs(out[o + 1]! - cleanData[o + 1]!) + Math.abs(out[o + 2]! - cleanData[o + 2]!);
        insideN += 1;
      }
    }
    expect(maxOutside).toBe(0);
    // The real worker removal recovered the periodic stripes far better than flat fill:match-ring.
    expect(insideErr / (insideN * 3)).toBeLessThan(6);

    preferPlannedSource = true;
    await controller.start({ ...task, sourceKey: 'k-compete-ranked-baseline' });
    // The exact-matte measured removal is physically dominant over the flat baseline, so the second run asks the ranker
    // once and keeps it even when the ranker prefers the planned source.
    expect(rankingRequests).toHaveLength(3);
    const rankedLayer = controller.getSnapshot().layerProgram?.pre[0];
    expect(rankedLayer?.kind === 'patch' && rankedLayer.source).toMatchObject({ op: 'remove-mark' });
    controller.dispose();
  });
});

