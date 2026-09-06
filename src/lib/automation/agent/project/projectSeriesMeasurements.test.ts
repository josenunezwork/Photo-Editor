import { describe, expect, it } from 'vitest';
import { measureProjectSeriesV1, measureProjectSeriesNeutralV1, proveProjectSeriesOutputV1, type ProjectSeriesRasterV1 } from './projectSeriesMeasurements';
import { decideProjectSeriesExposureV1, PROJECT_SERIES_TEMPERATURE_SEARCH_V1, projectSeriesNeutralCandidateQualifiesV1 } from './projectSeriesDecision';
function raster(width = 64, height = 64, rgb = [100, 100, 100]): ProjectSeriesRasterV1 {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) { pixels[i] = rgb[0]; pixels[i + 1] = rgb[1]; pixels[i + 2] = rgb[2]; pixels[i + 3] = 255; }
  return { width, height, pixels };
}
const metric = (medianLuminance: number) => ({ sampled: 4096, valid: 4096, medianLuminance, probableMonochrome: false });
describe('bounded series measurements and decisions', () => {
  it('distinguishes monochrome and intentional chroma from real pixels', () => {
    expect(measureProjectSeriesV1(raster())?.probableMonochrome).toBe(true);
    expect(measureProjectSeriesV1(raster(64, 64, [130, 90, 60]))?.probableMonochrome).toBe(false);
  });
  it('requires both absolute valid samples and sample-domain coverage', () => {
    expect(measureProjectSeriesV1(raster(31, 32))).toBeNull();
    const source = raster(128, 128);
    for (let i = 0; i < source.pixels.length; i += 4) source.pixels[i + 3] = i < 1100 * 4 ? 255 : 252;
    expect(measureProjectSeriesV1(source)).toBeNull();
    for (let i = 0; i < 1700 * 4; i += 4) source.pixels[i + 3] = 253;
    expect(measureProjectSeriesV1(source)?.valid).toBe(1700);
    expect(measureProjectSeriesV1(raster(64, 64, [0, 0, 0]))).toBeNull();
  });
  it('caps deterministic statistics while retaining a fullsize clipping gate', () => {
    const before = raster(512, 512), after = raster(512, 512);
    expect(measureProjectSeriesV1(before)?.sampled).toBe(65_536);
    // Alter only pixels outside the statistical sample centres, above the 0.1 percentage-point guard.
    for (let i = 0; i < 300; i += 1) after.pixels[i * 16] = 255;
    expect(measureProjectSeriesV1(after)?.medianLuminance).toBe(measureProjectSeriesV1(before)?.medianLuminance);
    expect(proveProjectSeriesOutputV1(before, after)).toBe('clipping-increased');
  });
  it('checks exact alpha, dimensions and the clipping boundary independently', () => {
    const before = raster(100, 100), after = raster(100, 100);
    for (let i = 0; i < 10; i += 1) after.pixels[i * 4] = 255;
    expect(proveProjectSeriesOutputV1(before, after)).toBe('passed');
    after.pixels[40] = 255;
    expect(proveProjectSeriesOutputV1(before, after)).toBe('clipping-increased');
    after.pixels[3] = 254;
    expect(proveProjectSeriesOutputV1(before, after)).toBe('preservation-unverifiable');
    expect(proveProjectSeriesOutputV1(before, raster())).toBe('preservation-unverifiable');
  });
  it('validates explicit patch bounds and needs 256 valid patch samples', () => {
    const source = raster();
    expect(measureProjectSeriesNeutralV1(source, { x: 0, y: 0, width: 16, height: 16 })?.valid).toBe(256);
    expect(measureProjectSeriesNeutralV1(source, { x: 0, y: 0, width: 15, height: 16 })).toBeNull();
    expect(measureProjectSeriesNeutralV1(source, { x: 60, y: 0, width: 16, height: 16 })).toBeNull();
  });
  it('produces unequal bounded exposure decisions and refuses rather than clamps', () => {
    expect(decideProjectSeriesExposureV1(metric(0.2), metric(0.2 / 2 ** 0.3))).toEqual({ status: 'measured', exposureMilliEv: 300 });
    expect(decideProjectSeriesExposureV1(metric(0.2), metric(0.2 / 2 ** -0.55))).toEqual({ status: 'measured', exposureMilliEv: -550 });
    expect(decideProjectSeriesExposureV1(metric(0.2), metric(0.2 / 2 ** 0.049))).toEqual({ status: 'measured', exposureMilliEv: 0 });
    expect(decideProjectSeriesExposureV1(metric(0.2), metric(0.2 / 2 ** 0.751))).toEqual({ status: 'exception', reason: 'exposure-out-of-range' });
    expect(decideProjectSeriesExposureV1(null, metric(0.2))).toEqual({ status: 'exception', reason: 'insufficient-samples' });
  });
  it('uses finite measured neutrality with the signed-lower tie break', () => {
    expect(PROJECT_SERIES_TEMPERATURE_SEARCH_V1).toHaveLength(21);
    expect(PROJECT_SERIES_TEMPERATURE_SEARCH_V1.slice(0, 5)).toEqual([0, -10, 10, -20, 20]);
    const reference = { valid: 256, meanChroma: 5, meanLightness: 50 };
    expect(projectSeriesNeutralCandidateQualifiesV1(reference, { valid: 256, meanChroma: 3, meanLightness: 52 })).toBe(true);
    expect(projectSeriesNeutralCandidateQualifiesV1(reference, { valid: 256, meanChroma: 3.01, meanLightness: 50 })).toBe(false);
    expect(projectSeriesNeutralCandidateQualifiesV1(reference, { valid: 256, meanChroma: 2, meanLightness: 52.01 })).toBe(false);
    expect(projectSeriesNeutralCandidateQualifiesV1(reference, { valid: 255, meanChroma: 2, meanLightness: 50 })).toBe(false);
  });
});
