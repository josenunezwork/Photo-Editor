import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { describe, expect, it } from 'vitest';
import { allDevOperationTestScene, operationTestPhoto } from './operationTestFixtures';
import { generalImageOperationPlanSchema, generalImageOperationPlanAllowed, GENERAL_IMAGE_MAX_OPERATIONS,
  GENERAL_IMAGE_OPERATIONS, parseGeneralImageOperationPlanReply, type GeneralImageOperation } from './operationRegistry';
import { executeGeneralImageOperationPlan, renderRetainedOperationRaster } from './operationPlanRunner';
import { measureGeneralImageOperationScene } from './operationSceneFacts';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { planGeneralImageFrame, renderGeneralImageFrame } from './framingRaster';

const frame = { kind: 'frame', parameters: { width: 280, height: 280, square: true, margin: 0.1, marginPixels: 0 } } as const;
const background = { kind: 'replace-background', parameters: { mode: 'solid', red: 240, green: 231, blue: 210 } } as const;
const remove = { kind: 'remove-corner-mark', parameters: { corner: 'bottom-right' } } as const;
const plan = (...operations: GeneralImageOperation[]) => ({ kind: 'operation-plan' as const, operations });

describe('measured image operations', () => {
  it('shares the schema and parser boundary for every declared parameter and the plan limit', () => {
    const schema = generalImageOperationPlanSchema({ ...allDevOperationTestScene, markRemoval: true, logoReference: false });
    const branch = schema.properties.proposal.anyOf[1]!;
    expect(branch.properties).toHaveProperty('operations.maxItems', GENERAL_IMAGE_MAX_OPERATIONS);
    const scene = { ...allDevOperationTestScene, markRemoval: true as const, logoReference: false };
    expect(branch.properties).toHaveProperty('operations.items.anyOf', Object.entries(GENERAL_IMAGE_OPERATIONS)
      .filter(([, operation]) => operation.available(scene)).map(([kind, operation]) => ({
      type: 'object', required: ['kind', 'parameters'], additionalProperties: false,
      properties: {
        kind: { type: 'string', enum: [kind] },
        parameters: { type: 'object', properties: operation.parameters, required: Object.keys(operation.parameters), additionalProperties: false },
      },
    })));
    expect(parseGeneralImageOperationPlanReply(plan(...Array.from({ length: GENERAL_IMAGE_MAX_OPERATIONS + 1 }, () => frame)))).toBeNull();
    expect(parseGeneralImageOperationPlanReply(plan({ ...background, parameters: { ...background.parameters, red: 256 } }))).toBeNull();
    expect(parseGeneralImageOperationPlanReply({ kind: 'operation-plan', operations: [{ ...remove, parameters: { ...remove.parameters, command: 'run' } }] })).toBeNull();
    expect(generalImageOperationPlanAllowed(plan(remove, frame), { ...allDevOperationTestScene, backdrop: 'uncertain' })).toBe(false);
    expect(generalImageOperationPlanAllowed(plan(frame, remove), allDevOperationTestScene)).toBe(false);
  });

  it('removes a detached mark before centering and replacing the background', () => {
    const pixels = operationTestPhoto(true);
    const facts = measureGeneralImageOperationScene(pixels, pixels)!;
    expect(facts.scene).toMatchObject({ backdrop: 'plain', corners: ['bottom-right'] });
    expect(executeGeneralImageOperationPlan(plan(frame, background), facts)).toBeNull();
    const result = executeGeneralImageOperationPlan(plan(remove, frame, background), facts)!;
    expect(result.pixels).toMatchObject({ width: 280, height: 280 });
    expect(result.measured).toEqual(expect.arrayContaining([...GENERAL_IMAGE_OPERATIONS.frame.measurements,
      ...GENERAL_IMAGE_OPERATIONS['remove-corner-mark'].measurements, ...GENERAL_IMAGE_OPERATIONS['replace-background'].measurements]));
    expect(decodeGeneralImagePixels(result.pixels)?.slice(0, 4)).toEqual(Uint8Array.of(240, 231, 210, 255));
    expect(renderRetainedOperationRaster(facts.source, result.frame.operationRaster!).data).toEqual(decodeGeneralImagePixels(result.pixels));
  });

  it('replaces the backdrop with an intact detached graphic inside the retained frame', () => {
    const pixels = operationTestPhoto(true);
    const facts = measureGeneralImageOperationScene(pixels, pixels)!;
    const result = executeGeneralImageOperationPlan(plan(background), facts)!;
    const output = decodeGeneralImagePixels(result.pixels)!;
    const mark = (274 * pixels.width + 251) * 4;
    expect(output.slice(mark, mark + 4)).toEqual(Uint8Array.of(18, 56, 143, 255));
  });

  it.each(['remove-corner-mark', 'replace-logo'] as const)('changes only the measured corner with %s', kind => {
    const source = operationTestPhoto(true);
    const logo = encodeGeneralImagePixels(4, 2, Uint8Array.of(0, 0, 0, 0, 200, 0, 50, 255, 200, 0, 50, 255, 0, 0, 0, 0,
      0, 0, 0, 0, 200, 0, 50, 255, 200, 0, 50, 255, 0, 0, 0, 0))!;
    const facts = measureGeneralImageOperationScene(source, source, logo)!;
    const result = executeGeneralImageOperationPlan(plan({ kind, parameters: { corner: 'bottom-right' } }), facts)!;
    expect(result.measured).toEqual(GENERAL_IMAGE_OPERATIONS[kind].measurements);
    const output = decodeGeneralImagePixels(result.pixels)!;
    const { x, y, width, height } = facts.corners.get('bottom-right')!.box;
    for (let row = 0; row < source.height; row++) for (let col = 0; col < source.width; col++) {
      if (col >= x && col < x + width && row >= y && row < y + height) continue;
      const i = (row * source.width + col) * 4;
      for (let channel = 0; channel < 4; channel++) {
        if (output[i + channel] !== facts.source.data[i + channel]) throw new Error('Pixels escaped the corner footprint.');
      }
    }
    const center = ((y + Math.floor(height / 2)) * source.width + x + Math.floor(width / 2)) * 4;
    expect(output.slice(center, center + 4)).toEqual(kind === 'replace-logo' ? Uint8Array.of(200, 0, 50, 255) : Uint8Array.of(255, 255, 255, 255));
    const contaminated = { ...facts.source, data: facts.source.data.slice() };
    contaminated.data.set([0, 0, 0, 255], ((y - 1) * source.width + x) * 4);
    expect(() => renderRetainedOperationRaster(contaminated, result.frame.operationRaster!)).toThrow();
  });

  it('admits a straightening result only when the residual tilt corrects the measured roll', () => {
    const source = operationTestPhoto(false);
    const size = { width: source.width, height: source.height };
    const crop = planGeneralImageFrame(size, size, { kind: 'crop', rotation: 6, centerX: 0.5, centerY: 0.5, zoom: 1 }, null)!;
    const rotated = encodeGeneralImagePixels(source.width, source.height,
      renderGeneralImageFrame({ ...source, data: decodeGeneralImagePixels(source)! }, source, crop, null))!;
    const facts = measureGeneralImageOperationScene(rotated, rotated)!;
    expect(facts.scene.tilt).toBeCloseTo(-6, 0);
    const result = executeGeneralImageOperationPlan(plan({ kind: 'straighten', parameters: { width: 280, height: 260 } }), facts);
    expect(result?.measured).toEqual(GENERAL_IMAGE_OPERATIONS.straighten.measurements);
    expect(result?.pixels).toMatchObject({ width: 280, height: 260 });
    expect(executeGeneralImageOperationPlan(plan({ kind: 'straighten', parameters: { width: 280, height: 260 } }), {
      ...facts, scene: { ...facts.scene, tilt: 6 },
    })).toBeNull();
  });

  it('keeps model tone endpoints within the editable node ranges', () => {
    const { exposureMilliEv, temperaturePermille, tintPermille, saturationPermille } = GENERAL_IMAGE_OPERATIONS['adjust-tone-colour'].parameters;
    for (const bound of ['minimum', 'maximum'] as const) {
      expect(mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: exposureMilliEv[bound] }, 'exposure')).not.toBeNull();
      expect(mapCreativeAssignmentTreatmentV1({ kind: 'temperature', temperaturePermille: temperaturePermille[bound], tintPermille: tintPermille[bound] }, 'temperature')).not.toBeNull();
      expect(mapCreativeAssignmentTreatmentV1({ kind: 'vibrance', saturationPermille: saturationPermille[bound], vibrancePermille: 0 }, 'saturation')).not.toBeNull();
    }
  });

  it('checks tone direction and retains editable controls over unchanged source pixels', () => {
    const source = operationTestPhoto(false);
    const facts = measureGeneralImageOperationScene(source, source)!;
    const result = executeGeneralImageOperationPlan(plan({ kind: 'adjust-tone-colour',
      parameters: { exposureMilliEv: 420, temperaturePermille: 0, tintPermille: 0, saturationPermille: 0 } }), facts)!;
    const raster = result.frame.operationRaster!;
    expect(result.measured).toEqual(GENERAL_IMAGE_OPERATIONS['adjust-tone-colour'].measurements);
    expect(raster.tone).toEqual([{ kind: 'exposure', exposureMilliEv: 420 }]);
    expect(renderRetainedOperationRaster(facts.source, raster).data).toBe(facts.source.data);
    const offset = (120 * source.width + 120) * 4;
    expect(decodeGeneralImagePixels(result.pixels)![offset]).toBeGreaterThan(facts.source.data[offset]!);
  });
});
