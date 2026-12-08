import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { DeltaReviewRequest, PartAtlas, Raster, TrackedFinding } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageModelRequest, GeneralImageProposal, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from './generalImageModelRoutingCopy';
import { runDeltaReview } from './generalImageProgramTask';
import { createGeneralImageTaskController } from './generalImageTaskController';

// tl8-reviewfail, through the task's own review function: pass 1 paints a red badge grey and the real critic names one
// repairable finding; the repair paints it again and the second critic call fails.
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

async function run(propose: GeneralImageWorkerPort['propose']) {
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
  });
  onTestFinished(() => controller.dispose());
  await controller.start({
    goal: 'Remove the badge.', assets: [{ id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! }],
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-key-1',
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  return controller.getSnapshot();
}

describe('a repair whose review could not finish, through the task review function', () => {
  it.each(['unparseable', 'rejects'] as const)('keeps the reviewed draft and says the review could not finish when the critic %s', async second => {
    const calls: string[] = [];
    let criticCalls = 0;
    const snapshot = await run(async (request: GeneralImageModelRequest) => {
      const mode = request.layerProgram?.mode ?? 'other';
      calls.push(mode);
      if (mode === 'review') {
        criticCalls += 1;
        if (criticCalls === 1) {
          return generalImageTestTurn(request, { kind: 'layer-program-review', summary: 'A pale rim remains.', findings: [{
            layerId: 'remove', primitive: 'surface', about: 'what', result: 'fail', box: badgeBox,
            preExisting: false, matchesControl: false, note: 'A pale rim remains.',
          }] });
        }
        // The worker refuses unparseable critic text as invalid-json; a timed-out call rejects.
        if (second === 'unparseable') throw new GeneralImageModelTurnError('invalid-json');
        throw new Error('The critic timed out.');
      }
      if (mode === 'repair') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-repair', targetLayerId: 'remove', reframe: null, queries: [], summary: 'Repaint the badge.',
          replacementLayers: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [236, 236, 236] }, detail: 'none' }],
        });
      }
      return generalImageTestTurn(request, plan);
    });
    const attempts = snapshot.layerProgram?.attempts ?? [];
    console.info(`task review-fail ${second}: calls=${calls.join(',')} phase=${snapshot.phase} summary=${snapshot.summary} `
      + `attempts=${attempts.map(attempt => `${attempt.outcome}:${attempt.reason ?? ''}`).join('|')}`);
    expect(calls).toEqual(['plan', 'review', 'repair', 'review']);
    expect(attempts.some(attempt => attempt.reason === 'The repair did not improve the reviewed draft.')).toBe(false);
    expect(snapshot.phase).toBe('partial');
    expect(snapshot.summary).toMatch(/^The review of the repair could not finish, so the last reviewed draft is kept\./);
    expect(snapshot.layerProgramVerdict?.state).not.toBe('clean');
  });

  it.each(['invalid-json', 'output-incomplete'] as const)('reports a final %s reply as a malformed reply, not an outage', async reason => {
    const snapshot = await run(async () => { throw new GeneralImageModelTurnError(reason); });
    console.info(`task final ${reason}: phase=${snapshot.phase} terminalReason=${snapshot.terminalReason} error=${snapshot.error}`);
    expect(snapshot.terminalReason).toBe('invalid-proposal');
    expect(snapshot.error).toBe(MODEL_COPY.invalidProposal);
  });
});

describe('delta repair review', () => {
  it('lets an abort through instead of returning an incomplete review', async () => {
    const before: Raster = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(90) };
    const after: Raster = { ...before, data: before.data.slice() };
    after.data[(40 * 64 + 40) * 4] = 200;
    const targeted: TrackedFinding = { findingId: 'f1', layerId: 'patch', from: 'review', primitive: 'seam', about: 'where',
      box: { left: 5000, top: 5000, right: 7000, bottom: 7000 }, gating: false, repairable: true, note: 'Edge halo.' };
    const delta: DeltaReviewRequest = { targeted, affected: [targeted], previous: before, expectedBox: targeted.box,
      changedBox: { left: 6000, top: 6000, right: 6500, bottom: 6500 } };
    const abort = new DOMException('Cancelled.', 'AbortError');
    await expect(runDeltaReview({ overview: { before, after, maxEdge: 1024, aligned: true }, delta, paired: true, layerKinds: {},
      proposeReview: async () => { throw abort; } })).rejects.toBe(abort);
    await expect(runDeltaReview({ overview: { before, after, maxEdge: 1024, aligned: true }, delta, paired: true, layerKinds: {},
      proposeReview: async () => { throw new Error('The critic timed out.'); } })).resolves.toMatchObject({ reviewIncomplete: true });
  });
});
