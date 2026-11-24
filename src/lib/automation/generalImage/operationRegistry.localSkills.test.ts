import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST, generalImageOperationPlanSchema, generalImageOperationReplyAllowed,
  parseGeneralImageOperationPlanReply, parseGeneralImageOperationScene, type GeneralImageOperationScene,
  type GeneralImageTypedFamilyAllowlist } from './operationRegistry';

const scene: GeneralImageOperationScene = {
  native: { width: 4000, height: 3000 }, working: { width: 2000, height: 1500 }, backdrop: 'plain',
  subject: { x: 300, y: 300, width: 1400, height: 900 }, tilt: null, corners: [], logoReference: false, upscale: false,
  localSkills: 'evaluation', localSkillSegmentation: true,
};
const skillsEnabled: GeneralImageTypedFamilyAllowlist = Object.freeze({
  ...GENERAL_IMAGE_TYPED_FAMILY_ALLOWLIST,
  'color-variant': true,
  composite: true,
  cutout: true,
  'masked-exposure': true,
});
const box = { left: 1000, top: 1000, right: 9000, bottom: 9000 };
const tone = { kind: 'masked-tone', parameters: { ...box, targetLuma: 145, direction: 'brighter' },
  variants: [{ exposureMilliEv: 400 }, { exposureMilliEv: 650 }] } as const;
const recolor = { kind: 'recolor-surface', parameters: { ...box, red: 30, green: 70, blue: 90 },
  variants: [{ strength: 0.8, featherPx: 1 }, { strength: 0.9, featherPx: 2.5 }] } as const;
const ground = { kind: 'ground-composite', parameters: { ...box, floorLeft: 1000, floorTop: 6500, floorRight: 9000, floorBottom: 9700 },
  variants: [{ harmonize: 0.5, contact: 0.5 }, { harmonize: 0.4, contact: 0.4 }] } as const;
const cutout = { kind: 'cutout-background', parameters: { ...box, mode: 'transparent', red: 0, green: 0, blue: 0 },
  variants: [{ edgeSoftness: 0.8 }, { edgeSoftness: 1.1 }] } as const;
const plan = (...operations: readonly unknown[]) => ({ kind: 'operation-plan', operations });
const goal = 'Brighten only the product. Leave the background unchanged.';

describe('registered local skill admission', () => {
  it.each([
    [tone, goal], [recolor, 'Recolor the surface deep blue.'], [ground, 'Add a contact shadow so it touches the floor.'],
    [cutout, 'Remove the background.'],
  ] as const)('gates $kind off under the default allowlist while preserving schema and parser admission when opted in', (operation, goal) => {
    expect(generalImageOperationReplyAllowed(plan(operation), scene, goal)).toBe(false);
    expect(JSON.stringify(generalImageOperationPlanSchema(scene, goal))).not.toContain(operation.kind);

    const planSchema = generalImageOperationPlanSchema(scene, goal, skillsEnabled).properties.proposal.anyOf[1]!.properties;
    if (!('operations' in planSchema)) throw new Error('Missing operation plan schema.');
    const schema = planSchema.operations.items.anyOf;
    const skill = schema.find(entry => entry.properties.kind.enum[0] === operation.kind);
    expect(skill?.required).toEqual(['kind', 'parameters', 'variants']);
    expect(skill?.properties.variants).toMatchObject({ minItems: 2, maxItems: 3, items: { additionalProperties: false } });
    expect(schema.filter(entry => entry.properties.variants)).toHaveLength(1);
    expect(parseGeneralImageOperationPlanReply(plan(operation))).toEqual(plan(operation));
    expect(generalImageOperationReplyAllowed(plan(operation), scene, goal, skillsEnabled)).toBe(true);
  });

  it('rejects unavailable, unrelated, compound, malformed and repeated variants', () => {
    expect(parseGeneralImageOperationScene({ ...scene, localSkills: true })).toBeNull();
    expect(generalImageOperationReplyAllowed(plan(tone), { ...scene, localSkills: 'qualified' }, goal, skillsEnabled)).toBe(false);
    expect(generalImageOperationReplyAllowed(plan(tone), undefined, goal, skillsEnabled)).toBe(false);
    expect(generalImageOperationReplyAllowed(plan(tone), scene, 'Crop and brighten the product.', skillsEnabled)).toBe(false);
    expect(generalImageOperationReplyAllowed(plan(cutout), scene, goal, skillsEnabled)).toBe(false);
    expect(generalImageOperationReplyAllowed(plan({ kind: 'adjust-tone-colour', parameters: {
      exposureMilliEv: 500, temperaturePermille: 0, tintPermille: 0, saturationPermille: 0,
    } }), scene, 'Brighten only the product.', skillsEnabled)).toBe(false);
    expect(parseGeneralImageOperationPlanReply(plan({ ...tone, variants: [tone.variants[0]] }))).toBeNull();
    expect(parseGeneralImageOperationPlanReply(plan({ ...tone, variants: [tone.variants[0], { exposureMilliEv: -200 }] }))).toBeNull();
    expect(parseGeneralImageOperationPlanReply(plan({ ...tone, variants: [tone.variants[0], { exposureMilliEv: 800, red: 200 }] }))).toBeNull();
    expect(parseGeneralImageOperationPlanReply(plan({ ...recolor, variants: [recolor.variants[0], { featherPx: 1, strength: 0.8 }] }))).toBeNull();
  });
});
