import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { GeneralImageModelRequest, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import {
  assertDevelopmentPath, assertPrivateOutDir, readManifest, rebuildFirstTurn, runPlannerReplay, serializePrivateAttempts,
  type PlannerBackend,
} from './plannerReplay';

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
    expect(summary.captures).toEqual({ selected: 3, rebuilt: 2, unrebuildable: { 'scoped-area-not-banked': 1 } });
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
    expect(summary).toMatchObject({ spentMicros: 0, maxSpendMicros: 0, stoppedEarly: null });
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

  it('stops launching on a rate limit and keeps the partial result', async () => {
    const backend = fakeBackend((_request, call) => call === 1 ? plan('red dot')
      : new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:exit', 'provider-rate-limited'));
    const { summary } = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 3, concurrency: 1, backend });
    expect(backend.calls).toHaveLength(2);
    expect(summary.stoppedEarly).toBe('provider-refused/provider-rate-limited');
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
    const cappedRun = await runPlannerReplay({ bank, captureIds: ['cap-a', 'cap-b'], repeats: 2, concurrency: 1, backend: capped, maxSpendMicros: 10 });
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

  it('F2/F4: refuses an out dir inside a work tree even where that tree ignores it', async () => {
    const repo = join(root, 'f2-repo');
    await mkdir(join(repo, 'ignored-dir'), { recursive: true });
    await git(['init', '-q', repo]);
    await writeFile(join(repo, '.gitignore'), '*.json\nignored-dir/\n');
    await expect(assertPrivateOutDir(join(repo, 'priv'))).rejects.toThrow(/outside any git work tree/u);
    await expect(assertPrivateOutDir(join(repo, 'ignored-dir', 'out'))).rejects.toThrow(/outside any git work tree/u);
    await expect(assertPrivateOutDir(join(root, 'f2-outside', 'out'))).resolves.toBe(join(root, 'f2-outside', 'out'));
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
