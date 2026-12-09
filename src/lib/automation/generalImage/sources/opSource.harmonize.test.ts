import { describe, expect, it, vi } from 'vitest';
import { deltaE2000Lab, encodeLinear, srgb8ToLab, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import * as harmonize from '@/lib/automation/generalImage/harmonizeAppearance';
import type { HarmonizeAppearanceResult } from '@/lib/automation/generalImage/harmonizeAppearance';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import type { Raster, ResolvedMatte, RgbCrop, RunSourceFn, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { renderLayerSource } from './layerSourceComposite';
import { HARMONIZE_MAX_CLAMPED_SHARE, harmonizeLayerSource } from './opSource';
import { runSourceWithContext } from './runSource';
import { SourceUnavailableError } from './types';

vi.mock('@/lib/automation/generalImage/harmonizeAppearance', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/harmonizeAppearance')>();
  return { ...actual, harmonizeAppearance: vi.fn(actual.harmonizeAppearance) };
});
const solve = vi.mocked(harmonize.harmonizeAppearance);

// Synthetic composites only: a textured scene under warm light, a pasted rectangle lit cooler and darker, a protected
// label strip inside the paste and a same-coloured neighbour touching it outside the matte. No photographs are read.

const W = 96;
const H = 80;
const RECT = { x0: 30, y0: 20, x1: 66, y1: 60 };
const STRIP = { x0: 46, x1: 50, y0: 28, y1: 52 };
const NEIGHBOUR = { x0: 66, x1: 70, y0: 30, y1: 50 };
const source: Source = { op: 'harmonize-appearance', params: { mode: 'wb-and-tone', strength: 1 } };

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const inRect = (x: number, y: number, r: { x0: number; x1: number; y0: number; y1: number }) => x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1;

/** Scene at `scale` native pixels per working pixel; the paste carries its own light (gains), the scene a warm cast. */
function scene(scale: number, pasteGains: readonly [number, number, number]): Raster {
  const width = W * scale, height = H * scale;
  const random = lcg(11);
  const data = new Uint8Array(width * height * 4);
  const warm = [1.1, 1, 0.82];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wx = Math.floor(x / scale), wy = Math.floor(y / scale);
      const grain = 0.85 + 0.3 * random();
      const fleck = random() < 0.08 ? 1 : 0;
      const base = 0.24 * grain;
      const pasted = inRect(wx, wy, RECT) || inRect(wx, wy, NEIGHBOUR);
      const label = inRect(wx, wy, STRIP);
      for (let c = 0; c < 3; c++) {
        const material = base * (c === 0 ? 1 + 0.25 * fleck : c === 2 ? 1 - 0.15 * fleck : 1);
        const lit = label ? [0.7, 0.05, 0.05][c]! : material * warm[c]! * (pasted ? pasteGains[c]! : 1);
        data[(y * width + x) * 4 + c] = encodeLinear(Math.min(1, lit));
      }
      data[(y * width + x) * 4 + 3] = 255;
    }
  }
  return { width, height, data };
}

// Cooler and about -0.6 EV relative to the warm scene: the composite's planted error.
const COOL_DARK = [0.62 * 0.88, 0.66, 0.66 * 1.2] as const;

/** The where matte minus the protected label: the label is enclosed by the matte but excluded from it. */
function workingAlpha(): Uint8Array {
  const alpha = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (inRect(x, y, RECT) && !inRect(x, y, STRIP)) alpha[y * W + x] = 255;
  }
  return alpha;
}

function crop(raster: Raster, roi: { x: number; y: number; width: number; height: number }): RgbCrop {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const start = ((roi.y + y) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(start, start + roi.width * 4), y * roi.width * 4);
  }
  return { ...roi, roi, data };
}

function sub(mask: Uint8Array, roi: { x: number; y: number; width: number; height: number }): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) out.set(mask.subarray((roi.y + y) * W + roi.x, (roi.y + y) * W + roi.x + roi.width), y * roi.width);
  return out;
}

function meanDeltaE(a: Uint8Array, b: Uint8Array, width: number, keep: (x: number, y: number) => boolean): number {
  let sum = 0, count = 0;
  for (let p = 0; p < a.length / 4; p++) {
    if (!keep(p % width, Math.floor(p / width))) continue;
    sum += deltaE2000Lab(srgb8ToLab(a[p * 4]!, a[p * 4 + 1]!, a[p * 4 + 2]!), srgb8ToLab(b[p * 4]!, b[p * 4 + 1]!, b[p * 4 + 2]!));
    count++;
  }
  return sum / count;
}

const core = (x: number, y: number) => x >= RECT.x0 + 4 && x < RECT.x1 - 4 && y >= RECT.y0 + 4 && y < RECT.y1 - 4 && !inRect(x, y, STRIP);

describe('op:harmonize-appearance patch source', () => {
  const working = scene(1, COOL_DARK);
  const truth = scene(1, [1, 1, 1]);
  const alpha = workingAlpha();
  const roi = { x: RECT.x0, y: RECT.y0, width: RECT.x1 - RECT.x0, height: RECT.y1 - RECT.y0 };

  it('reads the scene ring around the tight matte crop and moves the paste toward the scene light', async () => {
    solve.mockClear();
    const tight = crop(working, roi);
    const a = sub(alpha, roi);
    const out = await runSourceWithContext(source, tight, a, computeRing(a, roi.width, roi.height, DEFAULT_MATTE_BAND_PX), { fullPhoto: working });
    expect(solve).toHaveBeenCalledTimes(1);
    const input = solve.mock.calls[0]![0];
    // The solve saw the 24 px scene context (clipped at the frame), and the enclosed label as protected, never as scene.
    expect([input.width, input.height]).toEqual([roi.width + 48, H]);
    expect(input.protect?.filter(Boolean).length).toBe((STRIP.x1 - STRIP.x0) * (STRIP.y1 - STRIP.y0));
    const before = meanDeltaE(tight.data, crop(truth, roi).data, roi.width, (x, y) => core(x + roi.x, y + roi.y));
    const after = meanDeltaE(out.data, crop(truth, roi).data, roi.width, (x, y) => core(x + roi.x, y + roi.y));
    console.info(`[harmonize-op] core dE00 to truth before=${before.toFixed(2)} after=${after.toFixed(2)}`);
    expect(after).toBeLessThan(before * 0.6);
    // Label inside the matte and every byte outside it stay exact.
    for (let i = 0; i < a.length; i++) {
      if (a[i]) continue;
      expect(Array.from(out.data.subarray(i * 4, i * 4 + 4))).toEqual(Array.from(tight.data.subarray(i * 4, i * 4 + 4)));
    }
  });

  it('refuses a rectangular matte with no scene around it rather than inventing one', () => {
    const tight = crop(working, roi);
    const full = new Uint8Array(roi.width * roi.height).fill(255);
    expect(() => harmonizeLayerSource({ mode: 'wb-and-tone', strength: 1 }, tight, full)).toThrow(SourceUnavailableError);
    // A stage raster that is not this crop's grid is never read as scene.
    const moved = { ...working, data: working.data.map((v, i) => i % 4 === 3 ? v : 255 - v) };
    expect(() => harmonizeLayerSource({ mode: 'wb-and-tone', strength: 1 }, tight, full, moved)).toThrow(SourceUnavailableError);
  });

  it('returns the crop unchanged when the paste already matches its scene', () => {
    const tight = crop(truth, roi);
    const out = harmonizeLayerSource({ mode: 'wb-and-tone', strength: 1 }, tight, sub(alpha, roi), truth);
    expect(out.data).toEqual(tight.data);
  });

  it('refuses the layer when the colour cap would clamp more than 2% of the object', () => {
    const tight = crop(working, roi);
    const withClampedShare = (clampedPct: number) => (input: harmonize.HarmonizeAppearanceInput): HarmonizeAppearanceResult => ({
      ok: true, rgba: new Uint8ClampedArray(input.rgba), params: { identity: true } as never, measurements: { clampedPct } as never,
    });
    solve.mockImplementationOnce(withClampedShare(HARMONIZE_MAX_CLAMPED_SHARE + 0.001));
    expect(() => harmonizeLayerSource({ mode: 'wb-and-tone', strength: 1 }, tight, sub(alpha, roi), working)).toThrow(/too much/u);
    solve.mockImplementationOnce(withClampedShare(HARMONIZE_MAX_CLAMPED_SHARE));
    expect(() => harmonizeLayerSource({ mode: 'wb-and-tone', strength: 1 }, tight, sub(alpha, roi), working)).not.toThrow();
  });

  it('keeps native texture at Keep by replaying the working change as a linear-light ratio', async () => {
    const scale = 4;
    const native = scene(scale, COOL_DARK);
    const fullRoi = { x: 0, y: 0, width: W, height: H };
    // The preview grid is a box-filtered copy of the native photo, as the runner's working grid is.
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
    const matte: ResolvedMatte = { roi: fullRoi, alpha, band: computeRing(alpha, W, H, DEFAULT_MATTE_BAND_PX), reliable: true };
    const run: RunSourceFn = (src, c, a, r) => runSourceWithContext(src, c, a, r);
    const result = await renderLayerSource(source, preview, matte, undefined, run, preview, 'none');
    expect(result.nativeReplay?.kind).toBe('ground-ratio');
    const kept = applyRetainedMaskedPatch(native, { sourceSize: { width: W, height: H }, roi: fullRoi, patch: result.patch,
      mask: result.alpha, band: matte.band, workingSource: preview, detail: 'none', nativeReplay: result.nativeReplay, featherPx: 0 });

    // The exact per-pixel replay of the same solve on native pixels is the reference for Keep.
    const subject = new Uint8Array(W * H);
    const protect = new Uint8Array(W * H);
    for (let i = 0; i < subject.length; i++) {
      const x = i % W, y = Math.floor(i / W);
      if (inRect(x, y, RECT)) subject[i] = 255;
      if (inRect(x, y, STRIP)) protect[i] = 255;
    }
    const solved = harmonize.harmonizeAppearance({ width: W, height: H, rgba: preview.data, subject, protect, mode: 'wb-and-tone', strength: 1 });
    if (!solved.ok) throw new Error(solved.reason);
    const up = (mask: Uint8Array) => Uint8Array.from({ length: native.width * native.height }, (_, i) =>
      mask[Math.floor(Math.floor(i / native.width) / scale) * W + Math.floor((i % native.width) / scale)]!);
    const exact = harmonize.replayHarmonizeAppearance(solved.params, { ...native, rgba: native.data }, up(subject), up(protect));
    const nativeCore = (x: number, y: number) => core(Math.floor(x / scale), Math.floor(y / scale));
    const gap = meanDeltaE(kept.data, exact.rgba as unknown as Uint8Array, native.width, nativeCore);
    const moved = meanDeltaE(native.data, exact.rgba as unknown as Uint8Array, native.width, nativeCore);
    console.info(`[harmonize-keep] native core dE00: ratio Keep vs exact replay ${gap.toFixed(3)}, source vs exact replay ${moved.toFixed(2)}`);
    expect(gap).toBeLessThan(1);
    expect(moved).toBeGreaterThan(3);
    // Outside the matte (the touching same-coloured neighbour included) and on the protected label: 0 native pixels change.
    let outsideChanged = 0;
    for (let i = 0; i < native.width * native.height; i++) {
      const x = Math.floor((i % native.width) / scale), y = Math.floor(Math.floor(i / native.width) / scale);
      if (inRect(x, y, RECT) && !inRect(x, y, STRIP)) continue;
      for (let c = 0; c < 4; c++) if (kept.data[i * 4 + c] !== native.data[i * 4 + c]) { outsideChanged++; break; }
    }
    expect(outsideChanged).toBe(0);
  });
});
