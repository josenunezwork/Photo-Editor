import { describe, expect, it } from 'vitest';
import { parseGeneralImageLayerProgramContext, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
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

function prepared(goal: string, extraScene: object = {}, viaParser = false, layerProgramExtra: object = {}) {
  const layerProgram = { mode: 'plan', scene: { ...scene, ...extraScene } as LayerProgramWireScene, refusedRungs: [], ...layerProgramExtra } as const;
  // The measured flag reaches the worker only through the wire parser, as from the client.
  const parsed = viaParser ? parseGeneralImageLayerProgramContext(JSON.parse(JSON.stringify(layerProgram))) : layerProgram;
  if (!parsed) throw new Error('The layer program context did not parse.');
  const request: GeneralImageModelRequest = {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'compression-offer', intentEpoch: 0, role: 'planner',
    goal, routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }],
    previews: [renderGeneralImagePreviewFromBytes(1000, 800, new Uint8Array(1000 * 800 * 4).fill(240), 'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
    layerProgram: parsed as GeneralImageModelRequest['layerProgram'],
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

  it('is offered for a measured scene that went through the parser first', () => {
    const p = prepared('Make it look better.', { compressionArtefacts: true }, true);
    expect(offered(p)).toBe(true);
    expect(p.instructions).toContain('repair-compression');
  });

  it('never shows the flag in the scene JSON, with part surface facts on or off', () => {
    const factsScene = { compressionArtefacts: true, parts: [{ ...scene.parts[0]!, luma: 150, rgb: [180, 150, 110] }] };
    const repairProgram = { programId: 'p', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [{ id: 'i', layerId: 'mark', say: 'Remove it.' }],
      queries: [], pre: [{ id: 'mark', kind: 'patch', where: { pick: 1 }, source: { inpaint: 'lama' }, detail: 'none' }], reframe: null, post: [], attempts: [] };
    const doubt = { layerId: 'mark', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Halo.' };
    const on = prepared('Make it look better.', factsScene, true);
    const off = prepared('Make it look better.', factsScene, true, { mode: 'repair', currentProgram: repairProgram,
      repair: { triedRungs: [], frozenLayerIds: [], replayLayerIds: [], targetLayerId: 'mark', doubt } });
    const sceneOf = (p: ReturnType<typeof prepared>) => (JSON.parse(p.metadata) as { scene: Record<string, unknown> & { parts: object[] } }).scene;
    expect(sceneOf(on).parts[0]).toHaveProperty('luma');
    expect(sceneOf(off).parts[0]).not.toHaveProperty('luma');
    for (const p of [on, off]) {
      expect(sceneOf(p)).not.toHaveProperty('compressionArtefacts');
      expect(p.metadata).not.toContain('compressionArtefacts');
    }
  });

  it('is still not offered for "Brighten the locker a little." without the key, through the parser', () => {
    expect(offered(prepared('Brighten the locker a little.', {}, true))).toBe(false);
  });
});
