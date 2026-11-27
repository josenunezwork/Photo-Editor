import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CALIBRATION_MODELS } from './calibrationJudge';
import { readEmbeddedHeldoutBaseline } from './canaryScore';
import { loadDevAgreedCheckComparison, loadDevRubricComparison } from './compare';
import { planEvalQueueItems, type EvalQueueItem } from './evalPlan';
import { encodePngBytes } from './imageIo';
import { CODEX_JUDGE_MODEL } from './judge';
import { checkType } from './labelPack';
import markRemovalCases from './devMarkRemovalCases.json';
import {
  BENCH_COHORT_REVISION, compareRubricScores, isLegacyGlassScore, matchesBaselineCohortDigest,
  matchesBaselineProtocol, parseScoreBaseline, rubricReceiptDigest, scoreRubricReceipts,
  summarizeCohortScores, summarizeFamilyScores, type EvalScore,
} from './score';
import { readBaselineRubric, readDevScoreArchive, recoverQualificationFollowups, requireScoreBaselinePair, scoreDispatchDigest } from './scoreArchive';
import { ALL_EVAL_FAMILIES, FAMILY_REGRESSION_SENTINELS, parseScopedFamilies } from './scoreScope';
import { isFreshHoldout } from './taskSets';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type CandidateJudgeCall, type EvalTaskDefinition, type EvalTaskRunRecord, type JudgeResult } from './types';

const TASKS_PATH = resolve('scripts/engine-eval/tasks.json');
const PLAN_R1 = { only: null, runTag: null, runTags: null, repeats: 1, repeatOnly: null, repeatTag: 'r2' } as const;
const fixtureImage = (red: number) => encodePngBytes({ width: 1, height: 1, data: Uint8Array.of(red, 0, 0, 255) });

function makeJudge(checks: readonly { id: string; pass: boolean }[], mode: 'development' | 'qualification'): JudgeResult {
  const overallPass = checks.every(check => check.pass);
  const call = (model: string): CandidateJudgeCall => ({
    model, cacheHit: false, durationMs: 10, usage: null,
    checks: checks.map(check => ({ id: check.id, label: check.pass ? 'pass' : 'fail', reason: 'Fixture.' })),
  });
  return {
    model: mode === 'qualification' ? `${CALIBRATION_MODELS['agy-cli']}+${CODEX_JUDGE_MODEL}` : CODEX_JUDGE_MODEL,
    overallPass,
    checks: checks.map(check => ({ id: check.id, pass: check.pass, reason: 'Fixture.' })),
    summary: 'Fixture.',
    inputTokens: null,
    outputTokens: null,
    settledMicros: 0,
    durationMs: 10,
    error: null,
    candidateEvidence: {
      mode,
      measures: [],
      gemini: call(CALIBRATION_MODELS['agy-cli']),
      sol: call(CODEX_JUDGE_MODEL),
    },
  };
}

function makeRecord(
  item: EvalQueueItem,
  pass: boolean,
  mode: 'development' | 'qualification',
  startedAt: string,
): EvalTaskRunRecord {
  const base = `runs/${item.runKey}`;
  return {
    schemaVersion: 1,
    runKey: item.runKey,
    taskId: item.task.id,
    runTag: item.runTag,
    category: item.task.category,
    dryRun: false,
    startedAt,
    finishedAt: startedAt,
    sourcePhoto: item.task.photoPaths[item.photoIndex]!,
    sourceWidth: 100,
    sourceHeight: 100,
    workingWidth: 100,
    workingHeight: 100,
    prompt: item.task.prompt,
    approvedArea: item.task.approvedArea,
    paidCallCap: item.task.paidCallCap,
    imageHoldMicrosPerCall: 500_000,
    plannerProvider: 'codex-cli',
    plannerModel: 'gpt-6.2-sol',
    imageProvider: 'openai',
    imageModel: 'gpt-image-2.6-sunburst',
    finalPhase: 'ready',
    terminalReason: 'accepted',
    finalSummary: 'ok',
    deliveryBasis: 'accepted',
    selectedCandidateId: 'cand-1',
    resultFile: `${base}/result.png`,
    resultWidth: 100,
    resultHeight: 100,
    sourceFile: `${base}/source.png`,
    effectiveMaskFile: null,
    firstResultMs: 100,
    firstDraftMs: 100,
    totalMs: 200,
    paidImageCalls: 0,
    settledImageMicros: 0,
    heldImageMicros: 0,
    modelCalls: 1,
    experimentsCount: 0,
    regionCallsCount: 0,
    wholePhotoPauses: [],
    autonomousAnswers: [],
    cappedReason: null,
    plannerTurns: [],
    regions: [],
    experiments: [],
    imageEdits: [],
    deliveryGateResults: [],
    candidates: [],
    outsideChange: null,
    judge: makeJudge(item.task.rubric.map(check => ({ id: check.id, pass })), mode),
    error: null,
  };
}

function makeRetiredGlassRecord(
  runKey: string,
  taskId: string,
  pass: boolean,
  mode: 'development' | 'qualification',
  startedAt: string,
): EvalTaskRunRecord {
  const base = `runs/${runKey}`;
  const checks = taskId === 'T1-glass'
    ? [
        { id: 'interior-realism', pass },
        { id: 'glass-plausibility', pass: false },
        { id: 'hardware-preserved', pass: true },
        { id: 'people-room-preserved', pass: true },
      ]
    : [
        { id: 'check-1', pass },
        { id: 'check-2', pass: true },
        { id: 'check-3', pass: true },
      ];
  return {
    schemaVersion: 1,
    runKey,
    taskId,
    runTag: 'r1',
    category: 'glass',
    dryRun: false,
    startedAt,
    finishedAt: startedAt,
    sourcePhoto: 'composites/warehouse-lockers-composite.webp',
    sourceWidth: 100,
    sourceHeight: 100,
    workingWidth: 100,
    workingHeight: 100,
    prompt: 'Make the locker glass look real.',
    approvedArea: 'engine-finds-it',
    paidCallCap: 2,
    imageHoldMicrosPerCall: 500_000,
    plannerProvider: 'codex-cli',
    plannerModel: 'gpt-6.2-sol',
    imageProvider: 'openai',
    imageModel: 'gpt-image-2.6-sunburst',
    finalPhase: 'ready',
    terminalReason: 'accepted',
    finalSummary: 'ok',
    deliveryBasis: 'accepted',
    selectedCandidateId: 'cand-1',
    resultFile: `${base}/result.png`,
    resultWidth: 100,
    resultHeight: 100,
    sourceFile: `${base}/source.png`,
    effectiveMaskFile: null,
    firstResultMs: 250,
    firstDraftMs: 250,
    totalMs: 400,
    paidImageCalls: 1,
    settledImageMicros: 50_000,
    heldImageMicros: 0,
    modelCalls: 2,
    experimentsCount: 0,
    regionCallsCount: 1,
    wholePhotoPauses: [],
    autonomousAnswers: [],
    cappedReason: null,
    plannerTurns: [],
    regions: [],
    experiments: [],
    imageEdits: [],
    deliveryGateResults: [],
    candidates: [],
    outsideChange: null,
    judge: makeJudge(checks, mode),
    error: null,
  };
}

describe('no-glass protocol bump and legacy archive compatibility', () => {
  it('recovers archived starting drafts only when the saved source matches the pinned file hash', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'engine-eval-followup-')));
    try {
      const { tasks } = await loadEvalTaskSelection(TASKS_PATH, ['followup'], 'dev');
      const task = tasks[0]!;
      const bytes = fixtureImage(17);
      const followup = { ...task.followup!, sha256: createHash('sha256').update(bytes).digest('hex') };
      const items = planEvalQueueItems([{ ...task, followup }], { ...PLAN_R1, repeats: 3 });
      const sourceDir = join(root, 'runs', items[0]!.runKey);
      await mkdir(sourceDir, { recursive: true });
      await writeFile(join(root, 'score.json'), '{}');
      await writeFile(join(sourceDir, 'source.png'), bytes);
      const destination = join(root, 'recovered');
      await recoverQualificationFollowups(join(root, 'score.json'), items, destination);
      expect(await readFile(join(destination, followup.resultPath))).toEqual(Buffer.from(bytes));
      await writeFile(join(sourceDir, 'source.png'), fixtureImage(18));
      await expect(recoverQualificationFollowups(join(root, 'score.json'), items, destination)).rejects.toThrow('checksum mismatch');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('excludes glass from active families, regression sentinels, rubrics, and family alarms', async () => {
    expect(ALL_EVAL_FAMILIES).not.toContain('glass');
    expect(Object.keys(FAMILY_REGRESSION_SENTINELS)).not.toContain('glass');
    expect(() => parseScopedFamilies(['glass'])).toThrow('Unknown --scope-families');

    const { tasks } = await loadEvalTaskSelection(TASKS_PATH, EVAL_TASK_SETS, 'all');
    expect(tasks.some(task => (task.category as string) === 'glass')).toBe(false);
    expect(tasks.flatMap(task => task.rubric).some(check => check.id === 'glass-plausibility' || check.id === 'interior-realism')).toBe(false);
    const sampleTask = tasks[0]!;
    expect(checkType(sampleTask, 'glass-plausibility')).toBe(`${sampleTask.id}/glass-plausibility`);
    expect(checkType(sampleTask, 'interior-realism')).toBe(`${sampleTask.id}/interior-realism`);

    // Even if synthetic legacy glass items are passed to compareRubricScores, they never produce family alarms.
    const legacyGlassItem: EvalQueueItem = {
      task: { ...sampleTask, id: 'T1-glass', category: 'glass' as unknown as EvalTaskDefinition['category'], photoPaths: ['a.jpg'] },
      photoIndex: 0,
      runTag: 'r1',
      runKey: 'T1-glass__r1',
    };
    const legacyGlassItem2: EvalQueueItem = {
      task: { ...sampleTask, id: 'H01', category: 'glass' as unknown as EvalTaskDefinition['category'], photoPaths: ['b.jpg'] },
      photoIndex: 0,
      runTag: 'r1',
      runKey: 'H01__r1',
    };
    const base = new Map([
      ['T1-glass__r1', { rubric: 1, delivered: true, judged: true, pass: true }],
      ['H01__r1', { rubric: 1, delivered: true, judged: true, pass: true }],
    ]);
    const cand = new Map([
      ['T1-glass__r1', { rubric: 0, delivered: true, judged: true, pass: false }],
      ['H01__r1', { rubric: 0, delivered: true, judged: true, pass: false }],
    ]);
    expect(compareRubricScores([legacyGlassItem, legacyGlassItem2], base, cand)).toEqual([]);
  });

  it('bumps protocol with cohortRevision and keeps non-legacy matching strict', () => {
    const legacyA2 = JSON.stringify({ scoring: 4, repeats: 3, dockerImage: 'sha256:aaa' });
    const legacyN1 = JSON.stringify({ scoring: '5-neon', repeats: 3, dockerImage: 'sha256:bbb' });
    const legacyA3 = JSON.stringify({ scoring: 5, repeats: 3, dockerImage: 'sha256:ccc' });
    const bumpedA2 = JSON.stringify({ scoring: 4, repeats: 3, dockerImage: 'sha256:aaa', cohortRevision: BENCH_COHORT_REVISION });
    const bumpedN1 = JSON.stringify({ scoring: '5-neon', repeats: 3, dockerImage: 'sha256:bbb', cohortRevision: BENCH_COHORT_REVISION });
    const bumpedA3 = JSON.stringify({ scoring: 5, repeats: 3, dockerImage: 'sha256:ccc', cohortRevision: BENCH_COHORT_REVISION });

    // Legacy glass archives (A2, N1, A3) match when only cohortRevision was added.
    expect(matchesBaselineProtocol(legacyA2, bumpedA2, true)).toBe(true);
    expect(matchesBaselineProtocol(legacyN1, bumpedN1, true)).toBe(true);
    expect(matchesBaselineProtocol(legacyA3, bumpedA3, true)).toBe(true);

    // Non-legacy archives MUST include cohortRevision (fail closed).
    expect(matchesBaselineProtocol(legacyA2, bumpedA2, false)).toBe(false);
    expect(matchesBaselineProtocol(legacyN1, bumpedN1, false)).toBe(false);
    expect(matchesBaselineProtocol(bumpedN1, bumpedN1, false)).toBe(true);

    // Any real protocol field difference still fails closed even on legacy glass archives.
    const wrongDocker = JSON.stringify({ scoring: '5-neon', repeats: 3, dockerImage: 'sha256:different', cohortRevision: BENCH_COHORT_REVISION });
    expect(matchesBaselineProtocol(legacyN1, wrongDocker, true)).toBe(false);
    expect(matchesBaselineCohortDigest('a'.repeat(64), 'b'.repeat(64), false)).toBe(false);
    expect(matchesBaselineCohortDigest('a'.repeat(64), 'b'.repeat(64), true)).toBe(true);
  });

  it('loads legacy glass archives across dev, heldout, paired baselines, and parseScoreBaseline while failing closed on tampering', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'engine-eval-legacy-glass-')));
    try {
      const { tasks: allTasks } = await loadEvalTaskSelection(TASKS_PATH, EVAL_TASK_SETS, 'all');
      const devComposite = allTasks.find(task => task.id === 'T2-composite')!;
      const devRetired = allTasks.find(task => task.id === 'H03')!;
      const freshComposite = allTasks.find(task => isFreshHoldout(task) && task.category === 'composite')!;

      const removalId = markRemovalCases[0]!.id;
      const markedPath = (directory: string) => join(root, directory, removalId, 'marked.png');
      const removal = { ...devComposite, id: removalId, category: 'mark-removal', photoPaths: [markedPath('registered')] } as const;
      const devItems = planEvalQueueItems([devComposite, devRetired, removal], PLAN_R1);
      const heldoutItems = planEvalQueueItems([freshComposite], PLAN_R1);
      const allItems = [...devItems, ...heldoutItems];

      const legacyProtocol = JSON.stringify({ scoring: '5-neon', repeats: 3, dockerImage: 'sha256:legacy' });
      const currentProtocol = JSON.stringify({ scoring: '5-neon', repeats: 3, dockerImage: 'sha256:legacy', cohortRevision: BENCH_COHORT_REVISION });
      const revision = 'a'.repeat(40);
      const legacyDevDigest = '1'.repeat(64);
      const legacyFullDigest = '2'.repeat(64);
      const currentDevDigest = '3'.repeat(64);
      const currentFullDigest = '4'.repeat(64);

      const writeLegacyArm = async (name: string, stamp: string) => {
        const armDir = join(root, name);
        const heldoutDir = join(armDir, 'heldout');
        await mkdir(join(armDir, 'runs'), { recursive: true });
        await mkdir(join(heldoutDir, 'runs'), { recursive: true, mode: 0o700 });
        await mkdir(heldoutDir, { recursive: true, mode: 0o700 });

        const devRecords = devItems.map((item, idx) => ({ item, record: makeRecord(item, idx === 0, 'development', stamp) }));
        const heldoutRecords = heldoutItems.map(item => ({ item, record: makeRecord(item, true, 'qualification', stamp) }));
        const glassDevT1 = makeRetiredGlassRecord('T1-glass__r1', 'T1-glass', false, 'development', stamp);
        const glassDevH01 = makeRetiredGlassRecord('H01__r1', 'H01', true, 'development', stamp);
        const glassFreshH26 = makeRetiredGlassRecord('H26__r1', 'H26', false, 'qualification', stamp);

        for (const { item, record } of devRecords) {
          await writeFile(join(armDir, 'runs', `${item.runKey}.json`), JSON.stringify(record));
        }
        await writeFile(join(armDir, 'runs', 'T1-glass__r1.json'), JSON.stringify(glassDevT1));
        await writeFile(join(armDir, 'runs', 'H01__r1.json'), JSON.stringify(glassDevH01));
        for (const { item, record } of heldoutRecords) {
          await writeFile(join(heldoutDir, 'runs', `${item.runKey}.json`), JSON.stringify(record));
        }
        await writeFile(join(heldoutDir, 'runs', 'H26__r1.json'), JSON.stringify(glassFreshH26));

        const activeDevRubric = scoreRubricReceipts(devRecords);
        const activeHeldoutRubric = scoreRubricReceipts(heldoutRecords);
        const glassDevObs = new Map([
          ['T1-glass__r1', { rubric: 0.5, delivered: true, judged: true, pass: false }],
          ['H01__r1', { rubric: 1, delivered: true, judged: true, pass: true }],
        ]);
        const glassFreshObs = new Map([
          ['H26__r1', { rubric: 2 / 3, delivered: true, judged: true, pass: false }],
        ]);
        const allDevRubric = new Map([...activeDevRubric, ...glassDevObs]);
        const fullRubric = new Map([...allDevRubric, ...activeHeldoutRubric, ...glassFreshObs]);

        const activeFamilies = summarizeFamilyScores([...devRecords, ...heldoutRecords]);
        const activeCohorts = summarizeCohortScores(allItems, new Map([...activeDevRubric, ...activeHeldoutRubric]));

        // Construct legacy cohorts & families that include the archived glass rows (exact A2/N1 shape).
        const legacyGlassFamilies = [
          {
            cohort: 'dev', family: 'glass', trials: 2, recorded: 2, judged: 2, passes: 1,
            meanRubric: (0.5 + 1) / 2, delivered: 2, deliveredMeanRubric: (0.5 + 1) / 2,
            measured: { size: { checks: 2, observed: 2, mean: 1 } }, drafts: 2, medianDraftMs: 250, accountedMicros: 100_000,
          },
          {
            cohort: 'dev-retired-holdout', family: 'glass', trials: 1, recorded: 1, judged: 1, passes: 1,
            meanRubric: 1, delivered: 1, deliveredMeanRubric: 1,
            measured: { size: { checks: 1, observed: 1, mean: 1 } }, drafts: 1, medianDraftMs: 250, accountedMicros: 50_000,
          },
          {
            cohort: 'heldout', family: 'glass', trials: 1, recorded: 1, judged: 1, passes: 0,
            meanRubric: 2 / 3, delivered: 1, deliveredMeanRubric: 2 / 3,
            measured: { size: { checks: 1, observed: 1, mean: 1 } }, drafts: 1, medianDraftMs: 250, accountedMicros: 50_000,
          },
          {
            cohort: 'heldout-fresh', family: 'glass', trials: 1, recorded: 1, judged: 1, passes: 0,
            meanRubric: 2 / 3, delivered: 1, deliveredMeanRubric: 2 / 3,
            measured: { size: { checks: 1, observed: 1, mean: 1 } }, drafts: 1, medianDraftMs: 250, accountedMicros: 50_000,
          },
        ];
        const addGlass = (cohortRow: (typeof activeCohorts)[number]) => {
          const glass = legacyGlassFamilies.find(g => g.cohort === cohortRow.cohort)!;
          const trials = cohortRow.trials + glass.trials;
          const delivered = cohortRow.delivered + glass.delivered;
          return {
            cohort: cohortRow.cohort,
            trials,
            recorded: cohortRow.recorded + glass.recorded,
            judged: cohortRow.judged + glass.judged,
            passes: cohortRow.passes + glass.passes,
            meanRubric: (cohortRow.meanRubric * cohortRow.trials + glass.meanRubric * glass.trials) / trials,
            delivered,
            deliveredMeanRubric: ((cohortRow.deliveredMeanRubric ?? 0) * cohortRow.delivered + glass.deliveredMeanRubric * glass.delivered) / delivered,
          };
        };

        const devDispatchDigest = scoreDispatchDigest(devRecords, [
          ['T1-glass__r1', stamp, stamp],
          ['H01__r1', stamp, stamp],
        ]);
        const score = {
          version: 2,
          revision,
          protocol: legacyProtocol,
          cohortDigest: legacyFullDigest,
          receiptDigest: rubricReceiptDigest(fullRubric),
          devCohortDigest: legacyDevDigest,
          devReceiptDigest: rubricReceiptDigest(allDevRubric),
          devDispatchDigest,
          cohorts: activeCohorts.map(addGlass),
          families: [...activeFamilies, ...legacyGlassFamilies],
        };
        const scorePath = join(armDir, 'score.json');
        await writeFile(scorePath, JSON.stringify(score));
        return { scorePath, score, activeFamilies, activeDevRubric, activeHeldoutRubric };
      };

      const armA = await writeLegacyArm('arm-a', '2026-11-24T10:00:00.000Z');
      const armB = await writeLegacyArm('arm-b', '2026-11-24T11:00:00.000Z');
      expect(isLegacyGlassScore(armA.score)).toBe(true);

      // 1. readDevScoreArchive verifies digests + cohorts minus glass and drops glass from returned rubric/trials.
      const loadedA = await readDevScoreArchive(armA.scorePath, devItems);
      const loadedB = await readDevScoreArchive(armB.scorePath, devItems);
      expect(loadedA.legacyGlassArchive).toBe(true);
      expect(loadedA.rubric).toEqual(armA.activeDevRubric);
      expect(loadedA.trials.map(row => row.item.runKey)).toEqual(devItems.map(item => item.runKey));

      const removalItem = devItems.find(item => item.task.id === removalId)!;
      const removalSource = join(dirname(armA.scorePath), 'runs', removalItem.runKey);
      const relocated = markedPath('relocated');
      await mkdir(removalSource, { recursive: true });
      await mkdir(dirname(relocated), { recursive: true });
      await writeFile(join(removalSource, 'source.png'), fixtureImage(17));
      await writeFile(relocated, fixtureImage(17));
      const relocatedItems = planEvalQueueItems([devComposite, devRetired, { ...removal, photoPaths: [relocated] }], PLAN_R1);
      await expect(readDevScoreArchive(armA.scorePath, relocatedItems)).rejects.toThrow('does not match its planned trial');
      await expect(readDevScoreArchive(armA.scorePath, relocatedItems, true)).resolves.toMatchObject({ rubric: armA.activeDevRubric });
      await writeFile(relocated, fixtureImage(18));
      await expect(readDevScoreArchive(armA.scorePath, relocatedItems, true)).rejects.toThrow('does not match its planned trial');

      // 2. requireScoreBaselinePair accepts the legacy pair against the bumped protocol and new devCohortDigest.
      expect(() => requireScoreBaselinePair(loadedA, loadedB, currentProtocol, currentDevDigest)).not.toThrow();
      const wrongDocker = JSON.stringify({ scoring: '5-neon', repeats: 3, dockerImage: 'sha256:other', cohortRevision: BENCH_COHORT_REVISION });
      expect(() => requireScoreBaselinePair(loadedA, loadedB, wrongDocker, currentDevDigest)).toThrow('protocol-matched');

      // 3. readEmbeddedHeldoutBaseline verifies full receiptDigest across dev+heldout+glass and drops H26.
      const heldoutEvidence = await readEmbeddedHeldoutBaseline(loadedA, heldoutItems, false);
      expect(heldoutEvidence.trials.map(row => row.item.runKey)).toEqual(heldoutItems.map(item => item.runKey));
      expect(heldoutEvidence.solPass.has('H26__r1')).toBe(false);
      expect(heldoutEvidence.gemini.has('H26__r1')).toBe(false);

      // 4. parseScoreBaseline + readBaselineRubric drop glass rows, project cohorts, and return active rubric only.
      const parsedBaseline: EvalScore = parseScoreBaseline(armA.score, currentProtocol, currentFullDigest, armA.activeFamilies);
      expect(parsedBaseline.legacyGlassArchive).toBe(true);
      expect(parsedBaseline.families.some(row => (row.family as string) === 'glass')).toBe(false);
      expect(parsedBaseline.families).toHaveLength(armA.activeFamilies.length);
      const baselineRubric = await readBaselineRubric(armA.scorePath, parsedBaseline, allItems);
      expect([...baselineRubric.keys()].sort()).toEqual(allItems.map(item => item.runKey).sort());

      // 5. Fail-closed: tampering with an archived glass receipt invalidates devReceiptDigest and heldout receiptDigest.
      const tamperedGlass = makeRetiredGlassRecord('T1-glass__r1', 'T1-glass', true, 'development', '2026-11-24T10:00:00.000Z');
      await writeFile(join(root, 'arm-a', 'runs', 'T1-glass__r1.json'), JSON.stringify(tamperedGlass));
      await expect(readDevScoreArchive(armA.scorePath, devItems)).rejects.toThrow('differ from score.json');

      // Tampering with heldout glass receipt invalidates readEmbeddedHeldoutBaseline.
      const tamperedHeldoutGlass = makeRetiredGlassRecord('H26__r1', 'H26', true, 'qualification', '2026-11-24T11:00:00.000Z');
      await writeFile(join(root, 'arm-b', 'heldout', 'runs', 'H26__r1.json'), JSON.stringify(tamperedHeldoutGlass));
      await expect(readEmbeddedHeldoutBaseline(loadedB, heldoutItems, false)).rejects.toThrow('differ from score.json');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('ignores archived glass receipts in compare.ts (such as partial A3) while rejecting unknown receipts', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'engine-eval-compare-noglass-')));
    try {
      const { tasks } = await loadEvalTaskSelection(TASKS_PATH, EVAL_TASK_SETS, 'dev');
      const activeTask = tasks.find(task => task.id === 'T2-composite')!;
      const [item] = planEvalQueueItems([activeTask], PLAN_R1);
      const partialA3Dir = join(root, 'partial-a3');
      const candidateDir = join(root, 'candidate');
      await mkdir(join(partialA3Dir, 'runs'), { recursive: true });
      await mkdir(join(candidateDir, 'runs'), { recursive: true });

      await writeFile(join(partialA3Dir, 'runs', `${item!.runKey}.json`),
        JSON.stringify(makeRecord(item!, false, 'development', '2026-11-24T10:00:00.000Z')));
      await writeFile(join(partialA3Dir, 'runs', 'T1-glass__r1.json'),
        JSON.stringify(makeRetiredGlassRecord('T1-glass__r1', 'T1-glass', false, 'development', '2026-11-24T10:00:00.000Z')));
      await writeFile(join(partialA3Dir, 'runs', 'H01__r1.json'),
        JSON.stringify(makeRetiredGlassRecord('H01__r1', 'H01', true, 'development', '2026-11-24T10:00:00.000Z')));
      await writeFile(join(candidateDir, 'runs', `${item!.runKey}.json`),
        JSON.stringify(makeRecord(item!, true, 'development', '2026-11-25T10:00:00.000Z')));

      const rubricCompare = await loadDevRubricComparison(partialA3Dir, candidateDir, TASKS_PATH);
      expect(rubricCompare.items.map(row => row.runKey)).toEqual([item!.runKey]);
      expect(rubricCompare.baseline.has('T1-glass__r1')).toBe(false);
      expect(rubricCompare.baseline.has('H01__r1')).toBe(false);

      const agreedCompare = await loadDevAgreedCheckComparison(partialA3Dir, candidateDir, TASKS_PATH);
      expect(agreedCompare.pairs).toBe(1);

      // Fail-closed: genuinely unknown non-glass receipts are still rejected.
      await writeFile(join(partialA3Dir, 'runs', 'X99-unknown__r1.json'),
        JSON.stringify(makeRecord(item!, false, 'development', '2026-11-24T10:00:00.000Z')));
      await expect(loadDevRubricComparison(partialA3Dir, candidateDir, TASKS_PATH)).rejects.toThrow('outside the development manifest');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
