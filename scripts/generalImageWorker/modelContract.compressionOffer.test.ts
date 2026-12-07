import { describe, expect, it } from 'vitest';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract } from './modelContract';

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: 0, corners: [], logoReference: false, upscale: true,
  parts: [{ pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true }],
};

function prepared(goal: string, extraScene: object = {}) {
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'compression-offer', intentEpoch: 0, role: 'planner',
    goal, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }],
    previews: [renderGeneralImagePreviewFromBytes(1000, 800, new Uint8Array(1000 * 800 * 4).fill(240), 'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
    layerProgram: { mode: 'plan', scene: { ...scene, ...extraScene } as LayerProgramWireScene, refusedRungs: [] },
  };
  return prepareGeneralImageModelContract(request, true);
}
const offered = (p: ReturnType<typeof prepared>) => p.metadata.includes('"repair-compression"');

describe('repair-compression on the planner menu', () => {
  it('is not offered for an ordinary request', () => {
    const p = prepared('Brighten the locker a little.');
    expect(offered(p)).toBe(false);
    expect(p.instructions).not.toContain('repair-compression');
  });

  it.each([
    'Fix the jpeg', 'It looks blocky', 'remove the compression artefacts', 'Clean up the pixelated edges', 'fix JPEG blockiness',
  ])('is offered, with routing wording, for "%s"', goal => {
    const p = prepared(goal);
    expect(offered(p)).toBe(true);
    expect(p.instructions).toContain('repair-compression');
  });

  it('is offered when the scene reports measured JPEG artefacts', () => {
    expect(offered(prepared('Make it look better.', { compressionArtefacts: true }))).toBe(true);
  });
});
