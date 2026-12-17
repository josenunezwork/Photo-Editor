import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageModelRequest, GeneralImageProposal, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_CRITIC_TURN_TIMEOUT_MS as LIMIT } from './generalImageModelTurns';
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

function run(propose: GeneralImageWorkerPort['propose']) {
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }),
    propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, { capture: vi.fn(async () => null), publish: vi.fn() }, {
    layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) },
  });
  onTestFinished(() => controller.dispose());
  const started = controller.start({
    goal: 'Remove the badge.', assets: [{ id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(size.width, size.height, photo)! }],
    binding: { documentId: 'doc-1', revision: 1, generation: 1 }, sourceKey: 'src-key-1',
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  return { controller, started };
}


describe('a repair whose critic stalls', () => {
  it('closes the repair as unreviewed and keeps the last reviewed draft', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => { vi.useRealTimers(); });
    let criticCalls = 0;
    const { controller, started } = run(async (request: GeneralImageModelRequest, signal) => {
      const mode = request.layerProgram?.mode ?? 'other';
      if (mode === 'review') {
        criticCalls += 1;
        if (criticCalls === 1) {
          return generalImageTestTurn(request, { kind: 'layer-program-review', summary: 'A pale rim remains.', findings: [{
            layerId: 'remove', primitive: 'surface', about: 'what', result: 'fail', box: badgeBox,
            preExisting: false, matchesControl: false, note: 'A pale rim remains.',
          }] });
        }
        return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      }
      if (mode === 'repair') {
        return generalImageTestTurn(request, {
          kind: 'layer-program-repair', targetLayerId: 'remove', reframe: null, queries: [], summary: 'Repaint the badge.',
          replacementLayers: [{ id: 'remove', kind: 'patch', where: { pick: 2 }, source: { fill: [236, 236, 236] }, detail: 'none' }],
        });
      }
      return generalImageTestTurn(request, plan);
    });
    for (let i = 0; i < 400 && criticCalls < 2; i += 1) {
      await vi.advanceTimersByTimeAsync(10);
      await new Promise<void>(resolve => { setImmediate(resolve); });
    }
    expect(criticCalls).toBe(2);
    await vi.advanceTimersByTimeAsync(LIMIT + 5_000);
    await started;
    const snapshot = controller.getSnapshot();
    const attempts = snapshot.layerProgram?.attempts ?? [];
    console.info(`repairStall: phase=${snapshot.phase} summary=${snapshot.summary} attempts=${attempts.map(a => `${a.outcome}:${a.reason ?? ''}`).join('|')}`);
    expect(snapshot.summary).toMatch(/^The review of the repair could not finish, so the last reviewed draft is kept\./);
    expect(attempts[0]?.outcome).toBe('superseded');
  });
});
