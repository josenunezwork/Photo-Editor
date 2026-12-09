import { createHash } from 'node:crypto';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { steeredAssetBoxOf } from '@/lib/automation/generalImage/layerProgramSteering';
import type { LayerProgram, PartAtlas, PixelRect, Raster, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import * as repairModule from '@/lib/automation/generalImage/layerProgramRepair';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImageDeliveryGateResult, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageProgramWorkerSources } from './generalImageProgramWorkerSources';
import { createGeneralImageTaskController } from './generalImageTaskController';
import * as flowModule from './layerProgramFlow';

// A flat panel with a dark vent cut out of its matte; a logo is placed on the panel and steered.
const W = 200, H = 150;
const PANEL = { left: 0.1, top: 0.15, right: 0.9, bottom: 0.85 } as const;
const VENT = { left: 0.55, top: 0.25, right: 0.8, bottom: 0.75 } as const;

function panelScene(): { raster: Raster; panel: Uint8Array } {
  const panel = new Uint8Array(W * H);
  const data = new Uint8Array(W * H * 4);
  const inside = (x: number, y: number, r: typeof PANEL | typeof VENT) =>
    x >= Math.floor(r.left * W) && x < Math.floor(r.right * W) && y >= Math.floor(r.top * H) && y < Math.floor(r.bottom * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    const onPanel = inside(x, y, PANEL), onVent = inside(x, y, VENT);
    if (onPanel && !onVent) panel[i] = 255;
    const tone = onVent ? 38 : onPanel ? 196 + Math.round(10 * (x / W - 0.5)) : 72;
    data.set([tone, tone - 2, tone - 6, 255], i * 4);
  }
  return { raster: { width: W, height: H, data }, panel };
}

function cropMask(mask: Uint8Array, width: number, roi?: PixelRect): Uint8Array {
  if (!roi) return mask;
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) out.set(mask.subarray((roi.y + y) * width + roi.x, (roi.y + y) * width + roi.x + roi.width), y * roi.width);
  return out;
}

function makeLogo(): GeneralImageAsset {
  const width = 48, height = 24;
  const data = new Uint8Array(width * height * 4);
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    if (x < 10 || y < 7 || y >= height - 7 || (x >= 26 && x < 32)) data.set([28, 80, 170, 255], (y * width + x) * 4);
  }
  return { id: 'logo', name: 'logo.png', role: 'reference', ...encodeGeneralImagePixels(width, height, data)! };
}

const noopWorker: GeneralImageWorkerPort = {
  status: async () => { throw new Error('No worker call expected.'); },
  propose: async () => { throw new Error('No planner call expected.'); },
  imageEdit: async () => { throw new Error('No image call expected.'); },
  experiment: async () => { throw new Error('No worker call expected.'); },
  cancel: async () => {},
};

/** Pauses a steer after its render: in the witness repair, the staging region registration, the delivery gate or Keep. */
interface PauseControl {
  steering: boolean;
  repairHold: Promise<void> | null;
  stageHold: Promise<void> | null;
  gateHold: Promise<void> | null;
  publishHold: Promise<void> | null;
  repairs: number;
  repairEpochs: number[];
  stages: number;
  gates: number;
}

/** An Ask task that placed a logo on the panel; each steer's Source calls go through `control`. */
async function placedLogoTask(options: Readonly<{ gate?: boolean; areaMask?: boolean }> = {}) {
  const scene = panelScene();
  const atlas: PartAtlas = {
    workingSize: scene.raster, nativeSize: scene.raster, listParts: () => ['panel'], listPicks: () => [],
    isReliable: ref => 'part' in ref && ref.part === 'panel',
    getPartMeta: ref => 'part' in ref && ref.part === 'panel'
      ? { id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1000, top: 1500, right: 9000, bottom: 8500 }, coverage: 0.5, dominantRgb: [196, 194, 190], reliable: true }
      : null,
    getMask: (ref, _grid, roi) => 'part' in ref && ref.part === 'panel' ? cropMask(scene.panel, W, roi) : null,
  };
  const logo = makeLogo();
  const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(W, H, scene.raster.data)! };
  const control = {
    steering: false,
    hold: null as Promise<void> | null,
    fail: null as Error | null,
    signals: [] as AbortSignal[],
  };
  const pause: PauseControl = { steering: false, repairHold: null, stageHold: null, gateHold: null, publishHold: null, repairs: 0, repairEpochs: [], stages: 0, gates: 0 };
  const realRepair = repairModule.repairLayerProgramDraft;
  const repairSpy = vi.spyOn(repairModule, 'repairLayerProgramDraft').mockImplementation(async (...args) => {
    if (pause.steering) {
      pause.repairs += 1;
      pause.repairEpochs.push(args[0].steerEpoch);
      if (pause.repairHold) await pause.repairHold;
    }
    return realRepair(...args);
  });
  onTestFinished(() => repairSpy.mockRestore());
  const real = createGeneralImageProgramWorkerSources(noopWorker, {
    source, workingBytes: scene.raster.data, nativeSize: scene.raster, assets: [source, logo], layerSources: [], sceneModel: null,
    taskId: 'steer-abort', signal: AbortSignal.timeout(60_000), allowMarkReplaceCleanPlate: () => false,
    dispatchGenerativeSource: async () => { throw new Error('No paid call expected.'); },
  });
  const runSource: RunSourceFn = Object.assign(
    async (...args: Parameters<RunSourceFn>) => {
      if (control.steering) {
        control.signals.push(args[5]!);
        if (control.fail) throw control.fail;
        if (control.hold) await control.hold;
      }
      return real(...args);
    },
    { cacheKey: real.cacheKey, workerDonorAvailable: real.workerDonorAvailable },
  );
  const part = { pick: 1, id: 'panel', kind: 'surface', label: 'Panel', box: { left: 1000, top: 1500, right: 9000, bottom: 8500 }, reliable: true } as const;
  const wire: LayerProgramWireScene = {
    native: { width: W, height: H }, working: { width: W, height: H }, backdrop: 'plain',
    subject: { x: 20, y: 22, width: 160, height: 105 }, tilt: null, corners: [], logoReference: true, upscale: false, parts: [part],
  };
  const pre = [{ id: 'place-logo', kind: 'patch' as const, where: { part: 'panel' }, source: { asset: 'logo', fit: 'mark' as const }, detail: 'none' as const }];
  const intent = [{ id: 'i-logo', layerId: 'place-logo', say: 'Put the logo on the panel.' }];
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
    kind: 'layer-program-plan', queries: [], pre, reframe: null, post: [], intent, summary: 'Place the logo.',
  }));
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas = {
    publish: vi.fn(async () => {
      if (pause.publishHold) await pause.publishHold;
      return { status: 'published' as const, layerId: 'layer', historyEntryId: 'history', form: 'replacement' as const, binding, sourceKey: 'kept' };
    }),
    capture: async () => ({ binding: { ...binding, revision: 2 }, asset: source, sourceKey: 'kept' }),
    ...(options.areaMask ? {
      registerCanonicalRegion: vi.fn(async () => {
        if (pause.steering) {
          pause.stages += 1;
          if (pause.stageHold) await pause.stageHold;
        }
        return 'fixture-canonical';
      }),
    } : {}),
  } as unknown as GeneralImageCanvasPort;
  const gate = async (): Promise<GeneralImageDeliveryGateResult> => {
    if (pause.steering) {
      pause.gates += 1;
      if (pause.gateHold) await pause.gateHold;
    }
    return { pass: true, failures: [], measured: [] };
  };
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  };
  const flowPrograms: (LayerProgram | null | undefined)[] = [];
  const runFlow = flowModule.runLayerProgramFlow;
  const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
    flowPrograms.push(input.existingProgram);
    return runFlow(input);
  });
  onTestFinished(() => flowSpy.mockRestore());
  const controller = createGeneralImageTaskController(worker, canvas, {
    ...(options.gate ? { deliveryPolicy: { gate, gateVetoesAccept: true } } : {}),
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene: wire, atlas }),
      groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: part.box }),
      review: async () => ({ state: 'clean', doubts: [] }),
      runSource,
    },
  });
  onTestFinished(() => controller.dispose());
  const mask: GeneralImageAsset | null = options.areaMask
    ? { id: 'area', name: 'Area', role: 'mask', ...encodeGeneralImagePixels(W, H, panelAlpha(scene.panel))! }
    : null;
  const input: GeneralImageTaskInput = {
    goal: 'Put the logo on the panel', assets: mask ? [source, logo, mask] : [source, logo], binding, sharePreviews: false, requireInitialPlan: true,
    sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000,
  };
  await controller.start(input);
  const ready = controller.getSnapshot();
  expect(ready.phase, ready.error ?? ready.summary ?? undefined).toBe('ready');
  control.steering = true;
  pause.steering = true;
  return { controller, control, pause, ready, flowPrograms };
}

function panelAlpha(panel: Uint8Array): Uint8Array {
  const out = new Uint8Array(panel.length * 4);
  for (let i = 0; i < panel.length; i++) out[i * 4 + 3] = panel[i]!;
  return out;
}

function deferred() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => { release = resolve; });
  return { promise, release };
}

const placedBox = (program: LayerProgram | null | undefined) => program ? steeredAssetBoxOf(program, 'place-logo') : null;
const centerYOf = (program: LayerProgram | null | undefined) => {
  const box = placedBox(program);
  return box ? (box.top + box.bottom) / 20_000 : null;
};

describe('Fine-tune steering keeps one live render and never leaves an undrawn program behind', () => {
  it('a second steer aborts the first steer render signal', async () => {
    const { controller, control } = await placedLogoTask();
    const gate = deferred();
    control.hold = gate.promise;
    const first = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 });
    await vi.waitFor(() => expect(control.signals.length).toBeGreaterThan(0));
    const firstSignal = control.signals[0]!;
    expect(firstSignal?.aborted).toBe(false);
    control.hold = null;
    const second = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.55 });
    expect(firstSignal.aborted).toBe(true);
    gate.release();
    expect(await first).toBe(false);
    expect(await second).toBe(true);
    console.log(`steer abort: first signal aborted=${firstSignal.aborted} signals=${control.signals.length}`);
  });

  it('a follow-up sent while a steer renders aborts it and builds on the drawn program, not the undrawn one', async () => {
    const { controller, control, ready, flowPrograms } = await placedLogoTask();
    const gate = deferred();
    control.hold = gate.promise;
    const steer = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 });
    await vi.waitFor(() => expect(control.signals.length).toBeGreaterThan(0));
    const steerSignal = control.signals[0]!;
    control.hold = null;
    control.steering = false;
    const flowsBefore = flowPrograms.length;
    const followUp = controller.correct('Make the logo a little smaller.');
    await vi.waitFor(() => expect(flowPrograms.length).toBe(flowsBefore + 1));
    const followUpBase = flowPrograms[flowsBefore];
    console.log(`follow-up base box=${JSON.stringify(placedBox(followUpBase))} drawn box=${JSON.stringify(placedBox(ready.layerProgram))}`);
    expect(followUpBase?.pre).toEqual(ready.layerProgram!.pre);
    expect(steerSignal?.aborted).toBe(true);
    gate.release();
    expect(await steer).toBe(false);
    await followUp;
  });

  it('a worker failure during a steer resolves false, keeps the previous draft and its program', async () => {
    const { controller, control, ready, flowPrograms } = await placedLogoTask();
    control.fail = new Error('Worker process exited.');
    const outcome = await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 })
      .catch((error: unknown) => `rejected: ${(error as Error).message}`);
    expect(outcome).toBe(false);
    const after = controller.getSnapshot();
    expect(after.selectedCandidateId).toBe(ready.selectedCandidateId);
    expect(after.layerProgram).toBe(ready.layerProgram);
    control.fail = null;
    control.steering = false;
    const flowsBefore = flowPrograms.length;
    await controller.correct('Make the logo a little smaller.');
    expect(flowPrograms[flowsBefore]?.pre).toEqual(ready.layerProgram!.pre);
  });

  it('a normal steer stages the same candidate and verdict as before', async () => {
    const { controller, ready } = await placedLogoTask();
    expect(await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 })).toBe(true);
    const moved = controller.getSnapshot();
    expect(moved.selectedCandidateId).not.toBe(ready.selectedCandidateId);
    const selected = moved.candidates.find(candidate => candidate.id === moved.selectedCandidateId)!;
    const digest = createHash('sha256')
      .update(selected.pixels.rgbaBase64)
      .update(JSON.stringify({ verdict: moved.layerProgramVerdict, program: { ...moved.layerProgram, programId: '' }, phase: moved.phase, summary: moved.summary }))
      .digest('hex');
    console.log(`normal steer digest=${digest}`);
    expect(digest).toBe(NORMAL_STEER_DIGEST);
  });
});

type PlacedLogoTask = Awaited<ReturnType<typeof placedLogoTask>>;
type PausePoint = 'repairHold' | 'stageHold' | 'gateHold';
const pauseCount = { repairHold: 'repairs', stageHold: 'stages', gateHold: 'gates' } as const;

/** Steer 1 pauses at `point` after its render; steer 2 with another value runs to completion; then steer 1 is released. */
async function overlapAt(task: PlacedLogoTask, point: PausePoint) {
  const { controller, pause } = task;
  const hold = deferred();
  pause[point] = hold.promise;
  const first = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 });
  await vi.waitFor(() => expect(pause[pauseCount[point]]).toBe(1));
  const firstEpoch = controller.getSnapshot().steerEpoch;
  pause[point] = null;
  const second = await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.5 });
  const afterSecond = controller.getSnapshot();
  hold.release();
  const firstOutcome = await first;
  const after = controller.getSnapshot();
  console.log(`overlap at ${point}: first=${firstOutcome} second=${second} epochs=${firstEpoch}/${afterSecond.steerEpoch}/${after.steerEpoch} `
    + `box=${JSON.stringify(placedBox(after.layerProgram))}`);
  return { firstOutcome, second, afterSecond, after };
}

describe('an abandoned steer that waits after its render never publishes over the newer one', () => {
  for (const [point, options] of [
    ['repairHold', {}],
    ['stageHold', { areaMask: true }],
    ['gateHold', { gate: true }],
  ] as const) {
    it(`paused in ${point}`, async () => {
      const task = await placedLogoTask(options);
      const { firstOutcome, second, afterSecond, after } = await overlapAt(task, point);
      expect(second).toBe(true);
      expect(firstOutcome).toBe(false);
      expect(after.selectedCandidateId).toBe(afterSecond.selectedCandidateId);
      expect(after.layerProgram).toBe(afterSecond.layerProgram);
      expect(after.steerEpoch).toBe(afterSecond.steerEpoch);
      expect(centerYOf(after.layerProgram)).toBeCloseTo(0.5, 5);
    });
  }

  it('Keep starting while a steer waits in the delivery gate stops the steer from publishing', async () => {
    const task = await placedLogoTask({ gate: true });
    const { controller, pause, ready } = task;
    const gateHold = deferred();
    const publishHold = deferred();
    pause.gateHold = gateHold.promise;
    const steer = controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 });
    await vi.waitFor(() => expect(pause.gates).toBe(1));
    controller.selectCandidate(ready.selectedCandidateId!);
    pause.publishHold = publishHold.promise;
    const keep = controller.keep();
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('publishing'));
    gateHold.release();
    const outcome = await steer;
    const during = controller.getSnapshot();
    console.log(`keep during gate: steer=${outcome} phase=${during.phase} delivery=${during.delivery?.candidateId ?? null}`);
    expect(outcome).toBe(false);
    expect(during.phase).toBe('publishing');
    publishHold.release();
    await keep;
  });

  it('two sequential steers give the same snapshots as one steer after another on main', async () => {
    const { controller, ready } = await placedLogoTask();
    expect(await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.6 })).toBe(true);
    const one = controller.getSnapshot();
    expect(await controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY: 0.5 })).toBe(true);
    const two = controller.getSnapshot();
    const digest = createHash('sha256');
    for (const snap of [one, two]) {
      const selected = snap.candidates.find(candidate => candidate.id === snap.selectedCandidateId)!;
      digest.update(selected.pixels.rgbaBase64).update(JSON.stringify({
        verdict: snap.layerProgramVerdict, program: { ...snap.layerProgram, programId: '' }, phase: snap.phase,
        summary: snap.summary, steerEpoch: snap.steerEpoch, selected: snap.selectedCandidateId,
      }));
    }
    const hex = digest.digest('hex');
    console.log(`sequential steers: epochs=${ready.steerEpoch}/${one.steerEpoch}/${two.steerEpoch} digest=${hex}`);
    expect([one.steerEpoch, two.steerEpoch]).toEqual([(ready.steerEpoch ?? 0) + 1, (ready.steerEpoch ?? 0) + 2]);
    expect(hex).toBe(SEQUENTIAL_STEERS_DIGEST);
  });

  it('the epoch never repeats across three overlapping steers', async () => {
    const { controller, pause } = await placedLogoTask();
    const hold = deferred();
    pause.repairHold = hold.promise;
    const steers: Promise<boolean>[] = [];
    for (const [index, centerY] of [0.6, 0.55, 0.5].entries()) {
      steers.push(controller.steerLayerProgram!({ kind: 'asset-offset-y', layerId: 'place-logo', centerY }));
      await vi.waitFor(() => expect(pause.repairEpochs.length).toBe(index + 1));
    }
    hold.release();
    const outcomes = await Promise.all(steers);
    const after = controller.getSnapshot();
    console.log(`three overlapping steers: run epochs=${pause.repairEpochs.join(',')} outcomes=${outcomes.join(',')} final=${after.steerEpoch}`);
    expect(new Set(pause.repairEpochs).size).toBe(3);
    expect(outcomes).toEqual([false, false, true]);
    expect(after.steerEpoch).toBe(pause.repairEpochs[2]);
    expect(centerYOf(after.layerProgram)).toBeCloseTo(0.5, 5);
  });
});

/** A JPEG-repair layer on the right of a photo whose native grid is 2.5x the working preview; a tint on the left. */
async function compressionRepairTask(options: { readonly holdReview?: Promise<void> }) {
  const ww = 64, wh = 48, nw = 160, nh = 120;
  const tone = (x: number, y: number) => 90 + Math.round(60 * x / nw) + ((x & 7) === 0 || (y & 7) === 0 ? 14 : 0);
  const native = new Uint8Array(nw * nh * 4);
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) native.set([tone(x, y), tone(x, y) - 4, tone(x, y) - 8, 255], (y * nw + x) * 4);
  const working = new Uint8Array(ww * wh * 4);
  for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) {
    const sx = Math.floor((x + 0.5) * nw / ww), sy = Math.floor((y + 0.5) * nh / wh);
    working.set(native.subarray((sy * nw + sx) * 4, (sy * nw + sx) * 4 + 4), (y * ww + x) * 4);
  }
  const side = (part: string, width: number, height: number, roi?: PixelRect) => {
    const r = roi ?? { x: 0, y: 0, width, height };
    const out = new Uint8Array(r.width * r.height);
    for (let y = 0; y < r.height; y++) for (let x = 0; x < r.width; x++) {
      const u = (r.x + x) / width;
      if (part === 'left' ? u < 0.3 : u >= 0.6) out[y * r.width + x] = 255;
    }
    return out;
  };
  const meta = (id: string) => ({ id, kind: 'surface', label: id, box: id === 'left'
    ? { left: 0, top: 0, right: 3000, bottom: 10000 } : { left: 6000, top: 0, right: 10000, bottom: 10000 },
  coverage: 0.35, dominantRgb: [120, 116, 112] as const, reliable: true });
  const atlas: PartAtlas = {
    workingSize: { width: ww, height: wh }, nativeSize: { width: nw, height: nh },
    listParts: () => ['left', 'right'], listPicks: () => [],
    isReliable: ref => 'part' in ref && (ref.part === 'left' || ref.part === 'right'),
    getPartMeta: ref => 'part' in ref && (ref.part === 'left' || ref.part === 'right') ? meta(ref.part) : null,
    getMask: (ref, grid, roi) => 'part' in ref && (ref.part === 'left' || ref.part === 'right')
      ? side(ref.part, grid === 'working' ? ww : nw, grid === 'working' ? wh : nh, roi) : null,
  };
  const source: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(ww, wh, working)! };
  const parts = (['left', 'right'] as const).map((id, index) => ({ pick: index + 1, id, kind: 'surface', label: id, box: meta(id).box, reliable: true }));
  const wire: LayerProgramWireScene = {
    native: { width: nw, height: nh }, working: { width: ww, height: wh }, backdrop: 'plain',
    subject: null, tilt: null, corners: [], logoReference: false, upscale: false, parts,
  };
  const pre = [
    { id: 'tint', kind: 'adjust' as const, where: { part: 'left' }, node: { type: 'exposure' as const, params: { exposure: 0.5 }, opacity: 1 } },
    { id: 'jpeg', kind: 'patch' as const, where: { part: 'right' }, source: { op: 'repair-compression' as const, params: {} }, detail: 'none' as const },
  ];
  const intent = [{ id: 'i-tint', layerId: 'tint', say: 'Brighten the left.' }, { id: 'i-jpeg', layerId: 'jpeg', say: 'Remove the JPEG blocking.' }];
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, {
    kind: 'layer-program-plan', queries: [], pre, reframe: null, post: [], intent, summary: 'Brighten and repair.',
  }));
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const reads = { calls: 0, served: 0 };
  const canvas = {
    publish: vi.fn(),
    capture: async () => ({ binding, asset: source, sourceKey: 'source' }),
    readOperationCrop: async (_binding: unknown, roi: PixelRect) => {
      reads.calls += 1;
      const out = new Uint8Array(roi.width * roi.height * 4);
      for (let y = 0; y < roi.height; y++) out.set(native.subarray(((roi.y + y) * nw + roi.x) * 4, ((roi.y + y) * nw + roi.x + roi.width) * 4), y * roi.width * 4);
      reads.served += 1;
      return out;
    },
  } as unknown as GeneralImageCanvasPort;
  const worker: GeneralImageWorkerPort = {
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  };
  let clock = 1_000;
  let reviewing = false;
  const controller = createGeneralImageTaskController(worker, canvas, {
    now: () => clock,
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene: wire, atlas }),
      groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: meta(entry.id).box }),
      review: async () => {
        reviewing = true;
        if (options.holdReview) await options.holdReview;
        return { state: 'clean', doubts: [] };
      },
    },
  });
  onTestFinished(() => controller.dispose());
  const start = controller.start({
    goal: 'Brighten the left and remove the JPEG blocking', assets: [source], binding, sharePreviews: Boolean(options.holdReview), requireInitialPlan: true,
    sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000, nativeSourceSize: { width: nw, height: nh },
  });
  return { controller, reads, start, reviewing: () => reviewing, advance: (ms: number) => { clock += ms; } };
}

describe('a steered compression repair reads native pixels for its own render', () => {
  it('after the task deadline has passed', async () => {
    const task = await compressionRepairTask({});
    await task.start;
    const ready = task.controller.getSnapshot();
    expect(ready.phase, ready.error ?? ready.summary ?? undefined).toMatch(/ready|partial/);
    expect(task.reads.served).toBeGreaterThan(0);
    task.advance(2 * 1_200_000);
    const before = task.reads.served;
    expect(await task.controller.steerLayerProgram!({ kind: 'adjust-opacity', layerId: 'tint', opacity: 0.5 })).toBe(true);
    console.log(`native reads during steer after deadline: ${task.reads.served - before}`);
    expect(task.reads.served - before).toBeGreaterThan(0);
  });

  // Holds on main as well: a steer during review stops the review's worker, not the task signal the reader uses.
  it('during a running review', async () => {
    const review = deferred();
    const task = await compressionRepairTask({ holdReview: review.promise });
    await vi.waitFor(() => expect(task.reviewing()).toBe(true));
    expect(task.controller.getSnapshot().phase).toBe('reviewing');
    const before = task.reads.served;
    const steered = await task.controller.steerLayerProgram!({ kind: 'adjust-opacity', layerId: 'tint', opacity: 0.5 });
    console.log(`steer during review: outcome=${steered} native reads=${task.reads.served - before}`);
    review.release();
    await task.start;
    expect(steered).toBe(true);
    expect(task.reads.served - before).toBeGreaterThan(0);
  });
});

// Recorded on main at 7cd5ee3c1: the staged pixels, verdict, program, phase and summary of the normal steer.
const NORMAL_STEER_DIGEST = '5f29fa58a190f658428ae369b45efb9556228518c07ead451737235a0428c11d';

// Recorded on main at e31fa417: two steers, the second started after the first finished.
const SEQUENTIAL_STEERS_DIGEST = '688034145158f02ec9c53d5cdd44372944901a82195b227cbb5f42ed08b5644e';
