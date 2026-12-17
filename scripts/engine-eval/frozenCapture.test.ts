import { createHash } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createQualificationCanvasStub } from '../generalImageWorker/qualification/harness';
import { liveTaskReplayRecorder } from '../generalImageWorker/liveTask';
import {
  assertCaptureDevelopmentPath,
  createFrozenReplayRecorder,
  layerProgramContractDigest,
  LIVE_TASK_CAPTURE_RUN_KEY,
  planRequestStamp,
  writeFrozenReplayCapture,
  writeLiveTaskReplayCapture,
  type LiveTaskCaptureRecord,
} from './frozenCapture';
import { readImageRgba, type RgbaImage } from './imageIo';
import { rebuildFirstTurn } from './plannerReplay';
import { askTierDockerMemoryLimit, rehearseFrozenSolver } from './rehearseFrozenSolver';

const tempDirs: string[] = [];
afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'frozen-capture-'));
  tempDirs.push(dir);
  return dir;
}

const SIZE = 64;

/** A generated gradient with a red square: no photo is involved anywhere in these tests. */
function syntheticSource(): RgbaImage {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      const base = Math.max(25, Math.min(235, Math.round(90 + Math.hypot(x - SIZE / 2, y - SIZE / 2) * 4.5)));
      const mark = x >= 24 && x < 40 && y >= 24 && y < 40;
      data.set(mark ? [220, 32, 32, 255] : [base, Math.min(255, base + 8), Math.max(0, base - 10), 255], (y * SIZE + x) * 4);
    }
  }
  return { width: SIZE, height: SIZE, data };
}

function markAtlas(): PartAtlas {
  const mask = new Uint8Array(SIZE * SIZE);
  for (let y = 24; y < 40; y += 1) mask.fill(255, y * SIZE + 24, y * SIZE + 40);
  const size = { width: SIZE, height: SIZE };
  return {
    workingSize: size, nativeSize: size, isReliable: () => true, listPicks: () => [], listParts: () => ['mark-1'],
    getMask: (_ref, _grid, roi) => {
      if (!roi) return mask;
      const crop = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y += 1) crop.set(mask.subarray((roi.y + y) * SIZE + roi.x, (roi.y + y) * SIZE + roi.x + roi.width), y * roi.width);
      return crop;
    },
  };
}

const sourceSha = (source: RgbaImage) => createHash('sha256').update(source.data).digest('hex');

const planProposal = {
  kind: 'layer-program-plan' as const,
  intent: [{ id: 'i1', say: 'Remove the red centre mark.', layerId: 'remove-mark-layer' }],
  queries: [],
  pre: [{ id: 'remove-mark-layer', kind: 'patch' as const, where: { part: 'mark-1' }, source: { fill: 'match-ring' as const }, detail: 'none' as const }],
  reframe: null,
  post: [],
  summary: 'Fill the mark from its ring.',
};

type Turn = Awaited<ReturnType<GeneralImageWorkerPort['propose']>>;
type Request = Parameters<GeneralImageWorkerPort['propose']>[0];

function plannedProgram(source: RgbaImage, programId = 'lp-live-task'): LayerProgram {
  const program = parseLayerProgram({
    programId, sourceSha256: sourceSha(source), steerEpoch: 0, intent: planProposal.intent, queries: [],
    pre: planProposal.pre, reframe: null, post: [], attempts: [],
  });
  if (!program) throw new Error('The synthetic program must satisfy the contract.');
  return program;
}

/** The retained frame of a delivered draft: one masked patch over a padded box around the mark, as Keep holds it. */
function retainedPatchFrame(): GeneralImageRetainedFrame {
  const roi = { x: 8, y: 8, width: 48, height: 48 };
  const mask = new Uint8Array(roi.width * roi.height);
  for (let y = 16; y < 32; y += 1) mask.fill(255, y * roi.width + 16, y * roi.width + 32);
  return {
    operationRaster: { programSteps: [{ kind: 'masked-patch', patch: { mask, roi, sourceSize: { width: SIZE, height: SIZE } } }] },
  } as unknown as GeneralImageRetainedFrame;
}

/**
 * Drives a recorder the way a controller does: a plan turn, the matte it resolved, the program the task then held,
 * and the retained frame of the delivered draft.
 */
function recordedLiveTask(source: RgbaImage) {
  const recorder = createFrozenReplayRecorder({
    runKey: LIVE_TASK_CAPTURE_RUN_KEY, workingWidth: SIZE, workingHeight: SIZE, workingSourceSha256: sourceSha(source),
  });
  const program = plannedProgram(source);
  recorder.observeProposal(recorder.beginTurn(), { role: 'planner' } as unknown as Request, planProposal as unknown as Turn['proposal']);
  recorder.resolveMatte({ part: 'mark-1' }, undefined, markAtlas(), 'working');
  recorder.observeView({ layerProgram: program });
  const deliveredPixels = {}, discardedPixels = {};
  recorder.onRetainedFrame(deliveredPixels, retainedPatchFrame());
  recorder.onRetainedFrame(discardedPixels, {} as GeneralImageRetainedFrame);
  return { recorder, program, deliveredPixels };
}

it('writes turn programs, a differing final program, mattes, atlas metadata and rank picks, and names them in the record', async () => {
  const root = await makeTempDir();
  const source = syntheticSource();
  const plan = plannedProgram(source, 'turn-1');
  const final = plannedProgram(source, 'lp-final');
  const atlas = markAtlas();
  const matte = resolveMatte({ part: 'mark-1' }, undefined, atlas, 'working');
  const rankPicks = [{
    turnIndex: 2, layerId: 'remove-mark-layer', winner: 'A', winnerSourceKind: 'fill:match-ring', ranking: ['A', 'B'],
    candidateLabels: ['A', 'B'], candidateSourceKinds: { A: 'fill:match-ring', B: 'inpaint:lama' }, reason: 'Cleaner seam.',
  }];
  const capture = await writeFrozenReplayCapture({
    runDir: join(root, 'runs', 'case-a'), runKey: 'case-a', workingWidth: SIZE, workingHeight: SIZE,
    capturedPrograms: new Map([[1, { mode: 'plan' as const, program: plan }]]), capturedRankPicks: rankPicks,
    pendingProgramTurn: { turnIndex: 3, mode: 'repair' }, finalProgram: final, retainedFrame: null,
    observedWorkingMattes: new Map([[JSON.stringify([{ part: 'mark-1' }, null]), matte]]), observedWorkingAtlas: atlas,
  });
  expect(capture).toEqual({
    programTurnIndex: 3,
    atlasMetaFile: 'runs/case-a/scene/atlas-meta.json',
    programs: [
      { turnIndex: 1, mode: 'plan', file: 'runs/case-a/programs/1.json' },
      { turnIndex: 3, mode: 'final', file: 'runs/case-a/programs/final.json' },
    ],
    mattes: [{
      authoredFile: 'runs/case-a/mattes/remove-mark-layer.authored.png', authoredRoi: matte.roi, layerId: 'remove-mark-layer',
      section: 'pre', file: 'runs/case-a/mattes/remove-mark-layer.png', roi: matte.roi,
      workingSize: { width: SIZE, height: SIZE }, reliable: true, ...(matte.edge ? { edge: matte.edge } : {}),
    }],
    rankPicks,
  });
  expect(parseLayerProgram(JSON.parse(await readFile(join(root, 'runs/case-a/programs/final.json'), 'utf8')))?.programId).toBe('lp-final');
  const png = await readImageRgba(join(root, 'runs/case-a/mattes/remove-mark-layer.png'));
  expect([png.width, png.height]).toEqual([SIZE, SIZE]);
  let covered = 0;
  for (let i = 0; i < png.data.length; i += 4) if (png.data[i]! >= 128) covered += 1;
  expect(covered).toBe(16 * 16);
});

it('returns nothing and writes nothing when a task left no program, matte or pick', async () => {
  const root = await makeTempDir();
  const capture = await writeFrozenReplayCapture({
    runDir: join(root, 'runs', 'empty'), runKey: 'empty', workingWidth: SIZE, workingHeight: SIZE,
    capturedPrograms: new Map(), capturedRankPicks: [], pendingProgramTurn: null, finalProgram: null, retainedFrame: null,
    observedWorkingMattes: new Map(), observedWorkingAtlas: null,
  });
  expect(capture).toBeUndefined();
  await expect(access(join(root, 'runs', 'empty'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('refuses to write a capture under a held-out folder or with a layer id that escapes the run folder', async () => {
  const root = await makeTempDir();
  const source = syntheticSource();
  const base = {
    runKey: 'case', workingWidth: SIZE, workingHeight: SIZE, capturedRankPicks: [], pendingProgramTurn: null,
    finalProgram: null, retainedFrame: null, observedWorkingMattes: new Map(), observedWorkingAtlas: null,
    capturedPrograms: new Map([[1, { mode: 'plan' as const, program: plannedProgram(source) }]]),
  };
  await expect(writeFrozenReplayCapture({ ...base, runDir: join(root, 'heldout', 'runs', 'case') })).rejects.toThrow(/DEV paths/);
  await expect(access(join(root, 'heldout'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('records model turns through the worker port without changing what the task receives', async () => {
  const source = syntheticSource();
  const recorder = createFrozenReplayRecorder({ runKey: 'r', workingWidth: SIZE, workingHeight: SIZE, workingSourceSha256: sourceSha(source) });
  const turn = { proposal: planProposal, receipt: { model: 'fixture' } } as unknown as Turn;
  const failing = new Error('turn failed');
  let calls = 0;
  const status = vi.fn(async () => ({ runtime: 'ready' }));
  const worker = {
    status,
    propose: vi.fn(async () => { calls += 1; if (calls === 1) throw failing; return turn; }),
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
  } as unknown as GeneralImageWorkerPort;
  const observed = recorder.observeWorker(worker);
  const signal = new AbortController().signal;
  const request = { role: 'planner', layerProgram: { mode: 'plan' } } as unknown as Request;
  await expect(observed.propose(request, signal)).rejects.toBe(failing);
  expect(await observed.propose(request, signal)).toBe(turn);
  expect(await observed.status(signal)).toEqual({ runtime: 'ready' });
  expect(status).toHaveBeenCalledTimes(1);

  // The resolver is the production one: same matte, and the recorder keeps its own copy of the coverage.
  const atlas = markAtlas();
  const direct = resolveMatte({ part: 'mark-1' }, undefined, atlas, 'working');
  const viaRecorder = recorder.resolveMatte({ part: 'mark-1' }, undefined, atlas, 'working');
  expect(viaRecorder.roi).toEqual(direct.roi);
  expect(viaRecorder.alpha).toEqual(direct.alpha);
  expect(viaRecorder.band).toEqual(direct.band);

  const root = await makeTempDir();
  const program = plannedProgram(source);
  recorder.observeView({ layerProgram: program });
  const capture = await recorder.write(join(root, 'runs', 'r'), { layerProgram: program });
  // The failed first turn keeps its number, so the plan is turn 2, as in a scored run's planner turns.
  expect(capture?.programs).toEqual([{ turnIndex: 2, mode: 'plan', file: 'runs/r/programs/2.json', replyFile: 'runs/r/programs/2.reply.json' }]);
  expect(capture?.programTurnIndex).toBe(2);
  expect(capture?.mattes.map(matte => matte.layerId)).toEqual(['remove-mark-layer']);
});

it('lays a live task out as a capture directory the frozen solver replays with no model call', async () => {
  const out = await makeTempDir();
  const source = syntheticSource();
  const { recorder, program, deliveredPixels } = recordedLiveTask(source);
  const file = await writeLiveTaskReplayCapture({
    out, recorder, view: { layerProgram: program }, goal: 'Remove the red mark cleanly.', source, result: source, deliveredPixels,
    plannerProvider: 'fixture-cli', plannerModel: 'fixture-model', engineRevision: 'a'.repeat(40),
    contractDigest: layerProgramContractDigest('toolkit-test'), capturedAt: '2026-12-07T00:00:00.000Z',
  });
  expect(file).toBe('runs/live-task.json');
  const record = JSON.parse(await readFile(join(out, file!), 'utf8')) as LiveTaskCaptureRecord;
  expect(record).toMatchObject({
    schemaVersion: 1, captureKind: 'live-task', runKey: 'live-task', taskId: 'live-task', approvedArea: 'engine-finds-it',
    workingWidth: SIZE, workingHeight: SIZE, sourceFile: 'runs/live-task/source.png', resultFile: 'runs/live-task/result.png',
    plannerModel: 'fixture-model', sourceSha256: sourceSha(source), engineRevision: 'a'.repeat(40),
  });
  expect(record.capturedReplay.programs).toEqual([{ turnIndex: 1, mode: 'plan', file: 'runs/live-task/programs/1.json', replyFile: 'runs/live-task/programs/1.reply.json' }]);
  expect(record.capturedReplay.atlasMetaFile).toBe('runs/live-task/scene/atlas-meta.json');
  // The executed matte comes from the delivered draft's retained frame, not from the last frame retained.
  expect(record.capturedReplay.mattes).toMatchObject([{
    layerId: 'remove-mark-layer', file: 'runs/live-task/mattes/remove-mark-layer.png', roi: { x: 8, y: 8, width: 48, height: 48 },
    authoredFile: 'runs/live-task/mattes/remove-mark-layer.authored.png',
  }]);

  const fail = vi.fn(async (): Promise<never> => { throw new Error('A frozen replay must not call a model or paid route.'); });
  const worker: GeneralImageWorkerPort = { status: fail, propose: fail, experiment: fail, imageEdit: fail, cancel: vi.fn(async () => {}) };
  const replay = () => rehearseFrozenSolver({
    // `source` replays the executed matte with the context Keep held, which is what a paired replay uses.
    captureDir: out, worker, dockerImageId: 'sha256:offline-test', memory: askTierDockerMemoryLimit(), ranking: 'source',
    signal: new AbortController().signal,
  });
  const first = await replay();
  expect(first.cases.map(item => item.runKey)).toEqual(['live-task']);
  expect(first.modelCalls + first.judgeCalls + first.paidCalls).toBe(0);
  expect(first.legacyAtlasMetadataAbsent).toBe(false);
  // The replay edits the captured matte: the red mark is filled from its ring.
  expect(first.cases[0]!.metrics.roi.changedGt0).toBeGreaterThan(0);
  expect((await replay()).cases[0]!.sha256).toBe(first.cases[0]!.sha256);
  expect(fail).not.toHaveBeenCalled();
});

it.each(['off', 'captured'] as const)('replays a recorded authored matte with its surround under --ranking %s', async ranking => {
  // The production resolver records a working matte's box tight to its coverage. A ring-matched fill reads the
  // pixels around the coverage, so the loaded authored matte must carry that surround or the fill is refused.
  const out = await makeTempDir();
  const source = syntheticSource();
  const { recorder, program, deliveredPixels } = recordedLiveTask(source);
  await writeLiveTaskReplayCapture({
    out, recorder, view: { layerProgram: program }, goal: 'Remove the red mark cleanly.', source, result: source, deliveredPixels,
    plannerProvider: 'fixture-cli', plannerModel: 'fixture-model', engineRevision: 'a'.repeat(40),
    contractDigest: layerProgramContractDigest('toolkit-test'), capturedAt: '2026-12-07T00:00:00.000Z',
  });
  const record = JSON.parse(await readFile(join(out, 'runs/live-task.json'), 'utf8')) as LiveTaskCaptureRecord;
  expect(record.capturedReplay.mattes[0]!.authoredRoi).toEqual({ x: 24, y: 24, width: 16, height: 16 });
  const fail = vi.fn(async (): Promise<never> => { throw new Error('A frozen replay must not call a model or paid route.'); });
  const worker: GeneralImageWorkerPort = { status: fail, propose: fail, experiment: fail, imageEdit: fail, cancel: vi.fn(async () => {}) };
  const replay = (mode: 'off' | 'captured' | 'source') => rehearseFrozenSolver({
    captureDir: out, worker, dockerImageId: 'sha256:offline-test', memory: askTierDockerMemoryLimit(), ranking: mode,
    signal: new AbortController().signal,
  });
  const report = await replay(ranking);
  expect(report.cases[0]!.metrics.roi.changedGt0).toBeGreaterThan(0);
  // The same coverage and the same ring: the authored replay fills the mark exactly as the executed one does.
  expect(report.cases[0]!.sha256).toBe((await replay('source')).cases[0]!.sha256);
  expect(fail).not.toHaveBeenCalled();
});

it('captures a task run by the production controller the way the live task wires it, and the capture replays', async () => {
  const out = await makeTempDir();
  const source = syntheticSource();
  const status = { ...candidateFixtureStatus, imageService: null };
  let repaired = false;
  let planRequest = null as Parameters<GeneralImageWorkerPort['propose']>[0] | null;
  const fill = (rgb: readonly [number, number, number]) => ({ id: 'patch-fill', kind: 'patch' as const, where: { part: 'whole-photo' }, source: { fill: rgb }, detail: 'none' as const });
  const worker: GeneralImageWorkerPort = {
    async status() { return status; },
    async propose(request) {
      if (request.layerProgram?.mode === 'plan') {
        planRequest ??= request;
        return generalImageTestTurn(request, {
          kind: 'layer-program-plan', intent: [{ id: 'fill', say: 'Replace the photo with a clean fill.', layerId: 'patch-fill' }],
          queries: [], pre: [fill([180, 180, 180])], reframe: null, post: [], summary: 'Initial flat fill.',
        });
      }
      if (request.layerProgram?.mode === 'review') {
        if (repaired) return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
        return generalImageTestTurn(request, {
          kind: 'layer-program-review', summary: 'Needs a darker fill.',
          findings: [{ layerId: 'patch-fill', primitive: 'surface', about: 'what', result: 'fail', box: null, preExisting: false, matchesControl: false, note: 'Fill tone is too light.' }],
        });
      }
      repaired = true;
      return generalImageTestTurn(request, {
        kind: 'layer-program-repair', targetLayerId: 'patch-fill', queries: [], replacementLayers: [fill([110, 110, 110])], reframe: null, summary: 'Use darker fill.',
      });
    },
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(),
  };
  const asset: GeneralImageAsset = { id: 'source', name: 'Photo', role: 'source', ...encodeGeneralImagePixels(SIZE, SIZE, source.data)! };
  const { recorder } = await liveTaskReplayRecorder({ image: join(out, 'photo.png'), out }, { width: SIZE, height: SIZE, rgba: source.data });
  // The same three seams `liveTask.ts` passes to the controller.
  const controller = createGeneralImageTaskController(recorder!.observeWorker(worker), createQualificationCanvasStub().port, {
    createTaskId: () => 'live-task', onRetainedFrame: recorder!.onRetainedFrame, layerProgramHooks: { resolveMatte: recorder!.resolveMatte },
  });
  const watch = controller.subscribe(() => { recorder!.observeView(controller.getSnapshot()); });
  await controller.start({
    goal: 'Replace the photo with a neutral fill.', assets: [asset], binding: { documentId: 'live-task', revision: 1, generation: 1 },
    sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 1_260_000,
  });
  watch();
  const view = controller.getSnapshot();
  const delivered = view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null;
  const file = await writeLiveTaskReplayCapture({
    out, recorder: recorder!, view, goal: view.goal, source, result: null, deliveredPixels: delivered?.pixels ?? null,
    plannerProvider: 'fixture-cli', plannerModel: null, engineRevision: null, contractDigest: 'x', capturedAt: '2026-12-07T00:00:00.000Z',
  });
  controller.dispose();
  expect(file, `${view.phase} ${String(view.error)}`).toBe('runs/live-task.json');
  const liveRecord = JSON.parse(await readFile(join(out, file!), 'utf8')) as LiveTaskCaptureRecord;
  const { capturedReplay } = liveRecord;
  expect(capturedReplay.programs.map(entry => entry.mode)).toEqual(expect.arrayContaining(['plan', 'repair']));
  // The plan turn carries the image-service facts of the request the controller really sent, stamped at plan time.
  expect(planRequest).not.toBeNull();
  const stamp = {
    imageServicesAllowed: planRequest!.imageServicesAllowed,
    generativeEditAvailable: planRequest!.layerProgram!.scene.generativeEditAvailable === true,
    refusedRungs: [...planRequest!.layerProgram!.refusedRungs],
  };
  expect(capturedReplay.programs.find(entry => entry.mode === 'plan')?.planRequest).toEqual(stamp);
  expect(capturedReplay.programs.filter(entry => entry.mode !== 'plan').every(entry => entry.planRequest === undefined)).toBe(true);
  expect(liveRecord.imageServicesAllowed).toBe(planRequest!.imageServicesAllowed);
  // The planner replay rebuilds those facts from the stamp, as sent.
  const rebuilt = await rebuildFirstTurn(out, 'live-task', new AbortController().signal);
  if (!rebuilt.ok) throw new Error(`rebuild failed: ${rebuilt.reason}`);
  expect(rebuilt.turn.imageServices.from).toBe('plan');
  expect(rebuilt.turn.request.imageServicesAllowed).toBe(planRequest!.imageServicesAllowed);
  expect(rebuilt.turn.request.layerProgram?.refusedRungs).toEqual(planRequest!.layerProgram!.refusedRungs);
  expect(rebuilt.turn.request.layerProgram?.scene.generativeEditAvailable === true).toBe(stamp.generativeEditAvailable);
  expect(capturedReplay.mattes.map(matte => matte.layerId)).toEqual(['patch-fill']);
  expect(capturedReplay.atlasMetaFile).toBe('runs/live-task/scene/atlas-meta.json');
  const last = [...capturedReplay.programs].sort((a, b) => a.turnIndex - b.turnIndex).at(-1)!;
  const program = parseLayerProgram(JSON.parse(await readFile(join(out, last.file), 'utf8')));
  expect(program?.pre[0]?.kind === 'patch' && 'fill' in program.pre[0].source ? program.pre[0].source.fill : null).toEqual([110, 110, 110]);

  const fail = vi.fn(async (): Promise<never> => { throw new Error('A frozen replay must not call a model or paid route.'); });
  const report = await rehearseFrozenSolver({
    captureDir: out, dockerImageId: 'sha256:offline-test', memory: askTierDockerMemoryLimit(), ranking: 'source', signal: new AbortController().signal,
    worker: { status: fail, propose: fail, experiment: fail, imageEdit: fail, cancel: vi.fn(async () => {}) },
  });
  expect(report.cases.map(item => item.runKey)).toEqual(['live-task']);
  // The replay renders the repaired program: the whole frame becomes the darker fill.
  expect(report.cases[0]!.metrics.roi.changedGt0).toBeGreaterThan(0);
  expect(fail).not.toHaveBeenCalled();
}, 30_000);

it('writes no live-task capture when the task held no program', async () => {
  const out = await makeTempDir();
  const source = syntheticSource();
  const recorder = createFrozenReplayRecorder({ runKey: 'live-task', workingWidth: SIZE, workingHeight: SIZE, workingSourceSha256: sourceSha(source) });
  expect(await writeLiveTaskReplayCapture({
    out, recorder, view: { layerProgram: null }, goal: 'g', source, result: null, plannerProvider: null, plannerModel: null,
    engineRevision: null, contractDigest: 'x', capturedAt: '2026-12-07T00:00:00.000Z',
  })).toBeNull();
  await expect(access(join(out, 'runs'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('gives a live task no recorder when its photo or receipt folder is held-out, by name or through a symlink', async () => {
  const root = await makeTempDir();
  const pixels = { width: 1, height: 1, rgba: new Uint8Array(4) };
  await mkdir(join(root, 'dev'));
  await mkdir(join(root, 'holdout-fixtures'));
  await symlink(join(root, 'holdout-fixtures'), join(root, 'dev', 'looks-fine'));
  const dev = await liveTaskReplayRecorder({ image: join(root, 'dev', 'photo.png'), out: join(root, 'dev', 'out') }, pixels);
  expect(dev.recorder).not.toBeNull();
  for (const [image, out] of [
    [join(root, 'holdout-fixtures', 'photo.png'), join(root, 'dev', 'out')],
    [join(root, 'dev', 'photo.png'), join(root, 'heldout', 'out')],
    [join(root, 'dev', 'looks-fine', 'photo.png'), join(root, 'dev', 'out')],
    [join(root, 'dev', 'photo.png'), join(root, 'dev', 'looks-fine', 'new', 'out')],
  ] as const) {
    expect(await liveTaskReplayRecorder({ image, out }, pixels)).toEqual({ recorder: null, refused: 'Replay captures accept development paths only.' });
  }
  await expect(assertCaptureDevelopmentPath(join(root, 'dev', 'looks-fine'))).rejects.toThrow(/development paths only/);
});

it('stamps a contract digest that moves with the worker toolkit revision', () => {
  expect(layerProgramContractDigest('a')).toMatch(/^[0-9a-f]{64}$/);
  expect(layerProgramContractDigest('a')).toBe(layerProgramContractDigest('a'));
  expect(layerProgramContractDigest('a')).not.toBe(layerProgramContractDigest('b'));
});

/** The first pre layer's source, when it has one (adjust layers do not). */
function firstSource(program: LayerProgram | null): unknown {
  const layer = program?.pre[0];
  return layer && 'source' in layer ? layer.source : undefined;
}

it('writes a plan turn\'s own reply beside the program the host applied, inside the run folder', async () => {
  const root = await makeTempDir();
  const source = syntheticSource();
  const reply = plannedProgram(source, 'turn-1');
  const applied = parseLayerProgram({ ...reply, pre: [{ ...reply.pre[0]!, source: { inpaint: 'donor' } }] })!;
  const capture = await writeFrozenReplayCapture({
    runDir: join(root, 'runs', 'case-r'), runKey: 'case-r', workingWidth: SIZE, workingHeight: SIZE,
    capturedPrograms: new Map([[1, { mode: 'plan' as const, program: applied }], [2, { mode: 'repair' as const, program: applied }]]),
    // A reply on a non-plan turn is never written: a repair turn's base program is not a planner reply.
    capturedReplies: new Map([[1, reply], [2, reply]]),
    capturedRankPicks: [], pendingProgramTurn: null, finalProgram: null, retainedFrame: null,
    observedWorkingMattes: new Map(), observedWorkingAtlas: null,
  });
  expect(capture?.programs).toEqual([
    { turnIndex: 1, mode: 'plan', file: 'runs/case-r/programs/1.json', replyFile: 'runs/case-r/programs/1.reply.json' },
    { turnIndex: 2, mode: 'repair', file: 'runs/case-r/programs/2.json' },
  ]);
  const read = async (file: string) => firstSource(parseLayerProgram(JSON.parse(await readFile(join(root, file), 'utf8'))));
  expect(await read('runs/case-r/programs/1.reply.json')).toEqual({ fill: 'match-ring' });
  expect(await read('runs/case-r/programs/1.json')).toEqual({ inpaint: 'donor' });
  await expect(access(join(root, 'runs/case-r/programs/2.reply.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  // Held-out refusal is unchanged with replies present.
  await expect(writeFrozenReplayCapture({
    runDir: join(root, 'heldout', 'runs', 'case-r'), runKey: 'case-r', workingWidth: SIZE, workingHeight: SIZE,
    capturedPrograms: new Map([[1, { mode: 'plan' as const, program: applied }]]), capturedReplies: new Map([[1, reply]]),
    capturedRankPicks: [], pendingProgramTurn: null, finalProgram: null, retainedFrame: null,
    observedWorkingMattes: new Map(), observedWorkingAtlas: null,
  })).rejects.toThrow(/DEV paths/);
  await expect(access(join(root, 'heldout'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('a reply-file fault leaves the applied program and the rest of the capture as they were', async () => {
  const root = await makeTempDir();
  const source = syntheticSource();
  const recorder = createFrozenReplayRecorder({ runKey: 'r', workingWidth: SIZE, workingHeight: SIZE, workingSourceSha256: sourceSha(source) });
  recorder.observeProposal(recorder.beginTurn(), { role: 'planner' } as unknown as Request, planProposal as unknown as Turn['proposal']);
  const rewritten = parseLayerProgram({ ...plannedProgram(source), pre: [{ ...planProposal.pre[0], source: { inpaint: 'lama' } }] })!;
  recorder.observeView({ layerProgram: plannedProgram(source) });
  recorder.observeView({ layerProgram: rewritten });
  // A directory where the reply file goes makes its write fail.
  await mkdir(join(root, 'runs', 'r', 'programs', '1.reply.json'), { recursive: true });
  const capture = await recorder.write(join(root, 'runs', 'r'), { layerProgram: rewritten });
  expect(capture?.programs).toEqual([{ turnIndex: 1, mode: 'plan', file: 'runs/r/programs/1.json' }]);
  expect(firstSource(parseLayerProgram(JSON.parse(await readFile(join(root, 'runs/r/programs/1.json'), 'utf8'))))).toEqual({ inpaint: 'lama' });
});

it('stamps a plan request\'s image-service facts only on plan-mode requests, and old-style captures keep their bytes', async () => {
  const scene = { generativeEditAvailable: true } as const;
  const plan = (imageServicesAllowed: boolean, refusedRungs: readonly string[]) =>
    ({ imageServicesAllowed, layerProgram: { mode: 'plan', scene, refusedRungs } }) as unknown as Request;
  // A paid run whose first plan may not generate yet: consent on, worker service ready, generative refused.
  expect(planRequestStamp(plan(true, ['source:generative']))).toEqual({ imageServicesAllowed: true, generativeEditAvailable: true, refusedRungs: ['source:generative'] });
  expect(planRequestStamp({ imageServicesAllowed: false, layerProgram: { mode: 'repair', scene, refusedRungs: [] } } as unknown as Request)).toBeNull();
  expect(planRequestStamp({ role: 'planner' } as unknown as Request)).toBeNull();

  const out = await makeTempDir();
  const source = syntheticSource();
  const stamped = createFrozenReplayRecorder({ runKey: LIVE_TASK_CAPTURE_RUN_KEY, workingWidth: SIZE, workingHeight: SIZE, workingSourceSha256: sourceSha(source) });
  stamped.observeProposal(stamped.beginTurn(), plan(false, ['source:generative']), planProposal as unknown as Turn['proposal']);
  const program = plannedProgram(source);
  stamped.observeView({ layerProgram: program });
  const write = (recorder: typeof stamped, dir: string) => writeLiveTaskReplayCapture({
    out: dir, recorder, view: { layerProgram: program }, goal: 'g', source, result: null, plannerProvider: null, plannerModel: null,
    engineRevision: null, contractDigest: 'x', capturedAt: '2026-12-07T00:00:00.000Z',
  });
  const record = JSON.parse(await readFile(join(out, (await write(stamped, out))!), 'utf8')) as LiveTaskCaptureRecord;
  expect(record.imageServicesAllowed).toBe(false);
  expect(record.capturedReplay.programs).toEqual([{
    turnIndex: 1, mode: 'plan', file: 'runs/live-task/programs/1.json', replyFile: 'runs/live-task/programs/1.reply.json',
    planRequest: { imageServicesAllowed: false, generativeEditAvailable: true, refusedRungs: ['source:generative'] },
  }]);
  // A request with no plan context (every older recorder call) writes neither field.
  const oldOut = await makeTempDir();
  const unstamped = createFrozenReplayRecorder({ runKey: LIVE_TASK_CAPTURE_RUN_KEY, workingWidth: SIZE, workingHeight: SIZE, workingSourceSha256: sourceSha(source) });
  unstamped.observeProposal(unstamped.beginTurn(), { role: 'planner' } as unknown as Request, planProposal as unknown as Turn['proposal']);
  unstamped.observeView({ layerProgram: program });
  const old = JSON.parse(await readFile(join(oldOut, (await write(unstamped, oldOut))!), 'utf8')) as Record<string, unknown>;
  expect(old).not.toHaveProperty('imageServicesAllowed');
  expect(JSON.stringify(old)).not.toContain('planRequest');
});
