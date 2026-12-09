import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import * as competition from '@/lib/automation/generalImage/sources/compete';
import type { LayerProgram, MatteExpr, PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_DOCKER_LIMITS } from '../generalImageWorker/dockerRunner';
import { EvalBudgetTracker } from './budget';
import { alpha8ToRgba, readImageRgba, writePngRgba, type RgbaImage } from './imageIo';
import {
  askTierDockerMemoryLimit,
  frozenReplayDigestSummary,
  parseFrozenSolverArgs,
  rehearseFrozenSolver,
} from './rehearseFrozenSolver';
import { expandRoiMaskToFullFrame, runSingleTask, serializeFrozenAtlasMeta } from './run';
import type { EvalTaskRunRecord } from './types';

const tempDirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeNoopOfflineWorker(): GeneralImageWorkerPort {
  const fail = vi.fn(async (): Promise<never> => {
    throw new Error('Model and paid worker routes must never be called during frozen replay.');
  });
  return {
    status: fail,
    propose: fail,
    experiment: fail,
    imageEdit: fail,
    cancel: vi.fn(async () => {}),
  };
}

function makeGradientWithMark(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      // Strong radial gradient around the center mark so ring width directly changes match-ring samples.
      const base = Math.max(25, Math.min(235, Math.round(90 + dist * 4.5)));
      const inMark = x >= width * 0.375 && x < width * 0.625 && y >= height * 0.375 && y < height * 0.625;
      const idx = (y * width + x) * 4;
      if (inMark) {
        data.set([220, 32, 32, 255], idx);
      } else {
        data.set([base, Math.min(255, base + 8), Math.max(0, base - 10), 255], idx);
      }
    }
  }
  return { width, height, data };
}

async function writeCapturedRun(
  captureDir: string,
  runKey: string,
  options: {
    readonly nativeWidth: number;
    readonly nativeHeight: number;
    readonly workingWidth: number;
    readonly workingHeight: number;
    readonly program: LayerProgram;
    readonly matteLayerId: string;
    readonly matteRect: { x: number; y: number; width: number; height: number };
    readonly matteRoi?: { x: number; y: number; width: number; height: number };
    readonly useMatteAsApprovedArea?: boolean;
    readonly prompt?: string;
    readonly winnerSourceKind?: string;
    readonly resultImage?: RgbaImage;
  },
) {
  const runDir = join(captureDir, 'runs', runKey);
  await mkdir(join(runDir, 'programs'), { recursive: true });
  await mkdir(join(runDir, 'mattes'), { recursive: true });

  const nativeSource = makeGradientWithMark(options.nativeWidth, options.nativeHeight);
  await writePngRgba(join(runDir, 'source.png'), nativeSource);
  if (options.resultImage) {
    await writePngRgba(join(runDir, 'result.png'), options.resultImage);
  }
  await writeFile(join(runDir, 'programs', '1.json'), `${JSON.stringify(options.program, null, 2)}\n`, 'utf8');

  const workingMask = new Uint8Array(options.workingWidth * options.workingHeight);
  const { x: rx, y: ry, width: rw, height: rh } = options.matteRect;
  for (let y = ry; y < ry + rh; y += 1) {
    for (let x = rx; x < rx + rw; x += 1) {
      workingMask[y * options.workingWidth + x] = 255;
    }
  }
  await writePngRgba(join(runDir, 'mattes', `${options.matteLayerId}.png`), alpha8ToRgba(options.workingWidth, options.workingHeight, workingMask));

  const record = {
    schemaVersion: 1,
    runKey,
    taskId: runKey,
    runTag: null,
    category: 'overlay-text',
    dryRun: false,
    startedAt: '2026-12-02T00:00:00.000Z',
    finishedAt: '2026-12-02T00:00:01.000Z',
    sourcePhoto: 'source.png',
    sourceWidth: options.nativeWidth,
    sourceHeight: options.nativeHeight,
    workingWidth: options.workingWidth,
    workingHeight: options.workingHeight,
    prompt: options.prompt ?? 'Remove the red mark cleanly.',
    approvedArea: { kind: 'boxes', boxes: [options.useMatteAsApprovedArea
      ? options.matteRect : { x: 44, y: 44, width: 40, height: 40 }] },
    paidCallCap: 0,
    imageHoldMicrosPerCall: 500_000,
    plannerProvider: 'codex-cli',
    plannerModel: 'gpt-6.2-sol',
    imageProvider: null,
    imageModel: null,
    finalPhase: 'ready',
    terminalReason: 'accepted',
    finalSummary: 'Removed mark.',
    deliveryBasis: 'accepted',
    selectedCandidateId: 'candidate-1',
    resultFile: options.resultImage ? `runs/${runKey}/result.png` : null,
    resultWidth: options.resultImage?.width ?? null,
    resultHeight: options.resultImage?.height ?? null,
    sourceFile: `runs/${runKey}/source.png`,
    effectiveMaskFile: null,
    firstResultMs: 100,
    totalMs: 200,
    paidImageCalls: 0,
    settledImageMicros: 0,
    heldImageMicros: 0,
    modelCalls: 2,
    experimentsCount: 0,
    regionCallsCount: 0,
    wholePhotoPauses: [],
    autonomousAnswers: [],
    cappedReason: null,
    plannerTurns: [],
    capturedReplay: {
      programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${runKey}/programs/1.json` }],
      mattes: [{
        layerId: options.matteLayerId,
        section: 'pre',
        file: `runs/${runKey}/mattes/${options.matteLayerId}.png`,
        roi: options.matteRoi ?? options.matteRect,
        workingSize: { width: options.workingWidth, height: options.workingHeight },
        reliable: true,
      }],
      rankPicks: [{
        turnIndex: 2,
        layerId: options.matteLayerId,
        winner: 'A',
        winnerSourceKind: options.winnerSourceKind ?? 'fill:match-ring',
        ranking: ['A'],
        candidateLabels: ['A'],
        candidateSourceKinds: { A: options.winnerSourceKind ?? 'fill:match-ring' },
        reason: 'Captured pick.',
      }],
    },
    regions: [],
    experiments: [],
    imageEdits: [],
    deliveryGateResults: [],
    candidates: [],
    outsideChange: null,
    judge: null,
    error: null,
  } as unknown as EvalTaskRunRecord;
  await writeFile(join(captureDir, 'runs', `${runKey}.json`), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
}

it('defaults Docker memory to the Ask tier from GENERAL_IMAGE_DOCKER_LIMITS and accepts --memory 1024m for CLI tier', () => {
  expect(askTierDockerMemoryLimit()).toBe(`${Math.round(GENERAL_IMAGE_DOCKER_LIMITS.memoryBytes / (1024 * 1024))}m`);
  expect(askTierDockerMemoryLimit()).toBe('512m');
  expect(parseFrozenSolverArgs(['--capture', '/tmp/cap', '--docker-image', 'sha256:abc'])).toMatchObject({
    captureDir: '/tmp/cap',
    dockerImage: 'sha256:abc',
    memory: '512m',
    ranking: 'captured',
  });
  expect(parseFrozenSolverArgs(['--capture', '/tmp/cap', '--docker-image', 'sha256:abc', '--memory', '1024m', '--ranking', 'off'])).toMatchObject({
    memory: '1024m',
    ranking: 'off',
  });
});

it('captures full-frame and ROI coverage at the same photo coordinates', () => {
  const roi = { x: 1, y: 1, width: 2, height: 2 };
  const full = Uint8Array.of(0, 0, 0, 0, 0, 64, 128, 0, 0, 192, 255, 0, 0, 0, 0, 0);
  expect(expandRoiMaskToFullFrame(4, 4, roi, full)).toEqual(full);
  expect(expandRoiMaskToFullFrame(4, 4, roi, Uint8Array.of(64, 128, 192, 255))).toEqual(full);
});

it('produces 100% identical digests on back-to-back runs and changes the digest on a solver perturbation', async () => {
  const root = await makeTempDir('eval-frozen-solver-');
  const captureDir = join(root, 'capture');
  const outA = join(root, 'run-a');
  const outB = join(root, 'run-b');
  const workingSource = makeGradientWithMark(64, 64);
  const workingSha = createHash('sha256').update(workingSource.data).digest('hex');

  const program: LayerProgram = {
    programId: 'frozen-case-1',
    sourceSha256: workingSha,
    steerEpoch: 0,
    intent: [{ id: 'i1', say: 'Remove the red center mark.', layerId: 'remove-mark-layer' }],
    queries: [],
    pre: [{
      id: 'remove-mark-layer',
      kind: 'patch',
      where: { part: 'mark-1' },
      source: { fill: 'match-ring' },
      detail: 'none',
    }],
    reframe: null,
    post: [],
    attempts: [],
  };

  await writeCapturedRun(captureDir, 'C01-frozen', {
    nativeWidth: 128,
    nativeHeight: 128,
    workingWidth: 64,
    workingHeight: 64,
    program,
    matteLayerId: 'remove-mark-layer',
    matteRect: { x: 24, y: 24, width: 16, height: 16 },
    matteRoi: { x: 8, y: 8, width: 48, height: 48 },
    resultImage: makeGradientWithMark(128, 128),
  });

  const worker = makeNoopOfflineWorker();
  const signal = new AbortController().signal;

  const first = await rehearseFrozenSolver({
    captureDir,
    worker,
    dockerImageId: 'sha256:offline-test',
    memory: askTierDockerMemoryLimit(),
    ranking: 'captured',
    outDir: outA,
    signal,
  });
  const second = await rehearseFrozenSolver({
    captureDir,
    worker,
    dockerImageId: 'sha256:offline-test',
    memory: askTierDockerMemoryLimit(),
    ranking: 'captured',
    outDir: outB,
    signal,
  });

  expect(first.judgeCalls).toBe(0);
  expect(first.modelCalls).toBe(0);
  expect(first.paidCalls).toBe(0);
  expect(first.memory).toBe('512m');
  expect(first.cases).toHaveLength(1);
  expect(first.cases[0]!.width).toBe(128);
  expect(first.cases[0]!.height).toBe(128);
  expect(first.cases[0]!.metrics.roi.changedGt0).toBeGreaterThan(0);
  expect(first.cases[0]!.metrics.outsideBox.changedGt0).toBe(0);
  expect(first.cases[0]!.diffVsCaptured).not.toBeNull();
  expect(first.cases[0]!.forcedRankPicks).toEqual({ 'remove-mark-layer': 'fill:match-ring' });
  expect(second.cases[0]!.sha256).toBe(first.cases[0]!.sha256);
  expect(frozenReplayDigestSummary(second)).toBe(frozenReplayDigestSummary(first));

  const savedReport = JSON.parse(await readFile(join(outA, 'report.json'), 'utf8')) as typeof first;
  expect(savedReport.cases[0]!.sha256).toBe(first.cases[0]!.sha256);

  // Deliberate one-line solver perturbation (ring width tweak in test double) must change the digest.
  const perturbed = await rehearseFrozenSolver({
    captureDir,
    worker,
    dockerImageId: 'sha256:offline-test',
    memory: askTierDockerMemoryLimit(),
    ranking: 'captured',
    signal,
    hooks: { ringWidthPx: 14 },
  });
  expect(perturbed.cases[0]!.sha256).not.toBe(first.cases[0]!.sha256);
  expect(worker.propose).not.toHaveBeenCalled();
  expect(worker.imageEdit).not.toHaveBeenCalled();
});

it('refuses heldout paths fail-closed', async () => {
  const worker = makeNoopOfflineWorker();
  await expect(rehearseFrozenSolver({
    captureDir: '/tmp/heldout/capture',
    worker,
    dockerImageId: 'sha256:offline-test',
    memory: '512m',
    ranking: 'off',
    signal: new AbortController().signal,
  })).rejects.toThrow(/development paths only/i);
});

it.each([
  { name: 'a protected mark', where: { pick: 1 } },
  { name: 'a union', where: { union: [{ part: 'line-a' }, { union: [{ pick: 6 }, { pick: 7 }] }] } },
  { name: 'captured array picks', where: { pick: [6, 7] } as unknown as MatteExpr },
  { name: 'a refused winner', where: { pick: 1 }, winnerSourceKind: 'inpaint:donor' },
  { name: 'a refused program source', where: { pick: 1 }, winnerSourceKind: 'inpaint:donor', ranking: 'source' },
] satisfies { name: string; where: MatteExpr; winnerSourceKind?: string; ranking?: 'source' }[])(
  'replays $name through scoped mark removal', async ({ where, winnerSourceKind, ...options }) => {
    const captureDir = await makeTempDir('eval-frozen-remove-');
    const edge = 64;
    const working = makeGradientWithMark(edge, edge);
    await writeCapturedRun(captureDir, 'remove', {
      nativeWidth: edge, nativeHeight: edge, workingWidth: edge, workingHeight: edge,
      matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 14, height: 16 }, useMatteAsApprovedArea: true,
      ...(winnerSourceKind ? { winnerSourceKind } : {}),
      program: {
        programId: 'remove', sourceSha256: createHash('sha256').update(working.data).digest('hex'),
        pre: [{ id: 'mark', kind: 'patch', where, protect: { pick: 2 }, detail: 'none',
          source: 'ranking' in options ? { inpaint: 'donor' } : { op: 'remove-mark', params: { left: 3750, top: 3750, right: 5938, bottom: 6250, inpaintQualified: false } } }],
        post: [], reframe: null, queries: [], intent: [{ id: 'i1', layerId: 'mark', say: 'Remove the red mark.' }],
        attempts: [], steerEpoch: 0,
      },
    });
    const runLayerSource = vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
      if (request.kind !== 'remove-mark') {
        return { kind: 'refused', sourceKind: 'inpaint:' + request.kind, reason: 'No donor.' };
      }
      const data = decodeGeneralImagePixels(request.crop)!;
      const alpha = Buffer.from(request.alpha8Base64, 'base64');
      expect(alpha.filter(Boolean)).toHaveLength(14 * 16);
      for (let i = 0; i < alpha.length; i++) {
        if (alpha[i]) data.set([110, 118, 100, 255], i * 4);
      }
      return { kind: 'pixels', pixels: encodeGeneralImagePixels(request.crop.width, request.crop.height, data)!,
        summary: 'Removed.', measurements: {} };
    });
    const report = await rehearseFrozenSolver({
      captureDir, worker: { ...makeNoopOfflineWorker(), runLayerSource }, dockerImageId: 'sha256:offline-test',
      memory: '512m', ranking: 'ranking' in options ? 'source' : winnerSourceKind ? 'captured' : 'off', signal: new AbortController().signal,
    });
    expect(report.cases[0]?.metrics.roi.changedGt0).toBeGreaterThan(0);
    expect(report.cases[0]?.metrics.outsideBox.changedGt0).toBe(0);
    if (winnerSourceKind) {
      expect(runLayerSource.mock.calls.filter(([request]) => request.kind === 'donor')).toHaveLength(1);
      expect(report.cases[0]?.forcedRankPicks.mark).toBe('op:remove-mark');
    }
  },
);

it('replays a captured named paint request through the worker with the resolved RGB', async () => {
  const captureDir = await makeTempDir('eval-frozen-paint-');
  const workingSize = 64;
  const working = makeGradientWithMark(workingSize, workingSize);
  await writeCapturedRun(captureDir, 'paint', {
    nativeWidth: workingSize, nativeHeight: workingSize, workingWidth: workingSize, workingHeight: workingSize,
    matteLayerId: 'paint', matteRect: { x: 8, y: 8, width: 48, height: 48 },
    prompt: 'Make this locker dark blue.',
    program: {
      programId: 'paint', sourceSha256: createHash('sha256').update(working.data).digest('hex'),
      pre: [{ id: 'paint', kind: 'patch', where: { pick: 1 }, protect: { pick: 2 }, detail: 'none',
        source: { op: 'recolor-surface', params: { left: 1250, top: 1250, right: 8750, bottom: 8750, red: 0, green: 0, blue: 255 } } }],
      post: [], reframe: null, queries: [], intent: [{ id: 'i1', layerId: 'paint', say: 'Paint the locker.' }],
      attempts: [], steerEpoch: 0,
    },
  });
  const runLayerSource = vi.fn<NonNullable<GeneralImageWorkerPort['runLayerSource']>>(async request => {
    if (request.kind !== 'recolor-surface') throw new Error('Expected worker recolour.');
    const data = decodeGeneralImagePixels(request.crop)!;
    for (let i = 0; i < data.length; i += 4) data.set(request.targetRgb, i);
    const pixels = encodeGeneralImagePixels(request.crop.width, request.crop.height, data)!;
    return { kind: 'pixels', pixels, summary: 'Recoloured.', measurements: {} };
  });
  const report = await rehearseFrozenSolver({
    captureDir, worker: { ...makeNoopOfflineWorker(), runLayerSource }, dockerImageId: 'sha256:offline-test',
    memory: '512m', ranking: 'off', signal: new AbortController().signal,
  });
  expect(report.cases[0]?.recolorWorkerCalls).toBe(1);
  expect(report.cases[0]?.metrics.roi.changedGt0).toBe(48 * 48);
  expect(report.cases[0]?.metrics.ring.changedGt0).toBe(0);
  expect(runLayerSource).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    kind: 'recolor-surface', targetRgb: [35, 48, 90],
  }), expect.any(AbortSignal));
});

it('replays a runSingleTask capture directory back-to-back with 100% identical digests and exact byte match vs captured result', async () => {
  const root = await makeTempDir('eval-frozen-roundtrip-');
  const captureDir = join(root, 'captured');
  await mkdir(captureDir, { recursive: true });
  const source = makeGradientWithMark(64, 64);
  await writePngRgba(join(root, 'source.png'), source);
  const status = { ...candidateFixtureStatus, imageService: null };
  const capturingWorker: GeneralImageWorkerPort = {
    async status() { return status; },
    async propose(request) {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Clean.' });
      }
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'lift', say: 'Lift tone slightly.', layerId: 'tone-lift' }],
        queries: [],
        pre: [{
          id: 'tone-lift',
          kind: 'adjust',
          where: { part: 'whole-photo' },
          node: { type: 'exposure', params: { exposure: 0.15 } },
        }],
        reframe: null,
        post: [],
        summary: 'Exposure lift.',
      });
    },
    experiment: vi.fn(),
    imageEdit: vi.fn(),
    cancel: vi.fn(),
  };

  await runSingleTask({
    task: {
      id: 'C01-roundtrip',
      status: 'frontier',
      split: 'dev',
      category: 'exposure',
      photoPaths: ['source.png'],
      prompt: 'Slightly brighten the cabinet.',
      approvedArea: 'engine-finds-it',
      cropBoxes: [{ label: 'photo', x: 0, y: 0, width: 64, height: 64 }],
      rubric: [
        { id: 'target-gone', check: 'Tone lifted.' },
        { id: 'surface-continuous', check: 'No artifacts.' },
        { id: 'preserved', check: 'Intact.' },
      ],
      paidCallCap: 0,
    },
    photoRoot: root,
    nearMissRoot: null,
    photoIndex: 0,
    runKey: 'C01-roundtrip',
    runTag: null,
    outRoot: captureDir,
    baseWorker: capturingWorker,
    status,
    deliveryGateReady: false,
    budget: new EvalBudgetTracker({ budgetMicros: 0 }),
    dryRun: false,
    skipJudge: true,
    judgeProvider: 'agy-cli',
    imageCostMicros: 500_000,
    taskTimeoutSec: 30,
    plannerTurnTimeoutSec: null,
    modelServiceTier: null,
    budgetScope: null,
  });

  const replayWorker = makeNoopOfflineWorker();
  const signal = new AbortController().signal;
  const run1 = await rehearseFrozenSolver({
    captureDir,
    worker: replayWorker,
    dockerImageId: 'sha256:offline-test',
    memory: askTierDockerMemoryLimit(),
    ranking: 'off',
    signal,
  });
  const run2 = await rehearseFrozenSolver({
    captureDir,
    worker: replayWorker,
    dockerImageId: 'sha256:offline-test',
    memory: askTierDockerMemoryLimit(),
    ranking: 'off',
    signal,
  });

  expect(run1.cases).toHaveLength(1);
  expect(run1.cases[0]!.diffVsCaptured?.exactMatch).toBe(true);
  expect(run1.cases[0]!.sha256).toBe(run2.cases[0]!.sha256);
  expect(frozenReplayDigestSummary(run1)).toBe(frozenReplayDigestSummary(run2));
  expect(run1.wallMs).toBeGreaterThanOrEqual(0);
  expect(run2.wallMs).toBeGreaterThanOrEqual(0);
  expect(replayWorker.propose).not.toHaveBeenCalled();
});

it('rehearseFrozenSolver does not import run.ts CLI entry directly', async () => {
  const source = await readFile(join(process.cwd(), 'scripts/engine-eval/rehearseFrozenSolver.ts'), 'utf8');
  expect(source).not.toMatch(/from\s+['"]\.\/run['"]/);
});


it.each(['full', 'roi', 'resized'] as const)('preserves recorded ROI without padding for %s PNGs', async shape => {
  const captureDir = await makeTempDir('eval-frozen-roi-');
  const roi = { x: 20, y: 20, width: 24, height: 24 };
  const program: LayerProgram = {
    programId: 'roi', sourceSha256: createHash('sha256').update(makeGradientWithMark(64, 64).data).digest('hex'),
    steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' }, source: { fill: 'match-ring' }, detail: 'none' }],
  };
  await writeCapturedRun(captureDir, 'roi', {
    nativeWidth: 64, nativeHeight: 64, workingWidth: 64, workingHeight: 64,
    program, matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 }, matteRoi: roi,
  });
  if (shape !== 'full') {
    const edge = shape === 'roi' ? 24 : 32;
    const mask = new Uint8Array(edge * edge);
    for (let y = edge / 2 - 4; y < edge / 2 + 4; y++) {
      for (let x = edge / 2 - 4; x < edge / 2 + 4; x++) mask[y * edge + x] = 255;
    }
    await writePngRgba(join(captureDir, 'runs/roi/mattes/mark.png'), alpha8ToRgba(edge, edge, mask));
  }
  const crops: number[] = [];
  await rehearseFrozenSolver({
    captureDir, worker: makeNoopOfflineWorker(), dockerImageId: 'test', memory: '512m', ranking: 'captured',
    signal: new AbortController().signal,
    hooks: { createRunSource: () => (_source, crop) => { crops.push(crop.width); return crop; } },
  });
  expect(crops).toHaveLength(1);
  if (shape === 'resized') expect(crops[0]).toBeGreaterThan(24);
  else expect(crops[0]).toBe(24);
});


function replayTestProgram(): LayerProgram {
  return {
    programId: 'replay', sourceSha256: createHash('sha256').update(makeGradientWithMark(64, 64).data).digest('hex'),
    steerEpoch: 0, intent: [], queries: [], attempts: [], reframe: null, post: [],
    pre: [{ id: 'mark', kind: 'patch', where: { part: 'mark' },
      source: { op: 'remove-mark', params: { left: 3750, top: 3750, right: 6250, bottom: 6250, inpaintQualified: false } }, detail: 'none' }],
  };
}

it('accepts source ranking and rejects unknown ranking', () => {
  const args = ['--capture', '/tmp/dev', '--docker-image', 'test', '--ranking'];
  expect(parseFrozenSolverArgs([...args, 'source']).ranking).toBe('source');
  expect(parseFrozenSolverArgs([...args, 'compete']).ranking).toBe('compete');
  expect(() => parseFrozenSolverArgs([...args, 'unknown'])).toThrow(/ranking/);
});

it.each(['off', 'compete'] as const)('in %s mode competes the recorded layer; compete ranks as the flow does without a model', async ranking => {
  const captureDir = await makeTempDir('eval-frozen-compete-');
  await writeCapturedRun(captureDir, 'compete', {
    nativeWidth: 64, nativeHeight: 64, workingWidth: 64, workingHeight: 64,
    program: replayTestProgram(), matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 },
  });
  const compete = vi.spyOn(competition, 'runLayerCompetition').mockResolvedValue(null);
  const report = await rehearseFrozenSolver({
    captureDir, worker: { ...makeNoopOfflineWorker(), runLayerSource: vi.fn() }, dockerImageId: 'test', memory: '512m', ranking,
    signal: new AbortController().signal, hooks: { createRunSource: () => (_source, crop) => crop },
  });
  expect(report).toMatchObject({ competitionsRun: 1, sourcesForcedFromProgram: 0, modeBanner: expect.stringMatching(new RegExp(`^Frozen replay: ${ranking}`)) });
  const call = compete.mock.calls[0]![0];
  expect(call.proposals.length).toBeGreaterThan(1);
  expect(call.rankCandidates).toBeUndefined();
  // Shared previews plus deferred ranking reach the draft-signal finalist choice; off stops at the physical leader.
  expect({ sharePreviews: call.sharePreviews, deferRanking: call.deferRanking ?? false })
    .toEqual(ranking === 'compete' ? { sharePreviews: true, deferRanking: true } : { sharePreviews: false, deferRanking: false });
});

it.each(['source', 'captured'] as const)('ignores a stale lama pick in %s mode', async ranking => {
  const captureDir = await makeTempDir('eval-frozen-stale-');
  const program = replayTestProgram();
  await writeCapturedRun(captureDir, 'stale', {
    nativeWidth: 64, nativeHeight: 64, workingWidth: 64, workingHeight: 64,
    program, matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 }, winnerSourceKind: 'inpaint:lama',
  });
  const receiptPath = join(captureDir, 'runs/stale.json');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  receipt.capturedReplay.programs.push({ turnIndex: 4, mode: 'repair', file: 'runs/stale/programs/1.json' },
    { turnIndex: 0, mode: 'final', file: 'runs/stale/programs/1.json' });
  await writeFile(receiptPath, JSON.stringify(receipt));
  const compete = vi.spyOn(competition, 'runLayerCompetition').mockResolvedValue(null);
  const sources: unknown[] = [];
  const report = await rehearseFrozenSolver({
    captureDir, worker: { ...makeNoopOfflineWorker(), runLayerSource: vi.fn() }, dockerImageId: 'test', memory: '512m', ranking,
    signal: new AbortController().signal,
    hooks: { createRunSource: () => (source, crop) => { sources.push(source); return crop; } },
  });
  expect(sources).toEqual([program.pre[0]!.kind === 'patch' ? program.pre[0]!.source : null]);
  expect(report.cases[0]?.programTurnIndex).toBe(4);
  expect(report.competitionsRun).toBe(ranking === 'source' ? 0 : 1);
  expect(report.sourcesForcedFromProgram).toBe(ranking === 'source' ? 1 : 0);
  expect(report.stalePicksIgnored).toBe(ranking === 'captured' ? 1 : 0);
  expect(compete).toHaveBeenCalledTimes(ranking === 'source' ? 0 : 1);
});

it.each(['captured', 'off'] as const)('uses the preceding raster for layer 2 recompetition in %s mode', async ranking => {
  const captureDir = await makeTempDir('eval-frozen-sequence-');
  const first = replayTestProgram().pre[0]!;
  const program = { ...replayTestProgram(), pre: [first, { ...first, id: 'mark.Authored' }] };
  await writeCapturedRun(captureDir, 'sequence', {
    nativeWidth: 64, nativeHeight: 64, workingWidth: 64, workingHeight: 64,
    program, matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 },
  });
  const receiptPath = join(captureDir, 'runs/sequence.json');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  receipt.capturedReplay.rankPicks = [];
  receipt.capturedReplay.mattes.push({ ...receipt.capturedReplay.mattes[0], layerId: 'mark.Authored', file: 'runs/sequence/mattes/mark.Authored.png' });
  const secondMask = new Uint8Array(64 * 64);
  for (let y = 30; y < 34; y++) for (let x = 30; x < 34; x++) secondMask[y * 64 + x] = 255;
  await writePngRgba(join(captureDir, 'runs/sequence/mattes/mark.Authored.png'), alpha8ToRgba(64, 64, secondMask));
  await writeFile(receiptPath, JSON.stringify(receipt));
  const compete = vi.spyOn(competition, 'runLayerCompetition').mockResolvedValue(null);
  const report = await rehearseFrozenSolver({
    captureDir, worker: { ...makeNoopOfflineWorker(), runLayerSource: vi.fn() }, dockerImageId: 'test', memory: '512m', ranking,
    signal: new AbortController().signal,
    hooks: { createRunSource: () => (_source, crop) => {
      const data = crop.data.slice();
      for (let i = 0; i < data.length; i += 4) data.set([10, 200, 10, 255], i);
      return { ...crop, data };
    } },
  });
  expect(compete).toHaveBeenCalledTimes(2);
  expect(compete.mock.calls[0]![0].matte.alpha.filter(Boolean)).toHaveLength(256);
  expect(compete.mock.calls[1]![0].matte.alpha.filter(Boolean)).toHaveLength(16);
  expect(Array.from(compete.mock.calls[1]![0].baseRaster.data.slice((28 * 64 + 28) * 4, (28 * 64 + 28) * 4 + 4)))
    .toEqual([10, 200, 10, 255]);
  expect(report.competitionsRun).toBe(2);
});


it.each([1, 2])('round-trips atlas masks and protects product detail at native scale %i, detecting metadata removal', async nativeScale => {
  const captureDir = await makeTempDir('eval-frozen-atlas-');
  const program = replayTestProgram();
  await writeCapturedRun(captureDir, 'atlas', {
    nativeWidth: 64 * nativeScale, nativeHeight: 64 * nativeScale, workingWidth: 64, workingHeight: 64,
    program, matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 },
  });
  const product = new Uint8Array(64 * 64);
  for (let y = 26; y < 38; y++) for (let x = 37; x < 56; x++) product[y * 64 + x] = 255;
  const atlas: PartAtlas = {
    workingSize: { width: 64, height: 64 }, nativeSize: { width: 64, height: 64 },
    listParts: () => ['product-box'], listPicks: () => [2], isReliable: () => true,
    getMask: () => product,
    listPartMeta: () => [{ id: 'product-box', pick: 2, kind: 'product', label: 'Product',
      box: { left: 5781, top: 4063, right: 8750, bottom: 5938 }, coverage: 228 / 4096,
      dominantRgb: [100, 100, 100], reliable: true }],
    listEdgeProtectedParts: () => [],
  };
  const metadata = JSON.stringify(serializeFrozenAtlasMeta(atlas));
  const metadataPath = join(captureDir, 'runs/atlas/scene/atlas-meta.json');
  await mkdir(join(captureDir, 'runs/atlas/scene'));
  await writeFile(metadataPath, metadata);
  const run = async (name: string) => {
    const outDir = join(captureDir, name);
    const report = await rehearseFrozenSolver({
      captureDir, outDir, worker: makeNoopOfflineWorker(), dockerImageId: 'test', memory: '512m', ranking: 'source',
      signal: new AbortController().signal,
      hooks: { createRunSource: () => (_source, crop) => {
        const data = crop.data.slice();
        for (let i = 0; i < data.length; i += 4) data.set([10, 200, 10, 255], i);
        return { ...crop, data };
      } },
    });
    const image = await readImageRgba(join(outDir, 'atlas.png'));
    const original = makeGradientWithMark(64 * nativeScale, 64 * nativeScale);
    let changedProduct = 0;
    for (let i = 0; i < original.width * original.height; i++) if (product[
      Math.floor(Math.floor(i / original.width) / nativeScale) * 64 + Math.floor((i % original.width) / nativeScale)]
      && image.data.slice(i * 4, i * 4 + 4).some((v, c) => v !== original.data[i * 4 + c])) changedProduct++;
    return { report, changedProduct };
  };
  const protectedRun = await run('protected');
  expect(protectedRun.report.cases[0]?.metrics.roi.changedGt0).toBeGreaterThan(0);
  expect(protectedRun.changedProduct).toBe(0);
  expect(protectedRun.report.protectedScopeEvaluatedLayers).toBeGreaterThanOrEqual(1);
  expect(protectedRun.report.cases[0]?.atlasMetaPresent).toBe(true);
  await rm(metadataPath);
  const legacyRun = await run('legacy');
  expect(legacyRun.changedProduct).toBeGreaterThan(0);
  expect(legacyRun.report.protectedScopeEvaluatedLayers).toBe(0);
  expect(legacyRun.report.legacyAtlasMetadataAbsent).toBe(true);
  expect(legacyRun.report.modeBanner).toContain('legacy: atlas metadata absent');
  await writeFile(metadataPath, metadata);
  expect((await run('restored')).changedProduct).toBe(0);
});

it('uses the authored matte for recompeting while legacy captures remain loadable', async () => {
  const captureDir = await makeTempDir('eval-frozen-authored-');
  await writeCapturedRun(captureDir, 'authored', {
    nativeWidth: 64, nativeHeight: 64, workingWidth: 64, workingHeight: 64,
    program: replayTestProgram(), matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 },
  });
  const authored = new Uint8Array(64 * 64);
  authored[30 * 64 + 30] = 255;
  await writePngRgba(join(captureDir, 'runs/authored/mattes/mark.authored.png'), alpha8ToRgba(64, 64, authored));
  const compete = vi.spyOn(competition, 'runLayerCompetition').mockResolvedValue(null);
  const renderAlphas: number[] = [];
  const report = await rehearseFrozenSolver({
    captureDir, worker: { ...makeNoopOfflineWorker(), runLayerSource: vi.fn() }, dockerImageId: 'test', memory: '512m', ranking: 'off',
    signal: new AbortController().signal,
    hooks: { createRunSource: () => (_source, crop, alpha) => { renderAlphas.push(alpha.filter(Boolean).length); return crop; } },
  });
  expect(renderAlphas).toEqual([1]);
  expect(compete.mock.calls[0]![0].matte.alpha.filter(Boolean)).toHaveLength(1);
  expect(report.legacyAtlasMetadataAbsent).toBe(true);
  expect(report.protectedScopeEvaluatedLayers).toBe(0);
});


it('caps captured atlas masks and records omitted protections', () => {
  const ids = Array.from({ length: 34 }, (_, i) => `detail-${i}`);
  const atlas: PartAtlas = {
    workingSize: { width: 8, height: 8 }, nativeSize: { width: 8, height: 8 },
    listParts: () => ids, listPicks: () => [], listEdgeProtectedParts: () => ids,
    getMask: ref => 'part' in ref && ref.part === 'detail-0' ? null : new Uint8Array(64).fill(255),
    isReliable: () => true,
  };
  const metadata = serializeFrozenAtlasMeta(atlas);
  expect(Object.keys(metadata.partMasks)).toHaveLength(32);
  expect(metadata.omittedMaskPartIds).toEqual(['detail-0', 'detail-33']);
  expect(metadata.listEdgeProtectedParts).toEqual(ids);
});

it.each(['source', 'off'] as const)('retains unknown explicit protection when metadata is incomplete in %s mode', async ranking => {
  const captureDir = await makeTempDir('eval-frozen-incomplete-atlas-');
  const program = replayTestProgram();
  await writeCapturedRun(captureDir, 'incomplete', {
    nativeWidth: 64, nativeHeight: 64, workingWidth: 64, workingHeight: 64,
    program: { ...program, pre: program.pre.map(layer => ({ ...layer, protect: { part: 'uncaptured-detail' } })) },
    matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 },
  });
  const run = () => rehearseFrozenSolver({
    captureDir, worker: makeNoopOfflineWorker(), dockerImageId: 'test', memory: '512m', ranking,
    signal: new AbortController().signal,
    hooks: { createRunSource: () => (_source, crop) => {
      const data = crop.data.slice();
      for (let i = 0; i < data.length; i += 4) data.set([10, 200, 10, 255], i);
      return { ...crop, data };
    } },
  });
  const legacy = await run();
  expect(legacy.cases[0]!.metrics.roi.changedGt0).toBeGreaterThan(0);
  await mkdir(join(captureDir, 'runs/incomplete/scene'));
  await writeFile(join(captureDir, 'runs/incomplete/scene/atlas-meta.json'), JSON.stringify({
    schemaVersion: 1, workingSize: { width: 64, height: 64 }, listPartMeta: [], listEdgeProtectedParts: [],
    partMasks: {}, omittedMaskPartIds: ['uncaptured-detail'],
  }));
  const incomplete = await run();
  expect(incomplete.cases[0]!.sha256).toBe(legacy.cases[0]!.sha256);
  expect(incomplete.cases[0]!.metrics.roi.changedGt0).toBeGreaterThan(0);
});


it('clamps competition inputs to real product masks and attributes only actual layer reads', async () => {
  const captureDir = await makeTempDir('eval-frozen-scope-input-');
  const first = replayTestProgram().pre[0]!;
  const second = { ...first, id: 'second', source: { inpaint: 'lama' as const } };
  await writeCapturedRun(captureDir, 'scoped', {
    nativeWidth: 64, nativeHeight: 64, workingWidth: 64, workingHeight: 64,
    program: { ...replayTestProgram(), pre: [first, second] },
    matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 },
  });
  const receiptPath = join(captureDir, 'runs/scoped.json');
  const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
  receipt.capturedReplay.mattes.push({ ...receipt.capturedReplay.mattes[0], layerId: 'second' });
  await writeFile(receiptPath, JSON.stringify(receipt));
  const product = new Uint8Array(64 * 64);
  for (let y = 26; y < 38; y++) for (let x = 37; x < 56; x++) product[y * 64 + x] = 255;
  const metadata = serializeFrozenAtlasMeta({
    workingSize: { width: 64, height: 64 }, nativeSize: { width: 64, height: 64 },
    listParts: () => ['product'], listPicks: () => [], isReliable: () => true, getMask: () => product,
    listPartMeta: () => [{ id: 'product', kind: 'product', label: 'Product',
      box: { left: 5781, top: 4063, right: 8750, bottom: 5938 }, coverage: 228 / 4096,
      dominantRgb: [100, 100, 100], reliable: true }],
  });
  await mkdir(join(captureDir, 'runs/scoped/scene'));
  await writeFile(join(captureDir, 'runs/scoped/scene/atlas-meta.json'), JSON.stringify(metadata));
  const options = {
    captureDir, worker: { ...makeNoopOfflineWorker(), runLayerSource: vi.fn() }, dockerImageId: 'test', memory: '512m',
    signal: new AbortController().signal,
    hooks: { createRunSource: (): import('@/lib/automation/generalImage/layerProgramTypes').RunSourceFn => (_source, crop) => crop },
  };
  const actual = await rehearseFrozenSolver({ ...options, ranking: 'source' });
  expect.soft(actual.protectedScopeEvaluatedLayers).toBe(1);
  const compete = vi.spyOn(competition, 'runLayerCompetition').mockResolvedValue(null);
  await rehearseFrozenSolver({ ...options, ranking: 'off' });
  const input = compete.mock.calls[0]![0];
  expect.soft(input.localRemovalScope!({ fill: [0, 0, 0] })).toBeUndefined();
  const scope = input.localRemovalScope!(first.kind === 'patch' ? first.source : { fill: [0, 0, 0] });
  expect(scope!.matte.alpha.filter(Boolean)).toHaveLength(220);
});


it('does not call an alpha-only difference byte-exact parity', async () => {
  const captureDir = await makeTempDir('eval-frozen-alpha-');
  const captured = makeGradientWithMark(64, 64);
  captured.data[3] = 128;
  await writeCapturedRun(captureDir, 'alpha', {
    nativeWidth: 64, nativeHeight: 64, workingWidth: 64, workingHeight: 64,
    program: replayTestProgram(), matteLayerId: 'mark', matteRect: { x: 24, y: 24, width: 16, height: 16 },
    resultImage: captured,
  });
  const report = await rehearseFrozenSolver({
    captureDir, worker: makeNoopOfflineWorker(), dockerImageId: 'test', memory: '512m', ranking: 'source',
    signal: new AbortController().signal, hooks: { createRunSource: () => (_source, crop) => crop },
  });
  expect(report.cases[0]!.sha256).not.toBe(report.cases[0]!.capturedResultSha256);
  expect(report.cases[0]!.diffVsCaptured!.exactMatch).toBe(false);
});
