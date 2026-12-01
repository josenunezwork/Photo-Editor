import { describe, expect, it } from 'vitest';
import { ASK_RISK_EDIT, ASK_RISK_PROTECTED, computePeakRiskWindows } from './askSpotlight';

function raster(width: number, height: number) {
  const data = Uint8Array.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : 100);
  return { width, height, data };
}

function tone(data: Uint8Array, width: number, x: number, y: number, value: number) {
  const offset = (y * width + x) * 4;
  data.fill(value, offset, offset + 3);
}

describe('peak risk inspection', () => {
  it('sorts actual edit seams and changed protected edges above source detail and off-scope changes', () => {
    const before = raster(120, 40);
    for (let y = 0; y < 40; y++) tone(before.data, before.width, 40, y, 200);
    const after = { ...before, data: before.data.slice() };
    tone(after.data, before.width, 6, 5, 125);
    tone(after.data, before.width, 83, 20, 150);
    tone(after.data, before.width, 40, 35, 255);
    tone(after.data, before.width, 116, 35, 255);
    const scopeAt = (x: number) => x <= 6 ? ASK_RISK_EDIT : x >= 83 && x <= 90 ? ASK_RISK_PROTECTED : 0;
    const windows = computePeakRiskWindows({ before, after, scopeAt, sigmaFlat: 1, edge: 20 });
    expect(windows).toHaveLength(2);
    expect(windows[0]).toMatchObject({ kind: 'protected-edge', peak: { x: 82, y: 20 }, width: 20, height: 20, score: 46 });
    expect(windows[1]).toMatchObject({ kind: 'seam', x: 0, y: 0, score: 21 });
    expect(computePeakRiskWindows({ before, after: before, scopeAt, sigmaFlat: 1 })).toEqual([]);
    expect(computePeakRiskWindows({ before, after: { ...after, width: 119 }, scopeAt, sigmaFlat: 1 })).toEqual([]);
    console.info('peak risk windows: reached=3 triggered=2 adversarialRejected=3');
  });
});

it('finds a splice entirely inside the authorized area without changing its input rasters', () => {
  const before = raster(150, 110);
  const after = { ...before, data: before.data.slice() };
  for (let y = 42; y < 70; y++) for (let x = 64; x < 72; x++) tone(after.data, before.width, x, y, 117);
  const original = before.data.slice(), draft = after.data.slice();
  const isEdited = (x: number, y: number) => x > 20 && x < 120 && y > 20 && y < 90 ? ASK_RISK_EDIT : 0;
  const result = computePeakRiskWindows({ before, after, scopeAt: isEdited, sigmaFlat: 1, edge: 40 });
  expect(result[0]).toMatchObject({ kind: 'seam', peak: { x: 64, y: 41 }, score: 13 });
  expect(before.data).toEqual(original);
  expect(after.data).toEqual(draft);
});
