import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { OPENAI_IMAGE_MODELS } from '../generalImageWorker/imagePrices';
import { CODEX_JUDGE_MODEL } from './judge';
import { writePngRgba } from './imageIo';
import { parseCliArgs, runEval, runTaskQueue } from './run';
import { EVAL_CHECKPOINT, EVAL_INTERRUPTED_EXIT_CODE, readEvalCheckpoint, reusableEvalTrial, writeEvalTrialReceipt } from './resume';
import type { EvalQueueItem } from './evalPlan';
import type { BudgetLedgerSnapshot, EvalTaskDefinition, EvalTaskFile, JudgeResult } from './types';

const stub = vi.hoisted(() => ({
  revision: 'a'.repeat(40),
  dockerImage: 'sha256:' + 'b'.repeat(64),
  seed: 123456,
  fixture: null as EvalTaskFile | null,
  image: vi.fn<() => Promise<{ chargedMicros: number; costStatus: string }>>(),
  variants: vi.fn<() => Promise<{ outcomes: { kind: string; receipt: { actual: { chargedMicros: number } } }[] }>>(),
  judge: vi.fn<(task: EvalTaskDefinition, key: string) => Promise<JudgeResult>>(),
  judgeStarted: vi.fn<(key: string, split: string) => void>(),
  photoStarted: vi.fn<(key: string) => void>(),
  pay: false,
  useVariants: false,
}));

vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    execFile: (_file: string, argv: string[], reply: (error: null, output: { stdout: string }) => void) => {
      const [command] = argv;
      const stdout = command === 'rev-parse' ? stub.revision
        : command === 'image' ? stub.dockerImage : command === '--version' ? 'codex-test' : '';
      reply(null, { stdout });
    },
  };
});

vi.mock('node:crypto', async importOriginal => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, randomBytes: (size: number) => {
    if (size !== 4) return actual.randomBytes(size);
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(stub.seed);
    return bytes;
  } };
});

vi.mock('./tasks', async importOriginal => ({
  ...await importOriginal<typeof import('./tasks')>(),
  loadEvalTaskSelection: async () => stub.fixture,
}));

vi.mock('@/lib/automation/generalImage/client', () => ({
  createGeneralImageWorkerClient: () => ({
    status: async () => ({
      runtime: 'ready', provider: 'codex-cli', model: CODEX_JUDGE_MODEL, providerReady: true,
      regionCapabilities: ['offline'], modelRouting: { critic: { model: CODEX_JUDGE_MODEL } },
      imageService: { provider: 'openai', model: OPENAI_IMAGE_MODELS[0] },
    }),
    imageEdit: stub.image,
    imageVariants: stub.variants,
  }),
}));

vi.mock('@/automationRuntime/generalImage/generalImageTaskController', () => ({
  createGeneralImageTaskController: (worker: GeneralImageWorkerPort) => {
    const cancellation = new AbortController();
    let source: GeneralImageAsset | undefined;
    return {
      subscribe: () => () => undefined,
      stop: () => cancellation.abort(),
      dispose: () => cancellation.abort(),
      start: async ({ binding, assets }: { binding: { documentId: string }; assets: GeneralImageAsset[] }) => {
        stub.photoStarted(binding.documentId.slice('eval-'.length));
        const common = {
          version: GENERAL_IMAGE_PROTOCOL, taskId: binding.documentId, intentEpoch: 1, source: assets[0]!, mask: null,
        };
        if (stub.useVariants) {
          await worker.imageVariants!({
            ...common, requestId: 'variant-batch', maxCostMicrosPerCall: 500_000,
            reviewCeilingMicros: 0, selectorCeilingMicros: 0,
            imageService: { provider: 'openai', model: OPENAI_IMAGE_MODELS[0], maxCostMicrosPerCall: 500_000, executionRevision: 'stub' },
            variants: ['One', 'Two'].map(prompt => ({ prompt, explanation: 'Stub edit' })),
          }, cancellation.signal);
        } else if (stub.pay) {
          await worker.imageEdit({ ...common, maxCostMicros: 500_000, prompt: 'Stub edit' }, cancellation.signal);
        }
        source = assets[0];
      },
      getSnapshot: () => ({
        phase: 'ready', modelCalls: 0, selectedCandidateId: source ? 'draft' : null,
        candidates: source ? [{ id: 'draft', pixels: source, hardChecks: 'passed', review: 'accepted' }] : [],
      }),
    };
  },
}));

vi.mock('./judge', async importOriginal => ({
  ...await importOriginal<typeof import('./judge')>(),
  runCodexCliJudge: async ({ task, runKey }: { task: EvalTaskDefinition; runKey: string }) => {
    stub.judgeStarted(runKey, 'dev');
    return stub.judge(task, runKey);
  },
}));

vi.mock('./candidateJudge', async importOriginal => ({
  ...await importOriginal<typeof import('./candidateJudge')>(),
  createCandidateJudge: () => async ({ task, runKey }: { task: EvalTaskDefinition; runKey: string }, _measures: unknown, split: string) => {
    stub.judgeStarted(runKey, split);
    const result = await stub.judge(task, runKey);
    return split === 'dev' ? result : {
      ...result,
      candidateEvidence: {
        mode: 'qualification', measures: [], gemini: judgeCall(result, 'gemini-4-neon-medium'), sol: judgeCall(result, CODEX_JUDGE_MODEL),
      },
    };
  },
}));

function judgeCall(result: JudgeResult, model: string) {
  return { model, durationMs: 1, cacheHit: false, usage: null,
    checks: result.checks.map(check => ({ id: check.id, label: check.pass ? 'pass' : 'fail', reason: check.reason })) };
}

function verdict(task: EvalTaskDefinition, pass = true): JudgeResult {
  return {
    model: CODEX_JUDGE_MODEL, overallPass: pass,
    checks: task.rubric.map(({ id }) => ({ id, pass, reason: 'Stub verdict' })),
    summary: 'Stub verdict', inputTokens: null, outputTokens: null, settledMicros: 0, durationMs: 1, error: null,
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { resolve, promise };
}

const baselineRubric = (items: readonly EvalQueueItem[]) =>
  new Map(items.map(item => [item.runKey, { rubric: 0, delivered: true, judged: true, pass: false }]));
vi.mock('./scoreArchive', async importOriginal => ({
  ...await importOriginal<typeof import('./scoreArchive')>(),
  readDevScoreArchive: async (scoreFile: string, items: readonly EvalQueueItem[]) => ({
    revision: stub.revision, receiptDigest: scoreFile.endsWith('a.json') ? 'a' : 'b',
    cohortDigest: await fixtureDigest(), scoreFile, rubric: baselineRubric(items), trials: [],
  }),
  requireScoreBaselinePair: () => undefined,
  readBaselineRubric: async (_path: string, _baseline: unknown, items: readonly EvalQueueItem[]) => baselineRubric(items),
}));

vi.mock('./canaryScore', async importOriginal => ({
  ...await importOriginal<typeof import('./canaryScore')>(),
  readHeldoutTaskPassCounts: async () => new Map(),
}));

vi.mock('./splitArtifacts', async importOriginal => ({
  ...await importOriginal<typeof import('./splitArtifacts')>(),
  resolvePrivateEvalFile: async (path: string) => path,
}));

vi.mock('./measuredRubric', async importOriginal => ({
  ...await importOriginal<typeof import('./measuredRubric')>(),
  scoreArchiveMeasurements: async (trials: readonly unknown[]) => {
    expect(trials).toEqual([]);
    const { planEvalQueueItems } = await import('./evalPlan');
    return baselineRubric(planEvalQueueItems(stub.fixture!.tasks.filter(task => task.split === 'dev'), {
      only: null, repeats: 3, runTag: null, runTags: null, repeatOnly: null, repeatTag: 'r2',
    }));
  },
}));

vi.mock('./taskTiers', async importOriginal => ({
  ...await importOriginal<typeof import('./taskTiers')>(),
  devTierRegistry: (items: readonly EvalQueueItem[]) => new Map(items.map(item => [item.task.id, [0, 0]])),
}));

async function fixtureDigest() {
  const { scoreCohortDigest } = await import('./score');
  return scoreCohortDigest(stub.fixture!.tasks, stub.fixture!.defaultPhotoRoot, null);
}

const signal = (name: 'SIGINT' | 'SIGTERM') => { process.emit(name, name); };
const registryArgs = [
  '--score', '--planner-provider', 'codex-cli', '--critic-provider', 'codex-cli',
  '--judge-provider', 'codex-cli', '--image-provider', 'openai', '--docker-image', 'offline-test',
];

describe('stop and resume evaluation', () => {
  let dir: string;
  let previousExit: typeof process.exitCode;
  let tasks: EvalTaskDefinition[];

  function options(out: string, extra: readonly string[] = []) {
    return {
      ...parseCliArgs(['--out', out, ...extra, '--budget-micros', '1500000', '--image-cost-micros', '500000',
        '--judge-provider', 'codex-cli']),
      attachUri: `http://127.0.0.1:48894#${'f'.repeat(64)}`,
      requireReadyWorkers: false, requireExactModelRoutes: false,
    };
  }

  async function runDev(out: string, extra: readonly string[] = []) {
    process.exitCode = undefined;
    await runEval(options(out, extra), { dev: out, heldout: null });
    return process.exitCode ?? 0;
  }
  const receipt = (out: string, key: string) => join(out, 'runs', key + '.json');
  const readLedger = async (out: string): Promise<BudgetLedgerSnapshot> =>
    JSON.parse(await readFile(join(out, 'budget-ledger.json'), 'utf8'));

  beforeEach(async () => {
    previousExit = process.exitCode;
    dir = await mkdtemp(join(process.cwd(), '.eval-resume-test-'));
    stub.revision = 'a'.repeat(40);
    stub.dockerImage = 'sha256:' + 'b'.repeat(64);
    stub.seed = 123456;
    stub.pay = false;
    stub.useVariants = false;
    stub.photoStarted.mockReset();
    stub.judgeStarted.mockReset();
    stub.image.mockReset().mockResolvedValue({ chargedMicros: 60_000, costStatus: 'actual' });
    stub.variants.mockReset();
    stub.judge.mockReset().mockImplementation(async task => verdict(task));
    tasks = ['first', 'second', 'third'].map(id => ({
      id, status: 'frontier', split: 'dev', category: 'old-badge', photoPaths: [id + '.png'],
      prompt: 'Remove the badge', approvedArea: 'engine-finds-it', paidCallCap: 3,
      cropBoxes: [{ label: 'roi', x: 0, y: 0, width: 4, height: 4 }],
      rubric: ['a', 'b', 'c'].map(id => ({ id, check: id })),
    }));
    stub.fixture = { version: 1, defaultPhotoRoot: dir, tasks };
    await Promise.all(tasks.map(task => writePngRgba(join(dir, task.photoPaths[0]!), {
      width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(255),
    })));
  });

  afterEach(async () => {
    process.exitCode = previousExit;
    await rm(dir, { recursive: true, force: true });
  });

  it('stops between trials while preserving the completed queue result', async () => {
    const controller = new AbortController();
    const dispatched: string[] = [];
    const result = await runTaskQueue({
      items: ['first', 'second'], concurrency: 1, signal: controller.signal,
      startWorker: async () => ({}),
      closeWorker: async () => undefined,
      runItem: async (_, item) => { dispatched.push(item); return item; },
      onItemComplete: () => { controller.abort(); },
    });
    expect(result.stoppedEarly).toBe(true);
    expect(dispatched).toEqual(['first']);
    expect(result.results).toEqual(['first', undefined]);
  });

  it('drains both worker slots after stopping dispatch', async () => {
    const stop = new AbortController();
    const cancel = new AbortController();
    const finish = deferred();
    const bothStarted = deferred();
    const started: string[] = [];
    const queue = runTaskQueue({
      items: ['first', 'second', 'third'], concurrency: 2, signal: stop.signal, cancelSignal: cancel.signal,
      startWorker: async () => ({}),
      closeWorker: async () => undefined,
      runItem: async (_, item, _slot, signal) => {
        started.push(item);
        if (started.length === 2) bothStarted.resolve();
        await finish.promise;
        signal.throwIfAborted();
        return item;
      },
    });
    await bothStarted.promise;
    stop.abort();
    finish.resolve();
    expect((await queue).results).toEqual(['first', 'second', undefined]);
    expect(started).toHaveLength(2);
  });

  it('drains a mid-trial reservation, preserves the verdict, and reuses it under the original cap', async () => {
    const out = join(dir, 'run');
    stub.pay = true;
    stub.image.mockImplementationOnce(async () => {
      expect((await readLedger(out)).heldMicros).toBe(500_000);
      signal('SIGINT');
      return { chargedMicros: 60_000, costStatus: 'actual' };
    });
    expect(await runDev(out)).toBe(EVAL_INTERRUPTED_EXIT_CODE);
    expect(stub.photoStarted.mock.calls.flat()).toEqual(['first']);
    const checkpoint = await readEvalCheckpoint(join(out, EVAL_CHECKPOINT));
    expect(checkpoint).toMatchObject({ completedTrialIds: ['first'], settledMicros: 60_000 });
    expect(checkpoint?.protocolDigest).toMatch(/^[a-f0-9]{64}$/);
    expect(await readLedger(out)).toMatchObject({ heldMicros: 0, settledMicros: 60_000 });
    const saved = await readFile(receipt(out, 'first'), 'utf8');
    expect(JSON.parse(saved).judge.overallPass).toBe(true);

    expect(await runDev(out)).toBe(0);
    expect(stub.photoStarted.mock.calls.flat()).toEqual(['first', 'second', 'third']);
    expect(await readFile(receipt(out, 'first'), 'utf8')).toBe(saved);
    expect(stub.judgeStarted.mock.calls.map(([key]) => key)).toEqual(['first', 'second', 'third']);
    expect(await readLedger(out)).toMatchObject({ heldMicros: 0, settledMicros: 180_000, budgetMicros: 1_500_000 });
  });

  it.each(['notSent', 'sent'] as const)('accounts for a cancelled %s call after the second signal', async dispatch => {
    const out = join(dir, 'run');
    const args = ['--budget-micros', '1000000'];
    stub.pay = true;
    stub.image.mockImplementationOnce(async () => {
      expect((await readLedger(out)).heldMicros).toBe(500_000);
      signal('SIGTERM');
      signal('SIGINT');
      throw new GeneralImageImageServiceError('unknown', dispatch);
    });
    expect(await runDev(out, args)).toBe(EVAL_INTERRUPTED_EXIT_CODE);
    await expect(access(receipt(out, 'first'))).rejects.toMatchObject({ code: 'ENOENT' });
    const settledMicros = dispatch === 'sent' ? 500_000 : 0;
    expect(await readEvalCheckpoint(join(out, EVAL_CHECKPOINT))).toMatchObject({ completedTrialIds: [], settledMicros });
    expect(await readLedger(out)).toMatchObject({
      heldMicros: 0, settledMicros, entries: [{ status: dispatch === 'sent' ? 'fail-closed' : 'released' }],
    });
    expect(await runDev(out, args)).toBe(dispatch === 'sent' ? 1 : 0);
    expect(stub.photoStarted.mock.calls.flat().slice(0, 2)).toEqual(['first', 'first']);
    expect(await readdir(join(out, 'interrupted'))).toHaveLength(1);
    expect((await readLedger(out)).entries[0]?.settledMicros).toBe(settledMicros);
  });

  it('retries a failed verdict or modified receipt and keeps the previous evidence', async () => {
    const out = join(dir, 'run');
    stub.judge.mockImplementationOnce(async task => ({
      ...verdict(task, false), error: 'Stub judge interrupted',
    }));
    await runDev(out);
    const third = await readFile(receipt(out, 'third'), 'utf8');
    const second = JSON.parse(await readFile(receipt(out, 'second'), 'utf8'));
    await writeFile(receipt(out, 'second'), JSON.stringify({ ...second, judge: { ...second.judge, summary: 'modified' } }));
    stub.photoStarted.mockClear();
    expect(await runDev(out)).toBe(0);
    expect(stub.photoStarted.mock.calls.flat()).toEqual(['first', 'second']);
    expect(await readFile(receipt(out, 'third'), 'utf8')).toBe(third);
    expect(await readdir(join(out, 'interrupted'))).toHaveLength(2);
  });

  it('keeps the overage stop in effect after an interruption', async () => {
    const out = join(dir, 'run');
    stub.pay = true;
    stub.image.mockImplementationOnce(async () => {
      signal('SIGINT');
      return { chargedMicros: 500_001, costStatus: 'actual' };
    });
    expect(await runDev(out)).toBe(EVAL_INTERRUPTED_EXIT_CODE);
    expect(await readLedger(out)).toMatchObject({ settledMicros: 500_001, heldMicros: 0 });
    await expect(runDev(out)).rejects.toThrow('charge exceeded its reservation');
    expect(stub.image).toHaveBeenCalledTimes(1);
  });

  it('keeps a variant overage even when the batch charge is below its combined hold', async () => {
    const out = join(dir, 'run');
    stub.useVariants = true;
    stub.variants.mockImplementationOnce(async () => {
      signal('SIGINT');
      return { outcomes: [500_001, 0].map(chargedMicros => ({ kind: 'candidate', receipt: { actual: { chargedMicros } } })) };
    });
    expect(await runDev(out)).toBe(EVAL_INTERRUPTED_EXIT_CODE);
    expect(await readLedger(out)).toMatchObject({ settledMicros: 500_001, heldMicros: 0, entries: [{ holdMicros: 1_000_000 }] });
    expect(await readEvalCheckpoint(join(out, EVAL_CHECKPOINT))).toMatchObject({ providerOverage: true });
    await expect(runDev(out)).rejects.toThrow('charge exceeded its reservation');
    expect(stub.variants).toHaveBeenCalledTimes(1);
  });

  it('releases the combined hold for a known-unsent variant batch', async () => {
    const out = join(dir, 'run');
    stub.useVariants = true;
    stub.variants.mockImplementationOnce(async () => {
      signal('SIGINT');
      signal('SIGTERM');
      throw new GeneralImageImageServiceError('unknown', 'notSent');
    });
    expect(await runDev(out)).toBe(EVAL_INTERRUPTED_EXIT_CODE);
    expect(await readLedger(out)).toMatchObject({ settledMicros: 0, heldMicros: 0, entries: [{ status: 'released' }] });
  });

  it('retries a completed receipt when its image evidence changed', async () => {
    const out = join(dir, 'run');
    await runDev(out);
    await writeFile(join(out, 'runs', 'second', 'result.png'), 'changed evidence bytes');
    stub.photoStarted.mockClear();
    expect(await runDev(out)).toBe(0);
    expect(stub.photoStarted.mock.calls.flat()).toEqual(['second']);
  });

  it.each(['protocol', 'revision', 'fixtures', 'ledger', 'rolled back ledger'] as const)('refuses a changed %s before dispatch', async what => {
    const out = join(dir, 'run');
    stub.pay = true;
    stub.photoStarted.mockImplementationOnce(() => signal('SIGINT'));
    expect(await runDev(out)).toBe(EVAL_INTERRUPTED_EXIT_CODE);
    stub.photoStarted.mockClear();
    if (what === 'revision') stub.revision = 'c'.repeat(40);
    if (what === 'fixtures') await writeFile(join(dir, 'first.png'), Buffer.from('different fixture'));
    if (what === 'ledger') await rm(join(out, 'budget-ledger.json'));
    if (what === 'rolled back ledger') {
      await writeFile(join(out, 'budget-ledger.json'), JSON.stringify({
        budgetMicros: 1_500_000, entries: [],
      }));
    }
    await expect(runDev(out, what === 'protocol' ? ['--task-timeout-sec', '11'] : [])).rejects.toThrow(
      what === 'rolled back ledger' ? 'lost or changed previously accounted reservations' : what,
    );
    expect(stub.photoStarted).not.toHaveBeenCalled();
  });

  it('replays the same development looks and fresh qualification across two stops', async () => {
    stub.judge.mockImplementation(async (task, key) => verdict(task, !/^case-[234]__r1$/.test(key)));
    const cases: EvalTaskDefinition[] = Array.from({ length: 10 }, (_, index) => ({
      ...tasks[0]!, id: index < 8 ? `case-${index}` : `H${index}`, photoPaths: [`case-${index}.png`],
      split: index < 8 ? 'dev' : 'heldout',
    }));
    stub.fixture = { ...stub.fixture!, tasks: cases };
    await Promise.all(cases.map(task => writePngRgba(join(dir, task.photoPaths[0]!), {
      width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(255),
    })));
    for (const file of ['a.json', 'b.json', 'gemini-transport.json', 'gemini-main-a.jsonl', 'gemini-main-b.jsonl']) {
      await writeFile(join(dir, file), 'offline comparison pin');
    }
    const args = [...registryArgs, '--baseline', join(dir, 'a.json'), '--baseline-noise', join(dir, 'b.json'),
      '--agy-judge', '--heldout-gemini-replay', dir];
    const run = async (label: string) => {
      const out = join(dir, label);
      const fresh = join(out, 'fresh-results');
      await mkdir(fresh, { mode: 0o700, recursive: true });
      process.exitCode = undefined;
      await runEval(options(out, args), { dev: out, heldout: fresh });
      return { out, fresh, exitCode: process.exitCode ?? 0 };
    };

    const uninterrupted = await run('straight');
    expect(uninterrupted.exitCode).toBe(0);
    const expectedOrder = stub.photoStarted.mock.calls.flat();
    const expected = await readFile(join(uninterrupted.out, 'sequential-score.json'), 'utf8');
    expect(JSON.parse(expected)).toMatchObject({
      outcome: 'qualified', looks: [{ decision: 'continue' }, { decision: 'efficacy' }], heldout: expect.any(Array),
    });

    stub.photoStarted.mockClear();
    stub.judgeStarted.mockImplementationOnce(() => signal('SIGINT'));
    const stoppedDev = await run('resumed');
    expect(stoppedDev.exitCode).toBe(EVAL_INTERRUPTED_EXIT_CODE);
    expect(stub.photoStarted.mock.calls).toHaveLength(1);
    await expect(access(join(stoppedDev.out, 'sequential-score.json'))).rejects.toMatchObject({ code: 'ENOENT' });
    stub.seed = 5678;

    await writeFile(join(dir, 'a.json'), 'different comparison pin');
    await expect(run('resumed')).rejects.toThrow('comparison changed');
    await writeFile(join(dir, 'a.json'), 'offline comparison pin');

    stub.judgeStarted.mockImplementation((_key, split) => {
      if (split === 'heldout') {
        stub.judgeStarted.mockImplementation(() => undefined);
        signal('SIGTERM');
      }
    });
    const stoppedFresh = await run('resumed');
    expect(stoppedFresh.exitCode).toBe(EVAL_INTERRUPTED_EXIT_CODE);
    expect((await readEvalCheckpoint(join(stoppedFresh.fresh, EVAL_CHECKPOINT)))?.freshComparisonDigest).toMatch(/^[a-f0-9]{64}$/);
    stub.seed = 9876;
    const startedBeforePinChange = stub.photoStarted.mock.calls.length;
    await writeFile(join(dir, 'gemini-main-b.jsonl'), 'different fresh comparison pin');
    await expect(run('resumed')).rejects.toThrow('fresh comparison pin changed');
    expect(stub.photoStarted.mock.calls).toHaveLength(startedBeforePinChange);
    await writeFile(join(dir, 'gemini-main-b.jsonl'), 'offline comparison pin');

    const resumed = await run('resumed');
    expect(resumed.exitCode).toBe(0);
    expect(stub.photoStarted.mock.calls.flat()).toEqual(expectedOrder);
    expect(await readFile(join(resumed.out, 'sequential-score.json'), 'utf8')).toBe(expected);
  });

  it('preserves verified unjudged edit receipts when deferJudge is enabled without relaxing inline judging', async () => {
    const out = join(dir, 'deferred-edit');
    const item: EvalQueueItem = { task: tasks[0]!, photoIndex: 0, runTag: 'r1', runKey: `${tasks[0]!.id}__r1` };
    await mkdir(join(out, 'runs', item.runKey), { recursive: true });
    await writePngRgba(join(out, 'runs', item.runKey, 'source.png'), { width: 4, height: 4, data: new Uint8Array(64).fill(255) });
    await writePngRgba(join(out, 'runs', item.runKey, 'result.png'), { width: 4, height: 4, data: new Uint8Array(64).fill(128) });
    const record = {
      schemaVersion: 1, runKey: item.runKey, taskId: item.task.id, runTag: item.runTag, category: item.task.category,
      dryRun: false, startedAt: '2026-11-24T00:00:00.000Z', finishedAt: '2026-11-24T00:00:01.000Z',
      sourcePhoto: item.task.photoPaths[0]!, sourceFile: `runs/${item.runKey}/source.png`,
      sourceWidth: 4, sourceHeight: 4, workingWidth: 4, workingHeight: 4,
      prompt: item.task.prompt, approvedArea: item.task.approvedArea, paidCallCap: item.task.paidCallCap,
      imageHoldMicrosPerCall: 500_000, plannerProvider: 'agy-cli', plannerModel: 'gemini-4-neon-low',
      imageProvider: 'openai', imageModel: OPENAI_IMAGE_MODELS[0], finalPhase: 'ready',
      terminalReason: null, finalSummary: null, deliveryBasis: null, selectedCandidateId: 'draft',
      resultFile: `runs/${item.runKey}/result.png`, resultWidth: 4, resultHeight: 4, effectiveMaskFile: null,
      firstResultMs: 100, totalMs: 200, paidImageCalls: 1, settledImageMicros: 50_000, heldImageMicros: 0,
      modelCalls: 1, experimentsCount: 0, regionCallsCount: 0, wholePhotoPauses: [], autonomousAnswers: [],
      cappedReason: null, plannerTurns: [], regions: [], experiments: [], imageEdits: [], deliveryGateResults: [],
      candidates: [], outsideChange: null, judge: null, error: null,
    } as const;
    await writeEvalTrialReceipt(join(out, 'runs', `${item.runKey}.json`), record, 'proto-digest');
    expect(await reusableEvalTrial(out, item, 'proto-digest', { dryRun: false, skipJudge: false, dualJudge: false })).toBeNull();
    expect(await reusableEvalTrial(out, item, 'proto-digest', {
      dryRun: false, skipJudge: false, dualJudge: false, deferJudge: true,
    })).toMatchObject({ runKey: item.runKey, judge: null });
  });
});
