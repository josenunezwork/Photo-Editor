/**
 * Planner replay fidelity: the replay's agreement reference is the capture's turn-1 plan program, and it must be what
 * the planner sent on that turn. The capture recorder (`createFrozenReplayRecorder`) stores the parsed plan reply in
 * `observeProposal`, then `observeView` overwrites the same turn with the task's current program on every change,
 * after the host's repair ladder has spliced in its own sources (a competition alternative, the paid regional
 * removal). On the three livebank "SALE sticker" captures the replay therefore compares today's planner reply with the
 * host's last applied fallback, not with the live planner reply. Synthetic programs only; no photo is read.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseLayerProgram } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { createFrozenReplayRecorder } from './frozenCapture';
import { replySignature } from './plannerReplayScore';

type Turn = Awaited<ReturnType<GeneralImageWorkerPort['propose']>>;
type Request = Parameters<GeneralImageWorkerPort['propose']>[0];

const SIZE = 64;
const SHA = createHash('sha256').update('planner-replay-fidelity').digest('hex');
const tempDirs: string[] = [];
afterEach(async () => { await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });

const layerId = 'remove-sticker';
const query = { id: 'sticker', query: { kind: 'find', noun: 'red sticker', count: 'one' } } as const;
/** The planner's own turn-1 reply: the on-device mark remover. */
const planReply = {
  kind: 'layer-program-plan' as const,
  intent: [{ id: 'i1', say: 'Remove the red sticker.', layerId }],
  queries: [query],
  pre: [{ id: layerId, kind: 'patch' as const, where: { part: 'sticker' }, source: { op: 'remove-mark', params: { left: 3700, top: 3700, right: 6300, bottom: 6300 } }, detail: 'none' as const }],
  reframe: null,
  post: [],
  summary: 'Remove the sticker on device.',
};

function program(source: unknown, attempts: readonly unknown[]): LayerProgram {
  const parsed = parseLayerProgram({
    programId: 'lp-live-task', sourceSha256: SHA, steerEpoch: 0, intent: planReply.intent, queries: planReply.queries,
    pre: [{ ...planReply.pre[0], source }], reframe: null, post: [], attempts,
  });
  if (!parsed) throw new Error('The synthetic program must satisfy the contract.');
  return parsed;
}

/** Records one live task: the plan reply, then each program the task held, then writes the capture. */
async function recordedTurnOne(views: readonly LayerProgram[]): Promise<unknown> {
  const root = await mkdtemp(join(tmpdir(), 'planner-replay-fidelity-'));
  tempDirs.push(root);
  const recorder = createFrozenReplayRecorder({ runKey: 'r', workingWidth: SIZE, workingHeight: SIZE, workingSourceSha256: SHA });
  const turn = recorder.beginTurn();
  expect(recorder.observeProposal(turn, { role: 'planner' } as unknown as Request, planReply as unknown as Turn['proposal'])).toBe(true);
  for (const view of views) recorder.observeView({ layerProgram: view });
  const capture = await recorder.write(join(root, 'runs', 'r'), { layerProgram: views.at(-1) ?? null });
  const plan = capture?.programs.find(entry => entry.turnIndex === 1 && entry.mode === 'plan');
  expect(plan?.file).toBe('runs/r/programs/1.json');
  return JSON.parse(await readFile(join(root, plan!.file), 'utf8')) as unknown;
}

describe('planner replay reference = the live turn-1 planner reply', () => {
  it('control: with no host rewrite, the turn-1 program carries the planner source', async () => {
    const asPlanned = program(planReply.pre[0].source, []);
    const saved = await recordedTurnOne([asPlanned]);
    expect(replySignature(saved)?.opKinds).toEqual(['patch:op:remove-mark']);
  });

  // Fidelity bug, not fixed here (plannerReplay.ts and frozenCapture.ts are outside this lane): the recorder must keep
  // the parsed reply for the plan turn (or save it beside the executed program) and the replay must read that.
  it.fails('keeps the planner source on turn 1 after the host splices in its paid regional removal', async () => {
    const asPlanned = program(planReply.pre[0].source, []);
    const afterHostLadder = program(
      { generative: { kind: 'remove', prompt: 'the surface continuing unbroken where the sticker was', refs: [] } },
      [
        { attemptId: 'att-1', layerId, rung: 'source:op:remove-mark', sourceKind: 'source:op:remove-mark', outcome: 'refused', reason: 'Patch synthesis is not offered when LaMa can inpaint the region.', costMicros: 0 },
        { attemptId: 'att-2', layerId, rung: 'source:generative', sourceKind: 'source:generative', outcome: 'applied', costMicros: 0, replacementLayerIds: [layerId] },
      ],
    );
    const saved = await recordedTurnOne([asPlanned, afterHostLadder]);
    expect(replySignature(saved)?.opKinds).toEqual(['patch:op:remove-mark']);
  });

  it.fails('keeps the planner source on turn 1 after a host competition alternative replaces it', async () => {
    const asPlanned = program(planReply.pre[0].source, []);
    const afterAlternative = program({ inpaint: 'donor' }, [
      { attemptId: 'att-1', layerId, rung: `host:competition-alternative:${layerId}:donor`, sourceKind: 'source:inpaint:donor', outcome: 'applied', costMicros: 0 },
    ]);
    const saved = await recordedTurnOne([asPlanned, afterAlternative]);
    expect(replySignature(saved)?.opKinds).toEqual(['patch:op:remove-mark']);
  });
});
