import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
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
import {
  DEFAULT_MATRIX_CONFIGS,
  aggregateConfigMetrics,
  buildMatrixComparisonReport,
  formatMatrixMarkdown,
  parseMatrixConfigSpec,
} from './matrix';
import { GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import { GeneralImageImageServiceError, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { buildDisclosedEvalReferences, buildManagedEngineArgs, classifyImagePricingBasis, detectAgyQuotaBlock, extractImageEditUpstreamFailure, formatModelTurnError, loopbackHttpFetch, parseCliArgs } from './run';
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
  it('parses the committed tasks.json with all 13 benchmark tasks', async () => {
    const file = await loadEvalTasks(resolve(process.cwd(), 'scripts/engine-eval/tasks.json'));
    expect(file.version).toBe(1);
    expect(file.tasks).toHaveLength(13);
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
      'T13-glass-reference',
    ]);
    const t1 = file.tasks.find(t => t.id === 'T1-glass')!;
    const t13 = file.tasks.find(t => t.id === 'T13-glass-reference')!;
    expect(t13.photoPaths).toEqual(t1.photoPaths);
    expect(t13.prompt).toBe(t1.prompt);
    expect(t13.rubric).toEqual(t1.rubric);
    expect(t13.referencePhotoPaths).toEqual(['reference/lockers-see-through-4tier-3wide-new-logo.png']);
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

  it('forwards --planner-turn-timeout-sec and extended --task-timeout-sec, preserves repeats by runKey, and reports longest turn and blocked configs', async () => {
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
      taskTimeoutSec: 3600,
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
      taskTimeoutSec: parsed.taskTimeoutSec,
    });
    expect(longArgs).toEqual(expect.arrayContaining(['--planner-turn-timeout-sec', '600', '--task-timeout-sec', '3600']));
    const defaultTaskArgs = buildManagedEngineArgs({
      port: 48750,
      dryRun: true,
      imageCostMicros: 1_500_000,
      plannerProvider: 'codex-cli',
      plannerModel: null,
      plannerExecutable: null,
      modelServiceTier: null,
      plannerTurnTimeoutSec: 600,
      taskTimeoutSec: 300,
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

  it('does not cut off a 9-minute planner turn across controller and worker when bench task timeout is 3600s', async () => {
    const NINE_MIN_MS = 9 * 60_000;
    const TASK_TIMEOUT_MS = 3_600_000;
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
          proposal: { kind: 'finish', outcome: 'unsupported', summary: 'Cannot resize canvas.', unmet: ['Canvas dimensions cannot be changed.'] },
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
      // Confirm app default GENERAL_IMAGE_LIMITS.taskTimeoutMs was not changed.
      expect(GENERAL_IMAGE_LIMITS.taskTimeoutMs).toBe(1_200_000);
      const startPromise = controller.start({
        goal: 'Make this a sharp 1000x1000 photo.',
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
      category: 'glass',
      photoPaths: ['composites/warehouse-lockers-composite.webp'],
      referencePhotoPaths: ['reference/lockers-see-through-4tier-3wide-new-logo.png'],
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
});
