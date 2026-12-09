import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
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
        version: 'x', workerId: 'fake', runtime: 'ready', provider: 'agy-cli', model: 'fake-model', providerReady: true, imageService: null,
        modelRouting: { policyId: 'policy-1', routine: { model: 'fake-model', maxCostMicrosPerCall: 1000 } },
      } as unknown as Awaited<ReturnType<PlannerBackend['status']>>;
    },
    async propose(request: GeneralImageModelRequest) {
      calls.push({ request });
      const reply = answer(request, calls.length);
      if (reply instanceof Error) throw reply;
      return { proposal: reply as GeneralImageProposal, receipt: {} as never };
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

  it('refuses an out dir inside a git work tree unless that tree ignores it', async () => {
    await mkdir(join(root, 'repo', '.git'), { recursive: true });
    const asked: string[] = [];
    const never = async (tree: string) => { asked.push(tree); return false; };
    await expect(assertPrivateOutDir(join(root, 'repo', 'out'), never)).rejects.toThrow(/outside any git work tree/u);
    expect(asked).toEqual([join(root, 'repo')]);
    await expect(assertPrivateOutDir(join(root, 'repo', 'out'), async () => true)).resolves.toBe(join(root, 'repo', 'out'));
    await expect(assertPrivateOutDir(join(root, 'private-out'), never)).resolves.toBe(join(root, 'private-out'));
  });

  it('asks the real git whether a path is ignored', async () => {
    const tree = join(root, 'real-repo');
    await mkdir(tree, { recursive: true });
    await new Promise<void>((done, fail) => execFile('git', ['init', '-q', tree], error => error ? fail(error) : done()));
    await writeFile(join(tree, '.gitignore'), 'private/\n');
    await expect(assertPrivateOutDir(join(tree, 'private', 'out'))).resolves.toBe(join(tree, 'private', 'out'));
    await expect(assertPrivateOutDir(join(tree, 'tracked', 'out'))).rejects.toThrow(/outside any git work tree/u);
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
