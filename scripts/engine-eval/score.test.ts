import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { expect, it, vi } from 'vitest';
import { EvalBudgetTracker } from './budget';
import { EVAL_MODEL_RETRY_BACKOFF_MS, runEvalModelTurn } from './modelRefusals';
import { buildManagedEngineArgs, createEvalQuotaStop, parseCliArgs, planEvalQueueItems, projectDevBudget, runTaskQueue } from './run';
import { formatFamilyScores, parseScoreBaseline, scoreRefusalSummary, summarizeFamilyScores } from './score';
import { artifactRootFor, assertPrivateEvalLedger, installPrivateEvalDocker, prepareEvalArtifactRoots } from './splitArtifacts';
import { loadEvalTaskSelection } from './tasks';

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
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--split', 'all', '--only', 'H01'])).toThrow('no task ID filters');
  expect(() => parseCliArgs(['--out', '/tmp/eval', '--split', 'all', '--run-tag', 'x/../../../escape'])).toThrow('Run tags');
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

it('allows exactly five percent terminal refusals and invalidates the ninth in a 177-photo score', () => {
  const failed = { record: { modelRefusal: { role: 'critic' as const, kind: 'transient' as const } } };
  const completed = { record: {} };
  expect(scoreRefusalSummary([failed, ...Array.from({ length: 19 }, () => completed)]))
    .toEqual({ count: 1, planned: 20, invalid: false });
  const trials = (count: number) => Array.from({ length: 177 }, (_, index) => index < count ? failed : completed);
  expect(scoreRefusalSummary(trials(8))).toEqual({ count: 8, planned: 177, invalid: false });
  expect(scoreRefusalSummary(trials(9))).toEqual({ count: 9, planned: 177, invalid: true });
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

it('compares task repeats and prints only family totals for the holdout', async () => {
  const path = resolve('scripts/engine-eval/tasks.json');
  const opts = parseCliArgs(['--out', '/tmp/eval', '--split', 'all', '--repeats', '1']);
  const { tasks } = await loadEvalTaskSelection(path, opts.sets, opts.split);
  const previousHoldout = tasks.find(task => task.id === 'H01')!;
  const selected = [
    ...tasks.filter(task => task.category === 'catalogue' && task.split === 'dev'),
    previousHoldout,
    { ...previousHoldout, id: 'H99', split: 'heldout' as const },
  ];
  const items = planEvalQueueItems(selected, opts);
  const rows = items.map(item => ({
    item,
    record: {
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
    { cohort: 'dev', family: 'catalogue', trials: 1, judged: 1, passes: 0, meanRubric: 0.9, drafts: 10, medianDraftMs: 1450, accountedMicros: 1800000 },
    { cohort: 'dev', family: 'glass', trials: 1, judged: 1, passes: 1 },
    { cohort: 'dev-retired-holdout', family: 'glass', trials: 1, judged: 1, passes: 1 },
    { cohort: 'heldout', family: 'glass', trials: 1, judged: 1, passes: 1, measured: { size: { checks: 1, observed: 1, mean: 1 } } },
    { cohort: 'heldout-fresh', family: 'glass', trials: 1, judged: 1, passes: 1 },
  ]);
  const oneRefused = rows.map(row => row.item.task.id === 'H99'
    ? { ...row, record: { ...row.record, modelRefusal: { role: 'critic' as const, kind: 'transient' as const } } }
    : row);
  expect(summarizeFamilyScores(oneRefused)).toContainEqual(expect.objectContaining({
    cohort: 'heldout-fresh', family: 'glass', trials: 1, recorded: 1, judged: 0, passes: 0, meanRubric: 0,
    measured: expect.objectContaining({ size: { checks: 1, observed: 0, mean: 0 } }), accountedMicros: 180_000,
  }));
  const raw = { version: 1, revision: '1'.repeat(40), protocol: 'protocol', cohortDigest: 'digest', families: scores };
  const baseline = parseScoreBaseline(raw, 'protocol', 'digest', scores);
  expect(() => parseScoreBaseline(raw, 'different', 'digest', scores)).toThrow('does not match');
  expect(() => parseScoreBaseline({ ...raw, families: scores.slice(0, 1) }, 'protocol', 'digest', scores)).toThrow('does not match');
  const report = formatFamilyScores(scores, baseline);
  expect(report).toContain('| heldout | glass | 1/1 (+0)');
  expect(report).toContain('size 1.000 (+0.000) [1/1]');
  for (const privateText of ['H99', 'private.png', 'PRIVATE', selected[0]!.prompt]) {
    expect(report).not.toContain(privateText);
    expect(JSON.stringify(scores)).not.toContain(privateText);
  }
});
