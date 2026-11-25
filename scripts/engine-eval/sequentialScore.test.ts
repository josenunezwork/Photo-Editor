import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { groupEvalDispatch, planEvalQueueItems } from './evalPlan';
import { buildEvalReport } from './report';
import {
  classifyHeldoutStartupError, formatHeldoutStartupFailure, parseCliArgs, runEval, runTaskQueue,
  type HeldoutStartupCheck,
} from './run';
import { EvalResumeMismatchError } from './resume';
import { prepareEvalArtifactRoots } from './splitArtifacts';
import { matchesEditedScoreTrial, matchesScoreTrial, readDevScoreArchive } from './scoreArchive';
import { compareRubricScores, rubricReceiptDigest, summarizeCohortScores, type RubricObservation } from './score';
import { evaluateDevLook, heldoutScoreOutcome, MATCHED_DRAFT_MARGIN, planScoreStages, poolScoreBaselines, SCORE_LOOKS, scoreRandom, singleMainBaseline, singleMainHeldoutOutcome } from './sequentialScore';
import { ASSUMED_CANARY_EVIDENCE, devTierRegistry, tieredCandidateItems } from './taskTiers';
import { loadEvalTaskSelection } from './tasks';
import { EVAL_TASK_SETS, type EvalTaskRunRecord } from './types';

const devTasks = () => loadEvalTaskSelection('scripts/engine-eval/tasks.json', EVAL_TASK_SETS, 'dev');
const plan = { only: null, runTag: null, runTags: null, repeats: 3, repeatOnly: null, repeatTag: 'r2' } as const;
const observation = (rubric: number): RubricObservation => ({ rubric, delivered: true, judged: true, pass: false });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { resolve, promise };
}

it('reuses the registered three-repeat pair and restricts a screen to one dev repeat', () => {
  const args = ['--out', '/tmp/score', '--budget-micros', '8000000', '--docker-image', 'worker:local',
    '--baseline', '/tmp/a/score.json', '--baseline-noise', '/tmp/b/score.json'];
  expect(parseCliArgs(['--score', ...args])).toMatchObject({ score: true, screen: false, repeats: 3, split: 'all' });
  expect(parseCliArgs(['--score', '--dev-only', ...args])).toMatchObject({ score: true, screen: false, repeats: 3, split: 'dev' });
  expect(() => parseCliArgs(['--score', '--dev-only', ...args, '--split', 'all'])).toThrow('registered cohorts');
  expect(() => parseCliArgs(['--screen', '--dev-only', ...args])).toThrow('paired sequential development');
  expect(parseCliArgs(['--screen', ...args])).toMatchObject({ score: true, screen: true, repeats: 1, split: 'dev' });
  expect(parseCliArgs(['--screen', ...args]).boundedVerifier).toBe(false);
  expect(parseCliArgs(['--screen', ...args, '--bounded-verifier']).boundedVerifier).toBe(true);
  expect(parseCliArgs(['--screen', ...args]).upFrontGlassStop).toBe(false);
  expect(parseCliArgs(['--screen', ...args, '--up-front-glass-stop']).upFrontGlassStop).toBe(true);
  expect(parseCliArgs(['--screen', ...args]).candidateJudgeCache).toBeNull();
  expect(parseCliArgs(['--screen', ...args, '--agy-judge', '--judge-cache', '/tmp/local-judges']).candidateJudgeCache).toBe('/tmp/local-judges');
  expect(() => parseCliArgs(['--score', ...args.slice(0, -2), '--agy-judge'])).toThrow('two archived baselines');
  expect(() => parseCliArgs(['--screen', ...args, '--judge-cache', '/tmp/local-judges'])).toThrow('--agy-judge');
  expect(() => parseCliArgs(['--screen', ...args.slice(0, -2)])).toThrow('--baseline-noise');
  expect(() => parseCliArgs(['--screen', ...args, '--split', 'all'])).toThrow('registered cohorts');
  expect(() => parseCliArgs(['--screen', ...args, '--repeats', '3'])).toThrow('repeat schedule');
  expect(() => parseCliArgs(['--screen', ...args, '--only', 'T2-composite'])).toThrow('registered cohorts');
});

it('registers matched framing arms without accepting an unpaired candidate screen', () => {
  const args = ['--out', '/tmp/framing', '--budget-micros', '6000000', '--settled-stop-micros', '5000000', '--docker-image', 'toolkit', '--agy-judge'];
  expect(parseCliArgs(['--score', '--register-framing-main', ...args])).toMatchObject({ framingMain: true, framingBaselines: null, settledStopMicros: 5_000_000 });
  const paired = ['--screen', ...args, '--baseline', '/tmp/standard-a', '--baseline-noise', '/tmp/standard-b'];
  expect(() => parseCliArgs([...paired, '--framing-baseline', '/tmp/framing-a'])).toThrow('both registered framing');
  expect(parseCliArgs([...paired, '--framing-baseline', '/tmp/framing-a', '--framing-baseline-noise', '/tmp/framing-b']).framingBaselines)
    .toEqual(['/tmp/framing-a', '/tmp/framing-b']);
  expect(() => parseCliArgs([...paired, '--comparison-main', 'main'])).toThrow('a full main revision');
  const revision = 'a'.repeat(40);
  expect(parseCliArgs([...paired, '--framing-baseline', '/tmp/framing-a', '--framing-baseline-noise', '/tmp/framing-b', '--comparison-main', revision]).comparisonMain)
    .toBe(revision);
});

it('matches each phase to the same expanded main arms and keeps the fresh schedule standalone', () => {
  const comparisonMain = 'a'.repeat(40);
  const args = [
    '--agy-judge', '--extended-cohorts', '--removal-dev', '/tmp/marked', '--bounded-verifier',
    '--budget-micros', '10000000', '--settled-stop-micros', '9000000', '--docker-image', 'worker:local',
    '--baseline', '/tmp/a/score.json', '--baseline-noise', '/tmp/b/score.json', '--comparison-main', comparisonMain,
  ];
  expect(parseCliArgs([...args, '--out', '/tmp/screen', '--screen']))
    .toMatchObject({ split: 'dev', screen: true, extendedCohorts: true, boundedVerifier: true });
  expect(parseCliArgs([...args, '--out', '/tmp/dev', '--score', '--dev-only']))
    .toMatchObject({ split: 'dev', screen: false, qualifyHeldout: false, extendedCohorts: true, comparisonMain });
  expect(parseCliArgs([...args, '--out', '/tmp/fresh/heldout', '--qualify-heldout']))
    .toMatchObject({ split: 'heldout', qualifyHeldout: true, extendedCohorts: true, heldoutGeminiReplay: null, comparisonMain });
});

it('limits a single-main comparison to screen, sequential dev-only and standalone fresh qualification', () => {
  const comparison = [
    '--single-main', '--extended-cohorts', '--agy-judge', '--removal-dev', '/tmp/marked',
    '--baseline', '/tmp/a/score.json', '--comparison-main', 'a'.repeat(40), '--docker-image', 'toolkit',
    '--baseline-docker-image-id', `sha256:${'b'.repeat(64)}`, '--operation-plan-effort', 'medium',
    '--evaluate-local-skills', '--bounded-verifier', '--budget-micros', '10000000', '--settled-stop-micros', '9000000',
  ];
  const dev = ['--out', '/tmp/lane/dev', ...comparison];
  expect(parseCliArgs(['--screen', ...dev])).toMatchObject({
    singleMain: true, screen: true, split: 'dev', repeats: 1, evaluateLocalSkills: true, boundedVerifier: true,
  });
  expect(parseCliArgs(['--score', '--dev-only', ...dev])).toMatchObject({
    singleMain: true, screen: false, split: 'dev', repeats: 3, evaluateLocalSkills: true, boundedVerifier: true,
  });
  expect(parseCliArgs(['--qualify-heldout', '--out', '/tmp/lane/fresh/heldout', ...comparison])).toMatchObject({
    singleMain: true, qualifyHeldout: true, split: 'heldout', repeats: 3, evaluateLocalSkills: true, boundedVerifier: true,
  });
  expect(() => parseCliArgs(['--score', ...dev])).toThrow('--single-main requires');
  expect(() => parseCliArgs(['--screen', ...dev, '--baseline-noise', '/tmp/b/score.json'])).toThrow('one --baseline');
  expect(() => parseCliArgs(['--screen', ...dev.filter(arg => arg !== '--extended-cohorts')])).toThrow('registered extended candidate');
});

it('uses one main archive for scores and the historical A/B noise floor for single-main screen and sequential looks', async () => {
  const { tasks } = await devTasks();
  const items = planEvalQueueItems(tasks, plan).slice(0, 12);
  const scores = (value: number) => new Map(items.map(item => [item.runKey, observation(value)]));
  const a = scores(0.5);
  const baseline = singleMainBaseline(items, a, []);
  expect(baseline.observations).toBe(a);
  expect(baseline.detectableDifference).toBeCloseTo(0.0384 * Math.sqrt(174 / items.length));
  const screenLook = evaluateDevLook(items, baseline, scores(0.54), 'screen');
  expect(screenLook.decision).toBe('promote');
  expect(screenLook.standardError).toBe(baseline.standardError);
  expect(screenLook.difference).toBeCloseTo(0.04);
  const seqLook = evaluateDevLook(items, baseline, scores(0.70), SCORE_LOOKS[3]);
  expect(seqLook.decision).toBe('efficacy');
});

it('requires the fresh matched-draft estimate to meet the -0.02 margin as well as a positive all-request interval', () => {
  expect(MATCHED_DRAFT_MARGIN).toBe(-0.02);
  const fresh = { matched: 108, planned: 108, allRequests: { interval: [0.001, 0.1] as const } };
  expect(singleMainHeldoutOutcome(fresh, -0.02)).toBe('qualified');
  expect(singleMainHeldoutOutcome(fresh, -0.021)).toBe('matched-draft-regression');
  expect(singleMainHeldoutOutcome(fresh, null)).toBe('heldout-inconclusive');
  expect(singleMainHeldoutOutcome({ ...fresh, allRequests: { interval: [0, 0.1] } }, 0.05)).toBe('heldout-inconclusive');
});

it('locks look boundaries to drained repeat groups and keeps catalogue photos together', async () => {
  const { tasks } = await devTasks();
  const items = planEvalQueueItems(tasks, plan);
  const groups = groupEvalDispatch(items);
  const staged = planScoreStages(groups, 'sequential', scoreRandom(60984));
  expect(staged.flatMap(stage => stage.groups)).toHaveLength(groups.length);
  expect(staged.flatMap(stage => stage.look ? [stage.look.fraction] : [])).toEqual([0.25, 0.5, 0.75, 1]);
  expect(staged.flatMap(stage => stage.groups)[0]).not.toBe(groups[0]);
  let count = 0;
  const tags: string[] = [];
  for (const stage of staged) {
    const members = stage.groups.flatMap(group => group.photos);
    tags.push(...members.map(photo => photo.runTag!));
    expect(new Set(members.map(photo => photo.runTag)).size).toBe(1);
    count += members.length;
    if (stage.look) {
      const target = Math.ceil(items.length * stage.look.fraction);
      expect(count).toBeGreaterThanOrEqual(target);
      expect(count - stage.groups.at(-1)!.photos.length).toBeLessThan(target);
    }
  }
  expect(tags).toEqual([...tags].sort());
  const screen = planScoreStages(groups, 'screen', scoreRandom(60984));
  expect(screen).toHaveLength(1);
  expect(screen[0]!.groups.flatMap(group => group.photos).map(photo => photo.runKey).sort())
    .toEqual(items.filter(photo => photo.runTag === 'r1').map(photo => photo.runKey).sort());
});

it('spends at most 5% across efficacy looks and lets a screen only reject or promote', async () => {
  expect(SCORE_LOOKS.reduce((spent, look) => spent + look.alpha, 0)).toBeCloseTo(0.0475);
  const { tasks } = await devTasks();
  const items = planEvalQueueItems(tasks, plan).slice(0, 12);
  const scores = (value: number) => new Map(items.map(item => [item.runKey, observation(value)]));
  const baseline = { ...poolScoreBaselines(items, scores(0.5), scores(0.5)), standardError: 0.015, detectableDifference: 0.0373 };
  expect(evaluateDevLook(items, baseline, scores(0.5), SCORE_LOOKS[0]).decision).toBe('futility');
  expect(evaluateDevLook(items, baseline, scores(0.54), SCORE_LOOKS[0]).decision).toBe('continue');
  expect(evaluateDevLook(items, baseline, scores(0.54), SCORE_LOOKS[3]).decision).toBe('efficacy');
  expect(evaluateDevLook(items, baseline, scores(0.533), SCORE_LOOKS[3]).decision).toBe('inconclusive');
  expect(evaluateDevLook(items, baseline, scores(0.56), SCORE_LOOKS[0]).decision).toBe('efficacy');
  expect(evaluateDevLook(items, baseline, scores(0.56), 'screen').decision).toBe('promote');
  expect(evaluateDevLook(items, baseline, scores(0.5), 'screen').decision).toBe('futility');
});

it('scales development gains, uncertainty and thresholds without adding measured pairs or changing decisions', async () => {
  const { tasks } = await devTasks();
  const items = planEvalQueueItems(tasks, plan);
  const { sequential, assumedCanaries } = tieredCandidateItems(items, devTierRegistry(items), []);
  const a = new Map(items.map(item => [item.runKey, observation(0.5)]));
  const b = new Map(items.map((item, index) => [item.runKey, observation(index % 2 ? 0.48 : 0.52)]));
  const measured = poolScoreBaselines(sequential, a, b);
  const imputed = poolScoreBaselines(sequential, a, b, assumedCanaries);
  expect(imputed.weightScale).toBeCloseTo(35 / 42);
  expect(imputed.observations).toEqual(measured.observations);
  expect(imputed.standardError).toBe(measured.standardError);
  expect(() => poolScoreBaselines(items, a, b, assumedCanaries)).toThrow('cannot have measured pairs');

  const early = sequential.filter(item => ['T3-mailbox-text-02', 'T4-mailbox-text-04'].includes(item.task.id) && item.runTag === 'r1');
  for (const { selected, look, scale } of [
    { selected: early, look: SCORE_LOOKS[0], scale: 2 / 9 },
    { selected: early, look: 'screen' as const, scale: 2 / 9 },
    { selected: sequential, look: SCORE_LOOKS[3], scale: 35 / 42 },
  ]) {
    for (const gain of [0, 0.012, 0.05, 0.1]) {
      const candidate = new Map(selected.map(item => [item.runKey, observation(measured.observations.get(item.runKey)!.rubric + gain)]));
      const without = evaluateDevLook(selected, measured, candidate, look);
      const withCanaries = evaluateDevLook(selected, imputed, candidate, look);
      expect(withCanaries).toMatchObject({ decision: without.decision, trials: without.trials, photos: without.photos });
      expect(withCanaries.weightScale).toBeCloseTo(scale);
      expect(withCanaries.difference).toBeCloseTo(without.difference * scale);
      expect(withCanaries.standardError).toBeCloseTo(without.standardError * scale);
      expect(withCanaries.detectableDifference).toBeCloseTo(without.detectableDifference * scale);
      expect(withCanaries.interval90[0]).toBeCloseTo(without.interval90[0] * scale);
      expect(withCanaries.interval90[1]).toBeCloseTo(without.interval90[1] * scale);
      if (without.screen) {
        expect(withCanaries.screen?.minimumGain).toBeCloseTo(without.screen.minimumGain * scale);
        expect(withCanaries.screen?.difference).toBeCloseTo(without.screen.difference * scale);
      } else {
        expect(withCanaries.practicalGain).toBeCloseTo(without.practicalGain! * scale);
        expect(withCanaries.adjustedLower).toBeCloseTo(without.adjustedLower! * scale);
      }
    }
  }
});

it('reports each candidate canary only as assumed even if measured receipts are present', async () => {
  const { tasks } = await devTasks();
  const items = planEvalQueueItems(tasks, plan);
  const { assumedCanaries } = tieredCandidateItems(items, devTierRegistry(items), []);
  const ids = new Set(assumedCanaries.map(row => row.taskId));
  const canaries = items.filter(item => item.runTag === 'r1' && ids.has(item.task.id));
  const measured = items.find(item => item.task.id === 'T2-composite')!;
  const outRoot = await mkdtemp(join(tmpdir(), 'candidate-report-'));
  try {
    await mkdir(join(outRoot, 'runs'));
    const receipt = JSON.stringify({
      finalPhase: 'succeeded', firstDraftMs: 100, resultFile: 'a-result.png',
      judge: { error: null, overallPass: true, checks: [{ id: 'check', pass: true }] },
    });
    for (const item of [...canaries, measured]) await writeFile(join(outRoot, 'runs', `${item.runKey}.json`), receipt);
    await buildEvalReport({
      outRoot, items: [...canaries, measured], assumedCanaries, dryRun: true, stopReason: null,
      budget: { budgetMicros: 0, settledMicros: 0, heldMicros: 0, entries: [] },
    });
    const json = JSON.parse(await readFile(join(outRoot, 'evaluation.json'), 'utf8')) as unknown;
    const markdown = await readFile(join(outRoot, 'report.md'), 'utf8');
    expect(assumedCanaries).toHaveLength(7);
    expect(json).toMatchObject({
      assumedCanaries: [...ids].map(taskId => ({ taskId, difference: 0, evidence: ASSUMED_CANARY_EVIDENCE })),
      sets: [{ recorded: 1, planned: 1, outputs: 1, judged: 1 }],
      tasks: [{ id: measured.task.id, judges: 1 }],
      trials: [{ runKey: measured.runKey, judgeScore: 1 }],
    });
    for (const item of canaries) {
      expect(markdown.split('\n').filter(line => line.includes(item.task.id)))
        .toEqual([`| ${item.task.id} | 0 | ${ASSUMED_CANARY_EVIDENCE} |`]);
    }
    expect(markdown).toContain(`runs/${measured.runKey}.json`);
  } finally {
    await rm(outRoot, { recursive: true, force: true });
  }
});

it('limits an isolated source swing in the screen and promotes a gain across sources', async () => {
  const { tasks } = await devTasks();
  const task = tasks.find(task => task.status === 'frontier')!;
  const cohort = Array.from({ length: 25 }, (_, index) => ({ ...task, id: `task-${index}`, photoPaths: [`photo-${index}.jpg`] }));
  const items = planEvalQueueItems(cohort, plan).filter(item => item.runTag === 'r1');
  const scores = (rubric: (index: number) => number) => new Map(items.map((item, index) => [item.runKey, observation(rubric(index))]));
  const reference = scores(() => 0);
  const baseline = poolScoreBaselines(items, reference, reference);
  const isolated = scores(index => index === 0 ? 1 : 0);
  const result = evaluateDevLook(items, baseline, isolated, 'screen');
  expect(result).toMatchObject({ look: 'screen', decision: 'futility', adjustedLower: null, screen: { minimumGain: 0.01, photoClip: 0.2 } });
  expect(result.difference).toBeCloseTo(0.04);
  expect(result.screen?.difference).toBeCloseTo(0.008);
  expect(evaluateDevLook(items, baseline, isolated, 'historical-screen').decision).toBe('promote');
  expect(evaluateDevLook(items, baseline, scores(index => index === 0 ? 1 : 0.05), 'screen').decision).toBe('promote');
});

it('pairs the exact repeat and source and gives a multi-photo task one manifest task weight', async () => {
  const { tasks } = await devTasks();
  const first = tasks.find(task => task.status === 'frontier')!;
  const catalogue = { ...first, id: 'catalogue', set: 'everyday' as const, photoPaths: ['a', 'b'] };
  const other = { ...first, id: 'other', photoPaths: ['a'] };
  const items = planEvalQueueItems([catalogue, other], { ...plan, repeats: 2 });
  const values = [0.3, 0.5, 0.7, -0.1, 0.5, 0.7];
  const a = new Map(items.map(item => [item.runKey, observation(0)]));
  const b = new Map(items.map((item, index) => [item.runKey, observation(values[index]!)]));
  const baseline = poolScoreBaselines(items, a, b);
  const result = evaluateDevLook(items, baseline, b, SCORE_LOOKS[3]);
  expect(result).toMatchObject({ photos: 2, trials: 6 });
  expect(result.difference).toBeCloseTo(0.25);
  const unequal = items.filter(item => item.task === catalogue || item.runTag === 'r1');
  const paired = compareRubricScores(unequal, a, b)[0]!;
  expect(paired).toMatchObject({ matched: 5, allRequests: { photos: 2 } });
  expect(paired.allRequests!.difference).toBeCloseTo((0.3 + 0.7) / 2);
  const misplaced = new Map(b);
  misplaced.delete(items[0]!.runKey);
  misplaced.set('catalogue__r3__p01', observation(0.3));
  expect(() => evaluateDevLook(items, baseline, misplaced, SCORE_LOOKS[3])).toThrow('all planned paired receipts');
});

it('requires the independent judge route, complete fresh cohort and positive primary interval to qualify', () => {
  const score = (interval: readonly [number, number], matched = 90) => ({ matched, planned: 90, allRequests: { interval } });
  expect(heldoutScoreOutcome(score([0.01, 0.07]), false)).toBe('qualification-required');
  expect(heldoutScoreOutcome(undefined, true)).toBe('heldout-inconclusive');
  expect(heldoutScoreOutcome(score([0.01, 0.07], 89), true)).toBe('heldout-inconclusive');
  expect(heldoutScoreOutcome(score([0, 0.07]), true)).toBe('heldout-inconclusive');
  expect(heldoutScoreOutcome(score([-0.07, -0.01]), true)).toBe('heldout-regression');
  expect(heldoutScoreOutcome(score([0.01, 0.07]), true)).toBe('qualified');
});

it('checks a development archive before opening any private receipt', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sequential-score-'));
  try {
    await mkdir(join(dir, 'runs'));
    await mkdir(join(dir, 'heldout'));
    const { tasks } = await devTasks();
    const item = planEvalQueueItems(tasks, plan)[0]!;
    const record = {
      runKey: item.runKey, taskId: item.task.id, runTag: item.runTag, dryRun: false,
      prompt: item.task.prompt,
      sourcePhoto: `/a/different/worktree/${item.task.photoPaths[item.photoIndex]}`, resultFile: null, judge: null,
    } as EvalTaskRunRecord;
    expect(matchesScoreTrial({ item, record })).toBe(true);
    expect(matchesScoreTrial({ item, record: { ...record, runTag: 'r2' } })).toBe(false);
    expect(matchesScoreTrial({ item, record: { ...record, sourcePhoto: 'other.jpg' } })).toBe(false);
    const edited = { ...record, resultFile: `runs/${item.runKey}/result.png`, error: null };
    expect(matchesEditedScoreTrial({ item, record: edited })).toBe(true);
    expect(matchesScoreTrial({ item, record: edited })).toBe(false);
    const rubric = new Map([[item.runKey, { rubric: 0, delivered: false, judged: false, pass: false }]]);
    const score = {
      version: 2, revision: 'a'.repeat(40), protocol: '{}', cohortDigest: 'b'.repeat(64), receiptDigest: 'c'.repeat(64),
      devReceiptDigest: rubricReceiptDigest(rubric), cohorts: summarizeCohortScores([item], rubric),
    };
    const scorePath = join(dir, 'score.json');
    const recordPath = join(dir, 'runs', `${item.runKey}.json`);
    const privatePath = join(dir, 'heldout', 'private.json');
    await writeFile(scorePath, JSON.stringify(score));
    await writeFile(recordPath, JSON.stringify(record));
    expect((await readDevScoreArchive(scorePath, [item])).rubric).toEqual(rubric);
    await writeFile(scorePath, JSON.stringify({ ...score, devReceiptDigest: 'd'.repeat(64) }));
    await expect(readDevScoreArchive(scorePath, [item])).rejects.toThrow('differ from score.json');
    await writeFile(privatePath, 'unreadable as JSON');
    await rm(recordPath);
    await symlink(privatePath, recordPath);
    await expect(readDevScoreArchive(scorePath, [item])).rejects.toThrow('requires DEV paths');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it.each(['futility', 'efficacy'] as const)('drains admissions and decides %s before admitting any later dispatch', async outcome => {
  const ran: string[] = [];
  const looks: number[] = [];
  const ready = deferred();
  const firstLook = deferred();
  const gate = deferred();
  const queue = runTaskQueue({
    items: ['first', 'slow', 'repeat-2', 'private'], concurrency: 2,
    startWorker: async slot => slot, closeWorker: async () => {},
    beforeItem: async item => {
      if (item === 'slow') await ready.promise;
      return 'continue';
    },
    runItem: async (_slot, item) => { ran.push(item); return item; },
    stages: { ends: [2, 3, 4], complete: async index => {
      looks.push(index);
      if (index !== 0) return 'continue';
      firstLook.resolve();
      await gate.promise;
      return outcome === 'futility' ? 'stop' : { advanceTo: 2 };
    } },
  });
  try {
    await vi.waitFor(() => expect(ran).toEqual(['first']));
    expect(looks).toEqual([]);
    ready.resolve();
    await firstLook.promise;
    expect(ran).toEqual(['first', 'slow']);
  } finally {
    ready.resolve();
    gate.resolve();
    await queue;
  }
  expect((await queue).completedCount).toBe(outcome === 'futility' ? 2 : 3);
  expect(looks).toEqual(outcome === 'futility' ? [0] : [0, 2]);
  expect(ran).toEqual(outcome === 'futility' ? ['first', 'slow'] : ['first', 'slow', 'private']);
});

it('keeps the next stage closed when its registered prefix has an unrecoverable error', async () => {
  const ran: string[] = [];
  const complete = vi.fn(async () => 'continue' as const);
  const queue = await runTaskQueue({
    items: ['first', 'missing-receipt', 'private'], concurrency: 2, maxRetriesOnWorkerFailure: 0,
    startWorker: async slot => slot, closeWorker: async () => {},
    runItem: async (_slot, item) => {
      ran.push(item);
      if (item === 'missing-receipt') throw new Error('Failed to write receipt');
      return item;
    },
    stages: { ends: [2, 3], complete },
  });
  expect(queue.stoppedEarly).toBe(true);
  expect(queue.itemErrors.size).toBe(1);
  expect(complete).not.toHaveBeenCalled();
  expect(ran).toEqual(['first', 'missing-receipt']);
});

it('reports a closed sanitized error code and check name on held-out startup failures without leaking held-out identifiers', () => {
  const enoent = Object.assign(
    new Error("ENOENT: no such file or directory, open '/worktree/tests/fixtures/photos/smb/holdout-fixtures/H11-1.jpg' for task H11 Make a square listing photo data:image/png;base64,AAAA"),
    { code: 'ENOENT' },
  );
  const formatted = formatHeldoutStartupFailure(enoent, 'heldout-fixture-verify');
  expect(formatted).toBe('Evaluation failed [code=enoent, check=heldout-fixture-verify]. The operator diagnostic is in heldout/error.txt.');
  for (const forbidden of ['H11', 'H11-1.jpg', 'holdout-fixtures', 'square listing', 'data:image', '/worktree']) {
    expect(formatted).not.toContain(forbidden);
  }
  expect(classifyHeldoutStartupError(new EvalResumeMismatchError('Cannot resume: H12 protocol changed'))).toBe('resume-mismatch');
  expect(classifyHeldoutStartupError(new Error('--budget-ledger must be inside a private heldout directory (mode 0700).'))).toBe('private-path-violation');
  expect(classifyHeldoutStartupError(new Error('This scoring run already has reservations.'))).toBe('budget-scope-conflict');
  expect(classifyHeldoutStartupError(new Error('Commit tracked worktree changes before scoring a revision.'))).toBe('dirty-worktree');
  expect(classifyHeldoutStartupError(new Error('The archived engine differs from the comparison main revision.'))).toBe('baseline-lineage-mismatch');
  expect(classifyHeldoutStartupError(new Error('The single main archive differs from the registered protocol or development fixtures.'))).toBe('protocol-mismatch');
  expect(classifyHeldoutStartupError(new Error('The full fixture digest differs from the archived main cohort.'))).toBe('fixture-digest-mismatch');
  expect(classifyHeldoutStartupError(new Error('Registered main receipts need both qualification judges.'))).toBe('missing-qualification-judge');
  expect(classifyHeldoutStartupError(new Error('Held-out baseline receipts are incomplete or differ from score.json.'))).toBe('baseline-receipt-mismatch');
  expect(classifyHeldoutStartupError(new Error('Task H22: a crop or edit region falls outside the 100 × 100 source holdout-fixtures/H22-1.png.'))).toBe('fixture-validation-failed');
  const unknown = formatHeldoutStartupFailure(new Error('Unexpected crash on H-frame-square with secret prompt text'), 'heldout-baseline-archive');
  expect(unknown).toBe('Evaluation failed [code=startup-error, check=heldout-baseline-archive]. The operator diagnostic is in heldout/error.txt.');
  expect(unknown).not.toContain('H-frame-square');
  expect(unknown).not.toContain('secret prompt');
});

it('tracks the exact startup check when a held-out run fails before worker dispatch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'engine-eval-heldout-startup-'));
  try {
    const out = join(root, 'fresh', 'heldout');
    const badLedger = join(root, 'public-ledger.json');
    const options = parseCliArgs([
      '--split', 'heldout', '--dry-run', '--out', out, '--budget-ledger', badLedger, '--budget-scope', 'test-scope',
    ]);
    const roots = await prepareEvalArtifactRoots(options.outRoot, options.split, false, true);
    let check: HeldoutStartupCheck = 'private-artifact-roots';
    let caught: unknown;
    try {
      await runEval(options, roots, next => { check = next; });
    } catch (error) {
      caught = error;
    }
    expect(check).toBe('budget-ledger-access');
    const sanitized = formatHeldoutStartupFailure(caught, check);
    expect(sanitized).toBe('Evaluation failed [code=private-path-violation, check=budget-ledger-access]. The operator diagnostic is in heldout/error.txt.');
    expect(sanitized).not.toContain(root);
    expect(sanitized).not.toContain('public-ledger');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
