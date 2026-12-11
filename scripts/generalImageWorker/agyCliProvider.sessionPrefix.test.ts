// es-agysession2: what the opt-in (task, role) session reuse can send as a continuation, measured offline with the
// provider's own exported key and prefix functions on projected plan, repair and two consecutive critic turns.
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { agyContinuationBlocks, agySessionReuseKey } from './agyCliProvider';
import { projectAgyRequest, type AgyPromptBlock } from './agyCliProtocol';

const MODEL = 'gemini-4-hydrogen-low';
const EFFORT = 'low' as const;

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
const preview = (assetId: string, fill: number) => renderGeneralImagePreviewFromBytes(1000, 800, new Uint8Array(1000 * 800 * 4).fill(fill), assetId, assetId === 'source' ? 'source' : 'candidate', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE);

function request(role: 'planner' | 'critic', route: 'routine' | 'repair' | 'critic', layerProgram: GeneralImageLayerProgramContext, previews = [preview('source', 200)]): GeneralImageModelRequest {
  const goal = 'Remove the corner badge and brighten the locker.';
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'session-task', intentEpoch: 0, role, goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route, reason: route === 'repair' ? 'candidate-revision' : 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }], previews, layerProgram,
  } as GeneralImageModelRequest;
}

const plan = request('planner', 'routine', { mode: 'plan', scene, refusedRungs: [] });
const repair = request('planner', 'repair', { mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: { triedRungs: [], frozenLayerIds: [], replayLayerIds: [], targetLayerId: 'fix', doubt } });
const review = (round: number, fill: number) => request('critic', 'critic',
  { mode: 'review', scene, refusedRungs: [], currentProgram: program, review: { instructions: `Review round ${String(round)}: check the patch over the badge.`, allowedLayerIds: ['fix'] } },
  [preview('source', 200), preview(`candidate-${String(round)}`, fill)]);
const critic1 = review(1, 120);
const critic2 = review(2, 140);

const blockBytes = (block: AgyPromptBlock) => block.type === 'text' ? Buffer.byteLength(block.text) : Buffer.byteLength(block.data);
const sharedBlocks = (a: readonly AgyPromptBlock[], b: readonly AgyPromptBlock[]) => {
  let shared = 0;
  while (shared < a.length && shared < b.length && JSON.stringify(a[shared]) === JSON.stringify(b[shared])) shared += 1;
  return shared;
};

/** One row of the table: key equality, shared prefix, continuation size, for consecutive turns `head` then `next`. */
function measurePair(name: string, head: GeneralImageModelRequest, next: GeneralImageModelRequest) {
  const a = projectAgyRequest(head);
  const b = projectAgyRequest(next);
  const keyEqual = agySessionReuseKey(head, MODEL, EFFORT, a.systemAppend) === agySessionReuseKey(next, MODEL, EFFORT, b.systemAppend);
  const shared = sharedBlocks(a.promptBlocks, b.promptBlocks);
  const continuation = agyContinuationBlocks(a.promptBlocks, b.promptBlocks);
  const fullBytes = b.promptBlocks.reduce((sum, block) => sum + blockBytes(block), 0);
  const sharedBytes = b.promptBlocks.slice(0, shared).reduce((sum, block) => sum + blockBytes(block), 0);
  // Which leading block differs, and its first bytes, so a NEXT LEVER can name the block to reorder.
  const firstDiff = shared < Math.min(a.promptBlocks.length, b.promptBlocks.length) ? shared : null;
  const lead = (block: AgyPromptBlock | undefined) => block?.type === 'text' ? block.text.slice(0, 40).replace(/\n/gu, ' ') : block?.type ?? '-';
  const diffA = firstDiff === null ? undefined : a.promptBlocks[firstDiff];
  const diffB = firstDiff === null ? undefined : b.promptBlocks[firstDiff];
  let commonChars = 0;
  if (diffA?.type === 'text' && diffB?.type === 'text') while (commonChars < diffA.text.length && diffA.text[commonChars] === diffB.text[commonChars]) commonChars += 1;
  // Counterfactual for a NEXT LEVER: the blocks after the first differing one that would still match if it were moved out.
  const sharedAfterDiff = firstDiff === null ? 0 : sharedBlocks(a.promptBlocks.slice(firstDiff + 1), b.promptBlocks.slice(firstDiff + 1));
  const sharedAfterDiffBytes = firstDiff === null ? 0 : b.promptBlocks.slice(firstDiff + 1, firstDiff + 1 + sharedAfterDiff).reduce((sum, block) => sum + blockBytes(block), 0);
  const row = {
    name, keyEqual, headBlocks: a.promptBlocks.length, nextBlocks: b.promptBlocks.length, sharedBlocks: shared, sharedBytes,
    continuationBlocks: continuation?.length ?? null, continuationBytes: continuation ? continuation.reduce((sum, block) => sum + blockBytes(block), 0) : null, fullBytes,
    firstDiff: firstDiff === null ? null : `#${String(firstDiff)} "${lead(diffA)}" vs "${lead(diffB)}"`,
    firstDiffBytes: diffA && diffB ? [blockBytes(diffA), blockBytes(diffB)] : null, firstDiffCommonChars: commonChars, sharedAfterDiff, sharedAfterDiffBytes,
    blockKinds: b.promptBlocks.map(block => block.type === 'text' ? `t${String(blockBytes(block))}` : `i${String(blockBytes(block))}`).join(','),
  };
  console.info(`[session-prefix] ${JSON.stringify(row)}`);
  return row;
}

describe('agy session reuse prefix (es-agysession2)', () => {
  it('critic -> critic: same key, a shared prefix and a non-null continuation smaller than the full prompt', () => {
    const row = measurePair('critic->critic', critic1, critic2);
    expect(row.keyEqual).toBe(true);
    expect(row.sharedBlocks).toBeGreaterThan(0);
    expect(row.continuationBlocks).not.toBeNull();
    expect(row.continuationBytes!).toBeLessThan(row.fullBytes);
    // es-criticorder took this lever: the round-specific review instructions now follow the source preview, so the review
    // metadata and source preview ride the shared prefix too (was 1 block / 1,117 B shared, 10,110 B continuation).
    expect(row.sharedBlocks).toBeGreaterThanOrEqual(4);
    expect(row.continuationBytes!).toBeLessThan(6_000);
  });

  it('plan -> repair: same planner key, but no leading block in common, so no continuation is sent (measured)', () => {
    const row = measurePair('plan->repair', plan, repair);
    expect(row.keyEqual).toBe(true);
    expect(row.sharedBlocks).toBe(0);
    expect(row.continuationBlocks).toBeNull();
    // Reordering cannot help: the declarations AND the schema differ by mode, so no later block matches either.
    expect(row.sharedAfterDiff).toBe(0);
  });

  it('plan -> critic and repair -> critic never share a key (role is in the key)', () => {
    expect(measurePair('plan->critic', plan, critic1).keyEqual).toBe(false);
    expect(measurePair('repair->critic', repair, critic1).keyEqual).toBe(false);
  });
});
