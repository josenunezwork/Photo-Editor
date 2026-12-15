import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageModelRequest, GeneralImageProposal, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_CRITIC_TURN_TIMEOUT_MS } from './generalImageModelTurns';
import { createGeneralImageTaskController } from './generalImageTaskController';

// Synthetic: a grey badge on a light photo is painted over. The draft stages before its review verdict exists.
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

function start(propose: GeneralImageWorkerPort['propose']) {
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

const CRITIC_LIMIT_MS = GENERAL_IMAGE_CRITIC_TURN_TIMEOUT_MS;

describe('a draft whose critic never answers', () => {
  it('stops on "Checking the draft" no longer than the critic turn limit and keeps the draft', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const { controller, started } = start(async (request: GeneralImageModelRequest, signal) => {
      if (request.layerProgram?.mode === 'review') return new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      return generalImageTestTurn(request, plan);
    });
    for (let i = 0; i < 200 && controller.getSnapshot().phase !== 'reviewing'; i += 1) {
      await vi.advanceTimersByTimeAsync(10);
      await new Promise<void>(resolve => { vi.getRealSystemTime(); setImmediate(resolve); });
    }
    const during = controller.getSnapshot();
    console.info(`reviewStuck during: phase=${during.phase} verdict=${during.layerProgramVerdict === null ? 'null' : 'set'} summary=${during.summary}`);
    expect(during.phase).toBe('reviewing');
    await vi.advanceTimersByTimeAsync(CRITIC_LIMIT_MS + 5_000);
    const after = controller.getSnapshot();
    console.info(`reviewStuck after ${CRITIC_LIMIT_MS + 5_000} ms: phase=${after.phase} verdict=${after.layerProgramVerdict?.state ?? 'null'} candidates=${after.candidates.length} summary=${after.summary} stop=${after.delivery?.stopReason} incomplete=${after.layerProgramVerdict?.reviewIncomplete} unmet=${JSON.stringify(after.unmet)} reason=${after.terminalReason}`);
    expect(after.phase).not.toBe('reviewing');
    expect(after.candidates.length).toBe(1);
    expect(after.layerProgramVerdict).not.toBeNull();
    expect(after.layerProgramVerdict?.state).not.toBe('clean');
    expect(after.layerProgramVerdict?.reviewIncomplete).toBe(true);
    await started;
  });
});
