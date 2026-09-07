import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { mapCreativeAssignmentTreatmentV1 } from './treatmentMapping';

describe('Creative Partner W1 native treatment mapping', () => {
  it('uses EV and temperature units without conflating two different native effects', () => {
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: 250 }, 'e')).toEqual({
      id: 'e', type: 'exposure', params: { exposure: .25, blackLevel: 0 }, enabled: true, opacity: 1,
    });
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'temperature', temperaturePermille: -120, tintPermille: 0 }, 't')).toEqual({
      id: 't', type: 'color-temperature', params: { temperature: -.12, tint: 0 }, enabled: true, opacity: 1,
    });
  });

  it.each([-2000, 0, 2000])('admits the qualified exposure boundary %s', exposureMilliEv => {
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv }, 'e')?.params.exposure).toBe(exposureMilliEv / 1000);
  });

  it.each([-600, 0, 600])('retains explicit temperature %s, including its native zero pass', temperaturePermille => {
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'temperature', temperaturePermille, tintPermille: 0 }, 't')?.params.temperature).toBe(temperaturePermille / 1000);
  });

  it.each<CreativeAssignmentOperationValueV1>([
    { kind: 'exposure', exposureMilliEv: 2001 }, { kind: 'exposure', exposureMilliEv: -2001 },
    { kind: 'exposure', exposureMilliEv: NaN }, { kind: 'exposure', exposureMilliEv: Infinity },
    { kind: 'exposure', exposureMilliEv: .5 },
    { kind: 'temperature', temperaturePermille: 601, tintPermille: 0 },
    { kind: 'temperature', temperaturePermille: -601, tintPermille: 0 },
    { kind: 'temperature', temperaturePermille: .1, tintPermille: 0 },
    { kind: 'temperature', temperaturePermille: 0, tintPermille: 1 },
    { kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 100 },
    { kind: 'vibrance', vibrancePermille: 100, saturationPermille: 0 },
    { kind: 'clarity', amountPermille: 100, radiusPixels: 10 },
    { kind: 'gaussian-blur', stdDevMilliPixels: 1000 },
    { kind: 'sharpen', stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 0 },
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

  it('uses the strict value parser before reading getter-bearing or extended records', () => {
    let reads = 0;
    const getter = { kind: 'exposure', get exposureMilliEv() { reads++; return 250; } } as CreativeAssignmentOperationValueV1;
    expect(mapCreativeAssignmentTreatmentV1(getter, 'e')).toBeNull();
    expect(reads).toBe(0);
    const extra = { kind: 'exposure', exposureMilliEv: 250, command: 'unreviewed' } as CreativeAssignmentOperationValueV1;
    expect(mapCreativeAssignmentTreatmentV1(extra, 'e')).toBeNull();
    expect(mapCreativeAssignmentTreatmentV1({ kind: 'exposure', exposureMilliEv: -0 }, 'e')).toBeNull();
  });
});
