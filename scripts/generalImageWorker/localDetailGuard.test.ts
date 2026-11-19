import { describe, expect, it } from 'vitest';
import { measureGeneralImageDetailRetention } from '@/lib/automation/generalImage/detailRetention';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageExperimentOutcome } from '@/lib/automation/generalImage/types';
import { restoreGenerativeDetail } from './generativeDetailRestoration';
import { LOCAL_DETAIL_GUARD_OPT_OUT, applyLocalDetailGuard, guardGenerativeDetail, guardLocalDetail } from './localDetailGuard';

const W = 96, H = 96;
function textured(seed = 7): Uint8Array {
  const bytes = new Uint8Array(W * H * 4);
  let state = seed;
  for (let i = 0; i < W * H; i++) {
    state = (state * 1103515245 + 12345) >>> 0;
    const x = i % W, y = (i - x) / W;
    // Spatially correlated fine texture (like hair or leather grain) plus a little sensor noise.
    const value = Math.round(128 + 30 * Math.sin(1.3 * x + 0.5 * y) + 22 * Math.sin(1.1 * y - 0.4 * x + seed) + ((state >>> 16) % 13) - 6);
    bytes.set([value, Math.max(0, value - 20), Math.min(255, value + 15), 255], i * 4);
  }
  return bytes;
}
/** 3x3 box blur of `source` inside the rectangle; mean-preserving texture loss. */
function smoothed(source: Uint8Array, x0: number, y0: number, x1: number, y1: number, scale = 1): Uint8Array {
  const out = new Uint8Array(source);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) for (let c = 0; c < 3; c++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = Math.min(H - 1, Math.max(0, y + dy)), xx = Math.min(W - 1, Math.max(0, x + dx)); sum += source[(yy * W + xx) * 4 + c]!; n++; }
    out[(y * W + x) * 4 + c] = Math.round(scale * sum / n);
  }
  return out;
}
const region = (bytes: Uint8Array, x0: number, y0: number, x1: number, y1: number) => {
  const values: number[] = [];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) values.push(...bytes.subarray((y * W + x) * 4, (y * W + x) * 4 + 4));
  return values;
};

describe('local detail guard', () => {
  it('re-injects input texture under a mean-preserving smoothing edit and never writes unchanged pixels or alpha', () => {
    const source = textured(), candidate = smoothed(source, 16, 16, 80, 80);
    for (let i = 3; i < candidate.length; i += 4) candidate[i] = 200; // a candidate alpha the guard must keep
    const before = measureGeneralImageDetailRetention(source, candidate, W, H);
    const result = guardLocalDetail(source, candidate, W, H);
    const after = measureGeneralImageDetailRetention(source, result.pixels, W, H);
    expect(before.lossTiles).toBeGreaterThan(0);
    expect(result.restored).toBe(true);
    expect(result.measurements.detailTilesRestored).toBeGreaterThan(0);
    expect(result.measurements.detailRetainedPercentAfter).toBeGreaterThan(result.measurements.detailRetainedPercentBefore + 30);
    expect(result.measurements.detailLossTilesAfter).toBeLessThan(result.measurements.detailLossTilesBefore);
    expect(after.tilesMeasured === 0 || after.lossTiles < before.lossTiles).toBe(true);
    for (let i = 0; i < W * H; i++) {
      expect(result.pixels[i * 4 + 3]).toBe(200);
      const unchanged = source[i * 4] === candidate[i * 4] && source[i * 4 + 1] === candidate[i * 4 + 1] && source[i * 4 + 2] === candidate[i * 4 + 2];
      if (unchanged) expect(Array.from(result.pixels.subarray(i * 4, i * 4 + 3))).toEqual(Array.from(candidate.subarray(i * 4, i * 4 + 3)));
    }
    expect(result.fact).toMatch(/Worker detail guard v2: .* re-injected under the edit in \d+ tiles/);
    expect(result.fact).toContain(LOCAL_DETAIL_GUARD_OPT_OUT);
  });

  it('keeps structural edits exactly: a removal fill and a removed bright rim are not resurrected', () => {
    const source = textured(11);
    // A bright two-pixel rim (fringe) across the image, removed by the candidate.
    for (let x = 0; x < W; x++) for (const y of [40, 41]) source.set([250, 250, 250, 255], (y * W + x) * 4);
    // The rim sits inside smoothed (restorable) tiles, so only the per-pixel structure gate protects its removal.
    const candidate = smoothed(source, 0, 16, W, 64);
    for (let x = 0; x < W; x++) for (const y of [40, 41]) candidate.set(candidate.subarray((37 * W + x) * 4, (37 * W + x) * 4 + 4), (y * W + x) * 4);
    // A removed object: the lower-right block becomes a flat fill far from the local mean.
    for (let y = 64; y < 96; y++) for (let x = 64; x < 96; x++) candidate.set([30, 30, 30, 255], (y * W + x) * 4);
    const result = guardLocalDetail(source, candidate, W, H);
    expect(region(result.pixels, 64, 64, 96, 96)).toEqual(region(candidate, 64, 64, 96, 96));
    expect(result.restored).toBe(true);
    for (let x = 0; x < W; x++) for (const y of [40, 41]) expect(Math.abs(result.pixels[(y * W + x) * 4]! - candidate[(y * W + x) * 4]!)).toBeLessThan(24);
  });

  it('does not re-inject a faint removed fringe inside an otherwise restored smoothing edit', () => {
    const base = textured(3), source = new Uint8Array(base);
    for (let x = 0; x < W; x++) for (const y of [40, 41]) for (let c = 0; c < 3; c++) source[(y * W + x) * 4 + c] = Math.min(255, base[(y * W + x) * 4 + c]! + 45);
    const candidate = smoothed(base, 0, 16, W, 64);
    const result = guardLocalDetail(source, candidate, W, H);
    expect(result.restored).toBe(true);
    let lift = 0;
    for (let x = 8; x < W - 8; x++) for (const y of [40, 41]) lift += result.pixels[(y * W + x) * 4 + 1]! - candidate[(y * W + x) * 4 + 1]!;
    expect(lift / (2 * (W - 16))).toBeLessThan(5);
  });

  it('keeps a smooth tone change (contact shadow) while restoring texture at the darker tone', () => {
    const source = textured(5), candidate = smoothed(source, 16, 16, 80, 80, 0.6);
    const result = guardLocalDetail(source, candidate, W, H);
    expect(result.restored).toBe(true);
    const mean = (bytes: Uint8Array) => { const values = region(bytes, 32, 32, 64, 64).filter((_, i) => i % 4 === 1); return values.reduce((a, b) => a + b, 0) / values.length; };
    expect(Math.abs(mean(result.pixels) - mean(candidate))).toBeLessThan(3);
    expect(result.measurements.detailRetainedPercentAfter).toBeGreaterThan(result.measurements.detailRetainedPercentBefore);
  });

  it('leaves identical and untextured candidates alone and validates the threshold', () => {
    const source = textured();
    const same = guardLocalDetail(source, new Uint8Array(source), W, H);
    expect(same.restored).toBe(false);
    expect(same.fact).toBe('');
    expect(same.measurements.detailTilesMeasured).toBe(0);
    expect(() => guardLocalDetail(source, source, W, H, { lossRatio: 1 })).toThrow();
  });

  it('applies to experiment outcomes with bounded report merging, opt-out and dimension passthrough', () => {
    const source = textured(), input = encodeGeneralImagePixels(W, H, source)!;
    const pixels = encodeGeneralImagePixels(W, H, smoothed(source, 16, 16, 80, 80))!;
    const outcome: GeneralImageExperimentOutcome = { kind: 'candidate', pixels, report: { summary: 'Cleaned the area.', measurements: { residual: 0.1 } } };
    const guarded = applyLocalDetailGuard(outcome, input);
    if (guarded.kind !== 'candidate') throw new Error('candidate expected');
    expect(guarded.pixels).not.toEqual(pixels);
    expect(guarded.report.summary.startsWith('Cleaned the area. Worker detail guard v2:')).toBe(true);
    expect(guarded.report.measurements).toMatchObject({ residual: 0.1, detailGuardVersion: 2 });
    expect(guarded.report.measurements.detailTilesRestored).toBeGreaterThan(0);
    expect(decodeGeneralImagePixels(guarded.pixels)).not.toBeNull();

    expect(applyLocalDetailGuard({ ...outcome, report: { summary: 'Soften skin.', measurements: { [LOCAL_DETAIL_GUARD_OPT_OUT]: 1 } } }, input)).toEqual({ ...outcome, report: { summary: 'Soften skin.', measurements: { [LOCAL_DETAIL_GUARD_OPT_OUT]: 1 } } });
    expect(applyLocalDetailGuard(outcome, encodeGeneralImagePixels(1, 1, new Uint8Array(4))!)).toBe(outcome);
    const observation: GeneralImageExperimentOutcome = { kind: 'observation', report: { summary: 'x', measurements: {} } };
    expect(applyLocalDetailGuard(observation, input)).toBe(observation);

    const full = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}`, i]));
    const long = applyLocalDetailGuard({ ...outcome, report: { summary: 'y'.repeat(4000), measurements: full } }, input);
    if (long.kind !== 'candidate') throw new Error('candidate expected');
    expect(long.report.summary.length).toBeLessThanOrEqual(4000);
    expect(long.report.summary).toContain('Worker detail guard v2:');
    expect(long.report.measurements).toEqual(full);
  });

  it('guards a generative edit after detail restoration: softened texture under a recolor regains input detail', () => {
    const source = textured(5), recolored = smoothed(source, 16, 16, 80, 80, 0.8);
    const restored = restoreGenerativeDetail(source, recolored, null, W, H).pixels;
    const result = guardGenerativeDetail(source, restored, W, H);
    const before = measureGeneralImageDetailRetention(source, restored, W, H), after = measureGeneralImageDetailRetention(source, result.pixels, W, H);
    expect(before.lossTiles).toBeGreaterThan(0);
    expect(after.retainedPercent).toBeGreaterThan(before.retainedPercent);
    expect(Object.keys(result.measurements).sort()).toEqual(['detailGuardVersion', 'detailRetainedPercentAfter', 'detailRetainedPercentBefore', 'detailTilesMeasured', 'detailTilesRestored']);
    expect(result.measurements.detailRetainedPercentAfter).toBeGreaterThan(result.measurements.detailRetainedPercentBefore!);
    expect(result.fact).toMatch(/re-injected under the edit/);
    expect(result.fact).not.toContain(LOCAL_DETAIL_GUARD_OPT_OUT);
    for (let i = 3; i < source.length; i += 4) expect(result.pixels[i]).toBe(restored[i]);
    expect(guardGenerativeDetail(source, new Uint8Array(source), W, H)).toEqual({ pixels: source, fact: '', measurements: {} });
  });

  it('never re-injects removed red letter edges inside the target mask on removal, uniform-fill, or recolor intents', () => {
    // Textured grey metal surface with horizontal door seams (which stay correlated after text removal)
    // and sharp translucent red letter bars (which the candidate cleanly removed).
    const clean = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const base = 148 + (y % 16 === 0 ? -24 : 0) + (((x + y) & 1) ? 4 : -4);
      clean.set([base, base, base, 255], (y * W + x) * 4);
    }
    const source = new Uint8Array(clean);
    const mask = new Uint8Array(W * H * 4);
    for (let y = 16; y < 80; y++) for (let x = 16; x < 80; x++) mask[(y * W + x) * 4 + 3] = 255;
    // Sharp translucent red strokes inside the mask (nearly identical luma to grey metal, strong red chroma).
    for (let y = 24; y < 72; y++) for (let x = 24; x < 72; x++) {
      if ((x >= 28 && x < 36) || (y >= 44 && y < 52) || (x >= 56 && x < 64)) {
        const o = (y * W + x) * 4;
        source[o] = Math.min(255, clean[o]! + 65);
        source[o + 1] = Math.max(0, clean[o + 1]! - 38);
        source[o + 2] = Math.max(0, clean[o + 2]! - 40);
      }
    }

    // 1) With removal intent + target mask: zero tiles restored and candidate pixels stay exact inside mask.
    const byIntent = guardGenerativeDetail(source, clean, W, H, {
      prompt: 'LOCAL EDIT: Remove all three red words, “Custom Colors Available,” including their dark drop shadows.',
      mask,
    });
    expect(byIntent.measurements.detailTilesRestored ?? 0).toBe(0);
    expect(Buffer.from(byIntent.pixels).equals(Buffer.from(clean))).toBe(true);

    // 2) Measurement-based fallback even WITHOUT intent/prompt: removed red strokes are never resurrected!
    const byMeasurement = guardGenerativeDetail(source, clean, W, H);
    let maxGhostDelta = 0;
    for (let y = 24; y < 72; y++) for (let x = 24; x < 72; x++) {
      const o = (y * W + x) * 4;
      maxGhostDelta = Math.max(
        maxGhostDelta,
        Math.abs(byMeasurement.pixels[o]! - clean[o]!),
        Math.abs(byMeasurement.pixels[o + 1]! - clean[o + 1]!),
        Math.abs(byMeasurement.pixels[o + 2]! - clean[o + 2]!),
      );
    }
    expect(maxGhostDelta).toBeLessThanOrEqual(2);
  });

  it('allows texture restoration outside the target mask while suppressing source re-injection inside it', () => {
    const source = textured(9);
    const candidate = smoothed(source, 8, 8, 88, 88);
    // Target mask covers only the right half (x=48..88); left half (x=8..48) is outside the target mask.
    const mask = new Uint8Array(W * H * 4);
    for (let y = 8; y < 88; y++) for (let x = 48; x < 88; x++) mask[(y * W + x) * 4 + 3] = 255;

    const result = guardLocalDetail(source, candidate, W, H, {
      prompt: 'Remove the promotional overlay.',
      mask,
    });
    // Inside target mask (x=48..88): exact candidate, zero source re-injection.
    expect(region(result.pixels, 48, 8, 88, 88)).toEqual(region(candidate, 48, 8, 88, 88));
    // Outside target mask (x=8..48): softened texture is still restored.
    expect(result.restored).toBe(true);
    expect(region(result.pixels, 16, 16, 40, 80)).not.toEqual(region(candidate, 16, 16, 40, 80));
  });

  it('does not re-inject source detail on local dark-blue recolor or corner-badge uniform fill experiments', () => {
    // Light tan textured locker recolored to dark blue (triggers low raw luma ratio with high correlation).
    const source = textured(5);
    const darkBlue = new Uint8Array(source.length);
    for (let i = 0; i < source.length; i += 4) {
      darkBlue[i] = Math.round(source[i]! * 0.14);
      darkBlue[i + 1] = Math.round(source[i + 1]! * 0.24);
      darkBlue[i + 2] = Math.round(source[i + 2]! * 0.48);
      darkBlue[i + 3] = 255;
    }
    const input = encodeGeneralImagePixels(W, H, source)!;
    const outcome: GeneralImageExperimentOutcome = {
      kind: 'candidate',
      pixels: encodeGeneralImagePixels(W, H, darkBlue)!,
      report: {
        summary: 'Recolored the locker’s painted surfaces dark blue.',
        measurements: { recoloredPixels: 4000 },
      },
    };
    const guarded = applyLocalDetailGuard(outcome, input, { prompt: 'Make this locker dark blue. Keep everything else the same.' });
    if (guarded.kind !== 'candidate') throw new Error('candidate expected');
    expect(guarded.pixels).toEqual(outcome.pixels);
    expect(guarded.report.measurements.detailTilesRestored ?? 0).toBe(0);
  });

  it('does not re-inject bright flat source detail on interior-recess, glass-contents, or relighting edits (T1, T2)', () => {
    const source = textured(5);
    // Softened + recessed/darkened interior candidate inside a pane mask (what Gemini/Python produces on T1/T2).
    const recessed = smoothed(source, 16, 16, 80, 80, 0.72);
    const mask = new Uint8Array(W * H * 4);
    for (let y = 16; y < 80; y++) for (let x = 16; x < 80; x++) mask[(y * W + x) * 4 + 3] = 255;

    for (const prompt of [
      "The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room.",
      'LOCAL EDIT: Make the existing contents look like real objects sitting inside the lockers, viewed through clear glass. Rebuild their lighting with soft contact shadows and recessed side and back shading.',
      'LOCAL EDIT: Make the contents visible through all locker windows look like real objects sitting inside recessed compartments. Replace the flat, pasted-in appearance with believable interior depth and ambient light falloff into the recesses.',
      'The lockers look pasted onto the floor. Make them sit in the room: shadow where they touch the floor, light that matches the warehouse.',
    ]) {
      const guardedGen = guardGenerativeDetail(source, recessed, W, H, { prompt, mask });
      expect(guardedGen.measurements.detailTilesRestored ?? 0).toBe(0);
      expect(Buffer.from(guardedGen.pixels).equals(Buffer.from(recessed))).toBe(true);
    }

    // Local Python relighting/shading fallback also restores 0 tiles when the task goal is glass/composite relighting.
    const input = encodeGeneralImagePixels(W, H, source)!;
    const outcome: GeneralImageExperimentOutcome = {
      kind: 'candidate',
      pixels: encodeGeneralImagePixels(W, H, recessed)!,
      report: {
        summary: 'Reduced haze and shaded recessed locker interiors.',
        measurements: { changedPixels: 4096 },
      },
    };
    const guardedLocal = applyLocalDetailGuard(outcome, input, {
      prompt: ["The things inside the lockers look pasted in. Make what you see through the locker glass look real. Don't change the people or the room."],
      mask,
    });
    if (guardedLocal.kind !== 'candidate') throw new Error('candidate expected');
    expect(guardedLocal.pixels).toEqual(outcome.pixels);
    expect(guardedLocal.report.measurements.detailTilesRestored ?? 0).toBe(0);

    // Outside the target mask, texture protection remains active even on a relighting prompt.
    const fullSoftened = smoothed(source, 8, 8, 88, 88, 0.8);
    const halfMask = new Uint8Array(W * H * 4);
    for (let y = 8; y < 88; y++) for (let x = 48; x < 88; x++) halfMask[(y * W + x) * 4 + 3] = 255;
    const split = guardLocalDetail(source, fullSoftened, W, H, {
      prompt: 'Make what you see through the locker glass look real.',
      mask: halfMask,
    });
    expect(region(split.pixels, 48, 8, 88, 88)).toEqual(region(fullSoftened, 48, 8, 88, 88));
    expect(split.restored).toBe(true);
    expect(region(split.pixels, 16, 16, 40, 80)).not.toEqual(region(fullSoftened, 16, 16, 40, 80));
  });
});
