import { describe, expect, it } from 'vitest';
import { planEvalQueueItems } from './evalPlan';
import { parseCliArgs } from './run';
import type { RubricObservation } from './score';
import {
  ALL_EVAL_FAMILIES,
  deriveScoreScopeFromDiff,
  evaluateRegressionSentinels,
  FAMILY_REGRESSION_SENTINELS,
  parseOperationRegistryAllowlistDiff,
  parseScopedFamilies,
  planScopedDevItems,
} from './scoreScope';
import { FRAMING_ROUTE_TASKS, evalTaskSplit } from './taskSets';
import { devTierRegistry, tieredCandidateItems } from './taskTiers';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS } from './types';

describe('scoreScope', () => {
  it('parses allowlist-only diffs in operationRegistry.ts and fails closed on shared registry edits', () => {
    const allowlistOnlyDiff = [
      'diff --git a/src/lib/automation/generalImage/operationRegistry.ts b/src/lib/automation/generalImage/operationRegistry.ts',
      '@@ -182,2 +182,2 @@',
      "-  'color-variant': false,",
      "+  'color-variant': true,",
    ].join('\n');
    expect(parseOperationRegistryAllowlistDiff(allowlistOnlyDiff)).toEqual(['color-variant']);

    const multiToggleDiff = [
      '@@ -182,4 +182,4 @@',
      '-  cutout: false,',
      '+  cutout: true,',
      "-  'masked-exposure': false,",
      "+  'masked-exposure': true,",
    ].join('\n');
    expect(parseOperationRegistryAllowlistDiff(multiToggleDiff)).toEqual(['background', 'exposure']);

    const sharedRegistryEdit = [
      '@@ -295,1 +295,1 @@',
      '-  const goalFamilies = generalImageGoalTypedCoverageFamilies(goal);',
      '+  const goalFamilies = generalImageGoalTypedCoverageFamilies(goal.trim());',
    ].join('\n');
    expect(parseOperationRegistryAllowlistDiff(sharedRegistryEdit)).toBeNull();
  });

  it('derives family-scoped runs from executor/allowlist diffs and falls back to full on engine-wide files', () => {
    const removalScope = deriveScoreScopeFromDiff({
      changedFiles: [
        'scripts/generalImageWorker/measuredMarkRemoval.py',
        'src/lib/automation/generalImage/operationRemoval.ts',
        'scripts/generalImageWorker/measuredMarkRemoval.test.ts',
        'docs/engine-loop/lessons.md',
      ],
    });
    expect(removalScope).toMatchObject({ mode: 'family-scoped', families: ['mark-removal'], engineWideFiles: [] });

    const allowlistAndExecutor = deriveScoreScopeFromDiff({
      changedFiles: [
        'src/lib/automation/generalImage/operationRegistry.ts',
        'scripts/generalImageWorker/contactShadow.py',
      ],
      operationRegistryDiff: '@@ -185,1 +185,1 @@\n-  composite: false,\n+  composite: true,\n',
    });
    expect(allowlistAndExecutor).toMatchObject({ mode: 'family-scoped', families: ['composite'], engineWideFiles: [] });

    const engineWide = deriveScoreScopeFromDiff({
      changedFiles: [
        'scripts/generalImageWorker/measuredMarkRemoval.py',
        'src/automationRuntime/generalImage/generalImageTaskController.ts',
      ],
    });
    expect(engineWide.mode).toBe('full');
    expect(engineWide.families).toEqual(ALL_EVAL_FAMILIES);
    expect(engineWide.engineWideFiles).toContain('src/automationRuntime/generalImage/generalImageTaskController.ts');

    const docsOnly = deriveScoreScopeFromDiff({
      changedFiles: ['docs/engine-loop/README.md', 'scripts/engine-eval/scoreScope.ts'],
    });
    expect(docsOnly.mode).toBe('full');
  });

  it('plans target families in full plus one fixed r1 regression sentinel per other family', async () => {
    const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
    const devFraming = FRAMING_ROUTE_TASKS.filter(task => evalTaskSplit(task) === 'dev');
    const allTasks = [...tasks, ...devFraming];
    const items = planEvalQueueItems(allTasks, { repeats: 3, only: null, runTag: null, runTags: null, repeatOnly: null, repeatTag: 'r2' });
    const standardDev = items.filter(item => !devFraming.some(task => task.id === item.task.id));
    const tiers = devTierRegistry(standardDev);
    const schedule = tieredCandidateItems(items, tiers, []);
    const canaryIds = new Set(schedule.assumedCanaries.map(row => row.taskId));
    const canaryFamilyByTaskId = new Map(items.map(item => [item.task.id, item.task.category]));
    const allNonCanary = items.filter(item => !canaryIds.has(item.task.id));

    const scoped = planScopedDevItems(allNonCanary, ['framing'], schedule.assumedCanaries, canaryFamilyByTaskId, 'sequential');
    expect(scoped.mode).toBe('family-scoped');
    expect(scoped.targetFamilies).toEqual(['framing']);
    // All 8 dev framing tasks × 3 repeats = 24 target trials.
    expect(scoped.targetItems).toHaveLength(24);
    expect(scoped.targetAssumedCanaries).toHaveLength(0);

    // Every other present family contributes exactly its fixed r1 regression sentinel.
    const otherFamilies = [...new Set(allNonCanary.map(item => item.task.category))].filter(f => f !== 'framing').sort();
    expect(scoped.regressionSentinels.map(s => s.family)).toEqual(otherFamilies);
    for (const sentinel of scoped.regressionSentinels) {
      expect(FAMILY_REGRESSION_SENTINELS[sentinel.family]).toContain(sentinel.taskId);
      expect(sentinel.runKeys.every(key => key.includes('__r1'))).toBe(true);
      expect(sentinel.trials).toBe(sentinel.family === 'catalogue' ? 10 : 1);
    }
    expect(scoped.plannedItems).toHaveLength(scoped.targetItems.length + scoped.regressionItems.length);

    // Screen mode runs only r1 of the target family + r1 sentinels.
    const screenScoped = planScopedDevItems(allNonCanary, ['framing'], schedule.assumedCanaries, canaryFamilyByTaskId, 'screen');
    expect(screenScoped.targetItems).toHaveLength(8);
    expect(screenScoped.targetItems.every(item => item.runTag === 'r1')).toBe(true);
  });

  it('flags broken routes on regression sentinels when delivery or rubric collapses while tolerating single-check noise', () => {
    const sentinels = [
      { family: 'old-badge' as const, taskId: 'E02-gray-corner-logo', runKeys: ['E02-gray-corner-logo__r1'], trials: 1 },
      { family: 'composite' as const, taskId: 'L-grounding-easy', runKeys: ['L-grounding-easy__r1'], trials: 1 },
      { family: 'exposure' as const, taskId: 'E10-brighten-dark-blue', runKeys: ['E10-brighten-dark-blue__r1'], trials: 1 },
      { family: 'upscale' as const, taskId: 'T10-upscale-02', runKeys: ['T10-upscale-02__r1'], trials: 1 },
    ];
    const baseline = new Map<string, RubricObservation>([
      ['E02-gray-corner-logo__r1', { rubric: 1, delivered: true, judged: true, pass: true }],
      ['L-grounding-easy__r1', { rubric: 1, delivered: true, judged: true, pass: true }],
      ['E10-brighten-dark-blue__r1', { rubric: 1, delivered: true, judged: true, pass: true }],
      ['T10-upscale-02__r1', { rubric: 0.5, delivered: true, judged: true, pass: false }],
    ]);
    const candidate = new Map<string, RubricObservation>([
      ['E02-gray-corner-logo__r1', { rubric: 1, delivered: true, judged: true, pass: true }],
      ['L-grounding-easy__r1', { rubric: 2 / 3, delivered: true, judged: true, pass: false }],
      ['E10-brighten-dark-blue__r1', { rubric: 0, delivered: false, judged: false, pass: false }],
      ['T10-upscale-02__r1', { rubric: 0, delivered: true, judged: true, pass: false }],
    ]);
    const check = evaluateRegressionSentinels(sentinels, baseline, candidate);
    expect(check.alarms.map(alarm => alarm.family)).toEqual(['exposure', 'upscale']);
    expect(check.alarms[0]!.reason).toContain('delivery dropped');
    expect(check.alarms[1]!.reason).toContain('rubric dropped');
  });

  it('validates CLI scoping flags fail-closed', () => {
    expect(parseScopedFamilies(['framing', 'straighten', 'framing'])).toEqual(['framing', 'straighten']);
    expect(() => parseScopedFamilies(['not-a-family'])).toThrow('Unknown --scope-families');

    const baseArgs = [
      '--out', '/tmp/eval-scope-test',
      '--score', '--dev-only', '--single-main', '--extended-cohorts',
      '--removal-dev', '/tmp/removal-dev',
      '--baseline', '/tmp/main-a/score.json',
      '--comparison-main', 'a'.repeat(40),
      '--agy-judge', '--budget-micros', '5000000',
      '--docker-image', 'gimpshop/general-image-worker:test',
    ];
    const declared = parseCliArgs([...baseArgs, '--scope-families', 'mark-removal,framing']);
    expect(declared.scopeFamilies).toEqual(['framing', 'mark-removal']);
    expect(declared.scopeFromDiff).toBe(false);

    const fromDiff = parseCliArgs([...baseArgs, '--scope-from-diff']);
    expect(fromDiff.scopeFamilies).toBeNull();
    expect(fromDiff.scopeFromDiff).toBe(true);

    expect(() => parseCliArgs([...baseArgs, '--scope-families', 'framing', '--scope-from-diff']))
      .toThrow('not both');

    expect(() => parseCliArgs([
      '--out', '/tmp/eval-scope-qual/heldout',
      '--qualify-heldout', '--single-main', '--extended-cohorts',
      '--removal-dev', '/tmp/removal-dev',
      '--baseline', '/tmp/main-a/score.json',
      '--comparison-main', 'a'.repeat(40),
      '--agy-judge', '--budget-micros', '5000000',
      '--docker-image', 'gimpshop/general-image-worker:test',
      '--scope-families', 'framing',
    ])).toThrow('not allowed on baseline registration, weekly canaries, or standalone held-out qualification');
  });
});
