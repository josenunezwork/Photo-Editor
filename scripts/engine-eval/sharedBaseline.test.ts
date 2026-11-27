import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { NEON_SHARED_PROTOCOL_KEY, parseCliArgs, resolveSharedBaselineOptions, resolveSharedRegistrationTarget, runEval } from './run';
import { sharedBaselineRegistry } from './sharedBaseline';

const main = 'a'.repeat(40);
const nextMain = 'b'.repeat(40);
let root: string;
let ledger: string;
let scores: string[];

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'engine-eval-baseline-')));
  ledger = join(root, 'budget.json');
  scores = [join(root, 'a.json'), join(root, 'b.json')];
  await writeFile(ledger, '{}');
  await Promise.all(scores.map((path, index) => writeFile(path, JSON.stringify({
    version: 2, revision: main, protocol: 'test protocol', cohortDigest: 'c'.repeat(64),
    receiptDigest: String(index).repeat(64), devCohortDigest: 'd'.repeat(64), devReceiptDigest: 'e'.repeat(64),
  }))));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it('shares a complete fresh pair and refuses to register either arm again', async () => {
  const registry = sharedBaselineRegistry(root, main);
  await expect(registry.pair()).rejects.toThrow('No complete shared main baseline');
  await expect(registry.begin('b', main, ledger)).rejects.toThrow('Register Main A');
  await expect(registry.begin('a', nextMain, ledger)).rejects.toThrow('exact local main');
  const a = await registry.begin('a', main, ledger);
  await expect(registry.begin('a', main, ledger)).rejects.toThrow('locked');
  await a.publish(scores[0]!);
  await a.release();
  await expect(registry.begin('a', main, ledger)).rejects.toThrow('already registered');
  await expect(registry.pair()).rejects.toThrow('No complete shared main baseline');
  await expect(registry.begin('b', main, scores[0]!)).rejects.toThrow('same budget ledger');
  const b = await registry.begin('b', main, ledger);
  expect(b.baseline).toBe(scores[0]);
  await b.publish(scores[1]!);
  await b.release();
  await expect(registry.pair()).resolves.toEqual({ baseline: scores[0], baselineNoise: scores[1] });
  await expect(registry.begin('b', main, ledger)).rejects.toThrow('already registered');
  await expect(sharedBaselineRegistry(root, nextMain).pair()).rejects.toThrow('No complete shared main baseline');

  await writeFile(scores[0]!, (await readFile(scores[0]!, 'utf8')) + '\n');
  await expect(registry.pair()).rejects.toThrow('score digest differs');
  await expect(registry.begin('a', main, ledger)).rejects.toThrow('already registered');
});

it('preserves the registration slot for a retry after an incomplete or mismatched run', async () => {
  const registry = sharedBaselineRegistry(root, main);
  const attempted = await registry.begin('a', main, ledger);
  await attempted.release();
  await expect(registry.begin('a', main, scores[0]!)).rejects.toThrow('same budget ledger');
  const retry = await registry.begin('a', main, ledger);
  await retry.publish(scores[0]!);
  await retry.release();
  const b = await registry.begin('b', main, ledger);
  await expect(b.publish(scores[0]!)).rejects.toThrow('protocol-matched');
  await b.release();
  await expect(registry.pair()).rejects.toThrow('No complete shared main baseline');
});

it('pins the next round without changing the settings of existing scoring commands', () => {
  const args = ['--out', '/tmp/score', '--budget-micros', '2000000', '--docker-image', 'worker-image'];
  expect(parseCliArgs([...args, '--screen', '--shared-baseline', '--agy-judge'])).toMatchObject({
    concurrency: 4, taskTimeoutSec: 900, plannerTurnTimeoutSec: 600, screen: true,
  });
  const legacy = [...args, '--screen', '--baseline', '/tmp/a', '--baseline-noise', '/tmp/b', '--task-timeout-sec', '1200'];
  expect(parseCliArgs(legacy)).toMatchObject({ sharedBaseline: false, taskTimeoutSec: 1200 });
  expect(() => parseCliArgs([...legacy, '--shared-baseline'])).toThrow('no explicit baseline paths');
  expect(() => parseCliArgs([...args, '--score', '--shared-baseline', '--task-timeout-sec', '1200'])).toThrow('900 s task deadline');
  expect(() => parseCliArgs([...args, '--score', '--shared-baseline', '--register-main', 'a'])).toThrow('requires --budget-ledger');
});

it('supports single-main scoring with the shared-baseline registry using only Main A', async () => {
  const registry = sharedBaselineRegistry(root, main);
  await expect(registry.single()).rejects.toThrow('No shared Main A baseline');
  const a = await registry.begin('a', main, ledger);
  await a.publish(scores[0]!);
  await a.release();

  // Single-main resolves Main A without requiring Main B; paired mode still requires both arms.
  await expect(registry.single()).resolves.toEqual({ baseline: scores[0] });
  await expect(registry.pair()).rejects.toThrow('No complete shared main baseline');

  const common = [
    '--shared-baseline', '--single-main', '--extended-cohorts', '--agy-judge', '--removal-dev', '/tmp/marked',
    '--budget-micros', '10000000', '--settled-stop-micros', '9000000', '--docker-image', 'worker-image',
    '--baseline-docker-image-id', `sha256:${'b'.repeat(64)}`, '--operation-plan-effort', 'medium',
    '--evaluate-local-skills', '--bounded-verifier',
  ];
  const screenOptions = parseCliArgs(['--out', '/tmp/lane/screen', '--screen', ...common]);
  expect(screenOptions).toMatchObject({
    sharedBaseline: true, singleMain: true, extendedCohorts: true, screen: true, split: 'dev', repeats: 1,
    concurrency: 4, taskTimeoutSec: 900, plannerTurnTimeoutSec: 600, baseline: null, baselineNoise: null,
  });
  const devOnlyOptions = parseCliArgs(['--out', '/tmp/lane/dev', '--score', '--dev-only', ...common]);
  expect(devOnlyOptions).toMatchObject({
    sharedBaseline: true, singleMain: true, screen: false, qualifyHeldout: false, split: 'dev', repeats: 3,
  });
  const qualifyOptions = parseCliArgs(['--out', '/tmp/lane/fresh/heldout', '--qualify-heldout', ...common]);
  expect(qualifyOptions).toMatchObject({
    sharedBaseline: true, singleMain: true, qualifyHeldout: true, split: 'heldout', repeats: 3,
  });

  // Extended Main A registration uses --shared-baseline --register-main a with --extended-cohorts --agy-judge.
  expect(parseCliArgs([
    '--out', '/tmp/main-a', '--score', '--shared-baseline', '--register-main', 'a',
    '--extended-cohorts', '--removal-dev', '/tmp/marked', '--agy-judge',
    '--budget-micros', '10000000', '--budget-ledger', ledger, '--budget-scope', 'main-a', '--docker-image', 'worker-image',
  ])).toMatchObject({
    sharedBaseline: true, registerMain: 'a', extendedCohorts: true, singleMain: false, split: 'all', repeats: 3,
  });

  // Reject invalid single-main + shared-baseline combinations.
  expect(() => parseCliArgs(['--out', '/tmp/lane/all', '--score', ...common])).toThrow('--single-main requires');
  expect(() => parseCliArgs(['--out', '/tmp/lane/reg', '--score', '--register-main', 'a', '--budget-ledger', ledger, '--budget-scope', 'main-a', ...common]))
    .toThrow('no explicit baseline paths');
  expect(() => parseCliArgs(['--out', '/tmp/lane/explicit', '--screen', '--baseline', scores[0]!, ...common]))
    .toThrow('no explicit baseline paths');
  expect(() => parseCliArgs(['--out', '/tmp/lane/no-ext', '--screen', ...common.filter(arg => arg !== '--extended-cohorts')]))
    .toThrow('registered extended candidate');

  // Resolve options against the registry: defaults to mainRevision or honours an explicit --comparison-main.
  const resolved = await resolveSharedBaselineOptions(screenOptions, root, main);
  expect(resolved).toMatchObject({ baseline: scores[0], baselineNoise: null, comparisonMain: main });
  const pinnedOptions = parseCliArgs(['--out', '/tmp/lane/screen', '--screen', '--comparison-main', main, ...common]);
  await expect(resolveSharedBaselineOptions(pinnedOptions, root, nextMain)).resolves.toMatchObject({
    baseline: scores[0], baselineNoise: null, comparisonMain: main,
  });
  await expect(resolveSharedBaselineOptions(
    parseCliArgs(['--out', '/tmp/lane/pair', '--screen', '--shared-baseline', '--agy-judge', '--budget-micros', '2000000', '--docker-image', 'worker-image']),
    root, main,
  )).rejects.toThrow('No complete shared main baseline');

  // runEval fails closed if shared-baseline single-main options were not resolved first.
  await expect(runEval(screenOptions, { dev: root, heldout: null })).rejects.toThrow('Load the registered Main A archive');

  // Digest tampering still fails closed in single-main mode.
  await writeFile(scores[0]!, (await readFile(scores[0]!, 'utf8')) + '\n');
  await expect(registry.single()).rejects.toThrow('score digest differs');
});

it('parses and guards --resume-engine-revision without altering default registration targets', async () => {
  const args = [
    '--out', '/tmp/main-a', '--score', '--shared-baseline', '--register-main', 'a',
    '--extended-cohorts', '--removal-dev', '/tmp/marked', '--agy-judge',
    '--budget-micros', '10000000', '--budget-ledger', ledger, '--budget-scope', 'main-a3', '--docker-image', 'worker-image',
  ];
  expect(parseCliArgs([...args, '--resume-engine-revision', main]).resumeEngineRevision).toBe(main);
  expect(() => parseCliArgs([...args, '--resume-engine-revision', 'short'])).toThrow('full 40-character git revision');
  expect(() => parseCliArgs(['--out', '/tmp/dev', '--force', '--resume-engine-revision', main])).toThrow('cannot be combined with --force');
  await expect(resolveSharedRegistrationTarget({ registerMain: 'a', resumeEngineRevision: null }, main, nextMain))
    .resolves.toEqual({ registryRevision: main, registrationHead: nextMain });
});

it('isolates protocol 5-neon shared baselines from Sol arms and rejects non-Neon or Codex routes', async () => {
  const evalHead = 'f'.repeat(40);
  const neonScorePath = join(root, 'n1.json');
  await writeFile(neonScorePath, JSON.stringify({
    version: 2, revision: evalHead, protocol: '5-neon protocol', cohortDigest: 'c'.repeat(64),
    receiptDigest: '9'.repeat(64), devCohortDigest: 'd'.repeat(64), devReceiptDigest: 'e'.repeat(64),
  }));
  const solRegistry = sharedBaselineRegistry(root, main);
  const neonRegistry = sharedBaselineRegistry(root, main, NEON_SHARED_PROTOCOL_KEY);
  expect(neonRegistry.directory).toBe(join(root, `${main}--${NEON_SHARED_PROTOCOL_KEY}`));

  // Register Sol Main A and Neon N1 under the same main revision without colliding on ledger or arm manifests.
  const solLedger = join(root, 'sol-budget.json');
  const neonLedger = join(root, 'neon-budget.json');
  await writeFile(solLedger, '{}');
  await writeFile(neonLedger, '{}');
  const solArm = await solRegistry.begin('a', main, solLedger);
  await solArm.publish(scores[0]!);
  await solArm.release();

  const neonArm = await neonRegistry.begin('a', evalHead, neonLedger, { allowEvaluatorOnlyHead: true });
  await neonArm.publish(neonScorePath);
  await neonArm.release();

  await expect(solRegistry.single()).resolves.toEqual({ baseline: scores[0] });
  await expect(neonRegistry.single()).resolves.toEqual({ baseline: neonScorePath });
  await expect(neonRegistry.begin('a', evalHead, neonLedger, { allowEvaluatorOnlyHead: true })).rejects.toThrow('already registered');

  const neonRoutes = [
    '--shared-baseline', '--extended-cohorts', '--removal-dev', '/tmp/marked', '--agy-judge',
    '--planner-provider', 'agy-cli', '--critic-provider', 'agy-cli',
    '--docker-image', 'worker-image',
  ];
  const neonCommon = [...neonRoutes, '--budget-micros', '10000000', '--settled-stop-micros', '9000000'];
  const regOptions = parseCliArgs([
    '--out', '/tmp/neon/n1', '--score', '--register-main', 'a',
    '--budget-ledger', neonLedger, '--budget-scope', 'neon-n1', ...neonCommon,
  ]);
  expect(regOptions).toMatchObject({
    neonProtocol: true, agyJudgeOnly: true, judgeProvider: 'agy-cli',
    plannerProvider: 'agy-cli', criticProvider: 'agy-cli',
    plannerModel: 'gemini-4-neon-low', criticModel: 'gemini-4-neon-low',
    modelServiceTier: null, concurrency: 4, taskTimeoutSec: 900, plannerTurnTimeoutSec: 600,
  });
  expect(parseCliArgs([
    '--out', '/tmp/neon/dev', '--score', '--dev-only', '--single-main', '--concurrency', '3', ...neonCommon,
  ])).toMatchObject({ neonProtocol: true, concurrency: 3, singleMain: true, split: 'dev' });
  const qualOptions = parseCliArgs([
    '--out', '/tmp/neon/fresh/heldout', '--qualify-heldout', '--single-main', ...neonCommon,
  ]);
  expect(qualOptions).toMatchObject({ neonProtocol: true, agyJudgeOnly: true, qualifyHeldout: true, split: 'heldout' });
  await expect(resolveSharedBaselineOptions(qualOptions, root, main)).resolves.toMatchObject({
    baseline: neonScorePath, baselineNoise: null, comparisonMain: main,
  });

  const imageOff = [
    '--out', '/tmp/neon/image-off/heldout', '--qualify-heldout', '--single-main',
    ...neonRoutes, '--image-provider', 'none',
  ];
  expect(parseCliArgs([...imageOff, '--budget-micros', '0', '--repeats', '1'])).toMatchObject({
    neonProtocol: true, agyJudgeOnly: true, qualifyHeldout: true, split: 'heldout', repeats: 1,
    imageProvider: 'none', budgetMicros: 0, concurrency: 4,
  });
  expect(() => parseCliArgs([...imageOff, '--budget-micros', '1'])).toThrow('zero cap');
  expect(() => parseCliArgs([...imageOff, '--budget-micros', '0', '--repeats', '3'])).toThrow('repeat schedule');
  expect(() => parseCliArgs([...imageOff, '--budget-micros', '0', '--only', 'other'])).toThrow('no task ID filters');

  const generationPair = [
    ...imageOff.slice(0, -2), '--image-provider', 'openai', '--image-cost-micros', '500000', '--budget-micros', '2000000',
    '--generation-pair', '/tmp/neon/image-off/qualification-summary.json',
  ];
  expect(parseCliArgs(generationPair)).toMatchObject({
    generationPair: '/tmp/neon/image-off/qualification-summary.json', repeats: 1, concurrency: 4,
    imageProvider: 'openai', budgetMicros: 2_000_000, imageCostMicros: 500_000,
  });
  expect(() => parseCliArgs([...generationPair, '--repeats', '3'])).toThrow('repeat schedule');
  expect(() => parseCliArgs([...generationPair, '--concurrency', '3'])).toThrow('Protocol 5-neon');
  expect(() => parseCliArgs([...imageOff, '--budget-micros', '0', ...generationPair.slice(-2)])).toThrow('--generation-pair');

  // Never allow Claude/GPT models or codex-cli judge in protocol 5-neon.
  expect(() => parseCliArgs(['--out', '/tmp/neon/dev', '--score', '--dev-only', '--single-main', '--planner-model', 'claude-opus-5-5-low', ...neonCommon]))
    .toThrow('Protocol 5-neon');
  expect(() => parseCliArgs(['--out', '/tmp/neon/dev', '--score', '--dev-only', '--single-main', '--critic-model', 'gpt-oss-120b-medium', ...neonCommon]))
    .toThrow('Protocol 5-neon');
  expect(() => parseCliArgs(['--out', '/tmp/neon/dev', '--score', '--dev-only', '--single-main', '--judge-provider', 'codex-cli', ...neonCommon]))
    .toThrow('never invokes codex-cli');
  expect(() => parseCliArgs(['--out', '/tmp/neon/dev', '--score', '--dev-only', '--single-main', '--model-service-tier', 'fast', ...neonCommon]))
    .toThrow('Protocol 5-neon');
});
