import { describe, expect, it } from 'vitest';
import type { GeneralImageLayerProgramContext, LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { projectAgyRequest } from './agyCliProtocol';
import { prepareGeneralImageModelContract } from './modelContract';

// Text bytes the agy Hydrogen planner reads per LayerProgram turn, images excluded. Pinned so a prompt change shows its size.
const scene: LayerProgramWireScene = {
  native: { width: 1000, height: 800 },
  working: { width: 1000, height: 800 },
  backdrop: 'plain',
  subject: { x: 150, y: 100, width: 500, height: 600 },
  tilt: 0.8,
  corners: ['bottom-right'],
  logoReference: false,
  upscale: true,
  markRemoval: true,
  localSkills: 'qualified',
  localSkillSegmentation: true,
  inpaintDonorAvailable: true,
  inpaintLamaAvailable: true,
  generativeEditAvailable: true,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Tan locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'White studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
    { pick: 3, id: 'corner_bottom_right', kind: 'mark', label: 'Corner badge', box: { left: 7800, top: 8200, right: 9800, bottom: 9800 }, reliable: true },
  ],
};

const program: LayerProgram = {
  programId: 'lp-bytes',
  sourceSha256: 'a'.repeat(64),
  steerEpoch: 0,
  intent: [{ id: 'i1', say: 'Remove the sticker.', layerId: 'fix' }],
  queries: [{ id: 'sticker', query: { kind: 'find', noun: 'red sticker', count: 'one' } }],
  pre: [{ id: 'fix', kind: 'patch', where: { part: 'sticker' }, source: { inpaint: 'lama' }, detail: 'none' }],
  reframe: null,
  post: [],
  attempts: [],
};
const doubt = { layerId: 'fix', primitive: 'seam', about: 'where', box: null, from: 'review', gating: true, note: 'Halo.' } as const;

function request(layerProgram: GeneralImageLayerProgramContext, goal = 'Remove the red sticker and brighten the locker.'): GeneralImageModelRequest {
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'lp-bytes', intentEpoch: 0, role: 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }], previews: [], layerProgram,
  };
}

const repairBase = { triedRungs: [], frozenLayerIds: [], replayLayerIds: [] };
const turns: Record<string, GeneralImageModelRequest> = {
  plan: request({ mode: 'plan', scene, refusedRungs: [] }),
  'plan-narrow': request({ mode: 'plan', scene, refusedRungs: [], narrowAdjustSubset: true }),
  repair: request({ mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: { ...repairBase, targetLayerId: 'fix', doubt } }),
  'repair-findings': request({ mode: 'repair', scene, refusedRungs: [], currentProgram: program, repair: {
    ...repairBase, targetLayerId: 'fix', doubt, openFindings: [{ findingId: 'f1', targetLayerId: 'fix', doubt }],
  } }),
  diff: request({ mode: 'diff', scene, refusedRungs: [], currentProgram: program, steer: { direction: 'Back off a little.', steerEpoch: 1 } }),
  point: request({ mode: 'point', scene, refusedRungs: [], point: {
    queryId: 'sticker', query: { kind: 'find', noun: 'red sticker', count: 'one' },
    candidatePicks: [{ pick: 4, label: 'Red sticker', box: { left: 100, top: 100, right: 900, bottom: 900 } }, { pick: 5, label: 'Red label', box: { left: 2000, top: 100, right: 2900, bottom: 900 } }],
  } }),
  review: request({ mode: 'review', scene, refusedRungs: [], review: { instructions: 'Review the patch.', allowedLayerIds: ['fix'] } }),
};

function measure(req: GeneralImageModelRequest) {
  const projected = projectAgyRequest(req);
  const texts = projected.promptBlocks.flatMap(block => block.type === 'text' ? [block.text] : []);
  const declarations = texts.find(text => text.startsWith('Adjustment parameter declarations')) ?? '';
  return {
    total: Buffer.byteLength(projected.systemAppend) + texts.reduce((sum, text) => sum + Buffer.byteLength(text), 0),
    schema: Buffer.byteLength(projected.schemaText),
    declarations: Buffer.byteLength(declarations),
    metadata: Buffer.byteLength(projected.stableMetadata),
  };
}

describe('LayerProgram agy prompt bytes', () => {
  it('pins the text bytes of each turn mode', () => {
    const measured = Object.fromEntries(Object.entries(turns).map(([mode, req]) => [mode, measure(req)]));
    console.info(`[prompt-bytes] ${JSON.stringify(measured)}`);
    expect(measured).toEqual(PINNED);
  });
});

// Before this lane (main 4aedd7ccf): plan 26448, plan-narrow 26307, repair 25594, repair-findings 26238, diff 26637, point 5332, review 2670.
// tl2-partqueries (main 1cdd7599f: plan 23777, repair 22923, repair-findings 23567, diff 23966): negative ring px adds 2 B to
// every schema; repair and diff add the sam-points, scattered-defects, attached-shadow and color-region queries (+~4 KB).
/** Every `{ op }` the schema's patch source admits, in order. */
function schemaOps(req: GeneralImageModelRequest): string[] {
  const schema = JSON.stringify(prepareGeneralImageModelContract(req, true).schema);
  return [...schema.matchAll(/"op":\{"type":"string","enum":\["([a-z-]+)"\]\}/g)].map(match => match[1]!);
}
const menuOps = (req: GeneralImageModelRequest) =>
  Object.keys((JSON.parse(prepareGeneralImageModelContract(req, true).metadata) as { operations?: object }).operations ?? {});

describe('LayerProgram operations offer', () => {
  it('offers the same patch ops in the schema and the operations menu, never a geometry op', () => {
    const plain = turns.plan!;
    const glare = request({ mode: 'plan', scene, refusedRungs: [] }, 'Reduce the glare and fix the JPEG blockiness.');
    console.info(`[offer] plain=${schemaOps(plain).join(',')} glare=${schemaOps(glare).join(',')}`);
    for (const req of [plain, glare, turns.repair!, turns.diff!]) {
      expect(schemaOps(req)).toEqual(menuOps(req));
      for (const geometry of ['frame', 'straighten', 'upscale']) expect(schemaOps(req)).not.toContain(geometry);
    }
    expect(schemaOps(plain)).not.toContain('repair-glare');
    expect(schemaOps(plain)).not.toContain('repair-compression');
    expect(schemaOps(glare)).toEqual(expect.arrayContaining(['repair-glare', 'repair-compression']));
    const glareLayer = { id: 'glare', kind: 'patch', where: { part: 'whole-photo' }, source: { op: 'repair-glare', params: {} }, detail: 'none' } as const;
    const kept = request({ mode: 'repair', scene, refusedRungs: [], currentProgram: { ...program, pre: [...program.pre, glareLayer] },
      repair: { ...repairBase, targetLayerId: 'fix', doubt } });
    expect(schemaOps(kept)).toContain('repair-glare');
    expect(menuOps(kept)).toContain('repair-glare');
  });

  it('declares only the adjust ops the narrowed schema allows', () => {
    const narrow = prepareGeneralImageModelContract(turns['plan-narrow']!, true).declarations!;
    const declared = Object.keys((JSON.parse(narrow.slice(narrow.indexOf('{'))) as { adjustParams: object }).adjustParams);
    expect(declared).toEqual(['exposure', 'brightness-contrast', 'shadows-highlights', 'color-temperature', 'vibrance']);
    // The full declaration stays one fixed block across photos and turns, so its cached prefix holds.
    expect(prepareGeneralImageModelContract(turns.plan!, true).declarations).toBe(prepareGeneralImageModelContract(turns.diff!, true).declarations);
  });

  it('sends a point turn no operations menu', () => {
    expect(JSON.parse(prepareGeneralImageModelContract(turns.point!, true).metadata)).not.toHaveProperty('operations');
    expect(JSON.parse(prepareGeneralImageModelContract(turns.plan!, true).metadata)).toHaveProperty('operations');
  });

  it('gives the LayerProgram remove-mark its own copy without the v2 one-operation rule', () => {
    const menu = (JSON.parse(prepareGeneralImageModelContract(turns.plan!, true).metadata) as { operations: Record<string, string> }).operations;
    expect(menu['remove-mark']).not.toContain('with no other operations');
    expect(menu['remove-mark']).not.toContain('Do not choose a technique');
  });
});

const PINNED = {
  plan: { total: 23779, schema: 16160, declarations: 2025, metadata: 2940 },
  'plan-narrow': { total: 22336, schema: 16019, declarations: 723, metadata: 2940 },
  repair: { total: 26973, schema: 19046, declarations: 2025, metadata: 3588 },
  'repair-findings': { total: 27617, schema: 19234, declarations: 2025, metadata: 3763 },
  diff: { total: 28016, schema: 19706, declarations: 2025, metadata: 3438 },
  point: { total: 2685, schema: 814, declarations: 0, metadata: 1228 },
  review: { total: 2670, schema: 994, declarations: 0, metadata: 100 },
};
