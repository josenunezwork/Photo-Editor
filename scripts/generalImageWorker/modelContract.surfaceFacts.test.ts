import { describe, expect, it } from 'vitest';
import { withoutPartSurfaceFacts, type GeneralImageLayerProgramContext, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { Layer, LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { prepareGeneralImageModelContract } from './modelContract';

// tl4-surfacestats: plan, diff and retoning repair turns show the parts' measured luma / rgb / periodic with one hint
// sentence; point turns and removal, mark or geometry repairs get exactly the prompt a scene without them gets (main's).

const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 }, working: { width: 1000, height: 800 }, backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 }, tilt: 0.8, corners: ['bottom-right'], logoReference: true, upscale: true,
  markRemoval: true, localSkills: 'qualified', localSkillSegmentation: true, inpaintDonorAvailable: true, inpaintLamaAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true,
      surfaceKind: 'periodic', luma: 55, rgb: [59, 55, 51], periodic: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'Backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true,
      surfaceKind: 'flat', luma: 220, rgb: [220, 220, 220] },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
  ],
};
const layers = {
  removal: { id: 'fix', kind: 'patch', where: { pick: 3 }, source: { inpaint: 'lama' }, detail: 'none' },
  tone: { id: 'tone', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } },
  mark: { id: 'logo', kind: 'patch', where: { pick: 3 }, source: { asset: 'logo', fit: 'contain' }, detail: 'none' },
  background: { id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none' },
  geometry: { id: 'outpaint', kind: 'patch', where: { part: 'frame-extension' }, source: { fill: 'match-ring' }, detail: 'none' },
} as const satisfies Record<string, Layer>;
const program: LayerProgram = {
  programId: 'lp', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], reframe: null, post: [], attempts: [],
  pre: Object.values(layers),
};
const doubt = { layerId: 'fix', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Halo.' } as const;

function request(lp: GeneralImageLayerProgramContext): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'facts', intentEpoch: 0, role: 'planner', goal: 'Brighten the locker a little.',
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: 'Brighten.', status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }], previews: [], layerProgram: lp,
  };
}
const repair = (layer: Layer): Omit<GeneralImageLayerProgramContext, 'scene'> => ({ mode: 'repair', refusedRungs: [], currentProgram: program,
  repair: { triedRungs: [], frozenLayerIds: [], replayLayerIds: [], targetLayerId: layer.id, doubt: { ...doubt, layerId: layer.id } } });
const turns: Record<string, Omit<GeneralImageLayerProgramContext, 'scene'>> = {
  plan: { mode: 'plan', refusedRungs: [] },
  diff: { mode: 'diff', refusedRungs: [], currentProgram: program, steer: { direction: 'A bit brighter.', steerEpoch: 1 } },
  'repair-tone': repair(layers.tone),
  'repair-background': repair(layers.background),
  'repair-removal': repair(layers.removal),
  'repair-mark': repair(layers.mark),
  'repair-geometry': repair(layers.geometry),
  point: { mode: 'point', refusedRungs: [], point: { queryId: 'q', query: { kind: 'find', noun: 'badge', count: 'one' },
    candidatePicks: [{ pick: 4, label: 'Badge', box: { left: 100, top: 100, right: 900, bottom: 900 } }] } },
  review: { mode: 'review', refusedRungs: [], review: { instructions: 'Review the patch.', allowedLayerIds: ['fix'] } },
};
const HINT = ' Part luma/rgb are measured means: set exposure/tone deltas from them; flat fills cannot match periodic parts.';

describe('LayerProgram planner surface facts', () => {
  it('shows the facts and the hint on retoning turns and is byte-identical to a fact-free scene elsewhere', () => {
    const carried: string[] = [];
    const identical: string[] = [];
    for (const compact of [true, false]) {
      for (const [name, turn] of Object.entries(turns)) {
        const withFacts = prepareGeneralImageModelContract(request({ ...turn, scene } as GeneralImageLayerProgramContext), compact);
        const main = prepareGeneralImageModelContract(request({ ...turn, scene: withoutPartSurfaceFacts(scene) } as GeneralImageLayerProgramContext), compact);
        if (JSON.stringify(withFacts) === JSON.stringify(main)) {
          identical.push(name);
          continue;
        }
        carried.push(name);
        expect(withFacts.instructions.replace(HINT, '')).toBe(main.instructions);
        expect(withFacts.metadata).toContain('"luma":55,"rgb":[59,55,51],"periodic":true}');
        expect(withFacts.metadata).toContain('"luma":220,"rgb":[220,220,220]}');
        expect(JSON.stringify(withFacts.schema)).toBe(JSON.stringify(main.schema));
      }
    }
    console.info(`[surface-facts] carried=${[...new Set(carried)].join(',')} identical=${[...new Set(identical)].join(',')}`);
    expect([...new Set(carried)]).toEqual(['plan', 'diff', 'repair-tone', 'repair-background']);
    expect([...new Set(identical)]).toEqual(['repair-removal', 'repair-mark', 'repair-geometry', 'point', 'review']);
  });

  it('adds no hint when no part was measured and drops the periodic clause when no part is periodic', () => {
    const plan = (s: LayerProgramWireScene) => prepareGeneralImageModelContract(request({ mode: 'plan', scene: s, refusedRungs: [] }), true).instructions;
    expect(plan(withoutPartSurfaceFacts(scene))).not.toContain('luma');
    const unperiodic = { ...scene, parts: scene.parts.map(({ periodic: _periodic, ...part }) => part) };
    expect(plan(unperiodic)).toContain(' Part luma/rgb are measured means: set exposure/tone deltas from them.');
    expect(plan(unperiodic)).not.toContain('periodic');
  });
});
