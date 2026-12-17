import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageModelRequest, GeneralImageProposal } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createAskTurnMemory, sharedAskTurnMemory, type AskTurnMemory } from './askTurnMemory';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { GeneralImageModelTurnError, GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';

// ctx-askmemory: what the controller records into Ask turn memory, and that nothing happens while the option is off.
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
const source = { id: 'source', name: 'Product', role: 'source' as const, ...encodeGeneralImagePixels(size.width, size.height, photo)! };

afterEach(() => sharedAskTurnMemory.clear());

// Every ending that does not prove a provider turn ran. Turn memory is an allowlist (resolved, or failed with a
// model receipt), so each of these must leave no trace.
const REFUSED_BEFORE_PROVIDER = ['unsent', 'host-abort', 'model-budget-exhausted', 'routing-policy-changed', 'provider-refused-unsent', 'client-oversize'] as const;
type RefusedBeforeProvider = typeof REFUSED_BEFORE_PROVIDER[number];

async function controllerTurn(goal: string, askTurnMemory: AskTurnMemory | boolean | undefined, documentId: string,
  end: 'leave' | 'keep' | 'fail' | 'status-down' | RefusedBeforeProvider = 'leave') {
  const plans: GeneralImageModelRequest[] = [];
  const binding = { documentId, revision: 1, generation: 1 };
  const controller = createGeneralImageTaskController({
    status: async () => {
      if (end === 'status-down') throw new Error('The worker is unavailable.');
      return { ...candidateFixtureStatus, layerProgram: true };
    },
    propose: async request => {
      if (request.layerProgram?.mode === 'plan') plans.push(structuredClone(request));
      // A provider turn that ran and was refused: the worker returns its model receipt.
      if (end === 'fail') throw new GeneralImageModelTurnError('provider-refused', generalImageTestTurn(request, plan).receipt);
      // The worker port refuses before anything is sent: client validation, or the host's source-changed abort.
      if (end === 'unsent') throw new GeneralImageUnsentModelRequestError('invalid-request', 'Request exceeds the wire size limit.');
      if (end === 'host-abort') throw new DOMException('Source changed.', 'AbortError');
      // The worker's 409 refusals before any provider dispatch, as client.ts maps them.
      if (end === 'model-budget-exhausted' || end === 'routing-policy-changed') throw new GeneralImageModelTurnError(end);
      // A provider CLI refusing before dispatch (input bound, allowance): no receipt.
      if (end === 'provider-refused-unsent') throw new GeneralImageModelTurnError('provider-refused', null, 'cli:input-bound', 'request-too-large');
      // client.ts request(): the packet-size check throws a plain Error before fetch; a dropped connection looks the same.
      if (end === 'client-oversize') throw new Error('The image request exceeds the worker limit.');
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', summary: 'Clean.', findings: [] });
      }
      return generalImageTestTurn(request, plan);
    },
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, {
    capture: vi.fn(async () => ({ binding, asset: source, sourceKey: 'src-key-1' })),
    publish: vi.fn(async () => ({ status: 'published' as const, layerId: 'layer', historyEntryId: 'history', form: 'replacement' as const, binding, sourceKey: 'kept' })),
  }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
    ...(askTurnMemory === undefined ? {} : { askTurnMemory }),
  });
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal, assets: [source], binding, sourceKey: 'src-key-1',
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  const publication = end === 'keep' ? await controller.keep() : null;
  return { plans, snapshot: controller.getSnapshot(), publication };
}

describe('the controller and Ask turn memory', () => {
  it('records nothing and sends no journal while the option is off, even with turns remembered for the document', async () => {
    sharedAskTurnMemory.record('doc-1', { taskId: 'earlier', goal: 'Make it blue.', outcome: 'discarded', at: 1 });
    const off = await controllerTurn('Remove the badge.', undefined, 'doc-1');
    const falseOption = await controllerTurn('Remove the badge.', false, 'doc-1');
    console.info(`controller off: journals=${[off, falseOption].map(run => run.plans[0]?.journal.length).join(',')} shared=${sharedAskTurnMemory.turns('doc-1').length}`);
    expect(off.plans[0]!.journal).toEqual([]);
    expect(falseOption.plans[0]!.journal).toEqual([]);
    expect(sharedAskTurnMemory.turns('doc-1').map(turn => turn.taskId)).toEqual(['earlier']);
  });

  it('records kept, discarded and failed turns with the goal the planner received', async () => {
    const memory = createAskTurnMemory();
    const left = await controllerTurn('Remove the badge.', memory, 'doc-1');
    const kept = await controllerTurn('Remove the badge cleanly.', memory, 'doc-1', 'keep');
    const failed = await controllerTurn('Remove the badge again.', memory, 'doc-1', 'fail');
    console.info(`controller recorded: phases=${[left, kept, failed].map(run => run.snapshot.phase).join(',')} `
      + `publication=${kept.publication?.status} turns=${memory.turns('doc-1').map(turn => `${turn.goal}:${turn.outcome}`).join('|')}`);
    expect(kept.publication?.status).toBe('published');
    expect(memory.turns('doc-1').map(turn => [turn.goal, turn.outcome])).toEqual([
      ['Remove the badge.', 'discarded'],
      ['Remove the badge cleanly.', 'kept'],
      ['Remove the badge again.', 'failed'],
    ]);
    expect(kept.plans[0]!.journal.map(entry => entry.summary)).toEqual(['Earlier request on this photo: Remove the badge.\nOutcome: discarded.']);
    expect(failed.plans[0]!.journal).toHaveLength(2);
  });

  it('remembers no turn that ended before its planner request was sent, so that goal never leaves later', async () => {
    const memory = createAskTurnMemory();
    const down = await controllerTurn('Private goal that never reached the planner.', memory, 'doc-1', 'status-down');
    const next = await controllerTurn('Remove the badge.', memory, 'doc-1');
    console.info(`controller unsent: phase=${down.snapshot.phase} plans=${down.plans.length} `
      + `turns=${memory.turns('doc-1').map(turn => `${turn.goal}:${turn.outcome}`).join('|')} nextJournal=${next.plans[0]?.journal.length}`);
    expect(down.plans).toHaveLength(0);
    expect(next.plans[0]!.journal).toEqual([]);
    expect(memory.turns('doc-1').map(turn => turn.goal)).toEqual(['Remove the badge.']);
  });

  it.each(REFUSED_BEFORE_PROVIDER)('remembers no turn whose planner request was refused before the provider was contacted (%s)', async end => {
    const memory = createAskTurnMemory();
    const refused = await controllerTurn('Private goal the worker refused to send.', memory, 'doc-1', end);
    const next = await controllerTurn('Remove the badge.', memory, 'doc-1');
    console.info(`controller refused (${end}): phase=${refused.snapshot.phase} plans=${refused.plans.length} `
      + `turns=${memory.turns('doc-1').map(turn => `${turn.goal}:${turn.outcome}`).join('|')} nextJournal=${next.plans[0]?.journal.length}`);
    expect(refused.plans).toHaveLength(1);
    expect(memory.turns('doc-1').map(turn => turn.goal)).toEqual(['Remove the badge.']);
    expect(next.plans[0]!.journal).toEqual([]);
  });

  it('keeps each document to its own turns, and `true` uses the shared memory', async () => {
    await controllerTurn('Remove the badge.', true, 'doc-a');
    const other = await controllerTurn('Remove the red square.', true, 'doc-b');
    const same = await controllerTurn('Remove the badge, please.', true, 'doc-a');
    expect(other.plans[0]!.journal).toEqual([]);
    expect(same.plans[0]!.journal.map(entry => entry.summary)).toEqual(['Earlier request on this photo: Remove the badge.\nOutcome: discarded.']);
    expect(sharedAskTurnMemory.turns('doc-b').map(turn => turn.goal)).toEqual(['Remove the red square.']);
  });

  it('remembers nothing for a source with no document binding', async () => {
    const memory = createAskTurnMemory();
    const record = vi.spyOn(memory, 'record');
    const controller = createGeneralImageTaskController({
      status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
      propose: async request => request.layerProgram?.mode === 'review'
        ? generalImageTestTurn(request, { kind: 'layer-program-review', summary: 'Clean.', findings: [] })
        : generalImageTestTurn(request, plan),
      experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
    }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
      layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) }, askTurnMemory: memory,
    });
    onTestFinished(() => controller.dispose());
    await controller.start({ goal: 'Remove the badge.', assets: [source], binding: null, sourceKey: null,
      sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000 });
    expect(record).not.toHaveBeenCalled();
  });
});
