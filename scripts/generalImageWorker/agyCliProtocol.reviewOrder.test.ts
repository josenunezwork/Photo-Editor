// es-criticorder: layer-program review (critic) turns send their round-specific instructions block after the source
// preview, so consecutive critic turns share schema + review metadata + source preview as a byte-identical prefix.
// Every other request projects byte-identically to main (digests below were recorded on main at 28c1189629).
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { agyContinuationBlocks } from './agyCliProvider';
import { projectAgyRequest, type AgyPromptBlock } from './agyCliProtocol';

// Same fixtures as agyCliProvider.sessionPrefix.test.ts (es-agysession2).
const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: 0.8, corners: ['bottom-right'], logoReference: false,
  upscale: true, markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true, inpaintDonorAvailable: true,
  inpaintLamaAvailable: true, generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Tan locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'White studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
  ],
};
const program: LayerProgram = {
  programId: 'lp-session', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Remove the corner badge.', layerId: 'fix' }],
  queries: [{ id: 'badge', query: { kind: 'find', noun: 'corner badge', count: 'one' } }],
  pre: [{ id: 'fix', kind: 'patch', where: { part: 'badge' }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null, post: [], attempts: [],
};
const doubt = { layerId: 'fix', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Halo.' } as const;
const preview = (assetId: string, fill: number, role: 'source' | 'candidate' = assetId === 'source' ? 'source' : 'candidate') =>
  renderGeneralImagePreviewFromBytes(1000, 800, new Uint8Array(1000 * 800 * 4).fill(fill), assetId, role, GENERAL_IMAGE_OPERATION_PREVIEW_EDGE);

function request(role: 'planner' | 'critic', route: 'routine' | 'repair' | 'critic', layerProgram: GeneralImageLayerProgramContext | undefined, previews = [preview('source', 200)], shareEvidence = true): GeneralImageModelRequest {
  const goal = 'Remove the corner badge and brighten the locker.';
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'session-task', intentEpoch: 0, role, goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route, reason: route === 'repair' ? 'candidate-revision' : 'routine' },
    shareEvidence, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }], previews,
    ...(layerProgram ? { layerProgram } : {}),
  } as GeneralImageModelRequest;
}

const reviewContext = (round: number): GeneralImageLayerProgramContext => ({
  mode: 'review', scene, refusedRungs: [], currentProgram: program,
  review: { instructions: `Review round ${String(round)}: check the patch over the badge.`, allowedLayerIds: ['fix'] },
});
const review = (round: number, fill: number) => request('critic', 'critic', reviewContext(round), [preview('source', 200), preview(`candidate-${String(round)}`, fill)]);

const requests = {
  plan: request('planner', 'routine', { mode: 'plan', scene, refusedRungs: [] }),
  repair: request('planner', 'repair', { mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: { triedRungs: [], frozenLayerIds: [], replayLayerIds: [], targetLayerId: 'fix', doubt } }),
  nonLayerPlanner: request('planner', 'routine', undefined),
  nonLayerCritic: request('critic', 'critic', undefined, [preview('source', 200), preview('candidate-1', 120)]),
  critic1: review(1, 120),
  critic2: review(2, 140),
  // An overlay before the source preview stays before it; the instructions follow the source image.
  criticOverlayFirst: request('critic', 'critic', reviewContext(1), [preview('scene-numbered-parts', 90, 'candidate'), preview('source', 200), preview('candidate-1', 120)]),
  // No source preview reaches the model: main's order is kept.
  criticNoEvidence: request('critic', 'critic', reviewContext(1), [preview('source', 200), preview('candidate-1', 120)], false),
  criticNoSource: request('critic', 'critic', reviewContext(1), [preview('candidate-1', 120)]),
} as const;
type Name = keyof typeof requests;

const blockDigest = (block: AgyPromptBlock) => createHash('sha256').update(JSON.stringify(block)).digest('hex').slice(0, 16);
const multisetDigest = (blocks: readonly AgyPromptBlock[]) => createHash('sha256').update(blocks.map(blockDigest).sort().join(',')).digest('hex').slice(0, 16);
const blockBytes = (block: AgyPromptBlock) => block.type === 'text' ? Buffer.byteLength(block.text) : Buffer.byteLength(block.data);
const sharedBlocks = (a: readonly AgyPromptBlock[], b: readonly AgyPromptBlock[]) => {
  let shared = 0;
  while (shared < a.length && shared < b.length && JSON.stringify(a[shared]) === JSON.stringify(b[shared])) shared += 1;
  return shared;
};

/** Main (28c1189629): digests of each projected request's (systemAppend + ordered blocks), multiset of blocks, and previews. */
const MAIN: Record<Name, { ordered: string; multiset: string; previews: string }> = {
  plan: { ordered: '77ae59bf9e920480', multiset: '359d76740ed2ecc6', previews: '7ea428e288d70c4d' }, // plan re-pinned by ag-partialdecline2 (optional declined list in schema + hint), then ag-mirrorplan (frame mirror keys in schema)
  // plan and repair re-pinned for the overlay-strokes query (5ef5db8170): without its schema branch, removal hint and query-list words both requests hash to the earlier digests.
  repair: { ordered: 'cba2ff99661b3ebc', multiset: 'a8a95dd587e9d891', previews: '7ea428e288d70c4d' },
  nonLayerPlanner: { ordered: 'e16bec246bf6f750', multiset: '56ab7bf333fdeb5d', previews: '9e9d085f10a3f2ba' },
  nonLayerCritic: { ordered: '22d711b29914f1cc', multiset: '4c7b0a21e143121b', previews: 'be64550b5e56cd02' },
  critic1: { ordered: 'ddfe200c7e5afcc8', multiset: 'f12d96185602c854', previews: 'be64550b5e56cd02' },
  critic2: { ordered: '81b4cfe9ec764ecc', multiset: '668d6083b7f5cf29', previews: 'e4e0fc28d2ce90b0' },
  criticOverlayFirst: { ordered: 'd557c26e3bace7f7', multiset: 'e713f62f91b672c6', previews: 'a8a96a08dc27f980' },
  criticNoEvidence: { ordered: '273c04706ac1178a', multiset: 'bd2826aae2d2dcc3', previews: '4f53cda18c2baa0c' },
  criticNoSource: { ordered: 'b584e8d86cdc505b', multiset: 'e86c148a7552039d', previews: 'b03b30698d5bac34' },
};
/** Requests expected to reach the new order (instructions block after the source image). */
const REORDERED: readonly Name[] = ['critic1', 'critic2', 'criticOverlayFirst'];

function digests(name: Name) {
  const projected = projectAgyRequest(requests[name]);
  return {
    projected,
    ordered: createHash('sha256').update(JSON.stringify([projected.systemAppend, projected.promptBlocks, projected.imageCount])).digest('hex').slice(0, 16),
    multiset: multisetDigest(projected.promptBlocks),
    previews: createHash('sha256').update(JSON.stringify(projected.previews)).digest('hex').slice(0, 16),
  };
}

/** Index of the first image block and of the text block equal to the contract instructions (found by its fixed lead). */
function positions(blocks: readonly AgyPromptBlock[]) {
  return {
    firstImage: blocks.findIndex(block => block.type === 'image'),
    instructions: blocks.findIndex(block => block.type === 'text' && block.text.startsWith('Copy findings[].l verbatim')),
  };
}

describe('agy critic instruction order (es-criticorder)', () => {
  it('records the projection digests', () => {
    const table = Object.fromEntries((Object.keys(requests) as Name[]).map(name => {
      const { ordered, multiset, previews } = digests(name);
      return [name, { ordered, multiset, previews }];
    }));
    console.info(`[critic-order] digests ${JSON.stringify(table)}`);
  });

  it('critic -> critic: the shared prefix grows to schema + metadata + source preview, and the continuation shrinks (table)', () => {
    const a = projectAgyRequest(requests.critic1).promptBlocks;
    const b = projectAgyRequest(requests.critic2).promptBlocks;
    const shared = sharedBlocks(a, b);
    const sharedBytes = b.slice(0, shared).reduce((sum, block) => sum + blockBytes(block), 0);
    const continuation = agyContinuationBlocks(a, b);
    const continuationBytes = continuation ? continuation.reduce((sum, block) => sum + blockBytes(block), 0) : null;
    const fullBytes = b.reduce((sum, block) => sum + blockBytes(block), 0);
    const row = { main: { sharedBlocks: 1, sharedBytes: 1_117, continuationBytes: 10_110 }, branch: { sharedBlocks: shared, sharedBytes, continuationBytes }, fullBytes,
      blockKinds: b.map(block => block.type === 'text' ? `t${String(blockBytes(block))}` : `i${String(blockBytes(block))}`).join(',') };
    console.info(`[critic-order] critic->critic ${JSON.stringify(row)}`);
    expect(shared).toBeGreaterThanOrEqual(4);
    expect(b.slice(0, shared).some(block => block.type === 'image')).toBe(true);
    expect(sharedBytes).toBeGreaterThan(1_117);
    expect(continuationBytes).not.toBeNull();
    expect(continuationBytes!).toBeLessThan(10_110);
  });

  it('reordered requests carry the same blocks (multiset) and the same previews as main; the instructions follow the source image', () => {
    for (const name of REORDERED) {
      const { projected, multiset, previews } = digests(name);
      expect({ name, multiset, previews }).toEqual({ name, multiset: MAIN[name].multiset, previews: MAIN[name].previews });
      const at = positions(projected.promptBlocks);
      const sourceImage = projected.promptBlocks.findIndex((block, index) => block.type === 'image'
        && projected.promptBlocks[index - 1]?.type === 'text' && (projected.promptBlocks[index - 1] as { text: string }).text.includes('"role":"source"'));
      expect(at.instructions).toBe(sourceImage + 1);
    }
  });

  it('every other request projects byte-identically to main; a counter names which requests reach the new order', () => {
    const reached: Name[] = [];
    for (const name of Object.keys(requests) as Name[]) {
      const { projected, ordered } = digests(name);
      const at = positions(projected.promptBlocks);
      if (at.instructions > at.firstImage && at.firstImage >= 0) reached.push(name);
      if (!REORDERED.includes(name)) expect({ name, ordered }).toEqual({ name, ordered: MAIN[name].ordered });
    }
    console.info(`[critic-order] reached new order: ${String(reached.length)}/${String(Object.keys(requests).length)} ${JSON.stringify(reached)}`);
    expect(reached).toEqual(REORDERED);
  });
});
