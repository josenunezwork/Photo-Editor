import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { parseEffects } from '@/lib/project/gimpshop';

describe('Creative Partner native treatment mapping', () => {
  it('uses EV and temperature units without conflating two different native effects', () => {
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: 250 }, 'e')).toEqual({
      id: 'e', type: 'exposure', params: { exposure: .25, blackLevel: 0 }, enabled: true, opacity: 1,
    });
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'temperature', temperaturePermille: -120, tintPermille: 0 }, 't')).toEqual({
      id: 't', type: 'color-temperature', params: { temperature: -.12, tint: 0 }, enabled: true, opacity: 1,
    });
    expect(mapCreativeAssignmentTreatmentV1({
      kind: 'curves', blackPermille: 24, toePermille: -84, midPermille: -18, shoulderPermille: 24, whitePermille: -68,
    }, 'c')).toMatchObject({
      id: 'c', type: 'curves', enabled: true, opacity: 1,
      params: {
        space: 'perceptual',
        curves: {
          value: [
            { x: 0, y: 0.024 },
            { x: 0.22, y: 0.136 },
            { x: 0.5, y: 0.482 },
            { x: 0.78, y: 0.804 },
            { x: 1, y: 0.932 },
          ],
        },
      },
    });
  });

  // ADR 0099: the on-device boundaries are the native effect's own (exposure −8…8 stops).
  it.each([-8000, -2000, 0, 2000, 8000])('admits the qualified exposure boundary %s', exposureMilliEv => {
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv }, 'e')?.params.exposure).toBe(exposureMilliEv / 1000);
  });

  it.each([-1000, -600, 0, 600, 1000])('retains explicit temperature %s, including its native zero pass', temperaturePermille => {
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'temperature', temperaturePermille, tintPermille: 0 }, 't')?.params.temperature).toBe(temperaturePermille / 1000);
  });

  it.each<CreativeAssignmentOperationValueV1>([
    { kind: 'exposure', exposureMilliEv: 8001 }, { kind: 'exposure', exposureMilliEv: -8001 },
    { kind: 'exposure', exposureMilliEv: NaN }, { kind: 'exposure', exposureMilliEv: Infinity },
    { kind: 'exposure', exposureMilliEv: .5 },
    { kind: 'temperature', temperaturePermille: 1001, tintPermille: 0 },
    { kind: 'temperature', temperaturePermille: -1001, tintPermille: 0 },
    { kind: 'temperature', temperaturePermille: .1, tintPermille: 0 },
    { kind: 'temperature', temperaturePermille: 0, tintPermille: 251 },
    { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 1001 },
    { kind: 'vibrance', vibrancePermille: 1001, saturationPermille: 0 },
    { kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1001 },
    { kind: 'clarity', amountPermille: 1001, radiusPixels: 8 },
    { kind: 'clarity', amountPermille: 100, radiusPixels: 65 },
    { kind: 'gaussian-blur', stdDevMilliPixels: 24001 },
    { kind: 'sharpen', stdDevMilliPixels: 239, scalePermille: 600, thresholdPermille: 0 },
  ])('refuses unqualified or invalid values rather than clamping: %j', value => {
    expect(mapCreativeAssignmentTreatmentV1(value, 'e')).toBeNull();
  });

  it('does not alias mapped params across candidates or mutate a frozen input', () => {
    const operation = Object.freeze({ kind: 'exposure' as const, exposureMilliEv: 250 });
    const first = mapCreativeAssignmentTreatmentV1(operation, 'e')!;
    first.params.exposure = 8;
    expect(mapCreativeAssignmentTreatmentV1(operation, 'e')!.params.exposure).toBe(.25);
    expect(operation.exposureMilliEv).toBe(250);
  });

  it.each<readonly [CreativeAssignmentOperationValueV1, string, Record<string, number>]>([
    [{ kind: 'temperature', temperaturePermille: 600, tintPermille: -250 }, 'color-temperature', { temperature: .6, tint: -.25 }],
    [{ kind: 'brightness-contrast', brightnessPermille: -300, contrastPermille: 300 }, 'brightness-contrast', { brightness: -.3, contrast: .3 }],
    [{ kind: 'vibrance', vibrancePermille: -400, saturationPermille: 400 }, 'vibrance', { vibrance: -.4, saturation: .4 }],
    [{ kind: 'clarity', amountPermille: -300, radiusPixels: 64 }, 'clarity', { amount: -.3, radius: 64 }],
    // ADR 0099: the native extremes map to the native extremes, exactly.
    [{ kind: 'temperature', temperaturePermille: -1000, tintPermille: 0 }, 'color-temperature', { temperature: -1, tint: 0 }],
    [{ kind: 'vibrance', vibrancePermille: 0, saturationPermille: -1000 }, 'vibrance', { vibrance: 0, saturation: -1 }],
    [{ kind: 'vibrance', vibrancePermille: 1000, saturationPermille: 1000 }, 'vibrance', { vibrance: 1, saturation: 1 }],
    [{ kind: 'brightness-contrast', brightnessPermille: 1000, contrastPermille: -1000 }, 'brightness-contrast', { brightness: 1, contrast: -1 }],
    [{ kind: 'clarity', amountPermille: 1000, radiusPixels: 8 }, 'clarity', { amount: 1, radius: 8 }],
    [{ kind: 'exposure', exposureMilliEv: -8000 }, 'exposure', { exposure: -8, blackLevel: 0 }],
    [{ kind: 'gaussian-blur', stdDevMilliPixels: 24000 }, 'gaussian-blur', { stdDevX: 24, stdDevY: 24 }],
    [{ kind: 'sharpen', stdDevMilliPixels: 240, scalePermille: 1500, thresholdPermille: 100 }, 'sharpen', { stdDev: .24, scale: 1.5, threshold: .1 }],
  ])('maps bounded %j to its literal native units and parameters', (value, type, params) => {
    expect(mapCreativeAssignmentTreatmentV1(value, 'node')).toEqual({ id: 'node', type, params, enabled: true, opacity: 1 });
  });

  it('uses the strict value parser before reading getter-bearing or extended records', () => {
    let reads = 0;
    const getter = { kind: 'exposure', get exposureMilliEv() { reads++; return 250; } } as CreativeAssignmentOperationValueV1;
    expect(mapCreativeAssignmentTreatmentV1(getter, 'e')).toBeNull();
    expect(reads).toBe(0);
    const extra = { kind: 'exposure', exposureMilliEv: 250, command: 'unreviewed' } as CreativeAssignmentOperationValueV1;
    expect(mapCreativeAssignmentTreatmentV1(extra, 'e')).toBeNull();
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: -0 }, 'e')).toBeNull();
  });

  it('scales ratio recolour highlights by peak channel instead of clamping channels to #ffffff', () => {
    const darkToTan = mapCreativeAssignmentTreatmentV1({
      kind: 'recolor', redByte: 190, greenByte: 140, blueByte: 90,
      referenceLumaPermille: 204, amountPermille: 1000, sourceFinishRgb24: 0x383430,
    }, 'r')!;
    expect(darkToTan.params).toEqual({
      shadow: '#000000', midtone: '#be8c5a', highlight: '#ffbd7b', amount: 1, sourceFinish: '#383430',
    });
    const partialOverflow = mapCreativeAssignmentTreatmentV1({
      kind: 'recolor', redByte: 190, greenByte: 140, blueByte: 90,
      referenceLumaPermille: 650, amountPermille: 1000, sourceFinishRgb24: 0xababab,
    }, 'p')!;
    expect(partialOverflow.params.highlight).toBe('#ffbd7b');
    const inGamut = mapCreativeAssignmentTreatmentV1({
      kind: 'recolor', redByte: 24, greenByte: 44, blueByte: 97,
      referenceLumaPermille: 654, amountPermille: 1000, sourceFinishRgb24: 0xb89b88,
    }, 'g')!;
    expect(inGamut.params).toEqual({
      shadow: '#000000', midtone: '#182c61', highlight: '#2d4b9d', amount: 1, sourceFinish: '#b89b88',
    });
    const blackTarget = mapCreativeAssignmentTreatmentV1({
      kind: 'recolor', redByte: 0, greenByte: 0, blueByte: 0,
      referenceLumaPermille: 500, amountPermille: 1000, sourceFinishRgb24: 0x383430,
    }, 'b')!;
    expect(blackTarget.params.highlight).toBe('#000000');
  });

  it('carries the two-layer finish to the saved effect and refuses it without a source finish', () => {
    const operation = { kind: 'recolor', redByte: 235, greenByte: 235, blueByte: 235,
      referenceLumaPermille: 220, amountPermille: 1000, sourceFinishRgb24: 0x383838, finishLayers: 1 } as const;
    const node = mapCreativeAssignmentTreatmentV1(operation, 'w')!;
    expect(node.params).toMatchObject({ sourceFinish: '#383838', finishLayers: 1, midtone: '#ebebeb' });
    // Saved and reopened, the effect keeps the flag that selects the shader's two-layer branch.
    expect(parseEffects(JSON.parse(JSON.stringify([node])))).toEqual([node]);
    const { sourceFinishRgb24: _finish, ...withoutFinish } = operation;
    expect(parseCreativeAssignmentOperationValueV1(operation)).not.toBeNull();
    expect(parseCreativeAssignmentOperationValueV1(withoutFinish)).toBeNull();
    expect(parseCreativeAssignmentOperationValueV1({ ...operation, finishLayers: 2 })).toBeNull();
    // Without the flag the node is the ratio recolour it always was.
    const { finishLayers: _layers, ...ratio } = operation;
    expect(mapCreativeAssignmentTreatmentV1(ratio, 'w')!.params).not.toHaveProperty('finishLayers');
  });
});
