import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';

/** Counts reader calls and fires, and can switch the reader off so a prompt can be compared with the path main takes. */
const probe = vi.hoisted(() => ({ off: false, calls: 0, fires: 0 }));
vi.mock('@/lib/automation/generalImage/vagueTargetRequest', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/vagueTargetRequest')>();
  return {
    readVagueTargetRequest: (goal: string, directions: readonly string[]) => {
      probe.calls += 1;
      const fired = !probe.off && actual.readVagueTargetRequest(goal, directions);
      if (fired) probe.fires += 1;
      return fired;
    },
  };
});

const { prepareGeneralImageModelContract, VAGUE_TARGET_QUESTION_HINT } = await import('./modelContract');

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: 0, corners: ['bottom-right'], logoReference: false, upscale: false,
  markRemoval: true, inpaintDonorAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Mailbox', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { pick: 2, id: 'corner_bottom_right', kind: 'mark', label: 'Corner logo', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

function request(goal: string, layerProgram: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] }, overrides: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'vague-target', intentEpoch: 0, role: 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' }, shareEvidence: true,
    planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000, previousProgram: null,
    feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal || 'Edit.', status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Source', width: 1000, height: 800 }], previews: [], layerProgram, ...overrides,
  };
}

/** The whole prepared contract as one string, so any byte the planner could see is compared. */
function prepared(req: GeneralImageModelRequest, off: boolean): string {
  probe.off = off;
  try { return JSON.stringify(prepareGeneralImageModelContract(req)); } finally { probe.off = false; }
}

const occurrences = (text: string, needle: string): number => text.split(needle).length - 1;
const HINT_JSON = JSON.stringify(VAGUE_TARGET_QUESTION_HINT).slice(1, -1);

const REPLAY_DIR = join(process.cwd(), 'scripts/generalImageWorker/__fixtures__/modelContractReplay');
const replayGoals = readdirSync(REPLAY_DIR).filter(name => name.endsWith('.json')).sort()
  .map(name => (JSON.parse(readFileSync(join(REPLAY_DIR, name), 'utf8')) as { request: { goal: string } }).request.goal);
const NAMED_GOALS = [
  'Remove the corner logo, straighten it, put it on pure white with a soft contact shadow, crop it to a square with about 10% margin, and make the aluminium look slightly cooler.',
  'make it pop', 'Make this mailbox the same bronze colour as the post in the reference photo.',
  'Remove the red promotional text. Keep the mailbox exactly as it is.', 'Remove the lower-right brand logo.',
  'Cut the lockers out and put them on a clean pure white background for a product listing.',
  'Remove the thing on the left.', 'Remove that red thing.', 'Crop to a square centred on the watch.',
];

describe('vague-target question hint in the layer-program compile instruction', () => {
  it('leaves every non-firing goal byte-identical to the reader-off (main) path, and the replay goals too', () => {
    probe.calls = 0; probe.fires = 0;
    const goals = [...NAMED_GOALS, ...replayGoals];
    for (const goal of goals) {
      const req = request(goal);
      const on = prepared(req, false);
      expect(on).toBe(prepared(req, true));
      expect(on).not.toContain(HINT_JSON);
    }
    expect(probe.calls).toBe(goals.length * 2);
    expect(probe.fires).toBe(0);
  });

  it('carries the sentence once for "Remove the thing." with no mark, after the existing hints', () => {
    probe.calls = 0; probe.fires = 0;
    const req = request('Remove the thing.');
    const on = prepared(req, false);
    expect(probe.fires).toBe(1);
    expect(occurrences(on, HINT_JSON)).toBe(1);
    const contract = prepareGeneralImageModelContract(req);
    expect(contract.instructions).toContain(`${VAGUE_TARGET_QUESTION_HINT} State each layer’s intent in plain words. Ask a question only if answering it resolves an ambiguity;`);
    // The only difference from the reader-off path is the sentence itself.
    expect(on.replace(HINT_JSON, '')).toBe(prepared(req, true));
    expect(Buffer.byteLength(VAGUE_TARGET_QUESTION_HINT)).toBe(247);
  });

  it('stays byte-identical for a firing goal when the person marked a mask (scene fact or mask asset)', () => {
    probe.calls = 0; probe.fires = 0;
    const marked = request('Remove the thing.', { mode: 'plan', scene: { ...scene, hasUserMask: true }, refusedRungs: [] });
    expect(prepared(marked, false)).toBe(prepared(marked, true));
    const maskAsset = request('Remove the thing.', undefined, {
      assets: [{ id: 'source', role: 'source', name: 'Source', width: 1000, height: 800 }, { id: 'mask', role: 'mask', name: 'Mask', width: 1000, height: 800 }],
    });
    expect(prepared(maskAsset, false)).toBe(prepared(maskAsset, true));
    expect(probe.fires).toBe(0);
  });

  it('adds nothing on non-plan turns or once a direction names the target', () => {
    const named = request('Remove the thing.', undefined, { userDirections: ['The corner logo'] });
    expect(prepared(named, false)).toBe(prepared(named, true));
    for (const mode of ['diff', 'repair', 'point'] as const) {
      const req = request('Remove the thing.', { mode, scene, refusedRungs: [] });
      expect(prepared(req, false)).not.toContain(HINT_JSON);
    }
  });
});
