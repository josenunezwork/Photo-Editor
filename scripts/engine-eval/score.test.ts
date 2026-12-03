import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { GeneralImageModelTurnError, GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { expect, it, vi } from 'vitest';
import { EvalBudgetTracker } from './budget';
import { EVAL_MODEL_RETRY_BACKOFF_MS, runEvalModelTurn } from './modelRefusals';
import {
  buildManagedEngineArgs, createEvalQuotaStop, formatLayerProgramSourceKind, formatModelTurnError, groupEvalDispatch, isCompleteScoreReceipt, parseCliArgs,
  planEvalQueueItems, projectDevBudget, recoverScoreDispatch, resizeAlpha8Bilinear, runTaskQueue, selectFrontierLiteItems,
  summarizeLayerProgramForReceipt, summarizeLayerProgramVerdictForReceipt,
} from './run';
import {
  BENCH_COHORT_REVISION, bootstrapPhotoDifferences, compareRubricScores, DETECTABLE_DIFFERENCE_MULTIPLIER,
  detectableDifferenceMultiplier, formatFamilyScores, formatPairedRubricScores, matchesBaselineProtocol, pairedPowerLabel,
  parseScoreBaseline, photoDifferenceStats, rubricReceiptDigest, scoreRefusalSummary, scoreRubricReceipts,
  summarizeCohortScores, summarizeFamilyScores, type RubricObservation,
} from './score';
import {
  artifactRootFor, assertPrivateEvalLedger, installPrivateEvalDocker, prepareEvalArtifactRoots, preparePrivateEvalScratch,
} from './splitArtifacts';
import { isFreshHoldout } from './taskSets';
import { loadEvalTaskSelection, parseEvalTaskSets } from './tasks';

it('formats rejected proposal fields for evaluator receipts and CLI output without raw text', () => {
  const error = new GeneralImageModelTurnError('invalid-proposal', null,
    'layer-program-plan proposal does not parse (reframe.margin out of range 0..0.49)');
  expect(formatModelTurnError(error)).toBe('invalid-proposal: proposal.reframe.margin: invalid-value');
  expect(formatModelTurnError(new GeneralImageModelTurnError('invalid-proposal', null, 'PRIVATE')))
    .toBe('invalid-proposal: proposal: not-allowed');
});

it('records the structural validation reason of an unsent model request', () => {
  const detail = 'pre[0].protect exceeds matte depth 3.';
  expect(formatModelTurnError(new GeneralImageUnsentModelRequestError('invalid-request', detail))).toBe(`invalid-request: ${detail}`);
});

it('requires complete cohorts, a known provider recipe and a declared score budget', () => {
  const args = ['--score', '--out', '/tmp/score', '--budget-micros', '8000000', '--docker-image', 'worker:local'];
  expect(parseCliArgs(args)).toMatchObject({
    score: true, split: 'all', repeats: 3, plannerProvider: 'codex-cli', criticProvider: 'codex-cli',
    modelServiceTier: 'fast', judgeProvider: 'codex-cli', imageProvider: 'openai', requireReadyWorkers: true,
  });
  for (const extras of [
    ['--split', 'dev'], ['--repeats', '2'], ['--set', 'all'], ['--skip-judge'], ['--judge-provider', 'gemini'],
    ['--planner-provider', 'openai'], ['--critic-model', 'gpt-other'],
  ]) expect(() => parseCliArgs([...args, ...extras])).toThrow('--score requires');
  expect(() => parseCliArgs([...args, '--budget-ledger', '/tmp/shared'])).toThrow('--budget-scope');
  expect(() => parseCliArgs(['--out', '/tmp/elsewhere', '--split', 'heldout'])).toThrow('named heldout');
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--split', 'all', '--only', 'H03'])).toThrow('no task ID filters');
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--split', 'all', '--run-tag', 'x/../../../escape'])).toThrow('Run tags');
});

it('records a failed catalogue and failed individual trial as zeroes and continues on the same worker', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'engine-eval-failed-receipts-'));
  try {
    const runDir = join(dir, 'runs');
    await mkdir(runDir);
    const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', ['everyday'], 'dev');
    const catalogue = tasks.find(task => task.category === 'catalogue')!;
    const single = tasks.find(task => task.status === 'frontier' && task.photoPaths.length === 1)!;
    const options = parseCliArgs(['--out', dir, '--repeats', '2']);
    const [collection, photo, next] = groupEvalDispatch(planEvalQueueItems([catalogue, single], options));
    const first = collection!.photos[0]!;
    const firstPath = join(runDir, `${first.runKey}.json`);
    await writeFile(firstPath, 'prior receipt bytes');
    const budget = await EvalBudgetTracker.open(join(dir, 'budget.json'), 1_000_000);
    const run = vi.fn(async (dispatch: typeof collection) => {
      if (dispatch === collection) throw new Error('Catalogue authoring failed.');
      if (dispatch === photo) throw new Error('Trial failed before its source was written.');
      return [];
    });
    const queue = await runTaskQueue({
      items: [collection!, photo!, next!], concurrency: 1,
      startWorker: async () => ({}), closeWorker: async () => {},
      runItem: (_, dispatch, _slot, signal) => recoverScoreDispatch({
        photos: dispatch.photos, budget, budgetScope: null, signal, outRoot: () => dir,
        imageCostMicros: 500_000, catalogue: dispatch.setKey !== null, run: () => run(dispatch),
      }),
    });
    expect(run).toHaveBeenCalledTimes(3);
    expect(queue.itemErrors.size).toBe(0);
    expect(queue.completedCount).toBe(3);
    expect(await readFile(firstPath, 'utf8')).toBe('prior receipt bytes');
    const failed = [...collection!.photos.slice(1), ...photo!.photos];
    const records = queue.results.flatMap(records => records ?? []);
    expect(records).toHaveLength(failed.length);
    for (const [index, item] of failed.entries()) {
      const record = records[index]!;
      expect(isCompleteScoreReceipt({ item, record })).toBe(true);
      expect(isCompleteScoreReceipt({ item, record: null })).toBe(false);
      expect(record).toMatchObject({
        runKey: item.runKey, finalPhase: 'failed', resultFile: null, judge: null,
        error: index < collection!.photos.length - 1 ? 'Catalogue authoring failed.' : 'Trial failed before its source was written.',
      });
      expect(JSON.parse(await readFile(join(runDir, `${item.runKey}.json`), 'utf8'))).toMatchObject(record);
      expect(scoreRubricReceipts([{ item, record }]).get(item.runKey)).toEqual({
        rubric: 0, delivered: false, judged: false, pass: false,
      });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('keeps held-out writes and shared ledgers in private real directories', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'engine-eval-privacy-'));
  try {
    const realDir = await prepareEvalArtifactRoots(join(dir, 'good'), 'all');
    const privateRoot = artifactRootFor(realDir, 'heldout');
    expect((await lstat(privateRoot)).mode & 0o777).toBe(0o700);
    expect(privateRoot.endsWith('/good/heldout')).toBe(true);
    await expect(assertPrivateEvalLedger(join(privateRoot, 'ledger.json'))).resolves.toBe(join(privateRoot, 'ledger.json'));
    await expect(assertPrivateEvalLedger(join(dir, 'ledger.json'))).rejects.toThrow('private heldout');
    await expect(prepareEvalArtifactRoots(join(dir, 'good'), 'all')).rejects.toMatchObject({ code: 'EEXIST' });

    const staleOutput = join(dir, 'stale-score');
    await mkdir(staleOutput);
    await expect(prepareEvalArtifactRoots(staleOutput, 'all', true)).rejects.toMatchObject({ code: 'EEXIST' });
    await prepareEvalArtifactRoots(join(dir, 'new-score'), 'all', true);

    const unsafe = join(dir, 'unsafe');
    await mkdir(unsafe);
    await symlink(dir, join(unsafe, 'heldout'));
    await expect(prepareEvalArtifactRoots(unsafe, 'all')).rejects.toMatchObject({ code: 'EEXIST' });
    await expect(assertPrivateEvalLedger(join(unsafe, 'heldout', 'ledger.json'))).rejects.toThrow('private heldout');
    await symlink(join(dir, 'escape'), join(privateRoot, 'ledger.json'));
    await expect(assertPrivateEvalLedger(join(privateRoot, 'ledger.json'))).rejects.toThrow('private regular file');

    const scratch = join(privateRoot, 'scratch');
    await preparePrivateEvalScratch(scratch);
    const child = join(scratch, 'worker-sub');
    await mkdir(child, { mode: 0o700 });
    expect((await lstat(join(scratch, '.git'))).mode & 0o777).toBe(0o700);
    expect(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: child, encoding: 'utf8' }).trim()).toBe(scratch);
    // Repeated calls on resume keep the isolated Git root private without failing.
    await preparePrivateEvalScratch(scratch);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('keeps Docker experiment output in the attached stream for private runs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'engine-eval-docker-'));
  try {
    const client = join(dir, "Test's docker");
    await writeFile(client, '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o700 });
    await installPrivateEvalDocker(dir, client);
    const launch = join(dir, 'docker');
    const host = 'unix:///private/test.sock';
    expect(execFileSync(launch, ['--host', host, 'create', '--name', 'photo', 'engine'], { encoding: 'utf8' }).trim().split('\n'))
      .toEqual(['--host', host, 'create', '--log-driver', 'none', '--name', 'photo', 'engine']);
    expect(execFileSync(launch, ['--host', host, 'start', '--attach', 'photo'], { encoding: 'utf8' }).trim().split('\n'))
      .toEqual(['--host', host, 'start', '--attach', 'photo']);
    const args = parseCliArgs(['--out', dir]);
    expect(buildManagedEngineArgs({ ...args, computeSlots: undefined, dockerSocket: '/private/test.sock' }))
      .toEqual(expect.arrayContaining(['--docker-socket', '/private/test.sock']));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('halts score dispatch on quota or billing and preserves in-flight settlement', async () => {
  const stop = createEvalQuotaStop(true);
  const ledger = new EvalBudgetTracker({ budgetMicros: 8_000_000 });
  const reservation = { taskRunId: 'active', kind: 'image-edit' as const, holdMicros: 500_000 };
  const active = await stop.reserve(ledger, reservation, true);
  stop.observeImage('local-denial', 'openai', { dispatch: 'notSent', kind: 'billing' });
  expect(stop.signal.aborted).toBe(false);
  stop.observeModel('unclassified', 'codex-cli', new GeneralImageModelTurnError('provider-refused'));
  expect(stop.signal.aborted).toBe(false);
  stop.observeModel('first', 'codex-cli', new GeneralImageModelTurnError('provider-refused', null, null, 'provider-rate-limited'));
  stop.observeImage('second', 'openai', { dispatch: 'sent', kind: 'content' });
  await expect(stop.reserve(ledger, reservation, true)).rejects.toThrow('first');
  await ledger.settleAtomic(active, 90_000);
  expect(ledger.snapshot()).toMatchObject({ settledMicros: 90_000, heldMicros: 0 });
  expect(stop.block()?.runKey).toBe('first');

  const overage = createEvalQuotaStop(true);
  overage.observeCharge('trial', 500_001, 500_000);
  expect(overage.signal.aborted).toBe(true);
  const image = createEvalQuotaStop(true);
  image.observeImage('trial', 'openai', { dispatch: 'sent', kind: 'content' });
  expect(image.signal.aborted).toBe(true);
  const judge = createEvalQuotaStop(true);
  judge.observeJudge('trial', 'codex-cli', 402);
  expect(judge.signal.aborted).toBe(true);
});

it('stops a filtered evaluation if a provider charge exceeds the reservation', async () => {
  const stop = createEvalQuotaStop();
  const ledger = new EvalBudgetTracker({ budgetMicros: 1_500_000 });
  stop.observeCharge('within-reservation', 500_000, 500_000);
  expect(stop.signal.aborted).toBe(false);

  stop.observeCharge('over-reservation', 500_001, 500_000);
  await expect(stop.reserve(ledger, {
    taskRunId: 'next',
    kind: 'image-edit',
    holdMicros: 500_000,
  }, true)).rejects.toThrow('charge above its reservation');
  expect(ledger.heldMicros()).toBe(0);
});

it('backs off, retries transient model or transport failures once, and dispatches the next trial', async () => {
  const unavailable = new GeneralImageModelTurnError('provider-refused', null, null, 'provider-unavailable');
  const transport = Object.assign(new Error('connection reset'), { code: 'ECONNRESET' });
  const recovered = vi.fn<() => Promise<string>>().mockRejectedValueOnce(unavailable).mockResolvedValueOnce('recovered');
  const exhausted = vi.fn<() => Promise<string>>().mockRejectedValue(transport);
  const refused = vi.fn<() => Promise<string>>().mockRejectedValue(new GeneralImageModelTurnError('provider-refused'));
  const onFailure = vi.fn();
  const started = performance.now();
  const result = await runTaskQueue({
    items: [recovered, exhausted, refused, async () => 'next'], concurrency: 1,
    startWorker: async () => true, closeWorker: async () => {},
    runItem: async (_, call, _slot, signal) => runEvalModelTurn({ call, signal, retry: true, onFailure }).catch(() => 'trial failed'),
  });
  expect(result.results).toEqual(['recovered', 'trial failed', 'trial failed', 'next']);
  expect(onFailure.mock.calls.map(([, kind, willRetry]) => [kind, willRetry])).toEqual([
    ['transient', true], ['transient', true], ['transient', false], ['refused', false],
  ]);
  expect(recovered).toHaveBeenCalledTimes(2);
  expect(exhausted).toHaveBeenCalledTimes(2);
  expect(refused).toHaveBeenCalledOnce();
  expect(performance.now() - started).toBeGreaterThanOrEqual(2 * EVAL_MODEL_RETRY_BACKOFF_MS - 10);
});

it('blocks a pending retry after a peer reports quota', async () => {
  const stop = createEvalQuotaStop(true);
  const call = vi.fn(async () => { throw new GeneralImageModelTurnError('provider-refused', null, null, 'provider-unavailable'); });
  await expect(runEvalModelTurn({ call, retry: true, signal: stop.signal,
    onFailure: () => stop.observeJudge('peer', 'codex-cli', 429),
  })).rejects.toMatchObject({ name: 'AbortError' });
  expect(call).toHaveBeenCalledOnce();
});

it('allows exactly five percent terminal refusals and invalidates the fourteenth in a 264-photo score', () => {
  const failed = { record: { modelRefusal: { role: 'critic' as const, kind: 'transient' as const } } };
  const completed = { record: {} };
  expect(scoreRefusalSummary([failed, ...Array.from({ length: 19 }, () => completed)]))
    .toEqual({ count: 1, planned: 20, invalid: false });
  const trials = (count: number) => Array.from({ length: 264 }, (_, index) => index < count ? failed : completed);
  expect(scoreRefusalSummary(trials(13))).toEqual({ count: 13, planned: 264, invalid: false });
  expect(scoreRefusalSummary(trials(14))).toEqual({ count: 14, planned: 264, invalid: true });
});

it('keeps shared ledger detail out of the development report', () => {
  const budget = new EvalBudgetTracker({ budgetMicros: 8_000_000 });
  const dev = budget.reserve({ taskRunId: 'run-a/dev-case', kind: 'image-edit', holdMicros: 500_000 });
  budget.settle(dev, 52_000);
  budget.reserve({ taskRunId: 'run-a/private-case', kind: 'image-edit', holdMicros: 500_000 });
  const earlier = budget.reserve({ taskRunId: 'earlier/dev-case', kind: 'image-edit', holdMicros: 500_000 });
  budget.settleFailClosed(earlier);

  const result = projectDevBudget(budget.snapshot(), new Set(['run-a/dev-case']));
  expect(result).toMatchObject({ settledMicros: 52_000, heldMicros: 0, budgetMicros: 8_000_000 });
  expect(result.entries.map(entry => entry.taskRunId)).toEqual(['run-a/dev-case']);
});

it('scores each catalogue photo and prints only aggregates for the holdout', async () => {
  const path = resolve('scripts/engine-eval/tasks.json');
  const opts = parseCliArgs(['--out', '/tmp/eval', '--split', 'all', '--repeats', '1']);
  const { tasks } = await loadEvalTaskSelection(path, opts.sets, opts.split);
  const previousHoldout = tasks.find(task => task.id === 'H08')!;
  const freshHoldout = tasks.find(task => isFreshHoldout(task) && task.category === 'composite')!;
  const selected = [
    ...tasks.filter(task => task.category === 'catalogue' && task.split === 'dev'),
    previousHoldout,
    freshHoldout,
  ];
  const items = planEvalQueueItems(selected, opts);
  const rows = items.map(item => ({
    item,
    record: {
      resultFile: 'private.png',
      judge: {
        overallPass: item.photoIndex !== 8,
        error: null,
        settledMicros: 0,
        model: 'fixture',
        summary: 'PRIVATE',
        inputTokens: null,
        outputTokens: null,
        durationMs: 10,
        checks: item.task.rubric.map(check => ({ id: check.id, pass: item.photoIndex !== 8, reason: 'PRIVATE' })),
      },
      measures: [{ id: 'size', kind: 'size' as const, value: 0, score: 1, full: 0, zero: 1, unit: 'px error' }],
      firstDraftMs: 1000 + item.photoIndex * 100,
      settledImageMicros: 180_000,
      heldImageMicros: 0,
      sourceFile: 'private.png',
    },
  }));
  const scores = summarizeFamilyScores(rows);
  expect(scores).toMatchObject([
    { cohort: 'dev', family: 'catalogue', trials: 10, judged: 10, passes: 9, meanRubric: 0.9, delivered: 10, deliveredMeanRubric: 0.9, drafts: 10, medianDraftMs: 1450, accountedMicros: 1800000 },
    { cohort: 'dev', family: 'composite', trials: 1, judged: 1, passes: 1 },
    { cohort: 'dev-retired-holdout', family: 'composite', trials: 1, judged: 1, passes: 1 },
    { cohort: 'heldout', family: 'composite', trials: 1, judged: 1, passes: 1, measured: { size: { checks: 1, observed: 1, mean: 1 } } },
    { cohort: 'heldout-fresh', family: 'composite', trials: 1, judged: 1, passes: 1 },
  ]);
  expect(summarizeFamilyScores(rows, new Map([[rows[0]!.item.runKey, 680_000]]))).toEqual(
    scores.map((score, index) => index === 0 ? { ...score, accountedMicros: 2_300_000 } : score),
  );
  const oneRefused = rows.map(row => row.item.task.id === freshHoldout.id
    ? { ...row, record: { ...row.record, modelRefusal: { role: 'critic' as const, kind: 'transient' as const } } }
    : row);
  expect(summarizeFamilyScores(oneRefused)).toContainEqual(expect.objectContaining({
    cohort: 'heldout-fresh', family: 'composite', trials: 1, recorded: 1, judged: 0, passes: 0, meanRubric: 0,
    measured: expect.objectContaining({ size: { checks: 1, observed: 0, mean: 0 } }), accountedMicros: 180_000,
  }));
  const observations = scoreRubricReceipts(rows);
  const comparisons = [
    { cohort: 'dev', matched: 11, planned: 11 },
    { cohort: 'dev-retired-holdout', matched: 1, planned: 1 },
    { cohort: 'heldout', matched: 1, planned: 1 },
    { cohort: 'heldout-fresh', matched: 1, planned: 1 },
  ];
  expect(compareRubricScores(items, observations, observations)).toMatchObject(comparisons);
  const quarantined = rows.map(row => row.item.task === previousHoldout
    ? { ...row, item: { ...row.item, task: { ...previousHoldout, status: 'quarantined' as const } } }
    : row);
  expect(summarizeFamilyScores(quarantined).map(row => row.cohort)).toEqual(['dev', 'heldout', 'heldout-fresh']);
  expect(compareRubricScores(quarantined.map(row => row.item), observations, observations)).toMatchObject([
    { cohort: 'dev', matched: 10, planned: 10 }, ...comparisons.slice(2),
  ]);
  const raw = {
    version: 2, revision: '1'.repeat(40), protocol: 'protocol', cohortDigest: 'digest',
    receiptDigest: rubricReceiptDigest(observations), cohorts: summarizeCohortScores(items, observations), families: scores,
  };
  const baseline = parseScoreBaseline(raw, 'protocol', 'digest', scores);
  expect(() => parseScoreBaseline(raw, 'different', 'digest', scores)).toThrow('does not match');
  expect(() => parseScoreBaseline({ ...raw, version: 1 }, 'protocol', 'digest', scores)).toThrow('does not match');
  expect(() => parseScoreBaseline({ ...raw, cohorts: [] }, 'protocol', 'digest', scores)).toThrow('cohort totals');
  expect(() => parseScoreBaseline({ ...raw, families: scores.slice(0, 1) }, 'protocol', 'digest', scores)).toThrow('does not match');
  const report = formatFamilyScores(scores, baseline);
  expect(report).toContain('| heldout | composite | 1/1 (+0)');
  expect(report).toContain('size 1.000 (+0.000) [1/1]');
  for (const privateText of [freshHoldout.id, 'private.png', 'PRIVATE', freshHoldout.prompt]) {
    expect(report).not.toContain(privateText);
    expect(JSON.stringify(raw)).not.toContain(privateText);
  }
});

it('bootstraps whole photos with deterministic percentile bounds and variance', () => {
  const photos = new Map([
    ['a', { weightedSum: 0.4, weight: 2 }],
    ['b', { weightedSum: 0.4, weight: 1 }],
    ['c', { weightedSum: 0.6, weight: 1 }],
  ]);
  const summary = bootstrapPhotoDifferences(photos)!;
  expect(summary.photos).toBe(3);
  expect(summary.difference).toBeCloseTo(0.35);
  expect(summary.interval?.[0]).toBeCloseTo(0.24);
  expect(summary.interval?.[1]).toBeCloseTo(1.6 / 3);
  expect(summary.detectableDifference).toBeCloseTo(Math.sqrt(0.155 * 3 / 2) / 4 * 3.980646, 5);
  expect(bootstrapPhotoDifferences(new Map([...photos].reverse()))).toEqual(summary);
  const zero = { weightedSum: 0, weight: 1 };
  expect(bootstrapPhotoDifferences(new Map([['a', zero], ['b', zero]])))
    .toEqual({ difference: 0, photos: 2, interval: [0, 0], detectableDifference: 0 });
  expect(bootstrapPhotoDifferences(new Map([['a', zero]]))).toMatchObject({ photos: 1, interval: null, detectableDifference: null });
});

it('computes Student-t detectable-difference multipliers by photo count and keeps the normal constant', () => {
  expect(DETECTABLE_DIFFERENCE_MULTIPLIER).toBe(1.644853627 + 0.841621234);
  expect(DETECTABLE_DIFFERENCE_MULTIPLIER).toBeCloseTo(2.4865, 4);
  const clusters = (deltas: readonly number[]) => new Map(deltas.map((delta, index) => [`p${index}`, { weightedSum: delta, weight: 1 }]));
  for (const [deltas, expected] of [
    [[0.1, 0.3, -0.2, 0.5, 0, 0.4], 2.9346],
    [[0.1, 0.3, -0.2, 0.5, 0, 0.4, 0.2, -0.1, 0.6, 0.25], 2.7165],
  ] as const) {
    const estimate = bootstrapPhotoDifferences(clusters(deltas))!;
    const stats = photoDifferenceStats([...clusters(deltas).values()])!;
    expect(Math.abs(estimate.detectableDifference! / stats.standardError! - expected)).toBeLessThan(1e-3);
  }
  expect(Math.abs(detectableDifferenceMultiplier(6) - 2.9346)).toBeLessThan(1e-3);
  expect(Math.abs(detectableDifferenceMultiplier(10) - 2.7165)).toBeLessThan(1e-3);
  expect(detectableDifferenceMultiplier(24)).toBeCloseTo(2.5714, 4);
  const interpolated = detectableDifferenceMultiplier(51);
  expect(interpolated).toBeLessThan(detectableDifferenceMultiplier(41));
  expect(interpolated).toBeGreaterThan(detectableDifferenceMultiplier(61));
  expect(Math.abs(interpolated - 2.5248)).toBeLessThan(1e-3);
  expect(detectableDifferenceMultiplier(122)).toBe(DETECTABLE_DIFFERENCE_MULTIPLIER);
  expect(() => detectableDifferenceMultiplier(1)).toThrow(RangeError);
});

it('reads the six-photo hardten pairwise estimate as below MDE under the Student-t multiplier', () => {
  const standardError = 0.5408255 / 2.4864748;
  const estimate = { difference: 0.6153846, photos: 6, interval: [0.2, 0.875] as const };
  expect(pairedPowerLabel({ ...estimate, detectableDifference: standardError * DETECTABLE_DIFFERENCE_MULTIPLIER })).toBe('resolved');
  const studentT = standardError * detectableDifferenceMultiplier(6);
  expect(studentT).toBeCloseTo(0.6383, 4);
  expect(pairedPowerLabel({ ...estimate, detectableDifference: studentT })).toBe('below MDE');
  expect(pairedPowerLabel({ difference: 0.7, interval: [-0.1, 0.9], detectableDifference: 0.5 })).toBe('inconclusive');
  expect(pairedPowerLabel({ difference: -0.7, interval: [-0.9, -0.1], detectableDifference: 0.5 })).toBe('resolved');
  expect(pairedPowerLabel({ difference: 0, interval: [0, 0], detectableDifference: 0 })).toBe('inconclusive');
  expect(pairedPowerLabel({ difference: 0.7, interval: null, detectableDifference: null })).toBeNull();
  expect(pairedPowerLabel({ difference: 0.7, interval: [0.1, 0.9], detectableDifference: null })).toBeNull();
  expect(pairedPowerLabel(null)).toBeNull();
});

it('withholds a win or loss verdict when the paired difference is below the detectable difference', async () => {
  const { tasks } = await loadEvalTaskSelection(resolve('scripts/engine-eval/tasks.json'), ['hard']);
  const opts = parseCliArgs(['--out', '/tmp/eval']);
  const items = planEvalQueueItems(
    Array.from({ length: 10 }, (_, index) => ({ ...tasks[0]!, id: `mde-${index}`, photoPaths: [`photo-${index}.jpg`] })),
    opts,
  );
  const observation = (rubric: number): RubricObservation => ({ rubric, delivered: true, judged: true, pass: false });
  const baseline = new Map(items.map(item => [item.runKey, observation(0.5)]));
  const verdictFor = (deltas: readonly number[]) => {
    const candidate = new Map(items.map((item, index) => [item.runKey, observation(0.5 + deltas[index]!)]));
    const comparisons = compareRubricScores(items, baseline, candidate);
    expect(comparisons[0]!.allRequests!.photos).toBe(10);
    return { comparison: comparisons[0]!, formatted: formatPairedRubricScores(comparisons) };
  };

  const subMde = [0, 0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5];
  for (const sign of [1, -1]) {
    const { comparison, formatted } = verdictFor(subMde.map(delta => sign * delta));
    const { difference, interval, detectableDifference } = comparison.allRequests!;
    expect(difference).toBeCloseTo(sign * 0.15);
    // The bootstrap interval excludes zero, so the interval alone would have called this a result.
    expect(sign > 0 ? interval![0] > 0 : interval![1] < 0).toBe(true);
    expect(detectableDifference).toBeCloseTo(0.2075, 3);
    expect(formatted).toContain('**Verdict** Below MDE: do not call a win or loss.');
    expect(formatted).not.toContain(sign > 0 ? 'Improvement detected' : 'Regression detected');
    expect(formatted).toContain(`90% interval [${interval![0].toFixed(4)}, ${interval![1].toFixed(4)}]`);
    expect(formatted).toContain(`difference at 80% power from observed paired variance is ${detectableDifference!.toFixed(4)}`);
  }

  const aboveMde = [0.2, 0.2, 0.2, 0.4, 0.4, 0.4, 0.4, 0.4, 0.6, 0.6];
  expect(verdictFor(aboveMde.map(delta => delta / 2)).formatted).toContain('**Verdict** Improvement detected.');
  expect(verdictFor(aboveMde.map(delta => -delta / 2)).formatted).toContain('**Verdict** Regression detected.');
  expect(verdictFor(subMde.map(() => 0)).formatted).toContain('**Verdict** Inconclusive.');
  const [single] = compareRubricScores(items.slice(0, 1), baseline, new Map([[items[0]!.runKey, observation(0.9)]]));
  expect(formatPairedRubricScores([single!])).toContain('**Verdict** Insufficient photo pairs.');
});

it('counts catalogue photos individually while giving the catalogue one task weight in the paired score', async () => {
  const opts = parseCliArgs(['--out', '/tmp/eval', '--set', 'all']);
  const { tasks } = await loadEvalTaskSelection(resolve('scripts/engine-eval/tasks.json'), opts.sets);
  const items = planEvalQueueItems([tasks[0]!, tasks.find(task => task.category === 'catalogue')!], opts);
  const baseline = new Map(items.map(item => [item.runKey, { rubric: 0.5, delivered: true, judged: true, pass: false }]));
  const candidate = new Map(items.map(item => [item.runKey, {
    rubric: item.task.category === 'catalogue' ? 0.4 : 0.9, delivered: true, judged: true, pass: false,
  }]));
  const [dev] = compareRubricScores(items, baseline, candidate);
  expect(dev!.matched).toBe(11);
  expect(dev!.candidate.meanRubric).toBeCloseTo(4.9 / 11);
  expect(dev!.allRequests?.difference).toBeCloseTo((0.4 - 0.1) / 2);
  candidate.delete(items[0]!.runKey);
  const [partial] = compareRubricScores(items, baseline, candidate);
  expect(partial).toMatchObject({ matched: 10, planned: 11 });
  expect(partial!.allRequests?.difference).toBeCloseTo(-0.1);
});

it('nests matched repeats, counts undelivered requests as zero, and excludes quarantined trials', async () => {
  const { tasks } = await loadEvalTaskSelection(resolve('scripts/engine-eval/tasks.json'), ['hard']);
  const photo = tasks[0]!;
  const quarantine = tasks.find(task => task.status === 'quarantined')!;
  const items = [
    ...planEvalQueueItems([photo], parseCliArgs(['--out', '/tmp/eval', '--repeats', '3'])),
    ...planEvalQueueItems([
      { ...photo, id: 'same-source' },
      { ...photo, id: 'other-source', photoPaths: ['other.jpg'] },
    ], parseCliArgs(['--out', '/tmp/eval'])),
    ...planEvalQueueItems(tasks, parseCliArgs(['--out', '/tmp/eval', '--only', quarantine.id])),
  ];
  const observation = (rubric: number, delivered = true): RubricObservation =>
    ({ rubric, delivered, judged: delivered, pass: false });
  const baseline = new Map(items.map(item => [item.runKey, observation(0.3)]));
  const candidate = new Map(items.map((item, index) => [item.runKey, [
    observation(0.5), observation(0.7), observation(0.9), observation(0.4), observation(0, false), observation(1),
  ][index]!]));
  const comparisons = compareRubricScores(items, baseline, candidate);
  const [dev] = comparisons;
  expect(dev).toMatchObject({
    matched: 5, planned: 5, baseline: { delivered: 5 }, candidate: { trials: 5, delivered: 4 },
    allRequests: { photos: 2 }, bothDelivered: { photos: 1, interval: null },
  });
  expect(dev!.allRequests?.difference).toBeCloseTo((0.4 + 0.1 - 0.3) / 3);
  expect(dev!.bothDelivered?.difference).toBeCloseTo((0.4 + 0.1) / 2);
  expect(dev!.candidate.deliveredMeanRubric).toBeCloseTo(0.625);
  expect(summarizeFamilyScores(items.map(item => ({ item, record: null })))).toMatchObject([
    { cohort: 'dev', family: photo.category, trials: 5 },
  ]);
  const formatted = formatPairedRubricScores(comparisons);
  expect(formatted).toContain('All requests | Delivered only');
  expect(formatted.indexOf('Approximate detectable')).toBeLessThan(formatted.indexOf('Verdict'));
});

it('supports informational --frontier-lite under protocol 5-neon and rejects invalid combinations', () => {
  const base = [
    '--score', '--dev-only', '--single-main', '--shared-baseline', '--frontier-lite',
    '--extended-cohorts', '--removal-dev', '/tmp/removal-dev', '--agy-judge',
    '--planner-provider', 'agy-cli', '--planner-model', 'gemini-4-neon-low',
    '--critic-provider', 'agy-cli', '--critic-model', 'gemini-4-neon-low',
    '--judge-provider', 'agy-cli', '--image-provider', 'openai',
    '--docker-image', 'gimpshop/general-image-worker:cx-lama1-v4',
    '--budget-micros', '2500000', '--settled-stop-micros', '2000000', '--image-cost-micros', '500000',
    '--out', '/tmp/v3lite',
  ];
  expect(parseCliArgs(base)).toMatchObject({
    score: true, singleMain: true, sharedBaseline: true, neonProtocol: true,
    frontierLite: true, repeats: 1, split: 'dev', judgeProvider: 'agy-cli',
  });
  expect(() => parseCliArgs([...base, '--screen'])).toThrow();
  expect(() => parseCliArgs([...base, '--scope-families', 'composite'])).toThrow();
  expect(() => parseCliArgs(base.filter(arg => arg !== '--single-main'))).toThrow();

  const noImage = [
    ...base.filter(arg => arg !== 'openai' && arg !== '--settled-stop-micros' && arg !== '2000000' && arg !== '--image-cost-micros' && arg !== '500000' && arg !== '2500000'),
  ];
  const noImageIdx = noImage.indexOf('--image-provider');
  noImage.splice(noImageIdx + 1, 0, 'none');
  const budgetIdx = noImage.indexOf('--budget-micros');
  noImage.splice(budgetIdx + 1, 0, '0');
  const parsedNoImage = parseCliArgs(noImage);
  expect(parsedNoImage).toMatchObject({
    frontierLite: true, neonProtocol: true, imageProvider: 'none', budgetMicros: 0,
  });
  expect(parseCliArgs([...noImage, '--only', 'H09,T2-composite'])).toMatchObject({
    only: ['H09', 'T2-composite'], repeats: 1,
  });
  expect(parseCliArgs([...base, '--only', 'H09,T2-composite'])).toMatchObject({
    only: ['H09', 'T2-composite'], repeats: 1, split: 'dev', imageProvider: 'openai', budgetMicros: 2500000,
  });
  const zeroPaidBudget = base.filter(arg => arg !== '--settled-stop-micros' && arg !== '2000000')
    .map(arg => arg === '2500000' ? '0' : arg);
  expect(() => parseCliArgs([...zeroPaidBudget, '--only', 'H09'])).toThrow();
  expect(() => parseCliArgs([...base, '--only', ''])).toThrow();
  expect(() => parseCliArgs([...base, '--only', 'H09', '--split', 'heldout'])).toThrow();
  expect(() => parseCliArgs([...base, '--only', 'H09', '--repeats', '2'])).toThrow();
  expect(() => parseCliArgs([...base.filter(arg => arg !== '--frontier-lite'), '--only', 'H09'])).toThrow();
  // Official non-frontier-lite registered scores still refuse --image-provider none.
  expect(() => parseCliArgs(noImage.filter(arg => arg !== '--frontier-lite'))).toThrow();
  expect(buildManagedEngineArgs({ ...parsedNoImage, computeSlots: undefined })).toEqual(
    expect.arrayContaining(['--image-provider', 'none']),
  );
  expect(buildManagedEngineArgs({ ...parsedNoImage, computeSlots: undefined })).not.toContain('--image-cost-micros');
});

it('dispatches only the declared first development frontier repeats', async () => {
  const { tasks } = await loadEvalTaskSelection('scripts/engine-eval/tasks.json', parseEvalTaskSets(['all']), 'dev');
  const items = planEvalQueueItems(tasks, {
    only: ['H09', 'T2-composite', 'T11-recolor-92'], runTag: null, runTags: null, repeats: 3,
    repeatOnly: null, repeatTag: 'r2',
  });
  const tiers = new Map([
    ['H09', [0, 1]], ['T2-composite', [0, 0]], ['T11-recolor-92', [2, 2]],
  ] as const);
  expect(selectFrontierLiteItems(items, tiers, ['T2-composite']).map(item => item.runKey)).toEqual(['T2-composite__r1']);
  expect(() => selectFrontierLiteItems(items, tiers, ['H09', 'T11-recolor-92'])).toThrow('T11-recolor-92');
});

it('matches archived protocol with agy CLI patch drift or image-service off only when explicitly enabled', () => {
  const archived = JSON.stringify({
    scoring: '5-neon', planner: 'gemini-4-neon-low', agy: '1.5.16', imageProvider: 'openai',
    dockerImage: 'sha256:abc', imageModel: 'gpt-image-2.6-sunburst', imageCostMicros: 500_000,
  });
  const current = JSON.stringify({
    scoring: '5-neon', planner: 'gemini-4-neon-low', agy: '1.5.17', imageProvider: 'openai',
    dockerImage: 'sha256:abc', imageModel: 'gpt-image-2.6-sunburst', imageCostMicros: 500_000,
    cohortRevision: BENCH_COHORT_REVISION,
  });
  expect(matchesBaselineProtocol(archived, current, true)).toBe(false);
  expect(matchesBaselineProtocol(archived, current, true, { allowAgyPatchDrift: true })).toBe(true);
  const currentNoImage = JSON.stringify({
    scoring: '5-neon', planner: 'gemini-4-neon-low', agy: '1.5.17', imageProvider: 'none',
    dockerImage: 'sha256:abc', imageModel: null, imageCostMicros: 0,
    cohortRevision: BENCH_COHORT_REVISION,
  });
  expect(matchesBaselineProtocol(archived, currentNoImage, true, { allowAgyPatchDrift: true })).toBe(false);
  expect(matchesBaselineProtocol(archived, currentNoImage, true, { allowAgyPatchDrift: true, allowImageServiceOff: true })).toBe(true);
  const wrongPlanner = JSON.stringify({
    scoring: '5-neon', planner: 'gemini-4-neon-high', agy: '1.5.17', imageProvider: 'none',
    dockerImage: 'sha256:abc', imageModel: null, imageCostMicros: 0,
    cohortRevision: BENCH_COHORT_REVISION,
  });
  expect(matchesBaselineProtocol(archived, wrongPlanner, true, { allowAgyPatchDrift: true, allowImageServiceOff: true })).toBe(false);
});

it('suppresses whole-run image billing abort only when ignoreImageRefusals is enabled', () => {
  const strictStop = createEvalQuotaStop(true, false, false);
  strictStop.observeImage('H09__r1', 'openai', { kind: 'billing', dispatch: 'sent' });
  expect(strictStop.signal.aborted).toBe(true);
  expect(strictStop.block()?.status).toBe(402);

  const noImageStop = createEvalQuotaStop(true, false, true);
  noImageStop.observeImage('H09__r1', 'openai', { kind: 'billing', dispatch: 'sent' });
  expect(noImageStop.signal.aborted).toBe(false);
  expect(noImageStop.block()).toBeNull();
});

it('summarizes LayerProgram layers, sources, verdicts, and resizes retained alpha masks', () => {
  expect(formatLayerProgramSourceKind({ fill: [255, 255, 255] })).toBe('fill:rgb');
  expect(formatLayerProgramSourceKind({ fill: 'match-ring' })).toBe('fill:match-ring');
  expect(formatLayerProgramSourceKind({ op: 'remove-mark', params: {} })).toBe('op:remove-mark');
  expect(formatLayerProgramSourceKind({ inpaint: 'donor' })).toBe('inpaint:donor');
  expect(formatLayerProgramSourceKind({ asset: 'logo', fit: 'contain' })).toBe('asset:contain');
  expect(formatLayerProgramSourceKind({ generative: { prompt: 'fix shadow', refs: [] } })).toBe('generative');

  const summary = summarizeLayerProgramForReceipt({
    programId: 'lp-1',
    sourceSha256: 'abc',
    steerEpoch: 0,
    intent: [{ id: 'i1', say: 'Remove badge and frame', layerId: 'l1' }],
    queries: [],
    pre: [
      { id: 'l1', kind: 'patch', where: { pick: 1 }, source: { inpaint: 'lama' }, detail: 'preserve-hf' },
      { id: 'l2', kind: 'adjust', where: { pick: 2 }, node: { type: 'exposure', params: { exposure: 0.4 } } },
    ],
    reframe: { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] },
    post: [],
    attempts: [{ attemptId: 'a1', layerId: 'l1', rung: 'inpaint:lama', sourceKind: 'inpaint:lama', outcome: 'applied' }],
  });
  expect(summary).toEqual({
    intentCount: 1,
    layers: [
      { id: 'l1', section: 'pre', kind: 'patch', sourceKind: 'inpaint:lama', adjustmentType: null, detail: 'preserve-hf' },
      { id: 'l2', section: 'pre', kind: 'adjust', sourceKind: null, adjustmentType: 'exposure', detail: null },
    ],
    reframeKind: 'frame',
    attempts: [{ attemptId: 'a1', layerId: 'l1', rung: 'inpaint:lama', sourceKind: 'inpaint:lama', outcome: 'applied' }],
  });

  expect(summarizeLayerProgramVerdictForReceipt({
    state: 'look',
    doubts: [{ layerId: 'l1', primitive: 'seam', about: 'what', box: null, from: 'review', gating: true, note: 'faint seam' }],
  })).toEqual({
    state: 'look',
    doubts: [{ layerId: 'l1', primitive: 'seam', about: 'what', from: 'review', gating: true, note: 'faint seam' }],
  });
  expect(summarizeLayerProgramVerdictForReceipt({
    state: 'clean',
    doubts: [],
    productConcerns: ['Measured hardware tint.'],
  })).toEqual({ state: 'clean', doubts: [], productConcerns: ['Measured hardware tint.'] });

  const opSummary = summarizeLayerProgramForReceipt({
    programId: 'lp-2',
    sourceSha256: 'def',
    steerEpoch: 0,
    intent: [{ id: 'i1', say: 'Recolour locker', layerId: 'l1' }],
    queries: [],
    pre: [
      { id: 'l1', kind: 'patch', where: { pick: 1 }, source: { op: 'recolor-surface', params: { targetRgb: [40, 55, 75], unmixEdges: false, featherPx: 0 } }, detail: 'preserve-hf' },
    ],
    reframe: null,
    post: [],
    attempts: [],
  });
  expect(opSummary.layers[0]).toEqual({
    id: 'l1',
    section: 'pre',
    kind: 'patch',
    sourceKind: 'op:recolor-surface',
    sourceParams: { targetRgb: [40, 55, 75], unmixEdges: false, featherPx: 0 },
    adjustmentType: null,
    detail: 'preserve-hf',
  });

  const resized = resizeAlpha8Bilinear(new Uint8Array([0, 255, 0, 255]), 2, 2, 4, 2);
  expect(resized.length).toBe(8);
  expect(resized[0]).toBe(0);
  expect(resized[3]).toBe(255);
});
