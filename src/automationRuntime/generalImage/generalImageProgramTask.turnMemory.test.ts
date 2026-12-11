import { createHash } from 'node:crypto';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import type { GeneralImageModelRequest, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createAskTurnMemory, type AskTurnMemory } from './askTurnMemory';
import { createGeneralImageTaskController } from './generalImageTaskController';

// ctx-askmemory: the planner journal of earlier Ask turns on the same photo, through the task's own request sites.
const size = { width: 64, height: 64 };
const photo = new Uint8Array(size.width * size.height * 4);
const badgeMask = new Uint8Array(size.width * size.height);
for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
  const inBadge = x >= 40 && x < 52 && y >= 40 && y < 52;
  photo.set(inBadge ? [220, 30, 30, 255] : [235, 235, 235, 255], (y * size.width + x) * 4);
  if (inBadge) badgeMask[y * size.width + x] = 255;
}
const badgeBox = { left: 6250, top: 6250, right: 8125, bottom: 8125 };
const scene: LayerProgramWireScene = {
  native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
  parts: [{ pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: badgeBox, reliable: true }],
};
const atlas: PartAtlas = {
  workingSize: size, nativeSize: size, getMask: () => badgeMask,
  isReliable: () => true, listPicks: () => [2], listParts: () => ['badge'],
};
const plan: GeneralImageProposal = {
  kind: 'layer-program-plan', intent: [{ id: 'i-remove', say: 'Remove the badge.', layerId: 'remove' }], queries: [],
  pre: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [230, 230, 230] }, detail: 'none' }],
  reframe: null, post: [], summary: 'Remove the badge.',
};

type MemoryOption = Readonly<{ askTurnMemory?: AskTurnMemory | boolean }>;

/** One Ask turn: plan, then a clean critic review. Returns every request the worker saw, by mode. */
async function turn(goal: string, memory: MemoryOption, documentId = 'doc-1', end?: 'stop') {
  const requests: GeneralImageModelRequest[] = [];
  let ids = 0;
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose: async request => {
      requests.push(structuredClone(request));
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', summary: 'Clean.', findings: [] });
      }
      return generalImageTestTurn(request, plan);
    },
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    now: () => 1_000_000, createTaskId: () => `task-${goal.length}-${++ids}`,
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
    ...memory,
  });
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal, assets: [{ id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! }],
    binding: { documentId, revision: 1, generation: 1 }, sourceKey: 'src-key-1',
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  if (end === 'stop') controller.stop();
  const of = (mode: string) => requests.filter(request => request.layerProgram?.mode === mode);
  return { plans: of('plan'), reviews: of('review'), snapshot: controller.getSnapshot() };
}

const digest = (request: GeneralImageModelRequest | undefined) =>
  createHash('sha256').update(JSON.stringify(request)).digest('hex').slice(0, 16);

describe('Ask turn memory in planner requests', () => {
  it('leaves both request sites byte-identical to main when the option is off or nothing is remembered', async () => {
    const off = await turn('Remove the badge.', {});
    const onEmpty = await turn('Remove the badge.', { askTurnMemory: createAskTurnMemory() });
    const remembered = createAskTurnMemory();
    remembered.record('doc-other', { taskId: 'old', goal: 'Make it blue.', outcome: 'discarded', at: 1 });
    const onOtherDocument = await turn('Remove the badge.', { askTurnMemory: remembered });
    const lines = [off, onEmpty, onOtherDocument].map(run => `plan=${digest(run.plans[0])} review=${digest(run.reviews[0])}`);
    console.info(`turn-memory identity: ${lines.join(' | ')}`);
    expect(off.plans).toHaveLength(1);
    expect(off.reviews).toHaveLength(1);
    // Re-pinned on main at a79dc2ead after cx/es-fastpreviewpng changed preview PNG encoding. The pins move
    // whenever request image bytes or prompt text change; the identity claim is the three-way equality below.
    expect(digest(off.plans[0])).toBe(MAIN_PLAN_DIGEST);
    expect(digest(off.reviews[0])).toBe(MAIN_REVIEW_DIGEST);
    for (const run of [onEmpty, onOtherDocument]) {
      expect(digest(run.plans[0])).toBe(MAIN_PLAN_DIGEST);
      expect(digest(run.reviews[0])).toBe(MAIN_REVIEW_DIGEST);
    }
  });

  it('sends two earlier turns on the same document to the planner, in order, and none to the critic', async () => {
    const memory = createAskTurnMemory();
    memory.record('doc-1', { taskId: 'old-1', goal: 'Remove the badge.', outcome: 'discarded', at: 1 });
    memory.record('doc-2', { taskId: 'old-x', goal: 'A goal on another photo.', outcome: 'kept', at: 2 });
    memory.record('doc-1', { taskId: 'old-2', goal: 'Remove the badge, keep the edge clean.', outcome: 'failed', at: 3 });
    const run = await turn('Remove the badge again.', { askTurnMemory: memory });
    const journal = run.plans[0]!.journal;
    console.info(`turn-memory on: plan journal=${JSON.stringify(journal)} review journal=${run.reviews[0]!.journal.length}`);
    expect(journal).toEqual([
      { sequence: 1, stage: 'review', summary: 'Earlier request on this photo: Remove the badge.\nOutcome: discarded.' },
      { sequence: 2, stage: 'review', summary: 'Earlier request on this photo: Remove the badge, keep the edge clean.\nOutcome: failed.' },
    ]);
    expect(JSON.stringify(run.plans[0])).not.toContain('another photo');
    expect(run.reviews[0]!.role).toBe('critic');
    expect(run.reviews[0]!.journal).toEqual([]);
    // The request still parses, and an over-long remembered goal is cut, not rejected.
    expect(parseGeneralImageModelRequest(run.plans[0])?.journal).toEqual(journal);
    memory.record('doc-1', { taskId: 'old-3', goal: 'y'.repeat(9000), outcome: 'stopped', at: 4 });
    const long = await turn('Remove the badge once more.', { askTurnMemory: memory });
    // old-1, old-2, the turn just run (left as a draft: discarded), then the long one.
    expect(long.plans[0]!.journal.map(entry => entry.summary.slice(-12))).toEqual(['e: discarded.', 'come: failed.', 'e: discarded.', 'ome: stopped.'].map(word => word.slice(-12)));
    expect(long.plans[0]!.journal[3]!.summary).toHaveLength(8000);
    expect(parseGeneralImageModelRequest(long.plans[0])?.journal).toHaveLength(4);
  });

  it('records the turns the controller ran and hands them to the next turn on the same document only', async () => {
    const memory = createAskTurnMemory();
    const first = await turn('Remove the badge.', { askTurnMemory: memory });
    expect(first.snapshot.phase).toBe('ready');
    const stopped = await turn('Make the badge grey.', { askTurnMemory: memory }, 'doc-1', 'stop');
    expect(stopped.snapshot.phase).toBe('stopped');
    const next = await turn('Remove the badge and its rim.', { askTurnMemory: memory });
    const elsewhere = await turn('Remove the badge.', { askTurnMemory: memory }, 'doc-9');
    console.info(`turn-memory recorded: ${memory.turns('doc-1').map(entry => `${entry.taskId}:${entry.outcome}`).join(',')}`);
    expect(next.plans[0]!.journal.map(entry => entry.summary)).toEqual([
      'Earlier request on this photo: Remove the badge.\nOutcome: discarded.',
      'Earlier request on this photo: Make the badge grey.\nOutcome: stopped.',
    ]);
    expect(elsewhere.plans[0]!.journal).toEqual([]);
  });
});

const MAIN_PLAN_DIGEST = '1b1d376295a59d4f';
const MAIN_REVIEW_DIGEST = '4a959993bd0dc49a';
