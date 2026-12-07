import { expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { createGeminiFrameMapping, prepareGeminiFullFrame } from '../generalImageWorker/geminiFrameMapping';
import { CleanPlateHallucinationError, prepareCleanPlate, registerCleanPlate } from './generatedCleanPlate';
import { catalogueWriteScope } from './shopReadyRubric';

// Synthetic panel with a planted glyph and a protected label; the "provider" carrier is the clean panel with a
// global tone shift larger than the ring drift envelope (the ig-red failure: a whole-panel shift on the plate).
const width = 400, height = 340;
const ink = [215, 30, 80] as const;
function scene(fringe = 0) {
  const source: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const truth: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const permission = new Uint8Array(width * height), protectedPixels = permission.slice();
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    const label = x >= 170 && x < 180 && y >= 150 && y < 165;
    const glyph = x >= 130 && x < 230 && y >= 110 && y < 200 && (x < 170 || (y >= 135 && y < 180));
    const level = 120 + Math.round(6 * Math.sin(y / 7) + 5 * Math.sin(x / 9));
    truth.data.set(label ? [37, 37, 37, 255] : [level, level + 3, level - 4, 255], 4 * p);
    source.data.set(glyph && !label ? [...ink, 255] : truth.data.subarray(4 * p, 4 * p + 4), 4 * p);
    permission[p] = glyph ? 255 : 0;
    protectedPixels[p] = label ? 255 : 0;
  }
  // Optional faint ink fringe one pixel outside the mask (antialiased artwork the permission did not cover). It is
  // part of the photograph outside the edit, so the truth keeps it too.
  if (fringe > 0) for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const p = y * width + x;
    if (permission[p] || protectedPixels[p]) continue;
    if (![p - 1, p + 1, p - width, p + width].some(q => permission[q])) continue;
    for (let c = 0; c < 3; c++) {
      const value = Math.round(truth.data[4 * p + c]! * (1 - fringe) + ink[c]! * fringe);
      truth.data[4 * p + c] = value;
      source.data[4 * p + c] = value;
    }
  }
  return { source, truth, permission, protectedPixels };
}

/** The clean panel as a provider carrier, with `shift` added inside the edit guide only (the plate came back off tone). */
function shiftedReturn(truth: Raster, plan: NonNullable<ReturnType<typeof prepareCleanPlate>>, shift: number, shiftScope: 'guide' | 'carrier' = 'guide'): Raster {
  const clean = prepareCleanPlate(truth, plan.mask.map(v => v), {})!;
  const mapping = createGeminiFrameMapping(clean.reference.width, clean.reference.height, plan.payload.carrierWidth, plan.payload.carrierHeight)!;
  const carrier = prepareGeminiFullFrame(clean.reference.data, mapping);
  const guide = prepareGeminiFullFrame(plan.guide, mapping);
  return { width: plan.payload.carrierWidth, height: plan.payload.carrierHeight,
    data: carrier.map((value, i) => i % 4 === 3 || (shiftScope === 'guide' && !guide[i - (i % 4) + 3]) ? value : Math.max(0, Math.min(255, value + shift))) };
}

/** Mean |plate - truth| on the inner seam band (<= 3 px inside the mask), including the protected label's surround. */
function seamError(draft: Raster, truth: Raster, mask: Uint8Array): { error: number; samples: number } {
  let error = 0, samples = 0;
  for (let y = 4; y < height - 4; y++) for (let x = 4; x < width - 4; x++) {
    const p = y * width + x;
    if (!mask[p]) continue;
    let near = false;
    for (let d = -3; d <= 3 && !near; d++) for (let e = -3; e <= 3 && !near; e++) near = !mask[(y + d) * width + x + e];
    if (!near) continue;
    error += Math.abs(draft.data[4 * p]! - truth.data[4 * p]!);
    samples++;
  }
  return { error: error / samples, samples };
}

it('an off-tone plate is matched to the surrounding panel before the locked paste', () => {
  const { source, truth, permission, protectedPixels } = scene();
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  // The whole returned carrier is off tone (the ig-red failure). A shift confined to the edit guide sits inside the
  // dilated write zone, where no seam the blend can see exists; no code ever matched that case.
  const registered = registerCleanPlate(source, plan, shiftedReturn(truth, plan, 6, 'carrier'));
  expect(catalogueWriteScope({ source, draft: registered.draft, permission, protectedPixels })).toEqual({ outsideWrites: 0, alphaChanges: 0 });
  for (let y = 150; y < 165; y++) for (let x = 170; x < 180; x++) {
    const p = (y * width + x) * 4;
    expect([...registered.draft.data.subarray(p, p + 4)]).toEqual([...source.data.subarray(p, p + 4)]);
  }
  const seam = seamError(registered.draft, truth, plan.mask);
  console.info(`clean-plate off-tone seam error=${seam.error.toFixed(2)} samples=${seam.samples}`);
  expect(seam.samples).toBeGreaterThan(200);
  expect(seam.error).toBeLessThan(4);
  expect(registered.compose.outsideWrites).toBe(0);
  // A whole-panel shift is corrected by the ring drift fit or, where that is refused, by the seam blend.
  expect(registered.drift.appliedToPlate || registered.compose.seamBlendDrivenSamples > 0).toBe(true);
  expect(registered.compose.hallucinationFlagged).toBe(0);
}, 20_000);

it('an unshifted clean return keeps its interior (no blend is driven) and writes only inside the mask', () => {
  const { source, truth, permission, protectedPixels } = scene();
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const registered = registerCleanPlate(source, plan, shiftedReturn(truth, plan, 0));
  expect(catalogueWriteScope({ source, draft: registered.draft, permission, protectedPixels })).toEqual({ outsideWrites: 0, alphaChanges: 0 });
  let error = 0, samples = 0;
  for (let i = 0; i < plan.mask.length; i++) if (plan.mask[i]) { error += Math.abs(registered.draft.data[4 * i]! - truth.data[4 * i]!); samples++; }
  expect(error / samples).toBeLessThan(2);
}, 20_000);

it('never pastes RGB where the provider return is not opaque', () => {
  const { source, truth, permission, protectedPixels } = scene();
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const clean = shiftedReturn(truth, plan, 0);
  const transparent = { ...clean, data: clean.data.map((value, i) => i % 4 === 3 ? 0 : value) };
  expect(Buffer.from(registerCleanPlate(source, plan, transparent).draft.data).equals(Buffer.from(source.data))).toBe(true);
  // Top half of the carrier partly transparent: no native mask pixel in the top of the ROI is written.
  const partial = { ...clean, data: clean.data.map((value, i) => i % 4 === 3 && i < clean.data.length / 2 ? 128 : value) };
  const draft = registerCleanPlate(source, plan, partial).draft;
  let topWrites = 0, bottomWrites = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = (y * width + x) * 4;
    const changed = draft.data[p] !== source.data[p] || draft.data[p + 1] !== source.data[p + 1] || draft.data[p + 2] !== source.data[p + 2];
    if (y < plan.roi.y + plan.roi.height * 0.4) topWrites += Number(changed);
    if (y > plan.roi.y + plan.roi.height * 0.6) bottomWrites += Number(changed);
  }
  expect(topWrites).toBe(0);
  expect(bottomWrites).toBeGreaterThan(0);
}, 30_000);

it('an ink fringe just outside the mask does not pull a correct plate toward it', () => {
  const { source, truth, permission, protectedPixels } = scene(0.12);
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const registered = registerCleanPlate(source, plan, shiftedReturn(truth, plan, 0));
  const seam = seamError(registered.draft, truth, plan.mask);
  console.info(`clean-plate fringe seam error=${seam.error.toFixed(2)} blend=${registered.compose.seamBlendApplied}`);
  expect(seam.error).toBeLessThan(1.5);
}, 20_000);

it('carries the composition evidence in the forwarded drift record and refuses hallucinated plates', () => {
  const { source, truth, permission, protectedPixels } = scene();
  const plan = prepareCleanPlate(source, permission, { protectedPixels })!;
  const registered = registerCleanPlate(source, plan, shiftedReturn(truth, plan, 0));
  expect(registered.drift.compose).toMatchObject({ outsideWrites: 0, hallucinationFlagged: 0 });
  // Isolated high-contrast specks inside the plate are detail the source never had. They must survive the carrier ->
  // reference resample as an island of at least MIN_ISLAND_PIXELS edge pixels; 3x3 carrier specks never did.
  const SPECK = 6;
  const clean = shiftedReturn(truth, plan, 0);
  const guide = prepareGeminiFullFrame(plan.guide, createGeminiFrameMapping(plan.reference.width, plan.reference.height, clean.width, clean.height)!);
  const specked = { ...clean, data: clean.data.slice() };
  for (let y = 0; y < clean.height; y += 14) for (let x = 0; x < clean.width; x += 14) {
    const o = (y * clean.width + x) * 4;
    if (!guide[o + 3]) continue;
    for (let d = 0; d < SPECK; d++) for (let e = 0; e < SPECK; e++) specked.data.set([0, 0, 0], o + (d * clean.width + e) * 4);
  }
  expect(() => registerCleanPlate(source, plan, specked)).toThrow(CleanPlateHallucinationError);
}, 30_000);
