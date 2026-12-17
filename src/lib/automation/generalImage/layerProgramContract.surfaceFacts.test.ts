import { describe, expect, it } from 'vitest';
import {
  layerProgramTurnUsesSurfaceFacts,
  parseGeneralImageLayerProgramContext,
  withoutPartSurfaceFacts,
  type GeneralImageLayerProgramContext,
  type LayerProgramWireScene,
} from './layerProgramContract';
import type { LayerProgram } from './layerProgramTypes';
import { parseGeneralImageModelRequest } from './protocol';
import { GENERAL_IMAGE_PROTOCOL } from './types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';

// tl4-surfacestats: the measured part facts are additive wire fields; the context parser keeps them, rejects malformed ones,
// and the turn gate drops them where the planner has no tone source.

const plainParts = [
  { pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true, surfaceKind: 'periodic' },
  { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true, surfaceKind: 'flat' },
  { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
] as const;
const scene = (parts: readonly object[]): LayerProgramWireScene => ({
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: null, corners: ['bottom-right'], logoReference: false, upscale: false,
  parts: parts as LayerProgramWireScene['parts'],
});
const factParts = [
  { ...plainParts[0], luma: 55, rgb: [59, 55, 51], periodic: true, reflective: true },
  { ...plainParts[1], luma: 220, rgb: [220, 220, 220] },
  plainParts[2],
];

describe('LayerProgram wire part surface facts', () => {
  it('parses the facts and keeps a plain part plain', () => {
    const parsed = parseGeneralImageLayerProgramContext({ mode: 'plan', scene: scene(factParts), refusedRungs: [] })!;
    expect(parsed.scene.parts).toEqual(factParts);
    expect(Object.keys(parsed.scene.parts[1]!)).not.toContain('periodic');
    expect(Object.keys(parsed.scene.parts[2]!)).toEqual(['pick', 'id', 'kind', 'label', 'box', 'reliable']);
    // The whole worker request parser carries them too.
    const request = parseGeneralImageModelRequest({
      version: GENERAL_IMAGE_PROTOCOL, taskId: 'facts', intentEpoch: 0, role: 'planner', goal: 'Brighten the locker.',
      routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
      shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
      previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
      requirements: [{ id: 'req-1', text: 'Brighten the locker.', status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
      assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }], previews: [],
      layerProgram: { mode: 'plan', scene: scene(factParts), refusedRungs: [] },
    });
    expect(request?.layerProgram?.scene.parts[0]).toEqual(factParts[0]);
  });

  it('rejects malformed facts', () => {
    const bad = [
      { luma: 55 }, { rgb: [1, 2, 3] }, { luma: 256, rgb: [1, 2, 3] }, { luma: 55.5, rgb: [1, 2, 3] }, { luma: 55, rgb: [1, 2] },
      { luma: 55, rgb: [1, 2, 300] }, { periodic: false }, { reflective: 'yes' },
    ];
    for (const extra of bad) {
      expect(parseGeneralImageLayerProgramContext({ mode: 'plan', scene: scene([{ ...plainParts[0], ...extra }]), refusedRungs: [] }), JSON.stringify(extra)).toBeNull();
    }
  });

  it('carries the facts on plan, diff and retoning repair turns only', () => {
    const program: LayerProgram = {
      programId: 'lp', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], reframe: null, post: [], attempts: [],
      pre: [
        { id: 'fix', kind: 'patch', where: { pick: 3 }, source: { inpaint: 'lama' }, detail: 'none' },
        { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } },
      ],
    };
    const doubt = { layerId: 'fix', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Halo.' } as const;
    const repair = (targetLayerId: string): Partial<GeneralImageLayerProgramContext> => ({ mode: 'repair', currentProgram: program,
      repair: { triedRungs: [], frozenLayerIds: [], replayLayerIds: [], targetLayerId, doubt: { ...doubt, layerId: targetLayerId } } });
    expect(layerProgramTurnUsesSurfaceFacts({ mode: 'plan' })).toBe(true);
    expect(layerProgramTurnUsesSurfaceFacts({ mode: 'diff', currentProgram: program })).toBe(true);
    expect(layerProgramTurnUsesSurfaceFacts(repair('tone'))).toBe(true);
    expect(layerProgramTurnUsesSurfaceFacts(repair('fix'))).toBe(false);
    expect(layerProgramTurnUsesSurfaceFacts({ mode: 'point' })).toBe(false);
    expect(layerProgramTurnUsesSurfaceFacts({ mode: 'review' })).toBe(false);
    const stripped = withoutPartSurfaceFacts(scene(factParts));
    expect(JSON.stringify(stripped)).toBe(JSON.stringify(scene(plainParts)));
    const plain = scene(plainParts);
    expect(withoutPartSurfaceFacts(plain)).toBe(plain);
  });
});
