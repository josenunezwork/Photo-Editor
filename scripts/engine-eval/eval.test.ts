import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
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
} from './compare';
import { writePngRgba } from './imageIo';
import {
  DEFAULT_MATRIX_CONFIGS,
  aggregateConfigMetrics,
  buildMatrixComparisonReport,
  formatMatrixMarkdown,
  parseMatrixConfigSpec,
} from './matrix';
import { buildManagedEngineArgs, parseCliArgs } from './run';
import { loadEvalTasks, parseEvalTaskFile } from './tasks';
import type { EvalTaskRunRecord } from './types';

describe('EvalBudgetTracker', () => {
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

describe('parseEvalTaskFile', () => {
  it('parses the committed tasks.json with all 12 benchmark tasks', async () => {
    const file = await loadEvalTasks(resolve(process.cwd(), 'scripts/engine-eval/tasks.json'));
    expect(file.version).toBe(1);
    expect(file.tasks).toHaveLength(12);
    expect(file.tasks.map(t => t.id)).toEqual([
      'T1-glass',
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

  it('rejects duplicate ids, invalid rubrics, and malformed boxes', () => {
    const validTask = {
      id: 'T1',
      category: 'glass',
      photoPaths: ['a.png'],
      prompt: 'Fix glass',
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
              category: 'glass',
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
          category: 'glass',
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

      const entries = await buildComparisonSheetsAndMetrics({
        baselineDir: baseDir,
        combinedDir: combDir,
        outRoot: combDir,
        tasksPath,
        combinedLabel: 'CX/ENGINE3',
      });

      expect(entries).toHaveLength(1);
      expect(entries[0]!.baseline.paidCalls).toBe(2);
      expect(entries[0]!.combined.paidCalls).toBe(1);
      expect(entries[0]!.combined.timeSplitSec.planner).toBe(3);
      expect(entries[0]!.combined.timeSplitSec.critic).toBe(2);
      expect(entries[0]!.combined.unionMaskCoverage?.targetCovPct).toBe(50);
      expect(entries[0]!.combined.criticVerdict).toBe('accept');
      expect(entries[0]!.combined.criticJudgeAgreement).toBe('both-pass');
      await access(join(combDir, 'sheets/T1-demo-compare.png'));
      await access(join(combDir, 'sheets/compare.json'));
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

      const seedRemoval = async (dir: string, resRgb: readonly [number, number, number], overallPass: boolean) => {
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
              proposalKind: 'critique',
              explanation: null,
              summary: overallPass ? 'clean' : 'residual red',
              prompt: null,
              program: null,
              verdict: overallPass ? 'accept' : 'revise',
              issues: [],
              metRequirementIds: [],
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
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('eval runner flags and planner matrix comparison', () => {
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
    expect(DEFAULT_MATRIX_CONFIGS).toHaveLength(6);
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
});
