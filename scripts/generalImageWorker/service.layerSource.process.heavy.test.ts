import { TEST_ORIGIN, TEST_TOKEN, execFileAsync, createRealPythonRunner, makePeriodicStripedPhoto, makeStudioProductPhoto, startLoopbackWorker, originalFetch } from './service.layerSource.process.harness';
import { spawn } from 'node:child_process';
import { resolveIsolatedPython } from '../gate/pythonRuntime.mjs';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { buildTier0SceneModel, pixelBoxToNormalizedBox } from '@/lib/automation/generalImage/sceneModel';
import { NormRect } from '@/lib/automation/generalImage/layerProgramTypes';
import * as workerSources from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import * as spendLedger from '@/automationRuntime/generalImage/generalImageSpendLedger';
import { createSceneModelQueryResolver } from '@/automationRuntime/generalImage/layerProgramFlow';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { type GeneralImageWorkerLayerSourceKind } from '@/lib/automation/generalImage/layerSourceProtocol';
import { GeneralImageLayerProgramPlanReply } from '@/lib/automation/generalImage/layerProgramContract';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageModelRequest, type GeneralImageServiceRequest } from '@/lib/automation/generalImage/types';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract } from './modelContract';
import { executeWorkerLayerSource } from './layerSourceExecutor';
import { resolveSafeDevPhotoPath } from '../engine-eval/forge';
import { type GeneralImageComputeRunner, type GeneralImageWorkerBackend } from './service';
import { createImageProviderFallback } from './imageProviderFallback';
import { ImageServiceFailure } from './imageServiceFailure';



it.each(['gemini', 'openai'] as const)('keeps a local first plan and dispatches regional holds through the loopback worker (%s)', async provider => {
  const { asset, markBox: roi, cleanData } = makePeriodicStripedPhoto(128, 128);
  const size = { width: asset.width, height: asset.height };
  const alpha = new Uint8Array(roi.width * roi.height).fill(255);
  const maskPixels = new Uint8Array(asset.width * asset.height);
  const brushPixels = new Uint8Array(maskPixels.length * 4);
  for (let y = roi.y; y < roi.y + roi.height; y++) {
    maskPixels.fill(255, y * asset.width + roi.x, y * asset.width + roi.x + roi.width);
    brushPixels.fill(255, (y * asset.width + roi.x) * 4, (y * asset.width + roi.x + roi.width) * 4);
  }
  const mask: GeneralImageAsset = { id: 'mask', name: 'Brushed sticker', role: 'mask',
    ...encodeGeneralImagePixels(size.width, size.height, brushPixels)! };
  const gemini = { provider: 'gemini', model: 'gemini-nano-banana-2.1',
    maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' };
  const openai = { provider: 'openai', model: 'gpt-image-1',
    executionRevision: 'openai-image-png-v5', maxCostMicrosPerCall: 1_500_000 };
  const descriptor = provider === 'gemini' ? gemini : openai;
  const hold = 150_000;
  const allowance = 2_000_000;
  const settled = encodeGeneralImagePixels(asset.width, asset.height, cleanData)!;
  const imageEdit = vi.fn(async (request: GeneralImageServiceRequest) => {
    if (request.maxCostMicros < 100_000) throw new ImageServiceFailure('billing', 'notSent');
    return { pixels: settled, summary: 'Offline crop receipt.', measurements: {},
      chargedMicros: request.maxCostMicros, costStatus: 'upper-bound' as const };
  });
  const routes = createImageProviderFallback(['gemini', 'openai'], name => ({
    status: async () => {
      if (name === 'gemini' && provider === 'openai') throw new ImageServiceFailure('model-unavailable', 'notSent');
      return name === 'gemini' ? gemini : openai;
    },
    imageEdit,
  }));
  const propose = vi.fn<GeneralImageWorkerBackend['propose']>(async request => generalImageTestTurn(request,
    request.layerProgram?.mode === 'review'
      ? { kind: 'layer-program-review', findings: [], summary: 'Looked good.' }
      : { kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Clean the mark locally.',
        intent: [{ id: 'edit', layerId: 'patch', say: 'Remove the sticker.' }],
        pre: [{ id: 'patch', kind: 'patch', where: { pick: 1 }, detail: 'none', source: { fill: [104, 112, 116] } }] }));
  const { worker } = await startLoopbackWorker({ runner: createRealPythonRunner(), propose, imageProviders: routes });
  const ledgerFactory = vi.spyOn(spendLedger, 'createGeneralImageSpendLedger');
  const sourceFactory = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources');
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({
        scene: { native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [],
          logoReference: false, upscale: false, generativeEditAvailable: true,
          parts: [{ id: 'sticker', pick: 1, kind: 'mark', label: 'Sticker', reliable: true,
            box: pixelBoxToNormalizedBox(roi, size) }] },
        atlas: { workingSize: size, nativeSize: size, getMask: () => maskPixels,
          isReliable: () => true, listParts: () => ['sticker'], listPicks: () => [1] },
      }),
    },
  });
  try {
    await controller.start({ goal: 'Remove this sticker', assets: [asset, mask], areaEdit: true, areaOrigin: 'person', requireInitialPlan: true,
      binding: { documentId: 'striped-panel', revision: 1, generation: 1 },
      sourceKey: 'striped', sharePreviews: false, maxImageCostMicros: allowance, maxModelCostMicros: 2_000_000 });
    const local = controller.getSnapshot();
    expect(local.selectedCandidateId, local.error ?? local.summary).not.toBeNull();
    expect(propose).toHaveBeenCalledOnce();
    expect(propose.mock.calls[0]![0]).toMatchObject({
      imageService: descriptor, imageServicesAllowed: true, layerProgram: { refusedRungs: ['source:generative'] },
    });
    expect(imageEdit).not.toHaveBeenCalled();

    const ledger = ledgerFactory.mock.results[0]!.value as ReturnType<typeof spendLedger.createGeneralImageSpendLedger>;
    const { dispatchGenerativeSource } = sourceFactory.mock.calls[0]![1];
    const request = { prompt: 'Continue the striped surface inside the region.', refs: [], ring: new Uint8Array(alpha.length),
      rgbCrop: { width: roi.width, height: roi.height, roi, data: new Uint8Array(alpha.length * 4) }, alpha };
    const admitted = 13;
    for (let call = 0; call < admitted; call++) {
      // Isolate task allowance from the independent one-paid-image policy for each authorized turn.
      ledger.startTurn(1);
      await expect(dispatchGenerativeSource({ ...request, cropOnly: true }, null)).resolves.toMatchObject({ roi });
      expect(imageEdit.mock.lastCall?.[0].maxCostMicros).toBe(hold);
    }
    expect(imageEdit.mock.calls.map(([input]) => input.maxCostMicros)).toEqual(Array(admitted).fill(hold));
    expect(imageEdit.mock.calls.every(([input]) => input.cropOnly && input.quality === 'low' && input.imageService?.provider === provider)).toBe(true);
    expect((await worker.spendLedger!(local.assignmentId!, new AbortController().signal)).assignment).toMatchObject({
      allowanceMicros: allowance, settledMicros: admitted * hold, heldMicros: 0, remainingMicros: 50_000,
      calls: Array.from({ length: admitted }, () => expect.objectContaining({ reservedMicros: hold, status: 'settled' })),
    });
    ledger.startTurn(1);
    await expect(dispatchGenerativeSource(request, null)).rejects.toMatchObject({ sourceKind: 'source:generative' });
    expect(imageEdit).toHaveBeenCalledTimes(admitted);
    await expect(dispatchGenerativeSource({ ...request, cropOnly: true }, null)).rejects.toMatchObject({ sourceKind: 'source:generative' });
    expect(imageEdit.mock.lastCall?.[0].maxCostMicros).toBe(50_000);
    console.info(`loopback ${provider}: reached=${admitted + 2} triggered=${admitted} adversarialRejected=2`);
  } finally {
    controller.dispose();
    ledgerFactory.mockRestore();
    sourceFactory.mockRestore();
  }
});

const groundingReceiptReplays = [
  {
    taskId: 'H07',
    photo: '93-vented-single-tier-3wide-71352tn-u_f.jpg',
    goal: 'Make the tan locker paint read as slate blue #52677B with the original shading. Leave the recessed silver handles, white background and logo alone.',
    plan: {
      kind: 'layer-program-plan',
      intent: [{ id: 'paint', layerId: 'recolor-locker', say: 'Recolor the tan locker paint to slate blue with original shading.' }],
      queries: [
        { id: 'locker', query: { kind: 'find', noun: 'tan locker bank', count: 'one' } },
        { id: 'handles', query: { kind: 'find', noun: 'recessed silver handles', count: 'all', within: { part: 'locker' } } },
      ],
      pre: [{
        id: 'recolor-locker', kind: 'patch', where: { part: 'locker' }, protect: { part: 'handles' },
        source: { op: 'recolor-surface', params: { left: 2660, top: 410, right: 7600, bottom: 9290, red: 82, green: 103, blue: 123 } },
        detail: 'preserve-hf',
      }],
      post: [], reframe: null, summary: 'Recolor the tan locker paint while preserving the handles and surroundings.',
    },
    target: { left: 2680, top: 430, right: 7570, bottom: 8710 },
    secondary: [{ left: 3680, top: 4120, right: 4180, bottom: 4880 }],
    detectorLabel: 'recessed silver handles',
  },
  {
    taskId: 'H09',
    photo: '68-Band-room-3.jpg',
    goal: 'Isolate the distant white locker bank on opaque white for the catalogue. Remove stands, chairs and the room. Preserve the arrangement and perspective of the visible lockers.',
    plan: {
      kind: 'layer-program-plan',
      intent: [
        { id: 'remove', layerId: 'remove-occluders', say: 'Inpaint the stands and chairs occluding the distant white locker bank.' },
        { id: 'isolate', layerId: 'isolate-lockers', say: 'Isolate the visible white locker bank on opaque white.' },
      ],
      queries: [
        { id: 'locker', query: { kind: 'find', noun: 'white locker bank', count: 'one' } },
        { id: 'occluders', query: { kind: 'find', noun: 'stands and chairs', count: 'all', within: { part: 'locker' } } },
      ],
      pre: [
        { id: 'remove-occluders', kind: 'patch', where: { part: 'occluders' }, source: { inpaint: 'lama' }, detail: 'none' },
        { id: 'isolate-lockers', kind: 'patch', where: { not: { part: 'locker' } }, source: { fill: [255, 255, 255] }, detail: 'none' },
      ],
      post: [], reframe: null, summary: 'Remove the occluders and replace the room with opaque white.',
    },
    target: { left: 5150, top: 3810, right: 10000, bottom: 6900 },
    secondary: [{ left: 5950, top: 4975, right: 6310, bottom: 5590 }],
    detectorLabel: 'stands and chairs',
  },
] as const satisfies readonly {
  taskId: string; photo: string; goal: string; plan: GeneralImageLayerProgramPlanReply;
  target: NormRect; secondary: readonly NormRect[]; detectorLabel: string;
}[];

const commonGitDir = (await execFileAsync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'])).stdout.trim();
const receiptPhotos = resolve(process.env.GIMPSHOP_DEV_PHOTOS ?? resolve(dirname(commonGitDir), 'tests/fixtures/photos/smb'), 'lockers');

describe.skipIf(!existsSync(receiptPhotos))('grounding receipt replays through the worker', () => {
  it.each(groundingReceiptReplays)('$taskId reaches a draft and shows the unconfirmed target in ordinary review', async replay => {
    // Run receipts preserve Source parameters and layer IDs but omit the queries and matte algebra.
    const photo = await resolveSafeDevPhotoPath(resolve(receiptPhotos, replay.photo));
    const bytes = await execFileAsync(resolveIsolatedPython(), ['-I', '-c', [
      'import struct, sys',
      'from PIL import Image',
      'im = Image.open(sys.argv[1]).convert("RGBA")',
      'im.thumbnail((600, 600))',
      'sys.stdout.buffer.write(struct.pack("<II", *im.size) + im.tobytes())',
    ].join('\n'), photo], { encoding: 'buffer', maxBuffer: 2 * 1024 * 1024 });
    const width = bytes.stdout.readUInt32LE(0);
    const height = bytes.stdout.readUInt32LE(4);
    const source = { id: 'source', name: replay.photo, role: 'source' as const,
      ...encodeGeneralImagePixels(width, height, new Uint8Array(bytes.stdout.subarray(8)))! };
    const detectorMask = ({ left, right, top, bottom }: NormRect, score: number) => {
      const alpha = new Uint8Array(width * height);
      for (let y = Math.floor(top * height / 10000); y < Math.floor(bottom * height / 10000); y++) {
        alpha.fill(255, y * width + Math.floor(left * width / 10000), y * width + Math.floor(right * width / 10000));
      }
      return { alpha, width, height, score, scoreKind: 'detector-confidence' as const };
    };
    const resolveText = vi.fn(async (text: string) => {
      if (text === replay.detectorLabel) return replay.secondary.map(box => detectorMask(box, 0.94));
      if (text === 'handle') return null;
      if (text === 'locker') return [detectorMask(replay.target, replay.taskId === 'H07' ? 0.60 : 0.96)];
      if (text === (replay.taskId === 'H07' ? 'tan locker bank' : 'white locker bank')) return [detectorMask(replay.target, 0.96)];
      return null;
    });
    const sceneModel = buildTier0SceneModel({
      pixels: source, nativeSize: source, documentRevision: replay.taskId, tools: { segmentText: resolveText },
    })!;

    const real = createRealPythonRunner({ includeLama: true });
    const invoked: string[] = [];
    const runner: GeneralImageComputeRunner = {
      ...real,
      async experiment(req, signal) {
        invoked.push(req.program);
        if (!req.program.includes('inpaint_local_region')) return real.experiment(req, signal);
        // Exercise the worker's closed LaMa Source without requiring GPU weights in Vitest.
        return real.experiment({
          ...req,
          program: [
            'def inpaint_local_region(src, mask):',
            '    out = src.copy()',
            '    out[mask, :3] = [235, 235, 235]',
            '    return {"pixels": out, "measurements": {"lamaApplied": 1}}',
            req.program,
          ].join('\n'),
        }, signal);
      },
    };
    const reviews: GeneralImageModelRequest[] = [];
    const { worker } = await startLoopbackWorker({
      runner,
      propose: async req => {
        if (req.layerProgram?.mode === 'plan') return generalImageTestTurn(req, replay.plan);
        const labels = req.layerProgram?.review?.candidateLabels;
        if (labels) return generalImageTestTurn(req, {
          kind: 'layer-program-rank', decision: { winner: labels[0]!, ranking: labels, reason: 'Best unchanged shading.', defectBox: null },
        });
        if (req.layerProgram?.mode === 'review') {
          reviews.push(req);
          return generalImageTestTurn(req, {
            kind: 'layer-program-review',
            findings: replay.taskId === 'H09' ? [{
              layerId: 'isolate-lockers', primitive: 'intent', about: 'intent', result: 'fail',
              box: { left: 1600, top: 1400, right: 2400, bottom: 2400 },
              preExisting: false, matchesControl: false, note: 'The outline includes an unintended part.',
            }] : [],
            summary: 'Reviewed the target contours.',
          });
        }
        return generalImageTestTurn(req, { kind: 'layer-program-cannot-meet', layerId: null, reason: 'Review complete.', deliverBestDraft: true, summary: 'Done.' });
      },
    });
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => null), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      layerProgramHooks: {
        buildSceneAndAtlas: () => ({
          scene: {
            native: { width, height }, working: { width, height }, backdrop: 'plain', subject: null, tilt: null, corners: [],
            logoReference: false, upscale: false, parts: [], markRemoval: true, inpaintLamaAvailable: true,
            localSkills: 'evaluation', localSkillSegmentation: true,
          },
          atlas: sceneModel.toPartAtlas(),
        }),
        groundQuery: createSceneModelQueryResolver(sceneModel),
      },
    });
    try {
      controller.setPace('until-accepted');
      await controller.start({
        goal: replay.goal, assets: [source], binding: { documentId: replay.taskId, revision: 1, generation: 1 },
        sourceKey: replay.taskId, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
      });
      const snapshot = controller.getSnapshot();
      expect(snapshot.candidates.length, snapshot.error ?? snapshot.summary).toBeGreaterThan(0);
      expect(snapshot.candidates[0]!.pixels).toMatchObject({ width, height });
      if (replay.taskId === 'H09') {
        expect(snapshot.layerProgramVerdict?.doubts).toEqual(expect.arrayContaining([
          expect.objectContaining({ layerId: 'isolate-lockers', about: 'intent', from: 'review', note: 'The outline includes an unintended part.' }),
        ]));
      }
      expect(resolveText.mock.calls.map(([text]) => text)).toContain(replay.plan.queries[0].query.noun);
      expect(invoked.length).toBeGreaterThan(0);
      expect(invoked.some(program => program.includes('inpaint_local_region'))).toBe(replay.taskId === 'H09');
      expect(reviews).toHaveLength(1);
      const request = reviews[0]!;
      expect(request.role).toBe('critic');
      expect(request.layerProgram?.review?.groundingQuestions).toBeUndefined();
      const contract = prepareGeneralImageModelContract(request);
      expect(contract.instructions).toContain('unconfirmed-source-targets');
      expect(contract.instructions).toContain(replay.plan.pre[0].id);
      const overlay = request.previews.find(preview => preview.assetId === 'unconfirmed-source-targets');
      expect(overlay?.dataUrl).toMatch(/^data:image\/png;base64,/);
      expect(overlay?.dataUrl).not.toBe(request.previews.find(preview => preview.assetId === 'overview-before')?.dataUrl);
      expect(canvas.publish).not.toHaveBeenCalled();
    } finally {
      controller.dispose();
    }
  }, 180_000);
});

describe('worker /v1/layer-source real loopback execution & refusal routing', () => {

  it.each(['socket drop', 'explicit Stop'] as const)('isolates and drains a running fill after %s', async fault => {
    const source = makeStudioProductPhoto(64, 64);
    const mask = Buffer.alloc(64 * 64);
    mask.fill(255, 24 * 64 + 24, 24 * 64 + 36);
    const body = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'local-fill', kind: 'lama', crop: source,
      alpha8Base64: mask.toString('base64') };
    const fixture = createRealPythonRunner({ qualified: true, includeLama: true });
    let enter!: (pid: number) => void;
    let reap!: () => void;
    const entered = new Promise<number>(resolve => { enter = resolve; });
    const reaped = new Promise<void>(resolve => { reap = resolve; });
    let experimentCalls = 0;
    let taskWideCancels = 0;
    const runner: GeneralImageComputeRunner = {
      ...fixture,
      cancel: async () => { taskWideCancels += 1; await reaped; },
      async experiment(_value, signal) {
        experimentCalls += 1;
        const child = spawn(process.execPath, ['-e', `
          process.on('SIGTERM', () => setTimeout(() => process.exit(0), 900));
          setInterval(() => {}, 100);
          console.log('ready');
        `]);
        const abort = () => { child.kill('SIGTERM'); };
        await new Promise<void>((resolve, reject) => {
          child.once('error', reject);
          child.stdout.once('data', () => {
            if (signal.aborted) abort();
            else signal.addEventListener('abort', abort, { once: true });
            enter(child.pid!);
          });
          child.once('close', () => { signal.removeEventListener('abort', abort); resolve(); });
        });
        reap();
        signal.throwIfAborted();
        throw new Error('Expected the fill to be cancelled.');
      },
    };
    const { port } = await startLoopbackWorker({ runner, propose: vi.fn() });
    const correlation = 'f1111111-1111-4111-8111-111111111111';
    const send = (path: string, value: unknown, signal?: AbortSignal) =>
      originalFetch(`http://127.0.0.1:${port}/v1/${path}`, {
        method: 'POST', headers: { Authorization: `Bearer ${TEST_TOKEN}`, Origin: TEST_ORIGIN,
          'Content-Type': 'application/json', 'X-Gimpshop-Request-Id': correlation }, body: JSON.stringify(value), signal,
      });
    const transport = new AbortController();
    const filling = send('layer-source', { ...body, crop: { width: source.width, height: source.height, rgbaBase64: source.rgbaBase64 } }, transport.signal);
    void filling.catch(() => undefined);
    try {
      const pid = await Promise.race([entered, filling.then(response => { throw new Error(`Unexpected HTTP ${response.status}.`); })]);
      if (fault === 'socket drop') {
        transport.abort();
        await expect(filling).rejects.toMatchObject({ name: 'AbortError' });
      } else {
        const started = performance.now();
        const stopped = await send('cancel', { taskId: body.taskId });
        expect(stopped.status).toBe(202);
        expect(await stopped.json()).toEqual({ retired: true, teardownInFlight: true });
        expect(performance.now() - started).toBeLessThan(500);
        const refused = await filling;
        expect(refused.status).toBe(409);
        const receiptId = stopped.headers.get('X-Gimpshop-Request-Id');
        expect(receiptId).toMatch(/^[a-f0-9]{32}$/);
        expect(refused.headers.get('X-Gimpshop-Request-Id')).toBe(receiptId);
        const receiptUrl = `http://127.0.0.1:${port}/v1/request-receipt/${receiptId}`;
        const unpaired = await originalFetch(receiptUrl, { headers: { Origin: TEST_ORIGIN } });
        expect(unpaired.status).toBe(403);
        await vi.waitFor(async () => {
          const response = await originalFetch(receiptUrl, { headers: { Origin: TEST_ORIGIN, Authorization: `Bearer ${TEST_TOKEN}` } });
          expect(response.status).toBe(200);
          const body = await response.json() as unknown;
          expect(body).toEqual({ receipts: expect.arrayContaining([
            expect.objectContaining({ requestId: receiptId, status: 202 }),
            expect.objectContaining({ requestId: receiptId, status: 409, stages: expect.arrayContaining([
              expect.objectContaining({ stage: 'queue-task', durationMs: expect.any(Number) }),
              expect.objectContaining({ stage: 'sandbox', durationMs: expect.any(Number) }),
            ]) }),
          ]) });
          expect(JSON.stringify(body)).not.toContain(TEST_TOKEN);
          expect(JSON.stringify(body)).not.toContain(correlation);
        });
      }
      await reaped;
      expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
      expect(experimentCalls).toBe(1);
      if (fault === 'socket drop') expect(taskWideCancels).toBe(0);
    } finally {
      transport.abort();
    }
  }, 180_000);
  it.each([false, true])('grounds a rimmed subject when floor surrounds it: %s', async surrounds => {
    const side = 200;
    const subject = new Uint8Array(side * side);
    const floor = new Uint8Array(subject.length);
    const rgba = new Uint8Array(subject.length * 4);
    for (let i = 0; i < subject.length; i++) {
      const y = Math.floor(i / side);
      const distanceSquared = (y - 100) ** 2 + (i % side - 100) ** 2;
      const inside = distanceSquared <= 60 ** 2;
      const rim = inside && distanceSquared >= 57 ** 2;
      const rgb = rim ? [235, 235, 235] : inside ? [40, 60, 140] : [60, 70, 60];
      rgba.set([...rgb, i === 0 ? 193 : 255], i * 4);
      subject[i] = inside ? 255 : 0;
      floor[i] = !inside && (surrounds || y >= 152) ? 255 : 0;
    }
    const result = await executeWorkerLayerSource({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'rimmed-subject', kind: 'ground-composite',
      crop: encodeGeneralImagePixels(side, side, rgba)!,
      subjectAlpha8Base64: Buffer.from(subject).toString('base64'),
      floorAlpha8Base64: Buffer.from(floor).toString('base64'),
      harmonize: 0, contact: 0.5,
    }, createRealPythonRunner(), AbortSignal.timeout(30_000));
    expect(result.kind).toBe('pixels');
    if (result.kind !== 'pixels') throw new Error(result.reason);
    expect(result.measurements.groundApplied).toBe(1);
    expect(result.measurements.shadowPixels).toBeGreaterThan(0);
    if (surrounds) expect(result.measurements.defringePixels).toBe(0);
    else expect(result.measurements.defringePixels).toBeGreaterThan(0);

    const output = decodeGeneralImagePixels(result.pixels)!;
    expect(output.filter((_, i) => i % 4 === 3)).toEqual(rgba.filter((_, i) => i % 4 === 3));
    const outside = (_: number, i: number) => !subject[Math.floor(i / 4)] && !floor[Math.floor(i / 4)];
    expect(output.filter(outside)).toEqual(rgba.filter(outside));
  }, 180_000);

  it('executes full-photo donorInpaint.py through /v1/layer-source on a >12 px periodic mark with 0 outside-matte delta', async () => {
    const { asset, cleanData, markBox } = makePeriodicStripedPhoto(140, 140);
    const seenLayerSources: (readonly GeneralImageWorkerLayerSourceKind[] | undefined)[] = [];
    const { worker } = await startLoopbackWorker({
      runner: createRealPythonRunner({ qualified: true, includeLama: false }),
      propose: async req => {
        if (req.layerProgram?.mode === 'review') {
          return generalImageTestTurn(req, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        }
        expect(req.layerProgram?.scene.markRemoval).toBe(true);
        expect(req.layerProgram?.scene.inpaintLamaAvailable).toBeUndefined();
        const plan: GeneralImageLayerProgramPlanReply = {
          kind: 'layer-program-plan',
          intent: [{ id: 'i-1', say: 'Remove the red mark over the periodic louvers.', layerId: 'l-donor' }],
          queries: [],
          pre: [{ id: 'l-donor', kind: 'patch', where: { part: 'mark' }, source: { inpaint: 'donor' }, detail: 'none' }],
          reframe: null,
          post: [],
          summary: 'Inpaint using full-photo periodic donor.',
        };
        return generalImageTestTurn(req, plan);
      },
    });

    const st = await worker.status(new AbortController().signal);
    seenLayerSources.push(st.layerSources);
    expect(st.layerSources).toEqual(['recolor-surface', 'remove-mark', 'donor', 'ground-composite']);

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

    await controller.start({
      goal: 'Remove the red mark from the louvered panel.',
      assets: [asset],
      binding: { documentId: 'doc-donor', revision: 1, generation: 1 },
      sourceKey: 'k-donor',
      sharePreviews: true,
      maxImageCostMicros: 0,
      maxModelCostMicros: 400_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('ready');
    const out = decodeGeneralImagePixels(snap.candidates[0]!.pixels)!;
    const orig = decodeGeneralImagePixels(asset)!;

    // Outside-matte must be byte-exact 0 delta; inside-matte must match the clean periodic stripes closely!
    let maxOutside = 0;
    let insideErrSum = 0;
    let insideCount = 0;
    for (let i = 0; i < markMask.length; i += 1) {
      const o = i * 4;
      if (markMask[i] === 0) {
        for (let ch = 0; ch < 4; ch += 1) {
          maxOutside = Math.max(maxOutside, Math.abs(out[o + ch]! - orig[o + ch]!));
        }
      } else {
        insideErrSum += Math.abs(out[o]! - cleanData[o]!) + Math.abs(out[o + 1]! - cleanData[o + 1]!) + Math.abs(out[o + 2]! - cleanData[o + 2]!);
        insideCount += 1;
      }
    }
    expect(maxOutside).toBe(0);
    // Flat fillMatchRing on stripes would have MAE > 25; real full-photo donorInpaint.py recovers the stripes to MAE < 6!
    expect(insideErrSum / (insideCount * 3)).toBeLessThan(6);
    controller.dispose();
  });

});
