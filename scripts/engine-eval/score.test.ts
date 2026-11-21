import { execFileSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { expect, it } from 'vitest';
import { EvalBudgetTracker } from './budget';
import { buildManagedEngineArgs, createEvalQuotaStop, parseCliArgs, planEvalQueueItems, projectDevBudget } from './run';
import { formatFamilyScores, parseScoreBaseline, summarizeFamilyScores } from './score';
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

it('halts score dispatch on the first refusal and preserves in-flight settlement', async () => {
  const stop = createEvalQuotaStop(true);
  const ledger = new EvalBudgetTracker({ budgetMicros: 8_000_000 });
  const reservation = { taskRunId: 'active', kind: 'image-edit' as const, holdMicros: 500_000 };
  const active = await stop.reserve(ledger, reservation, true);
  stop.observeImage('local-denial', 'openai', { dispatch: 'notSent', kind: 'billing' });
  expect(stop.signal.aborted).toBe(false);
  stop.observeModel('first', 'codex-cli', new GeneralImageModelTurnError('provider-refused'));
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
  judge.observeJudgeFailure('trial', 'codex-cli');
  expect(judge.signal.aborted).toBe(true);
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
  const selected = tasks.filter(task => task.id === 'H01' || task.category === 'catalogue');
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
    { cohort: 'heldout', family: 'glass', trials: 1, judged: 1, passes: 1, measured: { size: { checks: 1, observed: 1, mean: 1 } } },
    { cohort: 'heldout-fresh', family: 'glass', trials: 1, judged: 1, passes: 1 },
  ]);
  const raw = { version: 1, revision: '1'.repeat(40), protocol: 'protocol', cohortDigest: 'digest', families: scores };
  const baseline = parseScoreBaseline(raw, 'protocol', 'digest', scores);
  expect(() => parseScoreBaseline(raw, 'different', 'digest', scores)).toThrow('does not match');
  expect(() => parseScoreBaseline({ ...raw, families: scores.slice(0, 1) }, 'protocol', 'digest', scores)).toThrow('does not match');
  const report = formatFamilyScores(scores, baseline);
  expect(report).toContain('| heldout | glass | 1/1 (+0)');
  expect(report).toContain('size 1.000 (+0.000) [1/1]');
  for (const privateText of ['H01', 'private.png', 'PRIVATE', selected[0]!.prompt]) {
    expect(report).not.toContain(privateText);
    expect(JSON.stringify(scores)).not.toContain(privateText);
  }
});
