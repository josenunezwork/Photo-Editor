import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { GeneralImageModelRequest, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { runAgyCliProcess, verifyAgyExecutable, type AgyProcessResult } from '../generalImageWorker/agyCliProcess';
import { AGY_ACP_ID_INITIALIZE, AGY_ACP_ID_PROMPT, AGY_ACP_ID_SESSION_NEW, AGY_ACP_ID_SET_MODEL } from '../generalImageWorker/agyCliProtocol';
import { createAgyCliGeneralImageProviderBackend } from '../generalImageWorker/agyCliProvider';
import {
  assertDevelopmentPath, assertPrivateOutDir, loadVariant, readManifest, rebuildFirstTurn, runPlannerReplay, serializePrivateAttempts,
  type PlannerBackend,
} from './plannerReplay';

// The agy 429 tests drive the REAL agy provider backend; only the agy process is replaced (no live call).
vi.mock('../generalImageWorker/agyCliProcess', async importOriginal => {
  const actual = await importOriginal<typeof import('../generalImageWorker/agyCliProcess')>();
  const runTurn = vi.fn();
  return { ...actual, verifyAgyExecutable: vi.fn(), runAgyCliProcess: runTurn,
    createAgyAcpWarmRunner: vi.fn(() => ({ runTurn, closeSession: async () => undefined, close: async () => undefined })) };
});

// Synthetic bank only: every fixture (pixels included) is generated here under os.tmpdir().
const W = 96, H = 64;
let root = '';
let bank = '';

const plan = (noun: string) => ({
  kind: 'layer-program-plan',
  intent: [{ id: 'i1', say: 'Remove it.', layerId: 'l-remove' }],
  queries: [{ id: 'q-mark', query: { kind: 'find', noun, count: 'one' } }],
  pre: [{ id: 'l-remove', kind: 'patch', where: { part: 'q-mark' }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null,
  post: [],
  summary: 'Remove it.',
});

function syntheticPng(): Uint8Array {
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    const x = i % W, y = Math.floor(i / W);
    const dot = x > 60 && x < 72 && y > 20 && y < 34;
    data[i * 4] = dot ? 200 : y < 32 ? 140 : 170;
    data[i * 4 + 1] = dot ? 40 : y < 32 ? 135 : 160;
    data[i * 4 + 2] = dot ? 40 : y < 32 ? 125 : 150;
    data[i * 4 + 3] = 255;
  }
  return encodeRgba8Png({ width: W, height: H, data });
}

async function addCapture(id: string, overrides: Record<string, unknown> = {}, withProgram = true): Promise<void> {
  const dir = join(bank, 'runs', id);
  await mkdir(join(dir, 'programs'), { recursive: true });
  await mkdir(join(dir, 'scene'), { recursive: true });
  await writeFile(join(dir, 'source.png'), syntheticPng());
  const { kind: _k, intent: _i, summary: _s, ...program } = plan('red dot');
  if (withProgram) await writeFile(join(dir, 'programs', '1.json'), JSON.stringify({ programId: 'p', ...program, attempts: [] }));
  await writeFile(join(dir, 'scene', 'atlas-meta.json'), JSON.stringify({ schemaVersion: 1, listPartMeta: [{ id: 'whole-photo' }, { id: 'red-dot' }] }));
  await writeFile(join(bank, 'runs', `${id}.json`), JSON.stringify({
    schemaVersion: 1, captureKind: 'live-task', runKey: id, taskId: 'live-task', prompt: 'Remove the red dot.',
    approvedArea: 'engine-finds-it', workingWidth: W, workingHeight: H, sourceFile: `runs/${id}/source.png`,
    capturedReplay: { programTurnIndex: 1, atlasMetaFile: `runs/${id}/scene/atlas-meta.json`,
      programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${id}/programs/1.json` }], mattes: [], rankPicks: [] },
    ...overrides,
  }));
}

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'planner-replay-')));
  bank = join(root, 'bank');
  await mkdir(join(bank, 'runs'), { recursive: true });
  await addCapture('cap-a');
  await addCapture('cap-b');
  await addCapture('cap-scoped', { approvedArea: 'person-mask' });
  await addCapture('cap-noprog', {}, false);
  await writeFile(join(bank, 'manifest.json'), JSON.stringify({ schemaVersion: 1, captures: [
    { captureId: 'cap-a', split: 'tune' }, { captureId: 'cap-b', split: 'check' },
    { captureId: 'cap-scoped', split: 'tune' }, { captureId: 'cap-noprog', split: 'tune' },
    { captureId: 'cap-hidden', split: 'heldout' }, { captureId: '../escape', split: 'tune' },
  ] }));
});
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }); });

interface FakeCall { readonly request: GeneralImageModelRequest }

/** A fake planner: answers from a script keyed by capture and call count; records every request. */
function fakeBackend(answer: (request: GeneralImageModelRequest, call: number) => unknown): PlannerBackend & { calls: FakeCall[]; closed: number } {
  const calls: FakeCall[] = [];
  const backend = {
    calls,
    closed: 0,
    async status() {
      return {
        version: 'x', workerId: 'fake', runtime: 'ready', provider: 'agy-cli', model: 'gemini-4-hydrogen-low', providerReady: true, imageService: null,
        modelRouting: { policyId: 'policy-1', routine: { model: 'gemini-4-hydrogen-low', maxCostMicrosPerCall: 1000 } },
      } as unknown as Awaited<ReturnType<PlannerBackend['status']>>;
    },
    async propose(request: GeneralImageModelRequest) {
      calls.push({ request });
      const reply = answer(request, calls.length);
      if (reply instanceof Error) throw reply;
      // As agy reports it: usage with zero spend.
      const usage = { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 };
      return { proposal: reply as GeneralImageProposal, receipt: { reservedMicros: 1000, usage } as never };
    },
    async close() { backend.closed += 1; },
  };
  return backend;
}

describe('rebuildFirstTurn', () => {
  it('rebuilds a plan turn from the capture: goal and pixels read, scene and previews rebuilt', async () => {
    const result = await rebuildFirstTurn(bank, 'cap-a', new AbortController().signal);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { request, context, reference, sceneParts } = result.turn;
    expect(request.goal).toBe('Remove the red dot.');
    expect(context.mode).toBe('plan');
    expect(context.scene.working).toEqual({ width: W, height: H });
    expect(context.scene.parts.some(part => part.id === 'whole-photo')).toBe(true);
    expect(request.previews[0]).toMatchObject({ assetId: 'source', role: 'source' });
    expect(reference?.opKinds).toEqual(['patch:inpaint']);
    expect(sceneParts.captured).toBe(2);
    expect(sceneParts.matchedCaptured).toBeGreaterThanOrEqual(1);
  });

  it('counts captures it cannot rebuild, with the reason', async () => {
    expect(await rebuildFirstTurn(bank, 'cap-scoped', new AbortController().signal)).toEqual({ ok: false, captureId: 'cap-scoped', reason: 'scoped-area-not-banked' });
    expect(await rebuildFirstTurn(bank, 'cap-noprog', new AbortController().signal)).toEqual({ ok: false, captureId: 'cap-noprog', reason: 'no-plan-program' });
    expect(await rebuildFirstTurn(bank, 'cap-missing', new AbortController().signal)).toEqual({ ok: false, captureId: 'cap-missing', reason: 'record-unreadable' });
  });

  it('reads the manifest without held-out or unsafe ids', async () => {
    expect((await readManifest(bank)).map(entry => entry.captureId)).toEqual(['cap-a', 'cap-b', 'cap-scoped', 'cap-noprog']);
  });
});

describe('path refusals', () => {
  it('refuses holdout and heldout paths', async () => {
    await expect(assertDevelopmentPath(join(root, 'holdout', 'bank'))).rejects.toThrow(/development paths only/u);
    await expect(assertDevelopmentPath(join(root, 'x-heldout'))).rejects.toThrow(/development paths only/u);
    await expect(assertDevelopmentPath(join(root, 'held-out'))).rejects.toThrow(/development paths only/u);
    await expect(runPlannerReplay({ bank: join(root, 'heldout'), captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend: fakeBackend(() => plan('x')) }))
      .rejects.toThrow(/development paths only/u);
  });

  it('refuses an out dir inside any git work tree (a .git dir or file at any ancestor)', async () => {
    await mkdir(join(root, 'repo', '.git'), { recursive: true });
    await expect(assertPrivateOutDir(join(root, 'repo', 'out'))).rejects.toThrow(/outside any git work tree/u);
    await mkdir(join(root, 'linked-worktree'), { recursive: true });
    await writeFile(join(root, 'linked-worktree', '.git'), 'gitdir: /elsewhere\n');
    await expect(assertPrivateOutDir(join(root, 'linked-worktree', 'a', 'out'))).rejects.toThrow(/outside any git work tree/u);
    await expect(assertPrivateOutDir(join(root, 'private-out'))).resolves.toBe(join(root, 'private-out'));
  });
});

describe('runPlannerReplay with a fake provider', () => {
  it('calls the planner K times per capture, scores admission and agreement, and keeps nouns out of the summary', async () => {
    const perTask = new Map<string, number>();
    const backend = fakeBackend(request => {
      const nth = (perTask.get(request.taskId) ?? 0) + 1;
      perTask.set(request.taskId, nth);
      // cap-b: the first reply is refused by the contract, the other two ask for another noun.
      if (request.taskId.endsWith('cap-b')) return nth === 1 ? { ...plan('dot'), pre: [{ ...plan('dot').pre[0], source: { inpaint: 'not-a-kind' } }] } : plan('Bottle');
      return plan(nth === 2 ? 'Red Dot' : 'red dot');
    });
    const { summary, attempts } = await runPlannerReplay({
      bank, captureIds: ['cap-a', 'cap-b', 'cap-scoped'], repeats: 3, concurrency: 2, backend,
    });
    expect(backend.calls).toHaveLength(6);
    expect(backend.closed).toBe(1);
    expect(backend.calls.every(({ request }) => request.routingPolicyId === 'policy-1' && request.maxModelCostMicros === 1000)).toBe(true);
    expect(summary.captures).toEqual({ selected: 3, rebuilt: 2, unrebuildable: { 'scoped-area-not-banked': 1 }, references: { reply: 0, applied: 2 },
      // Unstamped synthetic captures: rebuilt with the service on, as before, and counted as defaulted.
      imageServices: { mode: 'capture', on: 2, off: 0, plan: 0, capture: 0, override: 0, default: 2 } });
    expect(backend.calls.every(({ request }) => request.imageServicesAllowed === true)).toBe(true);
    expect(summary.perCapture.every(row => row.reference === 'applied')).toBe(true);
    const a = summary.perCapture.find(row => row.captureId === 'cap-a')!;
    expect(a.outcomes).toEqual({ admitted: 3 });
    expect(a.selfAgreement).toMatchObject({ replies: 3, pairs: 3, opKinds: 1, queryNouns: 1 });
    expect(a.referenceAgreement).toBe(1);
    const b = summary.perCapture.find(row => row.captureId === 'cap-b')!;
    expect(b.outcomes).toEqual({ admitted: 2, 'contract-refused': 1 });
    expect(b.selfAgreement).toMatchObject({ pairs: 3, opKinds: 1, queryNouns: 1 / 3 });
    expect(b.referenceAgreement).toBe(1);
    expect(attempts).toHaveLength(6);
    expect(summary.arms.A!.admissionRate).toBeCloseTo(5 / 6, 10);
    expect(summary.arms.A!.selfAgreementNouns).toEqual({ median: (1 + 1 / 3) / 2, worst: 1 / 3 });
    expect(summary.paired).toBeNull();
    expect(summary).toMatchObject({ spentMicros: 0, maxSpendMicros: 2000, stoppedEarly: null });
    // The committed-safe summary carries kinds and counts only: no nouns, goal or reply text.
    const text = JSON.stringify(summary);
    for (const secret of ['red dot', 'bottle', 'Remove the red dot', 'Remove it.']) expect(text.toLowerCase()).not.toContain(secret.toLowerCase());
    // The private attempts do carry them.
    expect(serializePrivateAttempts(attempts)).toContain('red dot');
  });

  it('applies a variant to arm B only and reports a paired sign test against the live plan', async () => {
    let variantCalls = 0;
    const backend = fakeBackend(request => request.goal.startsWith('VARIANT') ? plan('red dot') : { ...plan('x'), pre: [], intent: [] });
    const { summary } = await runPlannerReplay({
      bank, captureIds: ['cap-a', 'cap-b'], repeats: 2, concurrency: 3, backend,
      variant: request => { variantCalls += 1; return { ...request, goal: `VARIANT ${request.goal}` }; },
    });
    expect(variantCalls).toBe(4);
    expect(backend.calls.filter(({ request }) => request.goal.startsWith('VARIANT'))).toHaveLength(4);
    expect(backend.calls).toHaveLength(8);
    expect(summary.variant).toBe(true);
    expect(summary.paired).toMatchObject({ n: 2, bWins: 2, aWins: 0 });
    expect(summary.paired!.p).toBe(0.5);
  });

  it.each(['provider-rate-limited', 'provider-quota'] as const)('stops launching on %s and keeps the partial result', async cause => {
    const backend = fakeBackend((_request, call) => call === 1 ? plan('red dot')
      : new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:exit', cause));
    const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 1, backend });
    expect(backend.calls).toHaveLength(2);
    expect(summary.stoppedEarly).toBe(cause);
    expect(summary.arms.A!.outcomes).toEqual({ admitted: 1, 'provider-error': 1 });
    expect(summary.arms.A!.admissionRate).toBe(1);
  });

  it('refuses more than three concurrent calls', async () => {
    await expect(runPlannerReplay({ bank, captureIds: ['cap-a'], repeats: 1, concurrency: 4, backend: fakeBackend(() => plan('x')) }))
      .rejects.toThrow(/concurrency/u);
  });
});

describe('fix round 1', () => {
  const git = (args: string[]) => new Promise<void>((done, fail) => execFile('git', args, error => error ? fail(error) : done()));
  /** An agy backend whose receipts report `costMicros` per call; `status` overridable. */
  function receiptBackend(
    costMicros: number,
    statusPatch: Record<string, unknown> = {},
  ): PlannerBackend & { calls: GeneralImageModelRequest[] } {
    const calls: GeneralImageModelRequest[] = [];
    return {
      calls,
      async status() {
        return {
          version: 'x', workerId: 'fake', runtime: 'ready', provider: 'agy-cli', model: 'gemini-4-hydrogen-low', providerReady: true,
          imageService: null,
          modelRouting: { policyId: 'policy-1', routine: { model: 'gemini-4-hydrogen-low', maxCostMicrosPerCall: 1000 } },
          ...statusPatch,
        } as unknown as Awaited<ReturnType<PlannerBackend['status']>>;
      },
      async propose(request: GeneralImageModelRequest) {
        calls.push(request);
        return {
          proposal: plan('red dot') as GeneralImageProposal,
          receipt: { taskId: request.taskId, intentEpoch: 1, policyId: 'policy-1', route: 'routine', model: 'gemini-4-hydrogen-low',
            reservedMicros: 1000, usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: costMicros } },
        };
      },
      async close() { /* nothing */ },
    };
  }

  it('F3: refuses a backend that is not agy-cli with Hydrogen low, before any call', async () => {
    const metered = receiptBackend(0, {
      provider: 'openai', model: 'gpt-6.2-sol',
      modelRouting: { policyId: 'p', routine: { model: 'gpt-6.2-sol', maxCostMicrosPerCall: 250_000 } },
    });
    await expect(runPlannerReplay({ bank, captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend: metered })).rejects.toThrow(/agy-cli/u);
    expect(metered.calls).toHaveLength(0);
    const otherModel = receiptBackend(0, { modelRouting: { policyId: 'p', routine: { model: 'gemini-4-carbon', maxCostMicrosPerCall: 1000 } } });
    await expect(runPlannerReplay({ bank, captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend: otherModel })).rejects.toThrow(/gemini-4-hydrogen-low/u);
    expect(otherModel.calls).toHaveLength(0);
  });

  it('F3: keeps a cumulative spend cap across calls (default $0) and settles from reported usage', async () => {
    const free = receiptBackend(0);
    const freeRun = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 2, concurrency: 1, backend: free });
    expect(free.calls).toHaveLength(4);
    expect(freeRun.summary.stoppedEarly).toBeNull();
    expect(freeRun.summary.spentMicros).toBe(0);
    const paid = receiptBackend(5);
    const paidRun = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 2, concurrency: 1, backend: paid });
    expect(paid.calls).toHaveLength(1);
    expect(paidRun.summary.stoppedEarly).toBe('spend-cap');
    expect(paidRun.summary.spentMicros).toBe(5);
    const capped = receiptBackend(5);
    const cappedRun = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 2, concurrency: 1, backend: capped, maxSpendMicros: 1010 });
    expect(capped.calls).toHaveLength(3);
    expect(cappedRun.summary.spentMicros).toBe(15);
  });

  it('F3: re-clamps budget and routing fields after the variant', async () => {
    const backend = receiptBackend(0);
    await runPlannerReplay({
      bank, captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend,
      variant: request => ({ ...request, routingPolicyId: 'other', maxModelCostMicros: 9_999_999, maxImageCostMicros: 9_999_999,
        role: 'critic' as never, routing: { route: 'repair', reason: 'repair' } as never }),
    });
    const b = backend.calls[1]!;
    expect(b).toMatchObject({ routingPolicyId: 'policy-1', maxModelCostMicros: 1000, maxImageCostMicros: 0, role: 'planner', routing: { route: 'routine', reason: 'routine' } });
  });

  it('F1/F4: refuses a symlink outside git that resolves into a work tree', async () => {
    const repo = join(root, 'f1-repo');
    await mkdir(join(repo, 'inner'), { recursive: true });
    await git(['init', '-q', repo]);
    await symlink(join(repo, 'inner'), join(root, 'f1-link'));
    await expect(assertPrivateOutDir(join(root, 'f1-link', 'out'))).rejects.toThrow(/outside any git work tree/u);
    // A symlinked ancestor of an existing out dir, too.
    await mkdir(join(repo, 'inner', 'out'), { recursive: true });
    await expect(assertPrivateOutDir(join(root, 'f1-link', 'out'))).rejects.toThrow(/outside any git work tree/u);
  });

  it('F2/F4: allows an out dir inside a work tree only where that tree ignores both files it writes', async () => {
    const repo = join(root, 'f2-repo');
    await mkdir(join(repo, 'ignored-dir'), { recursive: true });
    await git(['init', '-q', repo]);
    await writeFile(join(repo, '.gitignore'), '*.json\nignored-dir/\n');
    // summary.json is ignored there, private-replies.jsonl is not: refused.
    await expect(assertPrivateOutDir(join(repo, 'priv'))).rejects.toThrow(/outside any git work tree, or in a path that repository git-ignores/u);
    // Both ignored (captureBank's git check-ignore rule): allowed.
    await expect(assertPrivateOutDir(join(repo, 'ignored-dir', 'out'))).resolves.toBe(join(repo, 'ignored-dir', 'out'));
    await expect(assertPrivateOutDir(join(root, 'f2-outside', 'out'))).resolves.toBe(join(root, 'f2-outside', 'out'));
  });

  it('F2b: refuses an ignored out dir that already holds a tracked reply file, and a link into an ignored dir is judged where it lands', async () => {
    const repo = join(root, 'f2b-repo');
    await mkdir(join(repo, 'ignored-dir', 'out'), { recursive: true });
    await git(['init', '-q', repo]);
    await writeFile(join(repo, '.gitignore'), 'ignored-dir/\n');
    await writeFile(join(repo, 'ignored-dir', 'out', 'private-replies.jsonl'), '');
    await git(['-C', repo, 'add', '-f', 'ignored-dir/out/private-replies.jsonl']);
    await expect(assertPrivateOutDir(join(repo, 'ignored-dir', 'out'))).rejects.toThrow(/git-ignores/u);
    await mkdir(join(repo, 'ignored-dir', 'clean'), { recursive: true });
    await symlink(join(repo, 'ignored-dir'), join(root, 'f2b-link'));
    await expect(assertPrivateOutDir(join(root, 'f2b-link', 'clean'))).resolves.toBe(join(root, 'f2b-link', 'clean'));
    await expect(assertPrivateOutDir(join(root, 'f2b-link', 'out'))).rejects.toThrow(/git-ignores/u);
  });

  it('F5: scores arm B against the variant request\'s own context', async () => {
    const backend = receiptBackend(0);
    const { summary } = await runPlannerReplay({
      bank, captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend,
      variant: request => ({ ...request, layerProgram: { ...request.layerProgram!,
        // The wire type only admits `inpaintLamaAvailable: true`; a variant dropping it is exactly what the scorer must see.
        scene: { ...request.layerProgram!.scene, inpaintLamaAvailable: false as never }, refusedRungs: ['source:inpaint:lama'] } }),
    });
    expect(summary.perCapture.find(row => row.arm === 'A')!.outcomes).toEqual({ admitted: 1 });
    expect(summary.perCapture.find(row => row.arm === 'B')!.outcomes).toEqual({ 'contract-refused': 1 });
  });

  it('F7: refuses a capture record whose split (or bank split) matches the held-out matcher', async () => {
    await addCapture('cap-hyphen', { split: 'held-out' });
    await addCapture('cap-upper', { split: 'HELDOUT' });
    await addCapture('cap-banksplit', { bank: { split: 'hold_out' } });
    for (const id of ['cap-hyphen', 'cap-upper', 'cap-banksplit']) {
      await expect(rebuildFirstTurn(bank, id, new AbortController().signal)).rejects.toThrow(/held-out/u);
    }
  });
});

describe('fix round 2', () => {
  const git = (args: string[]) => new Promise<void>((done, fail) => execFile('git', args, error => error ? fail(error) : done()));
  const usage = (micros: number) => ({ inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: micros });
  /** An agy/Hydrogen backend: `answer` returns the receipt usage cost, or throws; `routing` patches the routing policy. */
  function backendWith(
    answer: (request: GeneralImageModelRequest) => number | Error,
    routing: Record<string, unknown> = {},
    delayMs = 10,
  ): PlannerBackend & { calls: GeneralImageModelRequest[] } {
    const calls: GeneralImageModelRequest[] = [];
    return {
      calls,
      async status() {
        return {
          version: 'x', workerId: 'fake', runtime: 'ready', provider: 'agy-cli', model: 'gemini-4-hydrogen-low', providerReady: true,
          imageService: null,
          modelRouting: { policyId: 'policy-1', routine: { model: 'gemini-4-hydrogen-low', maxCostMicrosPerCall: 1000 }, ...routing },
        } as unknown as Awaited<ReturnType<PlannerBackend['status']>>;
      },
      async propose(request: GeneralImageModelRequest) {
        calls.push(request);
        await new Promise(done => setTimeout(done, delayMs));
        const cost = answer(request);
        if (cost instanceof Error) throw cost;
        return {
          proposal: plan('red dot') as GeneralImageProposal,
          receipt: { taskId: request.taskId, intentEpoch: 1, policyId: 'policy-1', route: 'routine', model: 'gemini-4-hydrogen-low',
            reservedMicros: 1000, usage: usage(cost) },
        };
      },
      async close() { /* nothing */ },
    };
  }
  const deadline = (request: GeneralImageModelRequest) => new GeneralImageModelTurnError('provider-refused',
    { taskId: request.taskId, intentEpoch: 1, policyId: 'policy-1', route: 'routine', model: 'gemini-4-hydrogen-low', reservedMicros: 1000, usage: null },
    'agy-cli:process:deadline', 'turn-deadline');

  it('R2-1a: refuses a routine route or adapter revision that points away from agy-cli, before any call', async () => {
    const routed = backendWith(() => 0, {
      plannerProvider: 'agy-cli', plannerAdapterRevision: 'agy-cli-acp-v1',
      routine: { model: 'gemini-4-hydrogen-low', maxCostMicrosPerCall: 250_000, provider: 'gemini', adapterRevision: 'gemini-generate-content-v1' },
    });
    await expect(runPlannerReplay({ bank, captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend: routed })).rejects.toThrow(/agy-cli/u);
    expect(routed.calls).toHaveLength(0);
    const revised = backendWith(() => 0, { plannerAdapterRevision: 'gemini-generate-content-v1' });
    await expect(runPlannerReplay({ bank, captureIds: ['cap-a'], repeats: 1, concurrency: 1, backend: revised })).rejects.toThrow(/agy-cli/u);
    expect(revised.calls).toHaveLength(0);
  });

  it('R2-1b: reserves the per-call max before each dispatch, so concurrent calls never pass the cap', async () => {
    const paid = backendWith(() => 1000);
    const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 3, maxSpendMicros: 2000, backend: paid });
    expect(paid.calls.length).toBeLessThanOrEqual(2);
    expect(summary.spentMicros).toBeLessThanOrEqual(2000);
    expect(summary.stoppedEarly).toBe('spend-cap');
    const zero = backendWith(() => 1000);
    const zeroRun = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 3, maxSpendMicros: 0, backend: zero });
    expect(zero.calls).toHaveLength(0);
    expect(zeroRun.summary.spentMicros).toBe(0);
    expect(zeroRun.summary.stoppedEarly).toBe('spend-cap');
  });

  it('R3-1: a route max of 0 still holds one micro-dollar per call, so a $0 cap dispatches nothing', async () => {
    const free = backendWith(() => 0, { routine: { model: 'gemini-4-hydrogen-low', maxCostMicrosPerCall: 0 } });
    const run = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 1, concurrency: 3, maxSpendMicros: 0, backend: free });
    expect(free.calls).toHaveLength(0);
    expect(run.summary.stoppedEarly).toBe('spend-cap');
  });

  it('R3-2: a worker blocked only by siblings\' holds waits for them instead of stopping the run', async () => {
    const agy = backendWith(() => 0);
    const run = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 3, maxSpendMicros: 1000, backend: agy });
    expect(agy.calls).toHaveLength(6);
    expect(run.summary.stoppedEarly).toBeNull();
    expect(run.summary.spentMicros).toBe(0);
  });

  it('R4-1: a malformed reservedMicros on a usage-less receipt never poisons the spend count', async () => {
    const bad = backendWith(() => new GeneralImageModelTurnError('provider-refused', { reservedMicros: Number.NaN, usage: null } as never, 'agy-cli:turn', 'provider-unavailable' as never));
    const run = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 1, maxSpendMicros: 2000, backend: bad });
    expect(Number.isFinite(run.summary.spentMicros)).toBe(true);
    expect(bad.calls).toHaveLength(2);
    expect(run.summary.stoppedEarly).toBe('spend-cap');
  });

  it('R4-2: refuses a route per-call max above 100,000,000 micro-dollars before any call', async () => {
    const huge = backendWith(() => 0, { routine: { model: 'gemini-4-hydrogen-low', maxCostMicrosPerCall: Number.MAX_SAFE_INTEGER } });
    await expect(runPlannerReplay({ bank, captureIds: ['cap-a'], repeats: 1, concurrency: 3, backend: huge })).rejects.toThrow(/100,000,000/u);
    expect(huge.calls).toHaveLength(0);
  });

  it('R2-1c: keeps the full reservation as spent when a dispatched call fails without usage', async () => {
    const timedOut = backendWith(deadline);
    const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 1, maxSpendMicros: 2000, backend: timedOut });
    expect(timedOut.calls).toHaveLength(2);
    expect(summary.spentMicros).toBe(2000);
    expect(summary.stoppedEarly).toBe('spend-cap');
    const thrown = backendWith(() => new Error('spawn failed'));
    const thrownRun = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 1, maxSpendMicros: 2000, backend: thrown });
    expect(thrown.calls).toHaveLength(2);
    expect(thrownRun.summary.spentMicros).toBe(2000);
    // A call refused before it was sent (no receipt) holds nothing.
    const unsent = backendWith(() => new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:spawn', 'provider-unavailable' as never));
    const unsentRun = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 1, concurrency: 1, maxSpendMicros: 1000, backend: unsent });
    expect(unsent.calls).toHaveLength(2);
    expect(unsentRun.summary.spentMicros).toBe(0);
  });

  it('R2-2: refuses a dangling symlink outside git whose target lies inside a work tree', async () => {
    const repo = join(root, 'r2-repo');
    await mkdir(repo, { recursive: true });
    await git(['init', '-q', repo]);
    await symlink(join(repo, 'not-created-yet'), join(root, 'r2-dangling'));
    await expect(assertPrivateOutDir(join(root, 'r2-dangling'))).rejects.toThrow(/outside any git work tree/u);
    await expect(assertPrivateOutDir(join(root, 'r2-dangling', 'out'))).rejects.toThrow(/outside any git work tree/u);
    // A dangling chain into a work tree, too; a dangling link outside every tree is fine.
    await symlink(join(root, 'r2-dangling'), join(root, 'r2-chain'));
    await expect(assertPrivateOutDir(join(root, 'r2-chain'))).rejects.toThrow(/outside any git work tree/u);
    await symlink(join(root, 'r2-nowhere', 'deep'), join(root, 'r2-free'));
    await expect(assertPrivateOutDir(join(root, 'r2-free'))).resolves.toBe(join(root, 'r2-free'));
  });
});

describe('agreement reference: the recorded planner reply when present', () => {
  /** A capture whose turn-1 applied program is the host's generative rewrite and whose reply file is the planner's lama plan. */
  async function addReplyCapture(id: string, replyFile: string, writeReply = true): Promise<void> {
    await addCapture(id, {
      capturedReplay: { programTurnIndex: 1, atlasMetaFile: `runs/${id}/scene/atlas-meta.json`,
        programs: [{ turnIndex: 1, mode: 'plan', file: `runs/${id}/programs/1.json`, replyFile }], mattes: [], rankPicks: [] },
    });
    const { kind: _k, intent: _i, summary: _s, ...program } = plan('red dot');
    const applied = { ...program, pre: [{ ...program.pre[0], source: { generative: { kind: 'remove', prompt: 'surface', refs: [] } } }] };
    await writeFile(join(bank, 'runs', id, 'programs', '1.json'), JSON.stringify({ programId: 'p', ...applied, attempts: [] }));
    if (writeReply) await writeFile(join(bank, 'runs', id, 'programs', '1.reply.json'), JSON.stringify({ programId: 'p', ...program, attempts: [] }));
  }

  it('compares against the reply file and says so; falls back to the applied program without one', async () => {
    await addReplyCapture('cap-reply', 'runs/cap-reply/programs/1.reply.json');
    const withReply = await rebuildFirstTurn(bank, 'cap-reply', new AbortController().signal);
    expect(withReply.ok && withReply.turn.referenceSource).toBe('reply');
    expect(withReply.ok && withReply.turn.reference?.opKinds).toEqual(['patch:inpaint']);
    const old = await rebuildFirstTurn(bank, 'cap-a', new AbortController().signal);
    expect(old.ok && old.turn.referenceSource).toBe('applied');
    const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-reply'], repeats: 1, concurrency: 1, backend: fakeBackend(() => plan('red dot')) });
    expect(summary.captures.references).toEqual({ reply: 1, applied: 0 });
    const row = summary.perCapture[0]!;
    expect(row.reference).toBe('reply');
    // Today's planner gives the same lama plan the live planner gave: full agreement, not a drift against the host rewrite.
    expect(row.referenceAgreement).toBe(1);
    expect(row.referenceOpKinds).toEqual(['patch:inpaint']);
  });

  it('falls back to the applied program when the reply file is missing or points outside the capture', async () => {
    await addReplyCapture('cap-reply-missing', 'runs/cap-reply-missing/programs/1.reply.json', false);
    await addReplyCapture('cap-reply-foreign', 'runs/cap-a/programs/1.json');
    for (const id of ['cap-reply-missing', 'cap-reply-foreign']) {
      const result = await rebuildFirstTurn(bank, id, new AbortController().signal);
      expect(result.ok && result.turn.referenceSource).toBe('applied');
      expect(result.ok && result.turn.reference?.opKinds).toEqual(['patch:generative']);
    }
  });

  it('a reply file never makes a held-out capture or a traversal path readable', async () => {
    await addCapture('cap-reply-hidden', { split: 'heldout', capturedReplay: { programTurnIndex: 1,
      programs: [{ turnIndex: 1, mode: 'plan', file: 'runs/cap-reply-hidden/programs/1.json', replyFile: 'runs/cap-reply-hidden/programs/1.reply.json' }], mattes: [], rankPicks: [] } });
    await expect(rebuildFirstTurn(bank, 'cap-reply-hidden', new AbortController().signal)).rejects.toThrow(/held-out/u);
    await addReplyCapture('cap-reply-escape', 'runs/cap-reply-escape/../../../etc/passwd');
    await expect(rebuildFirstTurn(bank, 'cap-reply-escape', new AbortController().signal)).rejects.toThrow(/plain bank path/u);
  });
});

describe('--variant outside the working directory', () => {
  it('loads a plain module outside the root with Node\'s own loader (vite-node cannot import it)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'planner-replay-variant-'));
    try {
      await writeFile(join(dir, 'variant.mjs'), [
        'export default (request) => ({ ...request, goal: `${request.goal} (variant)` });',
        'export const projection = (projected) => projected;',
      ].join('\n'));
      // The root is the repository (vite-node's root); the module lies outside it.
      const loaded = await loadVariant(join(dir, 'variant.mjs'), process.cwd());
      expect(await loaded.request({ goal: 'g' } as GeneralImageModelRequest)).toEqual({ goal: 'g (variant)' });
      expect(typeof loaded.projection).toBe('function');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses an outside module Node cannot load with a message that names why and what to do', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'planner-replay-variant-'));
    try {
      await writeFile(join(dir, 'aliased.mjs'), "import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';\nexport default (request) => ({ ...request, version: GENERAL_IMAGE_PROTOCOL });\n");
      await expect(loadVariant(join(dir, 'aliased.mjs'), process.cwd())).rejects.toThrow(/outside the working directory.*no '@\/' aliases.*Move it under the working directory/su);
      await expect(loadVariant(join(dir, 'heldout-variant.mjs'), process.cwd())).rejects.toThrow(/development paths only/u);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('a module inside the root still loads through vite, with aliases', async () => {
    // `.tmp/` is git-ignored scratch inside the repository (vite-node's root).
    await mkdir(join(process.cwd(), '.tmp'), { recursive: true });
    const dir = await mkdtemp(join(process.cwd(), '.tmp', 'planner-replay-variant-'));
    try {
      await writeFile(join(dir, 'aliased.ts'), "import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';\nexport default (request: object) => ({ ...request, version: GENERAL_IMAGE_PROTOCOL });\n");
      const loaded = await loadVariant(join(dir, 'aliased.ts'));
      expect((await loaded.request({} as GeneralImageModelRequest)).version).toBeTypeOf('string');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('agy 429 quota refusal through the real agy provider (q4-replayerrors)', () => {
  // The real agy 429 wording (2026-12-09 Hydrogen low), as agy's AGY_ERROR notice in the reply text, or as a JSON-RPC
  // error on the prompt (which the agy process layer turns into a protocol-error failure with the quota flags).
  const QUOTA = 'AGY_ERROR: 429 RESOURCE_EXHAUSTED: Individual quota reached for gemini-4-hydrogen-low. Resets in 71h.';
  const AUTH = 'AGY_ERROR: Authentication required. Run agy login to re-authenticate.';
  const USAGE = { inputTokens: 900, outputTokens: 40, cachedReadTokens: 0, cachedWriteTokens: 0, totalTokens: 940 };
  const receipt = { pid: 7, exitCode: 0, seconds: 1, stdoutBytes: 1, stderrBytes: 0, signalFailures: 0,
    groupAbsent: true, workspaceRemoved: true, retainedWorkspace: null, permissionDenials: 0, failure: null } as const;
  const stream = (text: string, usage?: object): AgyProcessResult => ({ receipt, stdout: Buffer.from([
    { jsonrpc: '2.0', id: AGY_ACP_ID_INITIALIZE, result: { protocolVersion: 1 } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SESSION_NEW, result: { sessionId: 's' } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_SET_MODEL, result: {} },
    { jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } },
    { jsonrpc: '2.0', id: AGY_ACP_ID_PROMPT, result: { stopReason: 'end_turn', ...(usage ? { usage } : {}) } },
  ].map(f => JSON.stringify(f)).join('\n') + '\n') });
  const processFailure = (failure: 'protocol-error' | 'deadline' | 'inactivity', flags: object): AgyProcessResult =>
    ({ stdout: new Uint8Array(), receipt: { ...receipt, exitCode: null, failure, errorDetail: 'RESOURCE_EXHAUSTED' }, ...flags } as never);
  const turn = vi.mocked(runAgyCliProcess);
  const backend = () => createAgyCliGeneralImageProviderBackend({ executablePath: '/fixture/agy', workerId: 'worker' });
  beforeEach(() => {
    turn.mockReset();
    vi.mocked(verifyAgyExecutable).mockResolvedValue({ path: '/fixture/agy', requestedPath: '/fixture/agy', identity: 'fixture' } as never);
  });

  it.each([
    ['an AGY_ERROR reply notice', () => stream(QUOTA)],
    ['a prompt JSON-RPC error on its own prompt', () => processFailure('protocol-error', { usageLimited: true, quotaExhausted: true, ownPromptRefused: true, ownPromptError: JSON.stringify({ code: -32000, message: QUOTA }) })],
  ] as const)('a first-dispatch 429 as %s: outcome names provider-quota, the run stops at once, the hold is released', async (_shape, result) => {
    turn.mockImplementation(async () => result());
    const { summary, attempts } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 1, backend: backend() });
    expect(turn).toHaveBeenCalledTimes(1);
    expect(attempts.map(attempt => attempt.reason)).toEqual(['provider-refused/provider-quota']);
    expect(summary.stoppedEarly).toBe('provider-quota');
    expect(summary.spentMicros).toBe(0);
  });

  it('D: a sibling failed by another turn\'s 429 (shared server diagnostics, not its own prompt) is named quota but keeps its hold', async () => {
    turn.mockImplementation(async () => processFailure('protocol-error', { usageLimited: true, quotaExhausted: true }));
    const { summary, attempts } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 1, concurrency: 1, backend: backend() });
    expect(turn).toHaveBeenCalledTimes(1);
    expect(attempts.map(attempt => attempt.reason)).toEqual(['provider-refused/provider-quota']);
    expect(summary.stoppedEarly).toBe('provider-quota');
    expect(summary.spentMicros).toBe(1000);
  });

  it('with three workers, nothing launches after the quota stop', async () => {
    turn.mockImplementation(async () => stream(QUOTA));
    const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 3, backend: backend() });
    expect(turn.mock.calls.length).toBeLessThanOrEqual(3);
    expect(summary.stoppedEarly).toBe('provider-quota');
    expect(summary.spentMicros).toBe(0);
  });

  it('a sign-in notice stops the run with provider-auth', async () => {
    turn.mockImplementation(async () => stream(AUTH));
    const { summary, attempts } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 2, concurrency: 1, backend: backend() });
    expect(turn).toHaveBeenCalledTimes(1);
    expect(attempts[0]!.reason).toBe('provider-refused/provider-auth');
    expect(summary.stoppedEarly).toBe('provider-auth');
    expect(summary.spentMicros).toBe(0);
  });

  // Fable review round 1, attack tests A-C.
  it('A: a call whose first model turn ran (usage reported) and whose JSON retry met the 429 keeps its hold', async () => {
    turn.mockResolvedValueOnce(stream('I could not find a red dot in this photo.', USAGE)).mockResolvedValueOnce(stream(QUOTA));
    const { summary, attempts } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 1, concurrency: 1, backend: backend() });
    expect(turn).toHaveBeenCalledTimes(2);
    expect(attempts.map(attempt => attempt.reason)).toEqual(['provider-refused/provider-quota']);
    expect(summary.stoppedEarly).toBe('provider-quota');
    expect(summary.spentMicros).toBe(1000);
  });

  it('B: a usage-less prose reply that mentions a quota keeps its hold, keeps its JSON retry and does not stop the run', async () => {
    turn.mockImplementation(async () => stream('The sign in the photo reads "Daily quota: 3 per customer"; I see no red dot.'));
    const { summary, attempts } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 1, concurrency: 1, maxSpendMicros: 2000, backend: backend() });
    expect(turn).toHaveBeenCalledTimes(4);
    expect(attempts.map(attempt => attempt.reason)).toEqual(['invalid-json', 'invalid-json']);
    expect(summary.stoppedEarly).toBeNull();
    expect(summary.spentMicros).toBe(2000);
  });

  it.each(['deadline', 'inactivity'] as const)('C: a %s stop is not relabelled from a rate-limit line in the shared stderr tail and keeps its hold', async failure => {
    turn.mockImplementation(async () => processFailure(failure, { usageLimited: true }));
    const { summary, attempts } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 1, concurrency: 1, maxSpendMicros: 2000, backend: backend() });
    expect(attempts.map(attempt => attempt.reason)).toEqual(failure === 'deadline'
      ? ['provider-refused/turn-deadline', 'provider-refused/turn-deadline'] : ['provider-refused', 'provider-refused']);
    expect(summary.stoppedEarly).toBeNull();
    expect(summary.spentMicros).toBe(2000);
  });

  it('a refusal that does report usage settles to that usage, not to zero', async () => {
    const reporting = fakeBackend(request => new GeneralImageModelTurnError('provider-refused',
      { taskId: request.taskId, intentEpoch: 1, policyId: 'policy-1', route: 'routine', model: 'gemini-4-hydrogen-low', reservedMicros: 1000,
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 7 } } as never,
      'agy-cli:process:protocol-error', 'provider-quota'));
    const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 1, concurrency: 1, backend: reporting });
    expect(reporting.calls).toHaveLength(1);
    expect(summary.spentMicros).toBe(7);
    expect(summary.stoppedEarly).toBe('provider-quota');
  });
});
