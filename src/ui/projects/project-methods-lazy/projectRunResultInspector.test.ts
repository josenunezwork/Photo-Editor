import { expect, it } from 'vitest';
import { runResultCandidate } from './ProjectRunResultInspector';

const raster = (width: number, height: number) => ({ width, height, data: new Uint8Array(width * height * 4) });

it('lays Before pixel for pixel under a result of the same size, and centered under a framed one', () => {
  const same = { before: raster(40, 30), after: raster(40, 30) };
  expect(runResultCandidate(same).transform).toEqual({ scale: 1, translateX: 0, translateY: 0 });
  expect(runResultCandidate(same).preview.rgba.buffer).toBe(same.after.data.buffer);
  expect(runResultCandidate({ before: raster(40, 20), after: raster(80, 80) }).transform).toEqual({ scale: 2, translateX: 0, translateY: 20 });
});
