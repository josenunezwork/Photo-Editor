import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { createCodexCliRoutingPolicy } from '../generalImageWorker/codexCliProvider';
import { createQualificationCanvasStub } from '../generalImageWorker/qualification/harness';
import { createGeneralImageWorkerService, type GeneralImageComputeRunner, type GeneralImageWorkerBackend } from '../generalImageWorker/service';
import {
  DEFAULT_EVAL_BUDGET_MICROS,
  EvalBudgetExceededError,
  EvalBudgetTracker,
  EvalTaskCallCapError,
} from './budget';
import {
  buildComparisonSheetsAndMetrics,
  computeCriticJudgeAgreement,
  detectNamedRemovalColour,
  formatCompareSheetLabels,
  parseCompareCliArgs,
} from './compare';
import { readImageRgba, writePngRgba } from './imageIo';
import { buildEvalReport } from './report';
import { FRAMING_ROUTE_TASKS } from './taskSets';
import {
  DEFAULT_MATRIX_CONFIGS,
  aggregateConfigMetrics,
  buildMatrixComparisonReport,
  formatMatrixMarkdown,
  parseMatrixConfigSpec,
} from './matrix';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import {
  allocateWorkerPorts,
  buildDisclosedEvalReferences,
  buildManagedEngineArgs,
  canonicalPairUri,
  classifyExperimentStart,
  classifyImagePricingBasis,
  createLoopbackPortRouter,
  createEvalQuotaStop,
  detectAgyQuotaBlock,
  deliveredEvalCandidate,
  expectedEvalRouteModel,
  extractImageEditUpstreamFailure,
  formatModelTurnError,
  loopbackHttpFetch,
  parseCliArgs,
  planEvalQueueItems,
  requireExactEvalRoutes,
  requireReadyEvalWorkerRoutes,
  runTaskQueue,
} from './run';
import { createAgyCliRoutingPolicy } from '../generalImageWorker/agyCliProvider';
import { classifyEvalCliProcess } from './processObservation';
import { buildAllSheetsAndSummary, oneRoundForecastCalibration } from './sheet';
import { loadEvalTasks, parseEvalTaskFile } from './tasks';
import type { EvalTaskRunRecord } from './types';

it('exports only controller-delivered drafts with a passing delivery guard', () => {
  const draft = {
    id: 'draft', hardChecks: 'passed',
    pixels: { width: 1, height: 1, rgbaBase64: 'AAAA/w==' },
    measurement: { changedPixels: 1, totalPixels: 1, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 1 },
    summary: '', review: 'pending', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [],
  } as const;
  const held = { candidates: [draft], selectedCandidateId: draft.id, delivery: null };
  expect(deliveredEvalCandidate(held)).toBeNull();
  const delivery = {
    candidateId: draft.id, basis: 'best-effort', source: 'controller', stopReason: 'cannot-meet', rank: [],
    gate: { pass: false, failures: ['person-identity'], measured: ['product-lettering'] },
  } as const;
  expect(deliveredEvalCandidate({ ...held, delivery })).toBeNull();
  expect(deliveredEvalCandidate({ ...held, delivery: { ...delivery, gate: { pass: true, failures: [], measured: [] } } })).toBe(draft);
});

it('requires a paired score and an immutable baseline image pin for a sandbox candidate', () => {
  const id = 'sha256:' + 'b'.repeat(64);
  const paired = ['--out', '/tmp/eval', '--screen', '--baseline', 'a/score.json', '--baseline-noise', 'b/score.json',
    '--docker-image', 'worker:candidate', '--budget-micros', '6000000'];
  expect(parseCliArgs(paired).baselineDockerImageId).toBeNull();
  expect(parseCliArgs([...paired, '--baseline-docker-image-id', id])).toMatchObject({
    baselineDockerImageId: id, dockerImage: 'worker:candidate',
  });
  expect(() => parseCliArgs([...paired, '--baseline-docker-image-id', 'worker:old'])).toThrow('immutable sha256 image ID');
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--baseline-docker-image-id', id])).toThrow('paired candidate score');
});

it('allows a frozen main comparison revision for a registered paired screen', () => {
  const main = 'a'.repeat(40);
  const paired = ['--out', '/tmp/eval', '--screen', '--baseline', 'a/score.json', '--baseline-noise', 'b/score.json',
    '--docker-image', 'worker:candidate', '--budget-micros', '2500000'];
  expect(parseCliArgs([...paired, '--comparison-main', main]).comparisonMain).toBe(main);
  expect(() => parseCliArgs([...paired, '--comparison-main', 'main'])).toThrow('requires a full main revision');
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--comparison-main', main])).toThrow('registered paired score');
});

it('only enables local skills for a paired registered score and accepts embedded fresh judge evidence', () => {
  const paired = ['--out', '/tmp/eval/heldout', '--baseline', 'a/score.json', '--baseline-noise', 'b/score.json',
    '--agy-judge', '--docker-image', 'worker:candidate', '--budget-micros', '10000000'];
  expect(parseCliArgs([...paired, '--screen']).evaluateLocalSkills).toBe(false);
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--evaluate-local-skills'])).toThrow('registered paired candidate score');
  expect(() => parseCliArgs([...paired, '--qualify-heldout', '--evaluate-local-skills'])).toThrow('heldout-gemini-replay');
  expect(parseCliArgs([...paired, '--qualify-heldout', '--evaluate-local-skills', '--extended-cohorts', '--removal-dev', 'marked']))
    .toMatchObject({ evaluateLocalSkills: true, extendedCohorts: true, qualifyHeldout: true, heldoutGeminiReplay: null });
  expect(parseCliArgs([...paired, '--screen']).enabledTypedFamilies).toEqual([]);
  expect(parseCliArgs([...paired, '--screen', '--evaluate-local-skills', '--enable-typed-families', 'color-variant']).enabledTypedFamilies)
    .toEqual(['color-variant']);
  expect(() => parseCliArgs([...paired, '--screen', '--enable-typed-families', 'color-variant']))
    .toThrow('--evaluate-local-skills');
  expect(() => parseCliArgs([...paired, '--screen', '--evaluate-local-skills', '--enable-typed-families', 'invalid']))
    .toThrow('--enable-typed-families');
});

it('parses --enable-typed-families and rejects unknown typed coverage families', () => {
  expect(parseCliArgs(['--out', '/tmp/eval']).enabledTypedFamilies).toEqual([]);
  expect(parseCliArgs(['--out', '/tmp/eval', '--enable-typed-families', 'old-badge,overlay-text']).enabledTypedFamilies)
    .toEqual(['overlay-text', 'old-badge']);
  expect(parseCliArgs([
    '--out', '/tmp/eval', '--score', '--dev-only', '--single-main', '--shared-baseline',
    '--extended-cohorts', '--removal-dev', 'marked', '--agy-judge', '--docker-image', 'worker:candidate',
    '--budget-micros', '10000000', '--evaluate-local-skills', '--enable-typed-families', 'overlay-text,old-badge,color-variant',
  ]).enabledTypedFamilies).toEqual(['overlay-text', 'color-variant', 'old-badge']);
  expect(parseCliArgs([
    '--out', '/tmp/eval/heldout', '--qualify-heldout', '--single-main', '--shared-baseline',
    '--extended-cohorts', '--removal-dev', 'marked', '--agy-judge', '--docker-image', 'worker:candidate',
    '--budget-micros', '10000000', '--evaluate-local-skills', '--enable-typed-families', 'overlay-text,old-badge,color-variant',
  ]).enabledTypedFamilies).toEqual(['overlay-text', 'color-variant', 'old-badge']);
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--enable-typed-families', 'not-a-family']))
    .toThrow('Invalid --enable-typed-families');
});

it('rejects a worker that silently lowers the requested critic model effort', () => {
  const options = parseCliArgs([
    '--out', '/tmp/eval', '--planner-provider', 'codex-cli', '--planner-model', 'gpt-6.2-sol', '--image-provider', 'openai',
  ]);
  const policy = createCodexCliRoutingPolicy();
  const status = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'bench', runtime: 'ready', provider: 'codex-cli',
    model: policy.routine.model, providerReady: true, modelRouting: policy, imageService: null,
  } as const;
  expect(() => requireExactEvalRoutes({
    ...status,
    modelRouting: { ...policy, 'expert-critic': { ...policy['expert-critic'], model: 'different-model' } },
  }, options)).toThrow('Bench route expert-critic');
  expect(() => requireExactEvalRoutes(status, {
    ...options, plannerModel: policy.routine.model, criticModel: policy.critic.model,
  })).toThrow('Bench requires image service openai');
});

it('matches agy-cli suffixed --planner-model against per-route resolved family and effort while rejecting wrong family or effort', () => {
  expect(expectedEvalRouteModel('routine', 'agy-cli', 'gemini-4-neon-high', null)).toBe('gemini-4-neon-low');
  expect(expectedEvalRouteModel('expert-critic', 'agy-cli', 'gemini-4-neon-high', null)).toBe('gemini-4-neon-low');
  expect(expectedEvalRouteModel('expert-critic', 'agy-cli', 'gemini-4-neon-high', 'agy-cli')).toBe('gemini-4-neon-low');
  expect(expectedEvalRouteModel('routine', 'agy-cli', 'gemini-4-argon-high', null)).toBe('gemini-4-argon-medium');
  expect(expectedEvalRouteModel('routine', 'codex-cli', 'gpt-6.2-sol', null)).toBe('gpt-6.2-sol');

  const agyPolicy = createAgyCliRoutingPolicy({
    routes: {
      routine: { model: 'gemini-4-neon-high' },
      repair: { model: 'gemini-4-neon-high' },
      critic: { model: 'gemini-4-neon-high' },
      'expert-critic': { model: 'gemini-4-neon-high' },
    },
  });
  const imageService = { provider: 'openai', model: 'gpt-image-2.6-sunburst', maxCostMicrosPerCall: 500_000, executionRevision: 'rev-1' } as const;
  const agyStatus = {
    version: GENERAL_IMAGE_PROTOCOL, workerId: 'bench', runtime: 'ready', provider: 'agy-cli',
    model: agyPolicy.routine.model, providerReady: true, modelRouting: agyPolicy, imageService,
  } as const;
  const options = parseCliArgs([
    '--out', '/tmp/eval', '--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-neon-high',
    '--image-provider', 'openai', '--require-ready-workers',
  ]);
  expect(() => requireReadyEvalWorkerRoutes(agyStatus, options, 0)).not.toThrow();
  expect(() => requireExactEvalRoutes(agyStatus, options)).not.toThrow();

  // Explicit --critic-provider agy-cli caps expert-critic to low effort, matching launcherBackend.
  const criticCappedPolicy = createAgyCliRoutingPolicy({
    routes: {
      routine: { model: 'gemini-4-neon-high' },
      repair: { model: 'gemini-4-neon-high' },
      critic: { model: 'gemini-4-neon-high' },
      'expert-critic': { model: 'gemini-4-neon-high', effort: 'low' },
    },
  });
  const criticCappedStatus = { ...agyStatus, modelRouting: criticCappedPolicy };
  const explicitCriticOptions = parseCliArgs([
    '--out', '/tmp/eval', '--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-neon-high',
    '--critic-provider', 'agy-cli', '--critic-model', 'gemini-4-neon-high',
    '--image-provider', 'openai', '--require-ready-workers',
  ]);
  expect(() => requireReadyEvalWorkerRoutes(criticCappedStatus, explicitCriticOptions, 0)).not.toThrow();
  expect(() => requireExactEvalRoutes(criticCappedStatus, explicitCriticOptions)).not.toThrow();

  // Wrong family or wrong resolved effort is still refused.
  expect(() => requireReadyEvalWorkerRoutes({ ...agyStatus, model: 'gemini-4-carbon-low' }, options, 0)).toThrow('different provider or model route');
  // Expert-critic now defaults to low effort too, so a worker reporting another effort is the mismatch.
  const expertHighPolicy = createAgyCliRoutingPolicy({
    routes: {
      routine: { model: 'gemini-4-neon-high' },
      repair: { model: 'gemini-4-neon-high' },
      critic: { model: 'gemini-4-neon-high' },
      'expert-critic': { model: 'gemini-4-neon-high', effort: 'high' },
    },
  });
  expect(() => requireExactEvalRoutes({ ...agyStatus, modelRouting: expertHighPolicy }, options)).toThrow('Bench route expert-critic');
});

it('distinguishes long-lived CLI servers and fallback exec from version probes', () => {
  expect(classifyEvalCliProcess('/some/path/agy acp --stdio --sandbox')).toBe('agy-acp');
  expect(classifyEvalCliProcess('/some/path/codex app-server --stdio --strict-config')).toBe('codex-app-server');
  expect(classifyEvalCliProcess('/some/path/codex exec --ephemeral')).toBe('codex-exec');
  expect(classifyEvalCliProcess('/some/path/agy --version')).toBeNull();
});

it('reports one-round forecast closures only when the next review evaluated them', () => {
  const forecast = {
    intentRevision: 0, afterRound: 1, decision: 'continue' as const, findingIds: ['req-1'],
    additionalRounds: 1 as const, reason: 'Try the remaining correction.', strategy: ['Python repair'], closed: [],
  };
  const forecasts = (['kept', 'missed', 'improved', 'interrupted', 'limited', 'repeated-strategy'] as const).map(outcome => ({ ...forecast, outcome }));
  expect(oneRoundForecastCalibration(undefined)).toEqual({ kept: 0, evaluated: 0 });
  expect(oneRoundForecastCalibration({ rounds: [], forecasts: [
    ...forecasts, { ...forecast, additionalRounds: 2, outcome: 'kept' },
  ] })).toEqual({ kept: 1, evaluated: 3 });
});

describe('EvalBudgetTracker', () => {
  it('blocks new paid work at the settled threshold while preserving already-open reservations', async () => {
    const tracker = new EvalBudgetTracker({ budgetMicros: 8_500_000, settledStopMicros: 7_500_000 });
    const reserve = (id: string, holdMicros: number) => tracker.reserveAtomic({ taskRunId: id, kind: 'image-edit', holdMicros });
    const crossing = await reserve('crossing', 7_500_000);
    const pending = await reserve('pending', 500_000);
    await tracker.settleAtomic(crossing, 7_500_000);
    expect(tracker.canReserve(500_000)).toBe(false);
    await expect(reserve('blocked', 500_000)).rejects.toThrow('reached the stop threshold');
    expect(tracker.heldMicros()).toBe(500_000);
    await tracker.settleAtomic(pending, 50_000);
    expect(tracker.settledMicros()).toBe(7_550_000);
    expect(tracker.heldMicros()).toBe(0);
  });

  it('blocks before a call whose hold would push settled + held over the hard cap', () => {
    const tracker = new EvalBudgetTracker({ budgetMicros: 8_000_000 });
    const c1 = tracker.reserve({ taskRunId: 'T1', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settle(c1, 6_600_000);

    expect(tracker.settledMicros()).toBe(6_600_000);
    expect(tracker.heldMicros()).toBe(0);
    expect(tracker.remainingMicros()).toBe(1_400_000);
    expect(tracker.canReserve(1_500_000)).toBe(false);

    expect(() =>
      tracker.reserve({ taskRunId: 'T2', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 }),
    ).toThrow(EvalBudgetExceededError);
    expect(tracker.heldMicros()).toBe(0);
  });

  it('releases reservation delta on settlement and keeps full hold fail-closed on error', () => {
    const tracker = new EvalBudgetTracker({ budgetMicros: 3_000_000 });
    const c1 = tracker.reserve({ taskRunId: 'T1', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    expect(tracker.heldMicros()).toBe(1_500_000);
    tracker.settle(c1, 50_000);
    expect(tracker.settledMicros()).toBe(50_000);
    expect(tracker.heldMicros()).toBe(0);

    const c2 = tracker.reserve({ taskRunId: 'T1', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settleFailClosed(c2, 'network error after send');
    expect(tracker.settledMicros()).toBe(1_550_000);
    expect(tracker.canReserve(1_500_000)).toBe(false);
  });

  it('enforces the per-task paid-call cap while ignoring released unsent calls', () => {
    const tracker = new EvalBudgetTracker({ budgetMicros: DEFAULT_EVAL_BUDGET_MICROS });
    const c1 = tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settle(c1, 45_000);
    const c2 = tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.releaseUnsent(c2);
    const c3 = tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settle(c3, 45_000);
    const c4 = tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 });
    tracker.settle(c4, 45_000);

    expect(tracker.taskImageCalls('T3')).toBe(3);
    expect(() =>
      tracker.reserve({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 }),
    ).toThrow(EvalTaskCallCapError);
  });

  it('counts each reserved image in a variant batch after reloading the ledger', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'engine-eval-variant-cap-'));
    try {
      const path = join(dir, 'budget-ledger.json');
      const first = await EvalBudgetTracker.open(path);
      const variants = { taskRunId: 'run-a/T1', kind: 'image-variants' as const, holdMicros: 1_500_000, taskImageCap: 3, callWeight: 3 };
      const unsent = await first.reserveAtomic(variants);
      await first.releaseUnsentAtomic(unsent);
      const sent = await first.reserveAtomic(variants);
      await first.settleAtomic(sent, 150_000);
      const second = await EvalBudgetTracker.open(path);
      expect(second.taskImageCalls('run-a/T1')).toBe(3);
      await expect(second.reserveAtomic({
        taskRunId: 'run-a/T1', kind: 'image-edit', holdMicros: 500_000, taskImageCap: 3,
      })).rejects.toThrow(EvalTaskCallCapError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('persists and reloads settled spend across resumable runs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'engine-eval-budget-'));
    try {
      const ledgerPath = join(dir, 'budget-ledger.json');
      const first = await EvalBudgetTracker.open(ledgerPath, 2_000_000);
      const c1 = first.reserve({ taskRunId: 'T1', kind: 'judge', holdMicros: 200_000 });
      first.settle(c1, 600_000);
      await first.persist();

      const reloaded = await EvalBudgetTracker.open(ledgerPath, 2_000_000);
      expect(reloaded.settledMicros()).toBe(600_000);
      expect(reloaded.remainingMicros()).toBe(1_400_000);
      expect(() =>
        reloaded.reserve({ taskRunId: 'T2', kind: 'image-edit', holdMicros: 1_500_000, taskImageCap: 3 }),
      ).toThrow(EvalBudgetExceededError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

it('writes development evidence for a case registered without crop coordinates', async () => {
  const outRoot = await mkdtemp(join(tmpdir(), 'engine-eval-uncropped-'));
  try {
    const task = FRAMING_ROUTE_TASKS[0]!;
    const runKey = task.id;
    const dir = `runs/${runKey}`;
    const sourceFile = `${dir}/source.png`, resultFile = `${dir}/result.png`;
    const image = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(255) };
    await mkdir(join(outRoot, dir), { recursive: true });
    await Promise.all([
      writePngRgba(join(outRoot, sourceFile), image),
      writePngRgba(join(outRoot, resultFile), image),
      writeFile(join(outRoot, `${dir}.json`), JSON.stringify({ sourceFile, resultFile, judge: null,
        measures: [{ id: 'size', kind: 'size', value: 0, unit: 'px', score: 1 }] })),
    ]);
    await buildEvalReport({ outRoot, items: [{ task, runKey, runTag: null, photoIndex: 0 }],
      budget: new EvalBudgetTracker().snapshot(), dryRun: false, stopReason: null });
    expect((await readFile(join(outRoot, 'report.md'), 'utf8'))).toContain('Source crop · Center of source');
    expect(await readImageRgba(join(outRoot, `crops/${runKey}-source.png`))).toMatchObject({ width: 4, height: 4 });
  } finally {
    await rm(outRoot, { force: true, recursive: true });
  }
});

describe('parseEvalTaskFile', () => {
  it('parses the committed tasks.json with all 11 benchmark tasks', async () => {
    const file = await loadEvalTasks(resolve(process.cwd(), 'scripts/engine-eval/tasks.json'));
    expect(file.version).toBe(1);
    expect(file.tasks).toHaveLength(11);
    expect(file.tasks.map(t => t.id)).toEqual([
      'T2-composite',
      'T3-mailbox-text-02',
      'T4-mailbox-text-04',
      'T5-mailbox-text-39',
      'T6-badge-55',
      'T7-badge-57',
      'T8-badge-65',
      'T9-upscale-01',
      'T10-upscale-02',
      'T11-recolor-92',
      'T12-recolor-95',
    ]);
    for (const task of file.tasks) {
      expect(task.paidCallCap).toBe(3);
      expect(task.rubric.length).toBeGreaterThanOrEqual(3);
      expect(task.rubric.length).toBeLessThanOrEqual(5);
    }
  });

  it.each(['background', 'framing', 'exposure', 'straighten', 'catalogue', 'mark-removal'])('accepts a custom %s task', async category => {
    const committed = await loadEvalTasks(resolve(process.cwd(), 'scripts/engine-eval/tasks.json'));
    const parsed = parseEvalTaskFile({ ...committed, tasks: [{ ...committed.tasks[0], category }] });
    expect(parsed.tasks[0]?.category).toBe(category);
  });

  it('rejects duplicate ids, invalid rubrics, retired glass category, and malformed boxes', () => {
    const validTask = {
      id: 'T1',
      category: 'composite',
      photoPaths: ['a.png'],
      prompt: 'Fix composite',
      approvedArea: 'engine-finds-it',
      cropBoxes: [{ label: 'crop', x: 0, y: 0, width: 10, height: 10 }],
      paidCallCap: 3,
      rubric: [
        { id: 'c1', check: 'Check 1' },
        { id: 'c2', check: 'Check 2' },
        { id: 'c3', check: 'Check 3' },
      ],
    };

    expect(() => parseEvalTaskFile({ version: 1, defaultPhotoRoot: '/tmp', tasks: [validTask, validTask] })).toThrow(/Duplicate task id/);
    expect(() => parseEvalTaskFile({ version: 1, defaultPhotoRoot: '/tmp', tasks: [{ ...validTask, category: 'glass' }] })).toThrow(/invalid category/);
    expect(() =>
      parseEvalTaskFile({
        version: 1,
        defaultPhotoRoot: '/tmp',
        tasks: [{ ...validTask, rubric: [{ id: 'c1', check: 'Only one' }] }],
      }),
    ).toThrow(/3 to 5 checks/);
    expect(() =>
      parseEvalTaskFile({
        version: 1,
        defaultPhotoRoot: '/tmp',
        tasks: [{ ...validTask, approvedArea: { kind: 'boxes', boxes: [{ x: -1, y: 0, width: 10, height: 10 }] } }],
      }),
    ).toThrow(/non-negative integer/);
  });
});

describe('buildComparisonSheetsAndMetrics', () => {
  it('computes time splits, target mask coverage, and builds side-by-side comparison PNGs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'engine-eval-compare-'));
    try {
      const baseDir = join(root, 'base');
      const combDir = join(root, 'comb');
      const tasksPath = join(root, 'tasks.json');
      await writeFile(
        tasksPath,
        JSON.stringify({
          version: 1,
          defaultPhotoRoot: root,
          tasks: [
            {
              id: 'T1-demo',
              category: 'composite',
              photoPaths: ['a.png'],
              prompt: "Don't change 1000 × 1000",
              approvedArea: 'engine-finds-it',
              evaluationTargetBoxes: [{ x: 0, y: 0, width: 4, height: 4 }],
              cropBoxes: [{ label: 'roi', x: 0, y: 0, width: 4, height: 4 }],
              paidCallCap: 3,
              rubric: [
                { id: 'c1', check: 'Check 1' },
                { id: 'c2', check: 'Check 2' },
                { id: 'c3', check: 'Check 3' },
              ],
            },
          ],
        }),
        'utf8',
      );

      const makeSolid = (r: number, g: number, b: number) => {
        const data = new Uint8Array(8 * 8 * 4);
        for (let i = 0; i < 64; i += 1) {
          data[i * 4] = r;
          data[i * 4 + 1] = g;
          data[i * 4 + 2] = b;
          data[i * 4 + 3] = 255;
        }
        return { width: 8, height: 8, data };
      };
      const makeHalfTargetMask = () => {
        const data = new Uint8Array(8 * 8 * 4);
        for (let y = 0; y < 4; y += 1) {
          for (let x = 0; x < 2; x += 1) {
            const o = (y * 8 + x) * 4;
            data[o] = 255;
            data[o + 1] = 255;
            data[o + 2] = 255;
            data[o + 3] = 255;
          }
        }
        return { width: 8, height: 8, data };
      };

      const seedRun = async (dir: string, paidCalls: number, plannerMs: number) => {
        await mkdir(join(dir, 'runs', 'T1-demo'), { recursive: true });
        await writePngRgba(join(dir, 'runs/T1-demo/source.png'), makeSolid(100, 100, 100));
        await writePngRgba(join(dir, 'runs/T1-demo/result.png'), makeSolid(110, 110, 110));
        await writePngRgba(join(dir, 'runs/T1-demo/effective-mask.png'), makeHalfTargetMask());
        const record: EvalTaskRunRecord = {
          schemaVersion: 1,
          runKey: 'T1-demo',
          taskId: 'T1-demo',
          runTag: null,
          category: 'composite',
          dryRun: false,
          startedAt: '2026-11-19T00:00:00.000Z',
          finishedAt: '2026-11-19T00:00:10.000Z',
          sourcePhoto: join(root, 'a.png'),
          sourceWidth: 8,
          sourceHeight: 8,
          workingWidth: 8,
          workingHeight: 8,
          prompt: "Don't change 1000 × 1000",
          approvedArea: 'engine-finds-it',
          paidCallCap: 3,
          imageHoldMicrosPerCall: 1_500_000,
          plannerProvider: 'codex-cli',
          plannerModel: 'gpt-6.2-sol',
          imageProvider: 'gemini',
          imageModel: 'gemini-nano-banana-2.1',
          finalPhase: 'ready',
          terminalReason: 'accepted',
          finalSummary: 'ok',
          deliveryBasis: 'accepted',
          selectedCandidateId: 'candidate-1',
          resultFile: 'runs/T1-demo/result.png',
          resultWidth: 8,
          resultHeight: 8,
          sourceFile: 'runs/T1-demo/source.png',
          effectiveMaskFile: 'runs/T1-demo/effective-mask.png',
          firstResultMs: 2_000,
          totalMs: 10_000,
          paidImageCalls: paidCalls,
          settledImageMicros: paidCalls * 50_000,
          heldImageMicros: 0,
          modelCalls: 2,
          experimentsCount: 0,
          regionCallsCount: 1,
          wholePhotoPauses: [],
          autonomousAnswers: [],
          cappedReason: null,
          plannerTurns: [
            {
              turnIndex: 1,
              role: 'planner',
              route: 'routine',
              startedAtMs: 0,
              durationMs: plannerMs,
              model: 'gpt-6.2-sol',
              proposalKind: 'image-edit',
              explanation: 'edit',
              summary: null,
              prompt: 'edit',
              program: null,
              verdict: null,
              issues: [],
              metRequirementIds: [],
              unmetRequirementIds: [],
              targetRegionId: null,
              maskAssetId: null,
              inspectViewsCount: 0,
              error: null,
            },
            {
              turnIndex: 2,
              role: 'critic',
              route: 'critic',
              startedAtMs: plannerMs,
              durationMs: 2_000,
              model: 'gpt-6.2-sol',
              proposalKind: 'critique',
              explanation: null,
              summary: 'good',
              prompt: null,
              program: null,
              verdict: 'accept',
              issues: [],
              metRequirementIds: ['req-1'],
              unmetRequirementIds: [],
              targetRegionId: null,
              maskAssetId: null,
              inspectViewsCount: 0,
              error: null,
            },
          ],
          regions: [],
          experiments: [],
          imageEdits: [],
          deliveryGateResults: [],
          candidates: [],
          outsideChange: null,
          judge: {
            model: 'gemini-4-carbon',
            overallPass: true,
            checks: [
              { id: 'c1', pass: true, reason: 'ok' },
              { id: 'c2', pass: true, reason: 'ok' },
              { id: 'c3', pass: true, reason: 'ok' },
            ],
            summary: 'pass',
            inputTokens: 100,
            outputTokens: 20,
            settledMicros: 15_000,
            durationMs: 1_000,
            error: null,
          },
          error: null,
        };
        await writeFile(join(dir, 'runs/T1-demo.json'), JSON.stringify(record), 'utf8');
      };

      await seedRun(baseDir, 2, 4_000);
      await seedRun(combDir, 1, 3_000);

      const outA = join(root, 'out-a');
      const outB = join(root, 'out-b');
      const entries = await buildComparisonSheetsAndMetrics({
        baselineDir: baseDir,
        combinedDir: combDir,
        outRoot: outA,
        tasksPath,
        baselineLabel: 'codex-gpt-6.2-sol-fast',
        combinedLabel: 'agy-gemini-4-carbon',
      });
      await buildComparisonSheetsAndMetrics({
        baselineDir: baseDir,
        combinedDir: combDir,
        outRoot: outB,
        tasksPath,
        baselineLabel: 'baseline-v1',
        combinedLabel: 'combined-v2',
      });

      expect(entries).toHaveLength(1);
      expect(entries[0]!.baseline.paidCalls).toBe(2);
      expect(entries[0]!.combined.paidCalls).toBe(1);
      expect(entries[0]!.combined.timeSplitSec.planner).toBe(3);
      expect(entries[0]!.combined.timeSplitSec.critic).toBe(2);
      expect(entries[0]!.combined.unionMaskCoverage?.targetCovPct).toBe(50);
      expect(entries[0]!.combined.criticVerdict).toBe('accept');
      expect(entries[0]!.combined.criticJudgeAgreement).toBe('both-pass');
      await access(join(outA, 'sheets/T1-demo-compare.png'));
      await access(join(outA, 'sheets/compare.json'));

      // Changing --baseline-label / --combined-label changes the rendered PNG title banner (rows 8..22) and header lines.
      const imgA = await readImageRgba(join(outA, 'sheets/T1-demo-compare.png'));
      const imgB = await readImageRgba(join(outB, 'sheets/T1-demo-compare.png'));
      expect(imgA.width).toBe(imgB.width);
      expect(imgA.height).toBe(imgB.height);
      const titleBandEnd = imgA.width * 24 * 4;
      let titleDiffBytes = 0;
      for (let i = 0; i < titleBandEnd; i += 1) {
        if (imgA.data[i] !== imgB.data[i]) titleDiffBytes += 1;
      }
      expect(titleDiffBytes).toBeGreaterThan(0);

      // CLI arg parser accepts --baseline-label and --combined-label (plus legacy --label fallback) without hardcoding CX/ENGINE1.
      expect(parseCompareCliArgs([
        '--baseline', '/tmp/a',
        '--combined', '/tmp/b',
        '--baseline-label', 'codex-gpt-6.2-sol-fast',
        '--combined-label', 'agy-gemini-4-carbon',
      ])).toEqual({
        baselineDir: '/tmp/a',
        combinedDir: '/tmp/b',
        outRoot: null,
        tasksPath: null,
        baselineLabel: 'codex-gpt-6.2-sol-fast',
        combinedLabel: 'agy-gemini-4-carbon',
      });
      expect(parseCompareCliArgs(['--baseline', '/tmp/a', '--combined', '/tmp/b', '--label', 'legacy-label']).combinedLabel).toBe('legacy-label');
      expect(formatCompareSheetLabels({ baselineLabel: 'codex-fast', combinedLabel: 'agy-carbon' }).title('T1-demo')).toBe('T1-demo | CODEX-FAST VS AGY-CARBON');
      expect(formatCompareSheetLabels().title('T1-demo')).toBe('T1-demo | BASELINE VS COMBINED');
      expect(formatCompareSheetLabels().title('T1-demo')).not.toContain('CX/ENGINE1');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('computes critic-vs-judge agreement and residual named-colour chroma for removal tasks', async () => {
    expect(detectNamedRemovalColour('overlay-text', 'Remove the red promotional text.')).toBe('red');
    expect(detectNamedRemovalColour('color-variant', 'Make this locker dark blue.')).toBeNull();
    expect(
      computeCriticJudgeAgreement({ phase: 'unsupported', criticVerdict: 'none', judge: null }),
    ).toBe('n/a-unsupported');
    expect(
      computeCriticJudgeAgreement({
        phase: 'ready',
        criticVerdict: 'accept',
        judge: {
          model: 'gemini-4-carbon',
          overallPass: false,
          checks: [],
          summary: 'fail',
          inputTokens: 1,
          outputTokens: 1,
          settledMicros: 1,
          durationMs: 1,
          error: null,
        },
      }),
    ).toBe('critic-false-accept');
    expect(
      computeCriticJudgeAgreement({
        phase: 'ready',
        criticVerdict: 'revise',
        judge: {
          model: 'gemini-4-carbon',
          overallPass: false,
          checks: [],
          summary: 'fail',
          inputTokens: 1,
          outputTokens: 1,
          settledMicros: 1,
          durationMs: 1,
          error: null,
        },
      }),
    ).toBe('both-fail');

    const root = await mkdtemp(join(tmpdir(), 'engine-eval-chroma-'));
    try {
      const baseDir = join(root, 'base');
      const combDir = join(root, 'comb');
      const tasksPath = join(root, 'tasks.json');
      await writeFile(
        tasksPath,
        JSON.stringify({
          version: 1,
          defaultPhotoRoot: root,
          tasks: [
            {
              id: 'T3-red',
              category: 'overlay-text',
              photoPaths: ['a.png'],
              prompt: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
              approvedArea: 'engine-finds-it',
              evaluationTargetBoxes: [{ x: 0, y: 0, width: 8, height: 8 }],
              cropBoxes: [{ label: 'c', x: 0, y: 0, width: 8, height: 8 }],
              paidCallCap: 3,
              rubric: [
                { id: 'c1', check: 'a' },
                { id: 'c2', check: 'b' },
                { id: 'c3', check: 'c' },
              ],
            },
          ],
        }),
        'utf8',
      );

      const makeSolid = (r: number, g: number, b: number) => {
        const data = new Uint8Array(8 * 8 * 4);
        for (let i = 0; i < 64; i += 1) {
          data[i * 4] = r;
          data[i * 4 + 1] = g;
          data[i * 4 + 2] = b;
          data[i * 4 + 3] = 255;
        }
        return { width: 8, height: 8, data };
      };
      const makeFullMask = () => makeSolid(255, 255, 255);

      const seedRemoval = async (dir: string, resRgb: readonly [number, number, number], overallPass: boolean, layerProgram = false) => {
        await mkdir(join(dir, 'runs', 'T3-red'), { recursive: true });
        await writePngRgba(join(dir, 'runs/T3-red/source.png'), makeSolid(220, 60, 60));
        await writePngRgba(join(dir, 'runs/T3-red/result.png'), makeSolid(resRgb[0], resRgb[1], resRgb[2]));
        await writePngRgba(join(dir, 'runs/T3-red/effective-mask.png'), makeFullMask());
        const record: EvalTaskRunRecord = {
          schemaVersion: 1,
          runKey: 'T3-red',
          taskId: 'T3-red',
          runTag: null,
          category: 'overlay-text',
          dryRun: false,
          startedAt: '2026-11-19T00:00:00.000Z',
          finishedAt: '2026-11-19T00:00:10.000Z',
          sourcePhoto: join(root, 'a.png'),
          sourceWidth: 8,
          sourceHeight: 8,
          workingWidth: 8,
          workingHeight: 8,
          prompt: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
          approvedArea: 'engine-finds-it',
          paidCallCap: 3,
          imageHoldMicrosPerCall: 1_500_000,
          plannerProvider: 'codex-cli',
          plannerModel: 'gpt-6.2-sol',
          imageProvider: 'gemini',
          imageModel: 'gemini-nano-banana-2.1',
          finalPhase: 'ready',
          terminalReason: 'accepted',
          finalSummary: 'ok',
          deliveryBasis: 'accepted',
          selectedCandidateId: 'candidate-1',
          resultFile: 'runs/T3-red/result.png',
          resultWidth: 8,
          resultHeight: 8,
          sourceFile: 'runs/T3-red/source.png',
          effectiveMaskFile: 'runs/T3-red/effective-mask.png',
          firstResultMs: 1_000,
          totalMs: 2_000,
          paidImageCalls: 1,
          settledImageMicros: 50_000,
          heldImageMicros: 0,
          modelCalls: 1,
          experimentsCount: 0,
          regionCallsCount: 1,
          wholePhotoPauses: [],
          autonomousAnswers: [],
          cappedReason: null,
          plannerTurns: [
            {
              turnIndex: 1,
              role: 'critic',
              route: 'critic',
              startedAtMs: 0,
              durationMs: 1_000,
              model: 'gpt-6.2-sol',
              proposalKind: layerProgram ? 'layer-program-review' : 'critique',
              explanation: null,
              summary: overallPass ? 'clean' : 'residual red',
              prompt: null,
              program: null,
              verdict: layerProgram ? 'clean' : overallPass ? 'accept' : 'revise',
              issues: [],
              metRequirementIds: [],
              unmetRequirementIds: [],
              targetRegionId: null,
              maskAssetId: null,
              inspectViewsCount: 0,
              error: null,
            },
            ...(layerProgram ? [{
              turnIndex: 2, role: 'critic' as const, route: 'critic', startedAtMs: 1_000, durationMs: 500, model: 'gpt-6.2-sol',
              proposalKind: 'layer-program-rank', explanation: null, summary: null, prompt: null, program: null, verdict: 'A',
              layerProgramRank: { winner: 'A', ranking: ['A'], reason: 'only candidate', candidateLabels: ['A'], instructions: null },
              issues: [], metRequirementIds: [], unmetRequirementIds: [], targetRegionId: null, maskAssetId: null,
              inspectViewsCount: 0, error: null,
            }] : []),
          ],
          ...(layerProgram ? { layerProgramVerdict: { state: 'clean' as const, doubts: [] } } : {}),
          regions: [],
          experiments: [],
          imageEdits: [],
          deliveryGateResults: [],
          candidates: [],
          outsideChange: null,
          judge: {
            model: 'gemini-4-carbon',
            overallPass,
            checks: [
              { id: 'c1', pass: overallPass, reason: 'ok' },
              { id: 'c2', pass: true, reason: 'ok' },
              { id: 'c3', pass: true, reason: 'ok' },
            ],
            summary: overallPass ? 'pass' : 'fail',
            inputTokens: 10,
            outputTokens: 10,
            settledMicros: 15_000,
            durationMs: 500,
            error: null,
          },
          error: null,
        };
        await writeFile(join(dir, 'runs/T3-red.json'), JSON.stringify(record), 'utf8');
      };

      // Baseline retains faint pink residue; combined is clean neutral grey.
      await seedRemoval(baseDir, [210, 140, 140], false);
      await seedRemoval(combDir, [200, 200, 200], true);

      const entries = await buildComparisonSheetsAndMetrics({
        baselineDir: baseDir,
        combinedDir: combDir,
        outRoot: combDir,
        tasksPath,
        combinedLabel: 'CX/ENGINE3',
      });

      const baseChroma = entries[0]!.baseline.residualNamedColour;
      const combChroma = entries[0]!.combined.residualNamedColour;
      expect(baseChroma?.namedColour).toBe('red');
      expect(baseChroma!.sourceMeanChroma).toBeGreaterThan(50);
      expect(baseChroma!.resultMeanChroma).toBeGreaterThan(20);
      expect(baseChroma!.resultMatchPct).toBe(100);
      expect(combChroma!.resultMeanChroma).toBe(0);
      expect(combChroma!.resultMatchPct).toBe(0);
      expect(entries[0]!.baseline.criticJudgeAgreement).toBe('both-fail');
      expect(entries[0]!.combined.criticJudgeAgreement).toBe('both-pass');

      // A LayerProgram run says "clean", then ranks; the judge failing it is a false accept, not "no critic".
      const lpBaseDir = join(root, 'lp-base');
      const lpCombDir = join(root, 'lp-comb');
      await seedRemoval(lpBaseDir, [210, 140, 140], false, true);
      await seedRemoval(lpCombDir, [200, 200, 200], true, true);
      const [lpEntry] = await buildComparisonSheetsAndMetrics({
        baselineDir: lpBaseDir, combinedDir: lpCombDir, outRoot: lpCombDir, tasksPath, combinedLabel: 'CX/ENGINE3',
      });
      expect(lpEntry!.baseline).toMatchObject({ criticVerdict: 'accept', criticJudgeAgreement: 'critic-false-accept' });
      expect(lpEntry!.combined).toMatchObject({ criticVerdict: 'accept', criticJudgeAgreement: 'both-pass' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('eval runner flags and planner matrix comparison', () => {
  it('forwards an explicit Docker image to managed workers and rejects an unbound image flag', () => {
    const image = 'gimpshop/general-image-worker:experimental-toolkit-v2';
    const args = ['--out', '/tmp/toolkit-review'];
    const parsed = parseCliArgs([...args, '--docker-image', image]);
    expect(parsed.dockerImage).toBe(image);
    const workerArgs = buildManagedEngineArgs({ ...parsed, computeSlots: undefined });
    expect(workerArgs[workerArgs.indexOf('--docker-image') + 1]).toBe(image);
    expect(() => parseCliArgs([...args, '--docker-image'])).toThrow('Invalid --docker-image');
    expect(() => parseCliArgs([...args, '--docker-image', '-invalid'])).toThrow('Invalid --docker-image');
    expect(() => parseCliArgs([...args, '--attach', 'pair-uri', '--docker-image', image])).toThrow('--docker-image requires a managed engine');
  });

  it('defaults the image service and judge to Gemini and routes OpenAI independently of a Codex planner', () => {
    const defaults = parseCliArgs(['--out', '/tmp/default-review']);
    expect(defaults).toMatchObject({ imageProvider: 'gemini', judgeProvider: 'gemini' });
    const selected = parseCliArgs(['--out', '/tmp/codex-review', '--planner-provider', 'codex-cli', '--image-provider', 'openai', '--judge-provider', 'codex-cli']);
    expect(selected).toMatchObject({ imageProvider: 'openai', judgeProvider: 'codex-cli' });
    expect(buildManagedEngineArgs({ ...selected, computeSlots: undefined })).toEqual(expect.arrayContaining(['--planner-provider', 'codex-cli', '--image-provider', 'openai']));
    for (const flag of ['--judge-provider', '--image-provider']) {
      expect(() => parseCliArgs(['--out', '/tmp/bad-review', flag])).toThrow(`Invalid ${flag}`);
      expect(() => parseCliArgs(['--out', '/tmp/bad-review', flag, 'unknown'])).toThrow(`Invalid ${flag}`);
    }
  });

  it('supports standalone Gemini-only --agy-judge and --removal-dev on --split dev without invoking codex-cli', () => {
    const parsed = parseCliArgs([
      '--out', '/tmp/agy-dev',
      '--set', 'all',
      '--split', 'dev',
      '--planner-provider', 'agy-cli',
      '--planner-model', 'gemini-4-neon-high',
      '--critic-provider', 'agy-cli',
      '--critic-model', 'gemini-4-neon-high',
      '--agy-judge',
      '--removal-dev', '/tmp/removal-dev',
      '--only', 'T6-badge-55,D-frame-square,R01-grey-grille-price-tag',
    ]);
    expect(parsed).toMatchObject({
      agyJudgeOnly: true,
      split: 'dev',
      plannerProvider: 'agy-cli',
      criticProvider: 'agy-cli',
      removalDev: '/tmp/removal-dev',
    });
    expect(parsed.candidateJudgeCache).toBeTruthy();
    expect(() => parseCliArgs(['--out', '/tmp/heldout', '--split', 'heldout', '--agy-judge'])).toThrow('Standalone --agy-judge is allowed only on --split dev.');
    expect(() => parseCliArgs(['--out', '/tmp/agy-dev', '--split', 'dev', '--agy-judge', '--judge-provider', 'codex-cli'])).toThrow('never invokes codex-cli');
    expect(() => parseCliArgs(['--out', '/tmp/heldout', '--split', 'heldout', '--removal-dev', '/tmp/removal-dev'])).toThrow('--removal-dev requires a directory and --split dev.');
  });

  it('passes a standalone in-flight limit and host slot limit to a managed offline worker', () => {
    const parsed = parseCliArgs(['--out', '/tmp/eval-shared', '--in-flight', '20', '--compute-slots', '12', '--dry-run']);
    expect(parsed).toMatchObject({ concurrency: 1, inFlight: 20, computeSlots: 12, dryRun: true });
    const args = buildManagedEngineArgs({
      ...parsed, maxActiveTasks: parsed.inFlight!, computeSlots: parsed.computeSlots!,
    });
    expect(args).toEqual(expect.arrayContaining(['--max-active-tasks', '20', '--compute-slots', '12', '--bench-dry-run']));
    expect(args).not.toContain('--image-provider');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--in-flight', '20', '--concurrency', '8'])).toThrow('Choose --in-flight or --concurrency');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--compute-slots'])).toThrow('Invalid --compute-slots');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--attach', 'pair-uri', '--dry-run'])).toThrow('require a managed engine');
  });

  it('defaults a development run to the agy planner (its Hydrogen low default model) on the installed build', () => {
    const parsed = parseCliArgs(['--out', '/tmp/eval-default', '--dry-run']);
    expect(parsed).toMatchObject({ plannerProvider: 'agy-cli', plannerModel: null, criticProvider: null });
    const engineArgs = buildManagedEngineArgs({
      port: 48751, dryRun: true, imageCostMicros: parsed.imageCostMicros, plannerProvider: parsed.plannerProvider,
      plannerModel: parsed.plannerModel, plannerExecutable: null, modelServiceTier: parsed.modelServiceTier,
    });
    expect(engineArgs).toEqual(expect.arrayContaining(['--planner-provider', 'agy-cli', '--planner-executable-profile', 'installed']));
  });

  it('parses --planner-provider, --planner-model, --model-service-tier and forwards them to the managed engine', () => {
    const parsed = parseCliArgs([
      '--out', '/tmp/eval-out',
      '--planner-provider', 'agy-cli',
      '--planner-model', 'gemini-4-neon-high',
      '--model-service-tier', 'default',
      '--dry-run',
    ]);
    expect(parsed).toMatchObject({
      plannerProvider: 'agy-cli',
      plannerModel: 'gemini-4-neon-high',
      modelServiceTier: 'default',
      dryRun: true,
    });
    const engineArgs = buildManagedEngineArgs({
      port: 48750,
      dryRun: true,
      imageCostMicros: 1_500_000,
      plannerProvider: parsed.plannerProvider,
      plannerModel: parsed.plannerModel,
      plannerExecutable: null,
      modelServiceTier: parsed.modelServiceTier,
    });
    expect(engineArgs).toContain('--planner-provider');
    expect(engineArgs).toContain('agy-cli');
    expect(engineArgs).toContain('--planner-model');
    expect(engineArgs).toContain('gemini-4-neon-high');
    expect(engineArgs).toContain('--model-service-tier');
    expect(engineArgs).toContain('default');
    expect(engineArgs).not.toContain('--image-cost-micros');

    expect(() => parseCliArgs(['--out', '/tmp/x', '--planner-provider', 'unknown'])).toThrow('--planner-provider');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--planner-executable', 'relative/path'])).toThrow('--planner-executable');
  });

  it('parses matrix config specs and aggregates outcomes, rubric checks, critic-vs-judge agreement, timing, and failure causes', async () => {
    expect(DEFAULT_MATRIX_CONFIGS).toHaveLength(7);
    expect(DEFAULT_MATRIX_CONFIGS[0]).toMatchObject({ plannerProvider: 'agy-cli', plannerModel: 'gemini-4-hydrogen-low' });
    expect(DEFAULT_MATRIX_CONFIGS.some(config => config.plannerProvider === 'codex-cli')).toBe(true);
    expect(parseMatrixConfigSpec('agy-cli:gemini-4-carbon-high')).toEqual({
      id: 'agy-cli-gemini-4-carbon-high',
      label: 'agy-cli / gemini-4-carbon-high',
      plannerProvider: 'agy-cli',
      plannerModel: 'gemini-4-carbon-high',
    });
    expect(parseMatrixConfigSpec('codex-std=codex-cli:gpt-6.2-sol:default')).toEqual({
      id: 'codex-std',
      label: 'codex-cli / gpt-6.2-sol (default)',
      plannerProvider: 'codex-cli',
      plannerModel: 'gpt-6.2-sol',
      modelServiceTier: 'default',
    });
    expect(() => parseMatrixConfigSpec('bad-provider:m')).toThrow();

    const makeRecord = (overrides: Partial<EvalTaskRunRecord>): EvalTaskRunRecord => ({
      schemaVersion: 1,
      runKey: 'T6-badge-55',
      taskId: 'T6-badge-55',
      runTag: null,
      category: 'old-badge',
      dryRun: false,
      startedAt: '2026-11-19T00:00:00.000Z',
      finishedAt: '2026-11-19T00:00:10.000Z',
      sourcePhoto: '/tmp/a.jpg',
      sourceWidth: 320,
      sourceHeight: 320,
      workingWidth: 320,
      workingHeight: 320,
      prompt: 'Remove badge.',
      approvedArea: 'engine-finds-it',
      paidCallCap: 3,
      imageHoldMicrosPerCall: 1_500_000,
      plannerProvider: 'agy-cli',
      plannerModel: 'gemini-4-neon-high',
      modelServiceTier: null,
      imageProvider: 'gemini',
      imageModel: 'gemini-nano-banana-2.1',
      finalPhase: 'ready',
      terminalReason: 'accepted',
      finalSummary: 'ok',
      deliveryBasis: 'accepted',
      selectedCandidateId: 'cand-1',
      resultFile: 'runs/T6-badge-55/result.png',
      resultWidth: 320,
      resultHeight: 320,
      sourceFile: 'runs/T6-badge-55/source.png',
      effectiveMaskFile: null,
      firstResultMs: 4_000,
      totalMs: 12_000,
      paidImageCalls: 1,
      settledImageMicros: 50_000,
      heldImageMicros: 0,
      modelCalls: 2,
      experimentsCount: 1,
      regionCallsCount: 0,
      wholePhotoPauses: [],
      autonomousAnswers: [],
      cappedReason: null,
      plannerTurns: [
        {
          turnIndex: 1, role: 'planner', route: 'routine', startedAtMs: 0, durationMs: 3_000, model: 'gemini-4-neon-high',
          proposalKind: 'experiment', explanation: null, summary: null, prompt: null, program: 'pass', verdict: null,
          issues: [], metRequirementIds: [], unmetRequirementIds: [], targetRegionId: null, maskAssetId: null, inspectViewsCount: 0, error: null,
        },
        {
          turnIndex: 2, role: 'critic', route: 'critic', startedAtMs: 4_000, durationMs: 2_000, model: 'gemini-4-neon-high',
          proposalKind: 'critique', explanation: null, summary: 'clean', prompt: null, program: null, verdict: 'accept',
          issues: [], metRequirementIds: [], unmetRequirementIds: [], targetRegionId: null, maskAssetId: null, inspectViewsCount: 0, error: null,
        },
      ],
      regions: [],
      experiments: [],
      imageEdits: [],
      deliveryGateResults: [],
      candidates: [],
      outsideChange: null,
      judge: {
        model: 'gemini-4-carbon',
        overallPass: true,
        checks: [
          { id: 'c1', pass: true, reason: 'ok' },
          { id: 'c2', pass: true, reason: 'ok' },
          { id: 'c3', pass: false, reason: 'minor' },
        ],
        summary: 'ok',
        inputTokens: 10,
        outputTokens: 10,
        settledMicros: 10_000,
        durationMs: 1_000,
        error: null,
      },
      error: null,
      ...overrides,
    });

    const configA = parseMatrixConfigSpec('agy-cli:gemini-4-neon-high');
    const configB = parseMatrixConfigSpec('claude-cli:claude-opus-5-5');
    const summaryA = aggregateConfigMetrics({
      config: configA,
      subDir: '/tmp/a',
      records: [
        makeRecord({ taskId: 'T6-badge-55' }),
        makeRecord({
          taskId: 'T7-badge-57',
          finalPhase: 'failed',
          terminalReason: 'provider-unavailable',
          resultFile: null,
          totalMs: 6_000,
          paidImageCalls: 0,
          settledImageMicros: 0,
          judge: null,
          plannerTurns: [
            {
              turnIndex: 1, role: 'planner', route: 'routine', startedAtMs: 0, durationMs: 5_000, model: null,
              proposalKind: null, explanation: null, summary: null, prompt: null, program: null, verdict: null,
              issues: [], metRequirementIds: [], unmetRequirementIds: [], targetRegionId: null, maskAssetId: null, inspectViewsCount: 0,
              error: 'agy-cli:binding-refused',
            },
          ],
        }),
      ],
    });
    expect(summaryA).toMatchObject({
      tasksRun: 2,
      intendedOutcomes: 1,
      judgeTasks: 1,
      judgePassedTasks: 1,
      rubricChecksPassed: 2,
      rubricChecksTotal: 3,
      criticJudgeAgreementPct: 100,
      paidImageCalls: 1,
      totalSpendUsd: 0.06,
      plannerTurns: 2,
      meanPlannerSecPerTurn: 4,
      criticTurns: 1,
      meanCriticSecPerTurn: 2,
      failuresByCause: { 'invalid-json': 1, 'provider-unavailable': 1 },
    });

    const layerProgramReview = {
      turnIndex: 2, role: 'critic' as const, route: 'critic', startedAtMs: 4_000, durationMs: 2_000, model: 'gemini-4-neon-high',
      proposalKind: 'layer-program-review', explanation: null, summary: null, prompt: null, program: null, verdict: 'clean',
      issues: [], metRequirementIds: [], unmetRequirementIds: [], targetRegionId: null, maskAssetId: null, inspectViewsCount: 0, error: null,
    };
    const failingJudge = { ...makeRecord({}).judge!, overallPass: false };
    const layerProgramSummary = aggregateConfigMetrics({
      config: configA,
      subDir: '/tmp/a',
      records: [makeRecord({
        layerProgramVerdict: { state: 'clean', doubts: [] },
        plannerTurns: [layerProgramReview, { ...layerProgramReview, turnIndex: 3, proposalKind: 'layer-program-rank', verdict: 'A' }],
        judge: failingJudge,
      })],
    });
    expect(layerProgramSummary).toMatchObject({ falseAccepts: 1, criticJudgeAgreementPct: 0 });
    expect(layerProgramSummary.criticJudgeCounts).toMatchObject({ 'critic-false-accept': 1, 'n/a-no-critic': 0 });

    const root = await mkdtemp(join(tmpdir(), 'engine-eval-matrix-'));
    try {
      await mkdir(join(root, configA.id, 'runs'), { recursive: true });
      await writeFile(join(root, configA.id, 'runs', 'T6-badge-55.json'), JSON.stringify(makeRecord({ taskId: 'T6-badge-55' })), 'utf8');
      const report = await buildMatrixComparisonReport({
        outRoot: root,
        configs: [configA, configB],
        exitCodes: { [configA.id]: 0, [configB.id]: 1 },
      });
      const md = formatMatrixMarkdown(report);
      expect(md).toContain('agy-cli-gemini-4-neon-high');
      expect(md).toContain('runner-exit-1: 1');
      await access(join(root, 'matrix-comparison.md'));
      await access(join(root, 'matrix-comparison.json'));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('forwards --planner-turn-timeout-sec, caps --task-timeout-sec, and reports repeat timings and blocked configs', async () => {
    const parsed = parseCliArgs([
      '--out', '/tmp/eval-out',
      '--planner-provider', 'agy-cli',
      '--planner-model', 'gemini-4-carbon-high',
      '--planner-turn-timeout-sec', '600',
      '--task-timeout-sec', '3600',
      '--budget-ledger', '/tmp/shared-ledger.json',
      '--budget-scope', 'agy-carbon',
    ]);
    expect(parsed).toMatchObject({
      plannerTurnTimeoutSec: 600,
      taskTimeoutSec: 1200,
      budgetLedgerPath: resolve('/tmp/shared-ledger.json'),
      budgetScope: 'agy-carbon',
    });
    const longArgs = buildManagedEngineArgs({
      port: 48750,
      dryRun: false,
      imageCostMicros: 1_500_000,
      plannerProvider: parsed.plannerProvider,
      plannerModel: parsed.plannerModel,
      plannerExecutable: null,
      modelServiceTier: null,
      plannerTurnTimeoutSec: parsed.plannerTurnTimeoutSec,
    });
    expect(longArgs).toEqual(expect.arrayContaining(['--planner-turn-timeout-sec', '600']));
    expect(longArgs).not.toContain('--task-timeout-sec');
    expect(parseCliArgs(['--out', '/tmp/x', '--task-timeout-sec', '87']).taskTimeoutSec).toBe(87);
    const defaultTaskArgs = buildManagedEngineArgs({
      port: 48750,
      dryRun: true,
      imageCostMicros: 1_500_000,
      plannerProvider: 'codex-cli',
      plannerModel: null,
      plannerExecutable: null,
      modelServiceTier: null,
      plannerTurnTimeoutSec: 600,
    });
    expect(defaultTaskArgs).toContain('--planner-turn-timeout-sec');
    expect(defaultTaskArgs).not.toContain('--task-timeout-sec');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--planner-turn-timeout-sec', '901'])).toThrow('--planner-turn-timeout-sec');

    const root = await mkdtemp(join(tmpdir(), 'engine-eval-matrix-repeats-'));
    try {
      const cfg = parseMatrixConfigSpec('agy-cli:gemini-4-carbon-high');
      const blockedCfg = { ...parseMatrixConfigSpec('claude-cli:claude-opus-5-5'), blockedReason: 'blocked: Claude Code sign-in expired' };
      await mkdir(join(root, cfg.id, 'runs'), { recursive: true });
      const baseRec: EvalTaskRunRecord = {
        schemaVersion: 1, runKey: 'T1-glass', taskId: 'T1-glass', runTag: null, category: 'glass', dryRun: false,
        startedAt: '2026-11-19T00:00:00.000Z', finishedAt: '2026-11-19T00:10:00.000Z', sourcePhoto: '/tmp/a.webp',
        sourceWidth: 100, sourceHeight: 100, workingWidth: 100, workingHeight: 100, prompt: 'Fix glass',
        approvedArea: 'engine-finds-it', paidCallCap: 3, imageHoldMicrosPerCall: 1_500_000,
        plannerProvider: 'agy-cli', plannerModel: 'gemini-4-carbon-high', modelServiceTier: null, plannerTurnTimeoutSec: 600,
        imageProvider: 'gemini', imageModel: 'gemini-nano-banana-2.1', finalPhase: 'ready', terminalReason: 'accepted',
        finalSummary: 'ok', deliveryBasis: 'accepted', selectedCandidateId: 'cand-1', resultFile: 'runs/T1-glass/result.png',
        resultWidth: 100, resultHeight: 100, sourceFile: 'runs/T1-glass/source.png', effectiveMaskFile: null,
        firstResultMs: 540_000, totalMs: 600_000, paidImageCalls: 1, settledImageMicros: 50_000, heldImageMicros: 0,
        modelCalls: 2, experimentsCount: 0, regionCallsCount: 1, wholePhotoPauses: [], autonomousAnswers: [], cappedReason: null,
        plannerTurns: [
          {
            turnIndex: 1, role: 'planner', route: 'routine', startedAtMs: 0, durationMs: 540_000, model: 'gemini-4-carbon-high',
            proposalKind: 'image-edit', explanation: null, summary: null, prompt: 'edit', program: null, verdict: null,
            issues: [], metRequirementIds: [], unmetRequirementIds: [], targetRegionId: null, maskAssetId: null, inspectViewsCount: 0, error: null,
          },
          {
            turnIndex: 2, role: 'critic', route: 'critic', startedAtMs: 550_000, durationMs: 40_000, model: 'gemini-4-carbon-high',
            proposalKind: 'critique', explanation: null, summary: 'accepted', prompt: null, program: null, verdict: 'accept',
            issues: [], metRequirementIds: [], unmetRequirementIds: [], targetRegionId: null, maskAssetId: null, inspectViewsCount: 0, error: null,
          },
        ],
        regions: [], experiments: [], imageEdits: [], deliveryGateResults: [], candidates: [], outsideChange: null,
        judge: { model: 'gemini-4-carbon', overallPass: false, checks: [{ id: 'c1', pass: false, reason: 'miss' }], summary: 'fail', inputTokens: 10, outputTokens: 10, settledMicros: 15_000, durationMs: 1_000, error: null },
        error: null,
      };
      const repeatRec: EvalTaskRunRecord = { ...baseRec, runKey: 'T1-glass__r2', runTag: 'r2', totalMs: 120_000, plannerTurns: [{ ...baseRec.plannerTurns[0]!, durationMs: 60_000 }] };
      await writeFile(join(root, cfg.id, 'runs', 'T1-glass.json'), JSON.stringify(baseRec), 'utf8');
      await writeFile(join(root, cfg.id, 'runs', 'T1-glass__r2.json'), JSON.stringify(repeatRec), 'utf8');
      const report = await buildMatrixComparisonReport({ outRoot: root, configs: [cfg, blockedCfg] });
      expect(report.tasks.map(t => t.taskId)).toEqual(['T1-glass', 'T1-glass__r2']);
      expect(report.configs[0]).toMatchObject({
        baselineTasksRun: 1,
        tasksRun: 2,
        falseAccepts: 1,
        longestTurnSec: 540,
        longestTurnRole: 'planner',
        longestTurnRunKey: 'T1-glass',
      });
      const md = formatMatrixMarkdown(report);
      expect(md).toContain('540s (planner, T1-glass)');
      expect(md).toContain('blocked: Claude Code sign-in expired');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('loopbackHttpFetch streams responses without undici headersTimeout and respects AbortSignal', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/slow') {
        setTimeout(() => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
        }, 50);
        return;
      }
      const chunks: Buffer[] = [];
      req.on('data', chunk => chunks.push(Buffer.from(chunk)));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json', 'X-Echo-Origin': String(req.headers.origin ?? '') });
        res.end(JSON.stringify({ method: req.method, body: Buffer.concat(chunks).toString('utf8') }));
      });
    });
    await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', () => resolveListen()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const res = await loopbackHttpFetch(`http://127.0.0.1:${port}/echo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'http://127.0.0.1:5173' },
        body: JSON.stringify({ hello: 'world' }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('x-echo-origin')).toBe('http://127.0.0.1:5173');
      expect(await res.json()).toEqual({ method: 'POST', body: '{"hello":"world"}' });

      const ac = new AbortController();
      const pending = loopbackHttpFetch(`http://127.0.0.1:${port}/slow`, { signal: ac.signal });
      ac.abort(new DOMException('aborted', 'AbortError'));
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    } finally {
      await new Promise<void>(resolveClose => server.close(() => resolveClose()));
    }
  });

  it('allows a 9-minute planner turn within the app task limit', async () => {
    const NINE_MIN_MS = 9 * 60_000;
    const options = parseCliArgs(['--out', '/tmp/x', '--task-timeout-sec', '3600']);
    const TASK_TIMEOUT_MS = options.taskTimeoutSec * 1000;
    const policy = createCodexCliRoutingPolicy();
    let observedDeadlineRemainingMs: number | null = null;
    const backend: GeneralImageWorkerBackend = {
      async status() {
        return {
          version: GENERAL_IMAGE_PROTOCOL,
          workerId: 'eval-timeout-worker',
          runtime: 'ready',
          provider: policy.plannerProvider,
          model: policy.routine.model,
          modelRouting: policy,
          providerReady: true,
          imageService: null,
        };
      },
      async propose(req, signal, deadlineAt) {
        observedDeadlineRemainingMs = deadlineAt === undefined ? null : deadlineAt - Date.now();
        await new Promise<void>((resolveWait, rejectWait) => {
          const timer = setTimeout(resolveWait, NINE_MIN_MS);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            rejectWait(new DOMException('aborted', 'AbortError'));
          }, { once: true });
        });
        return {
          proposal: {
            kind: 'layer-program-cannot-meet',
            layerId: null,
            reason: 'Canvas dimensions cannot be changed.',
            deliverBestDraft: false,
            summary: 'Cannot resize canvas.',
          },
          receipt: {
            taskId: req.taskId,
            intentEpoch: req.intentEpoch,
            policyId: policy.policyId,
            route: req.routing.route,
            model: policy.routine.model,
            reservedMicros: policy.routine.maxCostMicrosPerCall,
            usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
          },
        };
      },
      async imageEdit() {
        throw new Error('unused');
      },
    };
    const runner: GeneralImageComputeRunner = {
      available: async () => true,
      experiment: async () => { throw new Error('unused'); },
      cancel: async () => undefined,
    };
    const portProbe = createServer();
    await new Promise<void>(resolveListen => portProbe.listen(0, '127.0.0.1', () => resolveListen()));
    const addr = portProbe.address();
    const freePort = typeof addr === 'object' && addr ? addr.port : 54921;
    await new Promise<void>(resolveClose => portProbe.close(() => resolveClose()));

    const service = createGeneralImageWorkerService({
      backend,
      runner,
      port: freePort,
      origin: 'http://127.0.0.1:5173',
      taskTimeoutMs: TASK_TIMEOUT_MS,
      imageProviderTimeoutMs: 600_000,
    });
    await service.listen();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    const encoded = encodeGeneralImagePixels(4, 4, new Uint8Array(4 * 4 * 4).fill(255))!;
    const sourceAsset = { id: 'source', name: 'source.png', role: 'source' as const, ...encoded };
    const canvas = createQualificationCanvasStub(sourceAsset);
    let measuredTurnDurationMs = 0;
    const workerPort = {
      status: async (signal: AbortSignal) => {
        const res = await loopbackHttpFetch(`http://127.0.0.1:${freePort}/v1/status`, {
          headers: { Authorization: `Bearer ${service.token}`, Origin: 'http://127.0.0.1:5173' },
          signal,
        });
        expect(res.status).toBe(200);
        return await res.json();
      },
      propose: async (req: Parameters<GeneralImageWorkerBackend['propose']>[0], signal: AbortSignal) => {
        const t0 = Date.now();
        const res = await loopbackHttpFetch(`http://127.0.0.1:${freePort}/v1/turn`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${service.token}`,
            Origin: 'http://127.0.0.1:5173',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(req),
          signal,
        });
        expect(res.status).toBe(200);
        const json = await res.json();
        measuredTurnDurationMs = Date.now() - t0;
        return json;
      },
      experiment: async () => { throw new Error('unused'); },
      imageEdit: async () => { throw new Error('unused'); },
      cancel: async () => undefined,
    };
    const controller = createGeneralImageTaskController(workerPort, canvas.port, {
      taskTimeoutMs: TASK_TIMEOUT_MS,
      createTaskId: () => 'eval-9min-test',
    });
    try {
      expect(TASK_TIMEOUT_MS).toBe(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      const startPromise = controller.start({
        goal: 'Make the locker darker.',
        assets: [sourceAsset],
        binding: { documentId: 'doc-1', revision: 1, generation: 1 },
        sourceKey: null,
        sharePreviews: true,
        maxImageCostMicros: 0,
        maxModelCostMicros: 1_000_000,
      });
      // Let HTTP /v1/status and /v1/turn arrive at backend.propose before advancing the 9-minute timer.
      await vi.waitFor(() => {
        expect(observedDeadlineRemainingMs).not.toBeNull();
      }, { timeout: 2_000, interval: 10 });
      await vi.advanceTimersByTimeAsync(NINE_MIN_MS + 500);
      await startPromise;
      const snap = controller.getSnapshot();
      expect(snap.phase).toBe('unsupported');
      expect(snap.terminalReason).toBe('planner-unsupported');
      expect(measuredTurnDurationMs).toBeGreaterThanOrEqual(NINE_MIN_MS);
      expect(observedDeadlineRemainingMs).toBeGreaterThanOrEqual(TASK_TIMEOUT_MS - 5_000);
    } finally {
      vi.useRealTimers();
      controller.dispose();
      await service.close();
    }
  });

  it('classifies paid image call pricing basis across reported, estimated, not-billed, not-sent, and fail-closed receipts', () => {
    expect(classifyImagePricingBasis({ costStatus: 'actual' })).toBe('reported');
    expect(classifyImagePricingBasis({ costStatus: 'reported' })).toBe('reported');
    expect(classifyImagePricingBasis({ costStatus: 'reported', usageStatus: 'not-billed-provider-docs' })).toBe('not-billed');
    expect(classifyImagePricingBasis({ costStatus: 'upper-bound', usageStatus: 'estimated-failed-no-image' })).toBe('estimated');
    expect(classifyImagePricingBasis({ costStatus: 'upper-bound', usageStatus: 'unavailable' })).toBe('estimated');
    expect(classifyImagePricingBasis({ costStatus: 'upper-bound' })).toBe('estimated');
    expect(classifyImagePricingBasis(null, 'notSent')).toBe('not-sent');
    expect(classifyImagePricingBasis(null, 'sent')).toBe('fail-closed');
  });

  it('passes --critic-provider, --critic-model, and --critic-executable through bench CLI and parses planner=…,critic=… matrix specs', async () => {
    const parsed = parseCliArgs([
      '--out', '/tmp/eval-hybrid',
      '--planner-provider', 'codex-cli',
      '--planner-model', 'gpt-6.2-sol',
      '--model-service-tier', 'fast',
      '--critic-provider', 'agy-cli',
      '--critic-model', 'gemini-4-carbon',
      '--critic-executable', '/opt/agy',
      '--dry-run',
    ]);
    expect(parsed).toMatchObject({
      plannerProvider: 'codex-cli',
      plannerModel: 'gpt-6.2-sol',
      modelServiceTier: 'fast',
      criticProvider: 'agy-cli',
      criticModel: 'gemini-4-carbon',
      criticExecutable: '/opt/agy',
      dryRun: true,
    });
    const managed = buildManagedEngineArgs({
      port: 48752,
      dryRun: true,
      imageCostMicros: 1_500_000,
      plannerProvider: parsed.plannerProvider,
      plannerModel: parsed.plannerModel,
      plannerExecutable: null,
      criticProvider: parsed.criticProvider,
      criticModel: parsed.criticModel,
      criticExecutable: parsed.criticExecutable,
      modelServiceTier: parsed.modelServiceTier,
    });
    expect(managed).toEqual(expect.arrayContaining([
      '--planner-provider', 'codex-cli',
      '--planner-model', 'gpt-6.2-sol',
      '--critic-provider', 'agy-cli',
      '--critic-model', 'gemini-4-carbon',
      '--critic-executable', '/opt/agy',
      '--model-service-tier', 'fast',
    ]));
    expect(() => parseCliArgs(['--out', '/tmp/x', '--critic-provider', 'unknown'])).toThrow('--critic-provider');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--critic-executable', 'relative/agy'])).toThrow('--critic-executable');

    expect(parseMatrixConfigSpec('planner=codex-cli:gpt-6.2-sol:fast,critic=agy-cli:gemini-4-carbon')).toEqual({
      id: 'codex-cli-gpt-6.2-sol-fast-critic-agy-cli-gemini-4-carbon',
      label: 'codex-cli / gpt-6.2-sol (fast) | critic: agy-cli / gemini-4-carbon',
      plannerProvider: 'codex-cli',
      plannerModel: 'gpt-6.2-sol',
      modelServiceTier: 'fast',
      criticProvider: 'agy-cli',
      criticModel: 'gemini-4-carbon',
    });
    expect(parseMatrixConfigSpec('hybrid-sol-carbon=planner=codex-cli:gpt-6.2-sol:fast,critic=agy-cli:gemini-4-carbon')).toMatchObject({
      id: 'hybrid-sol-carbon',
      plannerProvider: 'codex-cli',
      plannerModel: 'gpt-6.2-sol',
      modelServiceTier: 'fast',
      criticProvider: 'agy-cli',
      criticModel: 'gemini-4-carbon',
    });
    expect(parseMatrixConfigSpec('id=my-hybrid,planner=codex-cli,critic=agy-cli:gemini-4-carbon')).toMatchObject({
      id: 'my-hybrid',
      plannerProvider: 'codex-cli',
      criticProvider: 'agy-cli',
      criticModel: 'gemini-4-carbon',
    });
    for (const bad of [
      'critic=agy-cli:gemini-4-carbon',
      'planner=codex-cli,critic=bad-provider:m',
      'planner=codex-cli,other=foo',
      'planner=codex-cli:gpt-6.2-sol:fast,critic=codex-cli:gpt-6.1-sol:default',
    ]) {
      expect(() => parseMatrixConfigSpec(bad), bad).toThrow();
    }

    const hybridCfg = parseMatrixConfigSpec('hybrid=planner=codex-cli:gpt-6.2-sol:fast,critic=agy-cli:gemini-4-carbon');
    const summary = aggregateConfigMetrics({
      config: hybridCfg,
      subDir: '/tmp/hybrid',
      records: [],
    });
    expect(summary).toMatchObject({
      plannerProvider: 'codex-cli',
      criticProvider: 'agy-cli',
      observedCriticModel: 'gemini-4-carbon',
    });
    const md = formatMatrixMarkdown({ generatedAt: '2026-11-20T00:00:00.000Z', configs: [summary], tasks: [] });
    expect(md).toContain('codex-cli/gpt-6.2-sol (fast) + critic:agy-cli/gemini-4-carbon');
  });

  it('formats model-turn refusal causes and flags Antigravity quota-blocked runs', () => {
    const err = new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:exit', 'provider-rate-limited');
    const formatted = formatModelTurnError(err);
    expect(formatted).toBe('provider-refused/provider-rate-limited: agy-cli:process:exit');
    const quota = detectAgyQuotaBlock({
      runKey: 'T1-glass',
      plannerTurns: [{
        turnIndex: 3,
        role: 'critic',
        route: 'critic',
        startedAtMs: 0,
        durationMs: 1000,
        provider: 'agy-cli',
        model: null,
        usage: null,
        proposalKind: null,
        explanation: null,
        summary: null,
        prompt: null,
        program: null,
        verdict: null,
        issues: [],
        metRequirementIds: [],
        unmetRequirementIds: [],
        targetRegionId: null,
        maskAssetId: null,
        inspectViewsCount: 0,
        error: formatted,
      }],
    });
    expect(quota).toContain('quota-blocked');
    expect(quota).toContain('provider-rate-limited');
    expect(detectAgyQuotaBlock({ runKey: 'T1-glass', plannerTurns: [] })).toBeNull();
  });

  it('validates optional referencePhotoPaths and builds disclosed approvedImageReferences matching the Send card', () => {
    const baseTask = {
      id: 'T-ref',
      category: 'composite',
      photoPaths: ['composites/warehouse-lockers-composite.webp'],
      referencePhotoPaths: ['reference/lockers-see-through-4tier-3wide-new-logo.png'],
      prompt: 'Ground the lockers',
      approvedArea: 'engine-finds-it',
      cropBoxes: [{ label: 'crop', x: 0, y: 0, width: 10, height: 10 }],
      paidCallCap: 3,
      rubric: [
        { id: 'c1', check: 'Check 1' },
        { id: 'c2', check: 'Check 2' },
        { id: 'c3', check: 'Check 3' },
      ],
    };
    const parsed = parseEvalTaskFile({ version: 1, defaultPhotoRoot: '/tmp', tasks: [baseTask] });
    expect(parsed.tasks[0]?.referencePhotoPaths).toEqual(['reference/lockers-see-through-4tier-3wide-new-logo.png']);
    expect(() => parseEvalTaskFile({
      version: 1,
      defaultPhotoRoot: '/tmp',
      tasks: [{ ...baseTask, referencePhotoPaths: [] }],
    })).toThrow(/referencePhotoPaths/);

    const encoded = encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(180))!;
    const refAsset = { id: 'reference-1', name: 'lockers-see-through-4tier-3wide-new-logo.png', role: 'reference' as const, ...encoded };
    const geminiService = { provider: 'gemini' as const, model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'v1' };
    const openaiService = { provider: 'openai' as const, model: 'gpt-image-1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'v1' };

    expect(buildDisclosedEvalReferences([refAsset], geminiService, false)).toEqual([
      {
        assetId: 'reference-1',
        purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
        disclosed: true,
      },
    ]);
    expect(buildDisclosedEvalReferences([refAsset], geminiService, true)).toEqual([]);
    expect(buildDisclosedEvalReferences([refAsset], openaiService, false)).toEqual([]);
    expect(buildDisclosedEvalReferences([refAsset], null, false)).toEqual([]);
  });

  it('extracts sanitized upstreamFailure from not-billed GeneralImageImageServiceError receipts', () => {
    const upstreamFailure = Object.freeze({
      httpStatus: 200,
      finishReason: 'IMAGE_OTHER',
      blockReason: 'IMAGE_SAFETY',
      message: 'Blocked by policy.',
    });
    const err = new GeneralImageImageServiceError('content', 'sent', undefined, undefined, {
      chargedMicros: 0,
      costStatus: 'reported',
      reservedMicros: 1_500_000,
      usageStatus: 'not-billed-provider-docs',
      upstreamFailure,
    });
    expect(extractImageEditUpstreamFailure(err)).toEqual(upstreamFailure);
    expect(extractImageEditUpstreamFailure(new GeneralImageImageServiceError('unknown', 'sent'))).toBeNull();
    expect(extractImageEditUpstreamFailure(new Error('plain'))).toBeNull();
  });

  it('stops image reservations on the first CLI model or judge usage refusal', async () => {
    const quota = createEvalQuotaStop();
    const tracker = new EvalBudgetTracker({ budgetMicros: 4_000_000 });
    const reservation = { taskRunId: 'other-worker', kind: 'image-edit' as const, holdMicros: 500_000 };
    quota.observeModel('unrelated', 'codex-cli', new GeneralImageModelTurnError('invalid-proposal'));
    expect(quota.block()).toBeNull();
    const active = await quota.reserve(tracker, reservation, false);
    quota.observeModel('critic-task', 'codex-cli', new GeneralImageModelTurnError('provider-refused', null, null, 'provider-rate-limited'));
    quota.observeJudge('judge-task', 'codex-cli', null);
    await expect(quota.reserve(tracker, reservation, true)).rejects.toThrow('codex-cli reported a model usage, billing or rate limit on critic-task');
    expect(quota.block()).toMatchObject({ runKey: 'critic-task', status: null });
    await tracker.settleAtomic(active, 50_000);
    expect(tracker.heldMicros()).toBe(0);
    expect(tracker.settledMicros()).toBe(50_000);
  });

  it('stops new OpenAI sends on sent HTTP 402 or 429 and releases reservations caught before dispatch', async () => {
    for (const [kind, status] of [['billing', 402], ['rate', 429]] as const) {
      const quota = createEvalQuotaStop();
      const tracker = new EvalBudgetTracker({ budgetMicros: 6_000_000 });
      const reservation = { taskRunId: 'T1-glass', kind: 'image-edit' as const, holdMicros: 500_000, taskImageCap: 3 };
      quota.observeImage('unsent', 'openai', new GeneralImageImageServiceError(kind, 'notSent'));
      quota.observeImage('unknown', 'openai', new GeneralImageImageServiceError(kind, 'unknown'));
      quota.observeImage('server-error', 'openai', new GeneralImageImageServiceError('unknown', 'sent', undefined, 'upstream-temporary'));
      expect(quota.block()).toBeNull();

      const dispatched = await quota.reserve(tracker, reservation, false);
      const racing = quota.reserve(tracker, { ...reservation, taskRunId: 'T2-composite' }, true);
      quota.observeImage('T1-glass', 'openai', new GeneralImageImageServiceError(kind, 'sent'));
      quota.observeImage('later', 'openai', new GeneralImageImageServiceError(kind, 'sent'));
      await expect(racing).rejects.toThrow(`HTTP ${status}`);
      await expect(quota.reserve(tracker, reservation, false)).rejects.toThrow(`HTTP ${status}`);
      expect(quota.block()).toMatchObject({ runKey: 'T1-glass', status });
      expect(tracker.heldMicros()).toBe(500_000);
      await tracker.settleFailClosedAtomic(dispatched);
      expect(tracker.settledMicros()).toBe(500_000);
    }
  });

  it('stops scoring on an individual variant overcharge even if the batch settles below its hold', async () => {
    const quota = createEvalQuotaStop(true);
    const tracker = new EvalBudgetTracker({ budgetMicros: 6_000_000 });
    const batch = { taskRunId: 'batch', kind: 'image-variants' as const, holdMicros: 1_500_000, callWeight: 3 };
    const active = await quota.reserve(tracker, batch, false);
    quota.observeVariantCharge('batch', { retainedMicros: 500_000 }, 500_000);
    expect(quota.block()).toBeNull();
    quota.observeVariantCharge('batch', {
      retainedMicros: 500_000,
      actual: { chargedMicros: 500_001, costStatus: 'actual', reservedMicros: 500_000 },
    }, 500_000);
    await expect(quota.reserve(tracker, batch, true)).rejects.toThrow('charge above its reservation');
    await tracker.settleAtomic(active, 600_001);
    expect(tracker.settledMicros()).toBe(600_001);
  });

  it('stops the opt-in comparison on the first provider refusal without treating a repair or local limit as a refusal', async () => {
    const flag = parseCliArgs(['--out', '/tmp/eval', '--stop-on-provider-refusal']).stopOnProviderRefusal;
    const stop = createEvalQuotaStop(false, flag);
    stop.observeModel('repair', 'agy-cli', new GeneralImageModelTurnError('invalid-proposal'));
    stop.observeModel('local', 'agy-cli', new GeneralImageModelTurnError('provider-refused', null, null, 'call-over-limit'));
    stop.observeImage('local-image', 'openai', new GeneralImageImageServiceError('input', 'notSent'));
    expect(stop.block()).toBeNull();
    stop.observeModel('first', 'agy-cli', new GeneralImageModelTurnError('provider-refused', null, null, 'provider-auth'));
    stop.observeJudgeProcessFailure('later', 'codex-cli', 'exit');
    expect(stop.block()).toMatchObject({ runKey: 'first', status: null, kind: 'provider-refusal' });
    await expect(stop.reserve(new EvalBudgetTracker({ budgetMicros: 6_000_000 }), {
      taskRunId: 'next', kind: 'image-edit', holdMicros: 500_000,
    }, true)).rejects.toThrow('agy-cli refused a model turn on first');
  });

  it('stops the opt-in comparison on a sent image rejection or judge process failure', () => {
    const image = createEvalQuotaStop(false, true);
    image.observeImage('image', 'openai', new GeneralImageImageServiceError('input', 'sent'));
    expect(image.block()).toMatchObject({ runKey: 'image', kind: 'provider-refusal' });
    const judge = createEvalQuotaStop(false, true);
    judge.observeJudgeProcessFailure('judge', 'codex-cli', 'exit');
    expect(judge.block()).toMatchObject({ runKey: 'judge', kind: 'provider-refusal' });
    const unavailable = createEvalQuotaStop(false, true);
    unavailable.observeModel('planner', 'agy-cli', new GeneralImageModelTurnError('model-provider-unavailable'));
    expect(unavailable.block()).toMatchObject({ runKey: 'planner', kind: 'provider-refusal' });
  });
});

describe('parallel bench execution, atomic budget cap, failure recovery, and report determinism', () => {
  it.each([false, true])('qualifies every worker before task dispatch (startup fails: %s)', async fails => {
    const events: string[] = [];
    const startWorker = async (slot: number) => {
      events.push(`start:${slot}`);
      if (fails && slot === 1) throw new Error('SAM unavailable');
      events.push(`ready:${slot}`);
      return { slot };
    };
    const queue = runTaskQueue({
      items: ['T1', 'T2'],
      concurrency: 2,
      requireAllWorkers: parseCliArgs(['--out', '/tmp/eval', '--require-ready-workers']).requireReadyWorkers,
      startWorker,
      closeWorker: async worker => { events.push(`close:${worker.slot}`); },
      runItem: async (_, item) => { events.push(`run:${item}`); return item; },
    });
    if (fails) {
      await expect(queue).rejects.toThrow('failed readiness before task dispatch: Error: SAM unavailable');
      expect(events).toEqual(['start:0', 'ready:0', 'start:1', 'close:0']);
    } else {
      const result = await queue;
      expect(result.results).toEqual(['T1', 'T2']);
      expect(events.slice(0, 6)).toEqual(['start:0', 'ready:0', 'start:1', 'ready:1', 'run:T1', 'run:T2']);
      expect(events.slice(6).sort()).toEqual(['close:0', 'close:1']);
    }
  });

  it('enforces one shared hard budget cap atomically across racing trackers and OS processes without overspending', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'engine-eval-budget-race-'));
    let scriptDir: string | null = null;
    try {
      // 1. In-process race across 8 independent EvalBudgetTracker instances sharing one ledger file.
      const inProcLedger = join(dir, 'in-proc-ledger.json');
      const capMicros = 3_000_000;
      const holdMicros = 1_000_000;
      const trackers = await Promise.all(
        Array.from({ length: 8 }, () => EvalBudgetTracker.open(inProcLedger, capMicros)),
      );
      let maxObservedAccounted = 0;
      const inProcOutcomes = await Promise.all(
        trackers.map(async (tracker, idx) => {
          try {
            const callId = await tracker.reserveAtomic({
              taskRunId: `T-race-${String(idx)}`,
              kind: 'image-edit',
              holdMicros,
              taskImageCap: 3,
            });
            const snap = tracker.snapshot();
            maxObservedAccounted = Math.max(maxObservedAccounted, snap.settledMicros + snap.heldMicros);
            await new Promise(resolveWait => setTimeout(resolveWait, 20));
            const actual = idx % 2 === 0 ? 850_000 : 1_000_000;
            await tracker.settleAtomic(callId, actual, `settled-${String(idx)}`);
            return { granted: true as const, actual };
          } catch (error) {
            expect(error).toBeInstanceOf(EvalBudgetExceededError);
            return { granted: false as const, actual: 0 };
          }
        }),
      );
      const grantedInProc = inProcOutcomes.filter(o => o.granted);
      expect(grantedInProc).toHaveLength(3);
      expect(maxObservedAccounted).toBeLessThanOrEqual(capMicros);
      const finalInProc = await EvalBudgetTracker.open(inProcLedger, capMicros);
      expect(finalInProc.heldMicros()).toBe(0);
      expect(finalInProc.settledMicros()).toBe(grantedInProc.reduce((sum, o) => sum + o.actual, 0));
      expect(finalInProc.settledMicros()).toBeLessThanOrEqual(capMicros);

      // 2. Real cross-process race: 6 independent OS processes racing to reserve from one shared ledger file.
      const crossProcLedger = join(dir, 'cross-proc-ledger.json');
      // Node 26 dropped --experimental-transform-types and its built-in strip-only mode rejects
      // budget.ts parameter properties, so each worker runs through the repo's vite-node runner.
      // vite-node only serves files under the project root, hence the git-ignored .tmp/ script dir.
      await mkdir(resolve(process.cwd(), '.tmp'), { recursive: true });
      scriptDir = await mkdtemp(resolve(process.cwd(), '.tmp', 'engine-eval-budget-race-'));
      const workerScript = join(scriptDir, 'race-worker.mts');
      const viteNodeCli = resolve(process.cwd(), 'node_modules/vite-node/vite-node.mjs');
      const budgetModulePath = resolve(process.cwd(), 'scripts/engine-eval/budget.ts');
      await writeFile(
        workerScript,
        [
          `import { EvalBudgetExceededError, EvalBudgetTracker } from ${JSON.stringify(budgetModulePath)};`,
          'const ledgerPath = process.argv[2]!;',
          'const workerId = process.argv[3]!;',
          'const cap = Number(process.argv[4]!);',
          'const hold = Number(process.argv[5]!);',
          'const tracker = await EvalBudgetTracker.open(ledgerPath, cap);',
          'let granted = 0;',
          'let blocked = 0;',
          'let peak = 0;',
          'for (let attempt = 0; attempt < 2; attempt += 1) {',
          '  try {',
          '    const callId = await tracker.reserveAtomic({ taskRunId: `proc-${workerId}`, kind: "image-edit", holdMicros: hold, taskImageCap: 3 });',
          '    const snap = tracker.snapshot();',
          '    peak = Math.max(peak, snap.settledMicros + snap.heldMicros);',
          '    granted += 1;',
          '    await new Promise(r => setTimeout(r, 35));',
          '    await tracker.settleAtomic(callId, hold, `proc-${workerId}-attempt-${attempt}`);',
          '  } catch (err) {',
          '    if (err instanceof EvalBudgetExceededError) { blocked += 1; } else { throw err; }',
          '  }',
          '}',
          'process.stdout.write(JSON.stringify({ workerId, granted, blocked, peak }) + "\\n");',
        ].join('\n') + '\n',
        'utf8',
      );

      const spawnChild = (id: number) =>
        new Promise<{ workerId: string; granted: number; blocked: number; peak: number }>((resolveChild, rejectChild) => {
          const child = spawn(
            process.execPath,
            [viteNodeCli, workerScript, crossProcLedger, String(id), String(capMicros), String(holdMicros)],
            { cwd: process.cwd(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
          );
          let stdout = '';
          let stderr = '';
          child.stdout.on('data', chunk => { stdout += String(chunk); });
          child.stderr.on('data', chunk => { stderr += String(chunk); });
          child.once('error', rejectChild);
          child.once('close', code => {
            if (code !== 0) {
              rejectChild(new Error(`race-worker ${String(id)} exited ${String(code)}: ${stderr}`));
              return;
            }
            const lastLine = stdout.trim().split('\n').pop() ?? '';
            resolveChild(JSON.parse(lastLine) as { workerId: string; granted: number; blocked: number; peak: number });
          });
        });

      const childResults = await Promise.all(Array.from({ length: 6 }, (_, idx) => spawnChild(idx)));
      const totalGranted = childResults.reduce((sum, r) => sum + r.granted, 0);
      const totalBlocked = childResults.reduce((sum, r) => sum + r.blocked, 0);
      const maxChildPeak = Math.max(...childResults.map(r => r.peak));
      expect(totalGranted).toBe(3);
      expect(totalBlocked).toBe(9);
      expect(maxChildPeak).toBeLessThanOrEqual(capMicros);

      const finalCross = await EvalBudgetTracker.open(crossProcLedger, capMicros);
      expect(finalCross.heldMicros()).toBe(0);
      expect(finalCross.settledMicros()).toBe(3_000_000);
      expect(finalCross.settledMicros()).toBeLessThanOrEqual(capMicros);
      expect(finalCross.snapshot().entries).toHaveLength(3);
      // Lock file is cleaned up after release.
      await expect(access(`${crossProcLedger}.lock`)).rejects.toThrow();

      // 3. Corrupt ledger fails closed instead of resetting cumulative spend to 0.
      const corruptLedger = join(dir, 'corrupt-ledger.json');
      await writeFile(corruptLedger, '{not-valid-json', 'utf8');
      await expect(EvalBudgetTracker.open(corruptLedger, capMicros)).rejects.toThrow(/Unreadable budget ledger/);
    } finally {
      await rm(dir, { recursive: true, force: true });
      if (scriptDir) await rm(scriptDir, { recursive: true, force: true });
    }
  }, 30_000);

  it('completes the entire queue when a worker fails at startup or crashes mid-task, and fails if all workers die', async () => {
    // 1. Startup failure on slot 1: surviving slots 0 and 2 drain all 6 tasks in canonical result order.
    const items = ['T1', 'T2', 'T3', 'T4', 'T5', 'T6'];
    const closedStartupSlots: number[] = [];
    const startupRes = await runTaskQueue<string, { slot: number }, string>({
      items,
      concurrency: 3,
      startWorker: async slot => {
        if (slot === 1) throw new Error('worker-1 failed to bind port');
        return { slot };
      },
      closeWorker: async worker => {
        closedStartupSlots.push(worker.slot);
      },
      runItem: async (worker, item) => {
        await new Promise(resolveWait => setTimeout(resolveWait, 10));
        return `${item}@w${String(worker.slot)}`;
      },
    });
    expect(startupRes.completedCount).toBe(6);
    expect(startupRes.itemErrors.size).toBe(0);
    expect(startupRes.workerFailures).toHaveLength(1);
    expect(startupRes.workerFailures[0]).toMatchObject({ slot: 1, stage: 'startup' });
    expect(startupRes.results.map(r => r?.split('@')[0])).toEqual(items);
    expect(closedStartupSlots.sort()).toEqual([0, 2]);

    // 2. Mid-task crash on slot 1 while slot 0 is waiting on an otherwise-empty queue: interrupted item is re-queued and completed.
    const closedCrashSlots: number[] = [];
    const midCrashRes = await runTaskQueue<string, { slot: number }, string>({
      items: ['A', 'B'],
      concurrency: 2,
      startWorker: async slot => ({ slot }),
      closeWorker: async worker => {
        closedCrashSlots.push(worker.slot);
      },
      runItem: async (worker, item) => {
        if (worker.slot === 1) {
          // Wait longer than slot 0 so slot 0 enters the idle wait state before slot 1 crashes.
          await new Promise(resolveWait => setTimeout(resolveWait, 40));
          throw new Error(`worker-1 crashed during ${item}`);
        }
        await new Promise(resolveWait => setTimeout(resolveWait, 5));
        return `ok:${item}:w${String(worker.slot)}`;
      },
    });
    expect(midCrashRes.completedCount).toBe(2);
    expect(midCrashRes.itemErrors.size).toBe(0);
    expect(midCrashRes.workerFailures).toHaveLength(1);
    expect(midCrashRes.workerFailures[0]).toMatchObject({ slot: 1, stage: 'task' });
    expect(midCrashRes.results).toEqual(['ok:A:w0', 'ok:B:w0']);
    expect(closedCrashSlots.sort()).toEqual([0, 1]);

    // 3. All workers failing at startup throws rather than hanging or silently skipping items.
    await expect(
      runTaskQueue<string, { slot: number }, string>({
        items: ['T1', 'T2'],
        concurrency: 2,
        startWorker: async slot => {
          throw new Error(`slot-${String(slot)}-dead`);
        },
        closeWorker: async () => undefined,
        runItem: async () => 'unreachable',
      }),
    ).rejects.toThrow(/All 2 worker\(s\) failed/);
  });

  it('produces byte-identical sheets, summaries, comparisons, and matrix reports at concurrency 4 vs concurrency 1 even when tasks finish out of order', async () => {
    const root = await mkdtemp(join(tmpdir(), 'engine-eval-determinism-'));
    try {
      const tasksPath = join(root, 'tasks.json');
      const fixtureTasks = [
        { id: 'T1-det', category: 'color-variant', rgb: [120, 130, 140] as const, totalMs: 4_000, calls: 1, pass: true },
        { id: 'T2-det', category: 'composite', rgb: [140, 150, 160] as const, totalMs: 6_500, calls: 2, pass: false },
        { id: 'T3-det', category: 'overlay-text', rgb: [160, 170, 180] as const, totalMs: 3_200, calls: 1, pass: true },
        { id: 'T4-det', category: 'old-badge', rgb: [180, 190, 200] as const, totalMs: 2_100, calls: 0, pass: true },
      ];
      await writeFile(
        tasksPath,
        JSON.stringify({
          version: 1,
          defaultPhotoRoot: root,
          tasks: fixtureTasks.map(t => ({
            id: t.id,
            category: t.category,
            photoPaths: [`${t.id}.png`],
            prompt: `Fix ${t.id}`,
            approvedArea: 'engine-finds-it',
            evaluationTargetBoxes: [{ x: 0, y: 0, width: 4, height: 4 }],
            cropBoxes: [{ label: 'roi', x: 0, y: 0, width: 4, height: 4 }],
            paidCallCap: 3,
            rubric: [
              { id: 'c1', check: 'Check 1' },
              { id: 'c2', check: 'Check 2' },
              { id: 'c3', check: 'Check 3' },
            ],
          })),
        }),
        'utf8',
      );

      const makeSolid = (r: number, g: number, b: number) => {
        const data = new Uint8Array(8 * 8 * 4);
        for (let i = 0; i < 64; i += 1) {
          data[i * 4] = r;
          data[i * 4 + 1] = g;
          data[i * 4 + 2] = b;
          data[i * 4 + 3] = 255;
        }
        return { width: 8, height: 8, data };
      };

      interface FixtureRunSpec {
        readonly runKey: string;
        readonly taskId: string;
        readonly runTag: string | null;
        readonly category: EvalTaskRunRecord['category'];
        readonly rgb: readonly [number, number, number];
        readonly totalMs: number;
        readonly calls: number;
        readonly pass: boolean;
        readonly finishDelayMs: number;
      }

      const runSpecs: readonly FixtureRunSpec[] = [
        ...fixtureTasks.map((t, idx) => ({
          runKey: t.id,
          taskId: t.id,
          runTag: null,
          category: t.category as EvalTaskRunRecord['category'],
          rgb: t.rgb,
          totalMs: t.totalMs,
          calls: t.calls,
          pass: t.pass,
          finishDelayMs: (fixtureTasks.length + 1 - idx) * 20,
        })),
        {
          runKey: 'T1-det__r2',
          taskId: 'T1-det',
          runTag: 'r2',
          category: 'color-variant',
          rgb: [122, 132, 142] as const,
          totalMs: 4_200,
          calls: 1,
          pass: true,
          finishDelayMs: 5,
        },
      ];

      const executeFixtureRun = async (outDir: string, concurrency: number): Promise<string[]> => {
        const completionOrder: string[] = [];
        await mkdir(join(outDir, 'runs'), { recursive: true });
        await runTaskQueue<FixtureRunSpec, { slot: number }, EvalTaskRunRecord>({
          items: runSpecs,
          concurrency,
          startWorker: async slot => ({ slot }),
          closeWorker: async () => undefined,
          runItem: async (_worker, spec) => {
            await new Promise(resolveWait => setTimeout(resolveWait, spec.finishDelayMs));
            const runDir = join(outDir, 'runs', spec.runKey);
            await mkdir(runDir, { recursive: true });
            await writePngRgba(join(runDir, 'source.png'), makeSolid(90, 90, 90));
            await writePngRgba(join(runDir, 'result.png'), makeSolid(spec.rgb[0], spec.rgb[1], spec.rgb[2]));
            const record: EvalTaskRunRecord = {
              schemaVersion: 1,
              runKey: spec.runKey,
              taskId: spec.taskId,
              runTag: spec.runTag,
              category: spec.category,
              dryRun: false,
              startedAt: '2026-11-20T00:00:00.000Z',
              finishedAt: '2026-11-20T00:00:10.000Z',
              sourcePhoto: join(root, `${spec.taskId}.png`),
              sourceWidth: 8,
              sourceHeight: 8,
              workingWidth: 8,
              workingHeight: 8,
              prompt: `Fix ${spec.taskId}`,
              approvedArea: 'engine-finds-it',
              paidCallCap: 3,
              imageHoldMicrosPerCall: 1_500_000,
              plannerProvider: 'agy-cli',
              plannerModel: 'gemini-4-carbon',
              criticProvider: 'agy-cli',
              criticModel: 'gemini-4-carbon',
              modelServiceTier: null,
              imageProvider: 'gemini',
              imageModel: 'gemini-nano-banana-2.1',
              finalPhase: 'ready',
              terminalReason: 'accepted',
              finalSummary: `done ${spec.runKey}`,
              deliveryBasis: 'accepted',
              selectedCandidateId: 'cand-1',
              resultFile: `runs/${spec.runKey}/result.png`,
              resultWidth: 8,
              resultHeight: 8,
              sourceFile: `runs/${spec.runKey}/source.png`,
              effectiveMaskFile: null,
              firstResultMs: Math.round(spec.totalMs / 2),
              totalMs: spec.totalMs,
              paidImageCalls: spec.calls,
              settledImageMicros: spec.calls * 50_000,
              heldImageMicros: 0,
              modelCalls: 2,
              experimentsCount: 0,
              regionCallsCount: 1,
              wholePhotoPauses: [],
              autonomousAnswers: [],
              cappedReason: null,
              plannerTurns: [
                {
                  turnIndex: 1, role: 'planner', route: 'routine', startedAtMs: 0, durationMs: 1_500,
                  provider: 'agy-cli', model: 'gemini-4-carbon', proposalKind: 'image-edit', explanation: 'edit',
                  summary: null, prompt: 'edit', program: null, verdict: null, issues: [], metRequirementIds: [],
                  unmetRequirementIds: [], targetRegionId: null, maskAssetId: null, inspectViewsCount: 0, error: null,
                },
                {
                  turnIndex: 2, role: 'critic', route: 'critic', startedAtMs: 1_500, durationMs: 1_000,
                  provider: 'agy-cli', model: 'gemini-4-carbon', proposalKind: 'critique', explanation: null,
                  summary: spec.pass ? 'clean' : 'needs work', prompt: null, program: null,
                  verdict: spec.pass ? 'accept' : 'revise', issues: [], metRequirementIds: [],
                  unmetRequirementIds: [], targetRegionId: null, maskAssetId: null, inspectViewsCount: 0, error: null,
                },
              ],
              regions: [],
              experiments: [],
              imageEdits: [],
              deliveryGateResults: [],
              candidates: [],
              outsideChange: null,
              judge: {
                model: 'gemini-4-carbon',
                overallPass: spec.pass,
                checks: [
                  { id: 'c1', pass: spec.pass, reason: 'ok' },
                  { id: 'c2', pass: true, reason: 'ok' },
                  { id: 'c3', pass: true, reason: 'ok' },
                ],
                summary: spec.pass ? 'pass' : 'fail',
                inputTokens: 100,
                outputTokens: 20,
                settledMicros: 15_000,
                durationMs: 500,
                error: null,
              },
              error: null,
            };
            await writeFile(join(outDir, 'runs', `${spec.runKey}.json`), JSON.stringify(record, null, 2) + '\n', 'utf8');
            completionOrder.push(spec.runKey);
            return record;
          },
        });
        await buildAllSheetsAndSummary({ outRoot: outDir, tasksPath });
        return completionOrder;
      };

      const cfg = parseMatrixConfigSpec('agy-carbon=agy-cli:gemini-4-carbon');
      const out1Root = join(root, 'matrix-c1');
      const out4Root = join(root, 'matrix-c4');
      const sub1 = join(out1Root, cfg.id);
      const sub4 = join(out4Root, cfg.id);

      const order1 = await executeFixtureRun(sub1, 1);
      const order4 = await executeFixtureRun(sub4, 4);
      // Confirm concurrency 4 actually completed out of canonical task order.
      expect(order1).toEqual(['T1-det', 'T2-det', 'T3-det', 'T4-det', 'T1-det__r2']);
      expect(order4).not.toEqual(order1);

      // Summary markdown, JSON, and every rendered contact sheet PNG must match byte-for-byte.
      expect(await readFile(join(sub4, 'sheets/summary.md'), 'utf8')).toBe(await readFile(join(sub1, 'sheets/summary.md'), 'utf8'));
      expect(await readFile(join(sub4, 'sheets/summary.json'), 'utf8')).toBe(await readFile(join(sub1, 'sheets/summary.json'), 'utf8'));
      for (const spec of runSpecs) {
        const png1 = await readFile(join(sub1, `sheets/${spec.runKey}-sheet.png`));
        const png4 = await readFile(join(sub4, `sheets/${spec.runKey}-sheet.png`));
        expect(png4.equals(png1)).toBe(true);
      }

      // Matrix comparison report and formatted markdown must match identically (ignoring generatedAt and outRoot path).
      const report1 = await buildMatrixComparisonReport({ outRoot: out1Root, configs: [cfg], exitCodes: { [cfg.id]: 0 } });
      const report4 = await buildMatrixComparisonReport({ outRoot: out4Root, configs: [cfg], exitCodes: { [cfg.id]: 0 } });
      expect(report4.configs.map(({ subDir: _s, ...rest }) => rest)).toEqual(
        report1.configs.map(({ subDir: _s, ...rest }) => rest),
      );
      expect(report4.tasks).toEqual(report1.tasks);
      const fixedTs = '2026-11-20T00:00:00.000Z';
      expect(formatMatrixMarkdown({ ...report4, generatedAt: fixedTs })).toBe(formatMatrixMarkdown({ ...report1, generatedAt: fixedTs }));

      // Side-by-side comparison outputs must also match byte-for-byte in task order.
      const cmpOut1 = join(root, 'cmp-c1');
      const cmpOut4 = join(root, 'cmp-c4');
      await buildComparisonSheetsAndMetrics({ baselineDir: sub1, combinedDir: sub1, outRoot: cmpOut1, tasksPath });
      await buildComparisonSheetsAndMetrics({ baselineDir: sub1, combinedDir: sub4, outRoot: cmpOut4, tasksPath });
      expect(await readFile(join(cmpOut4, 'sheets/compare.json'), 'utf8')).toBe(await readFile(join(cmpOut1, 'sheets/compare.json'), 'utf8'));
      for (const spec of runSpecs) {
        const cmpPng1 = await readFile(join(cmpOut1, `sheets/${spec.runKey}-compare.png`));
        const cmpPng4 = await readFile(join(cmpOut4, `sheets/${spec.runKey}-compare.png`));
        expect(cmpPng4.equals(cmpPng1)).toBe(true);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('parses --concurrency/--repeat-only, allocates distinct ports, routes concurrent Bearer tokens to distinct worker ports, and stops all workers on abort', async () => {
    const parsedDefault = parseCliArgs(['--out', '/tmp/eval-c1']);
    expect(parsedDefault.concurrency).toBe(1);
    expect(parsedDefault.repeatOnly).toBeNull();
    expect(parsedDefault.repeatTag).toBe('r2');

    const parsedParallel = parseCliArgs([
      '--out', '/tmp/eval-c4',
      '--concurrency', '4',
      '--port', '48920',
      '--repeat-only', 'T1-glass,T3-mailbox-text-02',
      '--repeat-tag', 'r3',
    ]);
    expect(parsedParallel.concurrency).toBe(4);
    expect(parsedParallel.repeatOnly).toEqual(['T1-glass', 'T3-mailbox-text-02']);
    expect(parsedParallel.repeatTag).toBe('r3');

    expect(() => parseCliArgs(['--out', '/tmp/x', '--concurrency', '0'])).toThrow('--concurrency');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--concurrency', '17'])).toThrow('--concurrency');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--concurrency', '2', '--attach', `http://127.0.0.1:48732#${'a'.repeat(64)}`])).toThrow('--attach');

    expect(allocateWorkerPorts(48732, 1)).toEqual([48732]);
    expect(allocateWorkerPorts(48731, 3)).toEqual([48731, 48733, 48734]);
    expect(() => allocateWorkerPorts(65535, 2)).toThrow('65535');

    // Token-keyed loopback port router isolates concurrent workers on distinct ports.
    const startEchoServer = async (label: string) => {
      const srv = createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ label, auth: req.headers.authorization ?? null, origin: req.headers.origin ?? null }));
      });
      await new Promise<void>(resolveListen => srv.listen(0, '127.0.0.1', () => resolveListen()));
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      return { srv, port };
    };
    const s1 = await startEchoServer('worker-A');
    const s2 = await startEchoServer('worker-B');
    const tokenA = 'a'.repeat(64);
    const tokenB = 'b'.repeat(64);
    const router = createLoopbackPortRouter();
    try {
      const pA = canonicalPairUri(`http://127.0.0.1:${String(s1.port)}#${tokenA}`);
      const pB = canonicalPairUri(`http://127.0.0.1:${String(s2.port)}#${tokenB}`);
      router.register(pA.token, pA.port);
      router.register(pB.token, pB.port);

      const [resA, resB] = await Promise.all([
        fetch('http://127.0.0.1:48732/v1/status', { headers: { Authorization: `Bearer ${tokenA}` } }),
        fetch('http://127.0.0.1:48732/v1/status', { headers: { Authorization: `Bearer ${tokenB}` } }),
      ]);
      expect(await resA.json()).toEqual({ label: 'worker-A', auth: `Bearer ${tokenA}`, origin: 'http://127.0.0.1:5173' });
      expect(await resB.json()).toEqual({ label: 'worker-B', auth: `Bearer ${tokenB}`, origin: 'http://127.0.0.1:5173' });
      await expect(
        fetch('http://127.0.0.1:48732/v1/status', { headers: { Authorization: `Bearer ${'c'.repeat(64)}` } }),
      ).rejects.toThrow(/No managed image worker port registered/);
    } finally {
      router.restore();
      await Promise.all([
        new Promise<void>(r => s1.srv.close(() => r())),
        new Promise<void>(r => s2.srv.close(() => r())),
      ]);
    }

    // AbortSignal (Ctrl-C path) stops dispatching and closes every active worker.
    const abort = new AbortController();
    const started: number[] = [];
    const closed: number[] = [];
    const queueRes = await runTaskQueue<number, { slot: number }, number>({
      items: [1, 2, 3, 4, 5, 6],
      concurrency: 3,
      signal: abort.signal,
      startWorker: async slot => {
        started.push(slot);
        return { slot };
      },
      closeWorker: async worker => {
        closed.push(worker.slot);
      },
      runItem: async (_worker, item, _slot, sig) => {
        if (item === 1) {
          setTimeout(() => abort.abort(new Error('SIGINT')), 15);
        }
        await new Promise<void>((resolveWait, rejectWait) => {
          const timer = setTimeout(resolveWait, 200);
          sig.addEventListener('abort', () => {
            clearTimeout(timer);
            rejectWait(sig.reason);
          }, { once: true });
        });
        return item;
      },
    });
    expect(queueRes.stoppedEarly).toBe(true);
    expect(queueRes.completedCount).toBeLessThan(6);
    expect(closed.sort()).toEqual(started.sort());
  });

  it('queues concurrent holds safely under reserveAtomicWaiting without exceeding cap, and fails closed when settled spend or stale holds exceed cap', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'engine-eval-wait-budget-'));
    try {
      const ledgerPath = join(dir, 'ledger.json');
      const tracker = await EvalBudgetTracker.open(ledgerPath, 5_000_000);

      // Fill $4.50 of temporary holds across 3 concurrent image edits against the $5.00 cap.
      const h1 = await tracker.reserveAtomic({ taskRunId: 'T1', kind: 'image-edit', holdMicros: 1_500_000 });
      const h2 = await tracker.reserveAtomic({ taskRunId: 'T2', kind: 'image-edit', holdMicros: 1_500_000 });
      const h3 = await tracker.reserveAtomic({ taskRunId: 'T3', kind: 'image-edit', holdMicros: 1_500_000 });
      expect(tracker.accountedMicros()).toBe(4_500_000);

      // A 4th concurrent $1.50 hold waits until h1 settles down to $0.05, never exceeding $5.00.
      let peakAccounted = tracker.accountedMicros();
      const waitPromise = tracker.reserveAtomicWaiting(
        { taskRunId: 'T4', kind: 'image-edit', holdMicros: 1_500_000 },
        { maxWaitMs: 5_000, pollIntervalMs: 15 },
      );
      await new Promise(resolveWait => setTimeout(resolveWait, 40));
      await tracker.settleAtomic(h1, 50_000);
      const h4 = await waitPromise;
      peakAccounted = Math.max(peakAccounted, tracker.accountedMicros());
      expect(peakAccounted).toBeLessThanOrEqual(5_000_000);
      await tracker.settleAtomic(h2, 50_000);
      await tracker.settleAtomic(h3, 50_000);
      await tracker.settleAtomic(h4, 50_000);
      expect(tracker.settledMicros()).toBe(200_000);
      expect(tracker.heldMicros()).toBe(0);

      // Stale hold that never settles fails closed after maxWaitMs.
      const stale = await tracker.reserveAtomic({ taskRunId: 'T5', kind: 'image-edit', holdMicros: 4_000_000 });
      await expect(
        tracker.reserveAtomicWaiting(
          { taskRunId: 'T6', kind: 'image-edit', holdMicros: 1_500_000 },
          { maxWaitMs: 60, pollIntervalMs: 15 },
        ),
      ).rejects.toBeInstanceOf(EvalBudgetExceededError);
      await tracker.settleAtomic(stale, 4_000_000);

      // When settled spend alone leaves less than requestedHold, fail closed immediately without waiting.
      const t0 = Date.now();
      await expect(
        tracker.reserveAtomicWaiting(
          { taskRunId: 'T7', kind: 'image-edit', holdMicros: 1_500_000 },
          { maxWaitMs: 5_000, pollIntervalMs: 50 },
        ),
      ).rejects.toBeInstanceOf(EvalBudgetExceededError);
      expect(Date.now() - t0).toBeLessThan(1_000);

      // Experiment start-from classification distinguishes source, REPAIR parent, and previous-candidate.
      expect(classifyExperimentStart({ program: 'out = SOURCE.copy()' })).toBe('source');
      expect(
        classifyExperimentStart({
          program: 'out = refine_overlay_residue(REPAIR, SOURCE, MASK)',
          localRepairInput: { parent: { kind: 'registered-parent' } },
        }),
      ).toBe('REPAIR');
      expect(
        classifyExperimentStart({
          program: 'out = SOURCE.copy()',
          localRepairInput: { parent: { kind: 'registered-parent' } },
        }),
      ).toBe('source');
      expect(
        classifyExperimentStart({
          program: 'out = previous_candidate.copy()',
          assets: [{ id: 'previous-candidate' }],
        }),
      ).toBe('previous-candidate');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('parses --repeats and --run-tags, rejects conflicting tag modes, and plans round-by-round multi-repeat queues', async () => {
    const parsedRepeats = parseCliArgs(['--out', '/tmp/eval-r3', '--repeats', '3']);
    expect(parsedRepeats.repeats).toBe(3);
    expect(parsedRepeats.runTag).toBeNull();
    expect(parsedRepeats.runTags).toBeNull();

    const parsedTags = parseCliArgs(['--out', '/tmp/eval-tags', '--run-tags', 'r1,r2,r3']);
    expect(parsedTags.runTags).toEqual(['r1', 'r2', 'r3']);
    expect(parsedTags.repeats).toBeNull();

    expect(() => parseCliArgs(['--out', '/tmp/x', '--repeats', '0'])).toThrow('--repeats');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--repeats', '11'])).toThrow('--repeats');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--repeats', '3', '--run-tag', 'r1'])).toThrow('mutually exclusive');
    expect(() => parseCliArgs(['--out', '/tmp/x', '--run-tags', 'r1,r2', '--run-tag', 'r3'])).toThrow('mutually exclusive');

    const taskFile = await loadEvalTasks(resolve(process.cwd(), 'scripts/engine-eval/tasks.json'));
    const twoTasks = taskFile.tasks.slice(0, 2);
    const queued = planEvalQueueItems(twoTasks, parsedRepeats);
    expect(queued.map(item => item.runKey)).toEqual([
      `${twoTasks[0]!.id}__r1`,
      `${twoTasks[1]!.id}__r1`,
      `${twoTasks[0]!.id}__r2`,
      `${twoTasks[1]!.id}__r2`,
      `${twoTasks[0]!.id}__r3`,
      `${twoTasks[1]!.id}__r3`,
    ]);
    expect(queued.map(item => item.runTag)).toEqual(['r1', 'r1', 'r2', 'r2', 'r3', 'r3']);

    const fullQueued = planEvalQueueItems(taskFile.tasks, parsedTags);
    const frontierCount = taskFile.tasks.filter(task => task.status === 'frontier').length;
    expect(fullQueued).toHaveLength(frontierCount * 3);
    expect(new Set(fullQueued.map(item => item.runKey)).size).toBe(frontierCount * 3);
  });
});


it('restricts the legacy planner diagnostic to named development cases under a cap', () => {
  const args = ['--out', '/tmp/legacy-alarm', '--legacy-planner', '--agy-judge', '--split', 'dev', '--budget-micros', '1000000'];
  expect(() => parseCliArgs(args)).toThrow('development diagnostic with named tasks');
  expect(parseCliArgs([...args, '--only', 'E02-gray-corner-logo'])).toMatchObject({ legacyPlanner: true, requireReadyWorkers: true });
  expect(() => parseCliArgs([...args, '--only', 'E02-gray-corner-logo', '--score'])).toThrow('development diagnostic');
});
