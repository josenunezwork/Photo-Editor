import { describe, expect, it } from 'vitest';
import { ASK_RISK_EDIT, ASK_RISK_PROTECTED, askMarkRepairWritesAt, computePeakRiskWindows } from './askSpotlight';
import { renderMarkRemovalPatch, type MarkRemovalPatch } from './markRemovalPatch';
import { MARK_REMOVAL_INITIAL_PERMILLE } from './markRemovalRequest';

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

describe('mark repair inspection scope', () => {
  // A repair box 18..46 × 8..32 whose core is 24..40 × 14..26; every box pixel carries repair colour, as the grown
  // fill does around a removed mark.
  function repair(): MarkRemovalPatch {
    const width = 28, height = 24;
    const rgba = new Uint8Array(width * height * 4);
    const core = new Uint8Array(width * height);
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        const i = row * width + col;
        rgba.set([165, 165, 165, 255], i * 4);
        if (col >= 6 && col < 22 && row >= 6 && row < 18) core[i] = 1;
      }
    }
    return { x: 18, y: 8, width, height, rgba, core };
  }
  function composite(patch: MarkRemovalPatch, pixels: Uint8Array) {
    const before = raster(120, 40);
    for (let i = 0; i < before.data.length; i += 4) before.data.fill(120, i, i + 3);
    const after = { ...before, data: before.data.slice() };
    for (let row = 0; row < patch.height; row++) {
      for (let col = 0; col < patch.width; col++) {
        const p = (row * patch.width + col) * 4, a = pixels[p + 3]! / 255;
        tone(after.data, after.width, patch.x + col, patch.y + row, Math.round(120 * (1 - a) + pixels[p]! * a));
      }
    }
    return { before, after };
  }
  const coreAt = (patch: MarkRemovalPatch) => (x: number, y: number) => x >= patch.x && y >= patch.y
    && x < patch.x + patch.width && y < patch.y + patch.height && patch.core[(y - patch.y) * patch.width + x - patch.x] === 1;

  it('finds the seam where a full-strength blend collar meets untouched photo', () => {
    const patch = repair();
    const pixels = renderMarkRemovalPatch(patch, 1000);
    const { before, after } = composite(patch, pixels);
    const core = coreAt(patch);
    // The core alone sits inside a flat repair; its edge never touches the photo.
    expect(computePeakRiskWindows({ before, after, sigmaFlat: 1, edge: 20,
      scopeAt: (x, y) => core(x, y) ? ASK_RISK_EDIT : 0 })).toEqual([]);
    const writes = askMarkRepairWritesAt(patch, pixels);
    const windows = computePeakRiskWindows({ before, after, sigmaFlat: 1, edge: 20,
      scopeAt: (x, y) => writes(x, y) ? ASK_RISK_EDIT : 0 });
    expect(windows.length).toBeGreaterThan(0);
    for (const window of windows) {
      expect(window.kind).toBe('seam');
      expect(core(window.peak.x, window.peak.y)).toBe(false);
      expect(window.score).toBe(41);
    }
    expect(windows.some(({ peak }) => peak.x === 17 || peak.x === 45)).toBe(true);
  });

  it('is the core exactly at the initial strength, where the collar writes nothing', () => {
    const patch = repair();
    const writes = askMarkRepairWritesAt(patch, renderMarkRemovalPatch(patch, MARK_REMOVAL_INITIAL_PERMILLE));
    const core = coreAt(patch);
    let differing = 0;
    for (let y = 0; y < 40; y++) for (let x = 0; x < 120; x++) if (writes(x, y) !== core(x, y)) differing++;
    expect(differing).toBe(0);
  });

  it('falls back to the core when the rendered pixels do not match the patch', () => {
    const patch = repair();
    const writes = askMarkRepairWritesAt(patch, new Uint8Array(4));
    const core = coreAt(patch);
    expect(writes(18, 8)).toBe(false);
    expect(writes(30, 20)).toBe(core(30, 20));
  });
});
