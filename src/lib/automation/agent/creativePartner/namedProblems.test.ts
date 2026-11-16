import { describe, expect, it } from 'vitest';
import { analysePhotoStatistics } from './photoStatistics';
import { colourCastOperations, measuredColourCastCorrection, readColourCastRequest, readPhotoComplaint } from './namedProblems';

const photo = (r: number, g = r, b = r) => analysePhotoStatistics(new Uint8Array(Array.from({ length: 100 }, () => [r, g, b, 255]).flat()))!;

describe('problem wording preserves intent', () => {
  it.each(['flat', 'dull', 'washed out', 'lifeless', 'dark', 'bright', 'yellow', 'blue', 'red', 'green', 'orange', 'contrasty', 'saturated', 'soft', 'harsh'])('reads the complaint %s without inverting a wish', problem => {
    expect(readPhotoComplaint(`it looks ${problem}`)).toBe(problem);
    expect(readPhotoComplaint(`it is too ${problem}`)).toBe(problem);
    expect(readPhotoComplaint(`looks ${problem}`)).toBe(problem);
    expect(readPhotoComplaint(`this photo is too ${problem}`)).toBe(problem);
    expect(readPhotoComplaint(`make it look ${problem}`)).toBeNull();
  });
  it.each(['remove the blue car', 'remove blue cast and crop', 'less yellow in the sky', 'more red', 'less reds', 'make the sky blue'])('leaves additional or different meaning in %s', text => {
    expect(readColourCastRequest(text)).toBeNull();
  });
});

it('holds highlight headroom for an explicit cast step on bright whites', () => {
  const stats = photo(253);
  const ops = colourCastOperations(stats, 'blue');
  const bc = ops.find(op => op.kind === 'brightness-contrast');
  const te = ops.find(op => op.kind === 'temperature');
  expect(bc).toBeDefined();
  expect(te?.temperaturePermille).toBeGreaterThan(0);
  const afterPull = 253 * (1 + bc!.brightnessPermille / 2000);
  expect(afterPull * (1 + 0.3 * te!.temperaturePermille / 1000)).toBeLessThanOrEqual(254);
});

it('corrects the two axes of a red cast without turning it magenta', () => {
  expect(measuredColourCastCorrection(photo(145, 115, 100), 'red')).toMatchObject({ temperaturePermille: expect.any(Number), tintPermille: expect.any(Number) });
  const op = colourCastOperations(photo(145, 115, 100), 'red').find(op => op.kind === 'temperature')!;
  expect(op.temperaturePermille).toBeLessThan(0);
  expect(op.tintPermille).toBeLessThan(0);
});
