import { describe, expect, it } from 'vitest';
import { deltaE2000Lab, encodeLinear, srgb8ToLab, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import * as harmonize from '@/lib/automation/generalImage/harmonizeAppearance';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import type { Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { extractGroundRatio, extractHarmonizeReplay, renderGroundRatioReplay, renderLayerSource } from './layerSourceComposite';
import { runSourceWithContext } from './runSource';

// Review round 1 (KEEP-FULL-SIZE): harmonize-appearance must never fall back to pasting the upsampled working preview
// over native pixels at Keep. Synthetic pixels only.

const W = 96;
const H = 80;
const RECT = { x0: 30, y0: 20, x1: 66, y1: 60 };
const STRIP = { x0: 46, x1: 50, y0: 28, y1: 52 };

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const inRect = (x: number, y: number, r: { x0: number; x1: number; y0: number; y1: number }) =>
  x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1;

function makeScene(scale: number, pasteGains: readonly [number, number, number]): Raster {
  const width = W * scale, height = H * scale;
  const random = lcg(11);
  const data = new Uint8Array(width * height * 4);
  const warm = [1.1, 1, 0.82];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wx = Math.floor(x / scale), wy = Math.floor(y / scale);
      const grain = 0.55 + 0.9 * random();
      const fleck = random() < 0.15 ? 1 : 0;
      const base = 0.24 * grain;
      const pasted = inRect(wx, wy, RECT);
      const label = inRect(wx, wy, STRIP);
      for (let c = 0; c < 3; c++) {
        const material = base * (c === 0 ? 1 + 0.35 * fleck : c === 2 ? 1 - 0.2 * fleck : 1);
        const lit = label ? [0.7, 0.05, 0.05][c]! : material * warm[c]! * (pasted ? pasteGains[c]! : 1);
        data[(y * width + x) * 4 + c] = encodeLinear(Math.min(1, lit));
      }
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, data };
}

function boxDownscale(native: Raster, scale: number): RgbCrop {
  const fullRoi = { x: 0, y: 0, width: W, height: H };
  const preview = { ...fullRoi, roi: fullRoi, data: new Uint8Array(W * H * 4) } satisfies RgbCrop;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        sum += SRGB8_TO_LINEAR[native.data[((y * scale + dy) * native.width + x * scale + dx) * 4 + c]!]!;
      }
      preview.data[(y * W + x) * 4 + c] = encodeLinear(sum / (scale * scale));
    }
    preview.data[(y * W + x) * 4 + 3] = 255;
  }
  return preview;
}

function workingAlpha(): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (inRect(x, y, RECT) && !inRect(x, y, STRIP)) alpha[y * W + x] = 255;
  }
  return alpha;
}

function meanDeltaE(a: Uint8Array, b: Uint8Array, width: number, keep: (x: number, y: number) => boolean): number {
  let sum = 0, count = 0;
  for (let p = 0; p < a.length / 4; p++) {
    if (!keep(p % width, Math.floor(p / width))) continue;
    sum += deltaE2000Lab(
      srgb8ToLab(a[p * 4]!, a[p * 4 + 1]!, a[p * 4 + 2]!),
      srgb8ToLab(b[p * 4]!, b[p * 4 + 1]!, b[p * 4 + 2]!),
    );
    count++;
  }
  return sum / count;
}

const core = (x: number, y: number) =>
  x >= RECT.x0 + 4 && x < RECT.x1 - 4 && y >= RECT.y0 + 4 && y < RECT.y1 - 4 && !inRect(x, y, STRIP);

describe('op:harmonize-appearance native Keep at 4x', () => {
  it('an identity solve leaves every native pixel untouched', async () => {
    const scale = 4;
    const native = makeScene(scale, [1, 1, 1]);
    const preview = boxDownscale(native, scale);
    const fullRoi = { x: 0, y: 0, width: W, height: H };
    const alpha = workingAlpha();
    const matte: ResolvedMatte = { roi: fullRoi, alpha, band: computeRing(alpha, W, H, DEFAULT_MATTE_BAND_PX), reliable: true };
    const source: Source = { op: 'harmonize-appearance', params: { mode: 'wb-and-tone', strength: 0.75 } };
    const run: RunSourceFn = (src, c, a, r) => runSourceWithContext(src, c, a, r, { fullPhoto: preview });
    const result = await renderLayerSource(source, preview, matte, undefined, run, preview, 'none');

    expect(result.changedPixels).toBe(0);
    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: { width: W, height: H }, roi: fullRoi, patch: result.patch,
      mask: result.alpha, band: matte.band, workingSource: preview, detail: 'none',
      nativeReplay: result.nativeReplay, featherPx: 0,
    });

    let nativeChanged = 0;
    for (let i = 0; i < native.width * native.height; i++) {
      for (let c = 0; c < 4; c++) {
        if (kept.data[i * 4 + c] !== native.data[i * 4 + c]) { nativeChanged++; break; }
      }
    }
    expect(nativeChanged).toBe(0);
  });

  it('a dark paste lifted past the ground ratio bound still replays on native pixels', async () => {
    const scale = 4;
    const width = W * scale, height = H * scale;
    const random = lcg(17);
    const native: Raster = { width, height, data: new Uint8Array(width * height * 4) };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const wx = Math.floor(x / scale), wy = Math.floor(y / scale);
      const grain = 0.25 + 1.5 * random();
      const pasted = inRect(wx, wy, RECT);
      const label = inRect(wx, wy, STRIP);
      const base = pasted ? 0.006 * grain : 0.42 * (0.85 + 0.3 * random());
      for (let c = 0; c < 3; c++) {
        const warm = pasted ? [0.9, 1.0, 1.15][c]! : [1.08, 1.0, 0.86][c]!;
        const lit = label ? [0.7, 0.05, 0.05][c]! : base * warm;
        native.data[(y * width + x) * 4 + c] = encodeLinear(Math.min(1, lit));
      }
      native.data[(y * width + x) * 4 + 3] = 255;
    }
    const preview = boxDownscale(native, scale);
    const fullRoi = { x: 0, y: 0, width: W, height: H };
    const alpha = workingAlpha();
    const matte: ResolvedMatte = { roi: fullRoi, alpha, band: computeRing(alpha, W, H, DEFAULT_MATTE_BAND_PX), reliable: true };
    const source: Source = { op: 'harmonize-appearance', params: { mode: 'wb-and-tone', strength: 0.85 } };
    const run: RunSourceFn = (src, c, a, r) => runSourceWithContext(src, c, a, r, { fullPhoto: preview });
    const result = await renderLayerSource(source, preview, matte, undefined, run, preview, 'none');

    const kept = applyRetainedMaskedPatch(native, {
      sourceSize: { width: W, height: H }, roi: fullRoi, patch: result.patch,
      mask: result.alpha, band: matte.band, workingSource: preview, detail: 'none',
      nativeReplay: result.nativeReplay, featherPx: 0,
    });

    const subject = new Uint8Array(W * H);
    const protect = new Uint8Array(W * H);
    for (let i = 0; i < subject.length; i++) {
      const x = i % W, y = Math.floor(i / W);
      if (inRect(x, y, RECT)) subject[i] = 255;
      if (inRect(x, y, STRIP)) protect[i] = 255;
    }
    const solved = harmonize.harmonizeAppearance({
      width: W, height: H, rgba: preview.data, subject, protect, mode: 'wb-and-tone', strength: 0.85,
    });
    if (!solved.ok) throw new Error(solved.reason);
    const up = (mask: Uint8Array) => Uint8Array.from({ length: native.width * native.height }, (_, i) =>
      mask[Math.floor(Math.floor(i / native.width) / scale) * W + Math.floor((i % native.width) / scale)]!);
    const exact = harmonize.replayHarmonizeAppearance(solved.params, { ...native, rgba: native.data }, up(subject), up(protect));
    const nativeCore = (x: number, y: number) => core(Math.floor(x / scale), Math.floor(y / scale));
    const gap = meanDeltaE(kept.data, exact.rgba as unknown as Uint8Array, native.width, nativeCore);
    console.log(`[harmonize-keep] dark lift: Keep vs exact native replay dE00=${gap.toFixed(3)}`);
    expect(result.nativeReplay).toBeDefined();
    expect(gap).toBeLessThan(1.5);
  });


  it('replays a solve with 1%..2% of pixels past the ratio bound, which the layer admits, exactly on the working grid', () => {
    const width = 20, height = 20, count = width * height;
    const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: new Uint8Array(count * 4) };
    const patch: Raster = { width, height, data: new Uint8Array(count * 4) };
    const alpha = new Uint8Array(count).fill(255);
    for (let i = 0; i < count; i++) {
      // Six of 400 pixels (1.5%) are near-black and lifted far past the ground ratio bound.
      const dark = i % 67 === 0;
      for (let c = 0; c < 3; c++) {
        crop.data[i * 4 + c] = dark ? 2 : 120 + (i % 7);
        patch.data[i * 4 + c] = dark ? 60 : 128 + (i % 7);
      }
      crop.data[i * 4 + 3] = 255;
      patch.data[i * 4 + 3] = 255;
    }
    expect(extractGroundRatio(crop, patch, alpha)).toBeUndefined();
    const replay = extractHarmonizeReplay(crop, patch, alpha);
    expect(replay).toBeDefined();
    const same = renderGroundRatioReplay(crop, replay!, x => x, y => y);
    let worst = 0;
    for (let i = 0; i < count * 4; i++) worst = Math.max(worst, Math.abs(same.data[i]! - patch.data[i]!));
    expect(worst).toBeLessThanOrEqual(1);
  });
});
