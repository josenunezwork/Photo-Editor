// es-planprompt: the agy plan turn sends its task-independent text first (declarations, schema, instructions) and the
// per-task plan metadata after it, and writes the adjust-parameter declarations as ranges without losing a bound.
import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import {
  LAYER_PROGRAM_ADJUST_OPS, LAYER_PROGRAM_ADJUST_PARAM_RULES, type GeneralImageLayerProgramContext, type LayerProgramWireScene,
} from '@/lib/automation/generalImage/layerProgramContract';
import { GENERAL_IMAGE_OPERATION_PREVIEW_EDGE } from '@/lib/automation/generalImage/operationRegistry';
import { renderGeneralImagePreviewFromBytes } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageModelRequest } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { measureProjectedRequest, sharedPrefixBytes } from '../engine-eval/plannerRequestSize';
import { projectAgyRequest } from './agyCliProtocol';
import { compactAdjustDeclarations, prepareGeneralImageModelContract } from './modelContract';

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
  generativeEditAvailable: false,
  parts: [
    { pick: 1, id: 'subject', kind: 'product', label: 'Tan locker', box: { left: 1500, top: 1250, right: 6500, bottom: 8750 }, reliable: true },
    { pick: 2, id: 'backdrop', kind: 'backdrop', label: 'White studio backdrop', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true },
  ],
};

function planRequest(goal: string, fill: number, overrides: Partial<GeneralImageModelRequest> = {}): GeneralImageModelRequest {
  const layerProgram: GeneralImageLayerProgramContext = { mode: 'plan', scene, refusedRungs: [] };
  return {
    version: GENERAL_IMAGE_PROTOCOL, taskId: 'size-task', intentEpoch: 0, role: 'planner', goal,
    routingPolicyId: GENERAL_IMAGE_TEST_POLICY.policyId, routing: { route: 'routine', reason: 'routine' },
    shareEvidence: true, planAllowed: false, imageServicesAllowed: false, maxImageCostMicros: 0, maxModelCostMicros: 200_000,
    previousProgram: null, feedback: '', userDirections: [], journal: [], observations: [], step: 1,
    requirements: [{ id: 'req-1', text: goal, status: 'open' }], remainingInspections: 0, remainingExperiments: 6,
    assets: [{ id: 'source', role: 'source', name: 'Locker', width: 1000, height: 800 }],
    previews: [renderGeneralImagePreviewFromBytes(1000, 800, new Uint8Array(1000 * 800 * 4).fill(fill), 'source', 'source', GENERAL_IMAGE_OPERATION_PREVIEW_EDGE)],
    layerProgram,
    ...overrides,
  };
}

describe('agy planner request size and prefix', () => {
  it('sends the instructions before the per-task plan metadata, each text exactly once', () => {
    const request = planRequest('Remove the corner badge and brighten the locker.', 240);
    const contract = prepareGeneralImageModelContract(request, true);
    const projected = projectAgyRequest(request);
    const texts = projected.promptBlocks.flatMap(block => block.type === 'text' ? [block.text] : []);
    expect(texts.indexOf(contract.instructions)).toBeGreaterThanOrEqual(0);
    expect(texts.indexOf(contract.instructions)).toBeLessThan(texts.indexOf(contract.metadata));
    for (const text of [contract.declarations!, projected.schemaLead, contract.instructions, contract.metadata]) {
      expect(texts.filter(entry => entry === text)).toHaveLength(1);
    }
    // Every block still precedes its image as before: preview metadata, then the image.
    const firstImage = projected.promptBlocks.findIndex(block => block.type === 'image');
    expect(projected.promptBlocks[firstImage - 1]).toMatchObject({ text: contract.previews[0]!.metadata });
  });

  it('keeps the bytes-identical prefix through the instructions across different tasks', () => {
    const a = projectAgyRequest(planRequest('Remove the corner badge and brighten the locker.', 240));
    const b = projectAgyRequest(planRequest('Brighten the locker a little.', 120));
    const contract = prepareGeneralImageModelContract(planRequest('Remove the corner badge and brighten the locker.', 240), true);
    const stream = (projected: ReturnType<typeof projectAgyRequest>) => [projected.systemAppend,
      ...projected.promptBlocks.flatMap(block => block.type === 'text' ? [block.text] : [])].join('\u0000');
    const prefix = sharedPrefixBytes([stream(a), stream(b)]);
    const staticBytes = Buffer.byteLength([a.systemAppend, contract.declarations!, a.schemaLead, contract.instructions].join('\u0000'));
    console.info(`[planner-prefix] shared ${prefix} B of ${Buffer.byteLength(stream(a))} B; static text ${staticBytes} B`);
    // The two goals get the same instructions here, so the shared prefix runs through them into the metadata's '{"mode":'.
    expect(prefix).toBeGreaterThan(staticBytes);
  });

  it('declares every adjust bound and choice of the rules, as ranges', () => {
    const all = Object.fromEntries(LAYER_PROGRAM_ADJUST_OPS.map(op => [op, LAYER_PROGRAM_ADJUST_PARAM_RULES[op]]));
    const text = compactAdjustDeclarations(all);
    expect(text.startsWith('Adjustment parameter declarations')).toBe(true);
    const parsed = (JSON.parse(text.slice(text.indexOf('{'))) as { adjustParams: Record<string, Record<string, unknown>> }).adjustParams;
    expect(Object.keys(parsed)).toEqual([...LAYER_PROGRAM_ADJUST_OPS]);
    let rules = 0;
    for (const op of LAYER_PROGRAM_ADJUST_OPS) {
      expect(Object.keys(parsed[op]!)).toEqual(Object.keys(LAYER_PROGRAM_ADJUST_PARAM_RULES[op]));
      for (const [name, rule] of Object.entries(LAYER_PROGRAM_ADJUST_PARAM_RULES[op])) {
        rules += 1;
        const expected = rule.kind === 'choice' ? rule.values : rule.kind === 'integer' ? ['integer', rule.min, rule.max] : [rule.min, rule.max];
        expect(parsed[op]![name]).toEqual(expected);
      }
    }
    expect(rules).toBeGreaterThan(40);
    const verbose = Buffer.byteLength(JSON.stringify({ adjustParams: all }));
    console.info(`[planner-declarations] ${rules} rules: ${Buffer.byteLength(text)} B compact vs ${verbose} B as rule objects`);
    expect(Buffer.byteLength(text)).toBeLessThan(verbose * 0.6);
  });

  it('measures a projected plan turn by section', () => {
    const size = measureProjectedRequest(planRequest('Remove the corner badge and brighten the locker.', 240));
    expect(size.images).toHaveLength(1);
    expect(size.sections.other).toBe(0);
    expect(size.sections.instructions).toBeGreaterThan(0);
    expect(size.sections.declarations).toBeGreaterThan(0);
    expect(size.repeatedBytes).toBe(0);
    expect(size.textBytes).toBe(Object.values(size.sections).reduce((sum, value) => sum + value, 0));
  });
});
