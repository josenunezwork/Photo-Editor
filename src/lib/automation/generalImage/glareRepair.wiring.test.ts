import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import type { Raster, ResolvedMatte, RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { generalImageLayerProgramSchema, type LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import { renderLayerSource } from '@/lib/automation/generalImage/sources/layerSourceComposite';
import { runSource } from '@/lib/automation/generalImage/sources/runSource';

/** Reachability on the live seams: the op runs through the Source registry, composites, and replays at native Keep. */
const lin = (v: number) => SRGB8_TO_LINEAR[v]!;
const glare: Source = { op: 'repair-glare', params: {} };
const scale = 2;
const working = { width: 160, height: 120 };
const native = { width: working.width * scale, height: working.height * scale };
const centre = { x: native.width / 2, y: native.height / 2 };
const label = [lin(44), lin(86), lin(168)];
const ink = [lin(18), lin(20), lin(34)];
// 1 px native strokes: the working grid only sees them half-strength.
const text = (x: number, y: number) => x >= 60 && x < 260 && y >= 50 && y < 190 && ((y - 50) % 10 === 0 || (x - 60) % 13 === 0);
const veil = (x: number, y: number) => 0.5 * Math.exp(-(Math.hypot(x - centre.x, y - centre.y) ** 2) / (2 * 34 ** 2));

function photo(glared: boolean): Raster {
  const data = new Uint8Array(native.width * native.height * 4);
  for (let y = 0; y < native.height; y++) for (let x = 0; x < native.width; x++) {
    const s = text(x, y) ? ink : label;
    const a = glared ? veil(x, y) : 0;
    for (let c = 0; c < 3; c++) data[(y * native.width + x) * 4 + c] = encodeLinear((1 - a) * s[c]! + a);
    data[(y * native.width + x) * 4 + 3] = 255;
  }
  return { ...native, data };
}

function boxDown(src: Raster): RgbCrop {
  const data = new Uint8Array(working.width * working.height * 4);
  for (let y = 0; y < working.height; y++) for (let x = 0; x < working.width; x++) {
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        sum += lin(src.data[((y * scale + dy) * native.width + x * scale + dx) * 4 + c]!);
      }
      data[(y * working.width + x) * 4 + c] = encodeLinear(sum / scale ** 2);
    }
    data[(y * working.width + x) * 4 + 3] = 255;
  }
  const roi = { x: 0, y: 0, ...working };
  return { ...roi, roi, data };
}

const wholePhoto = (): ResolvedMatte => {
  const alpha = new Uint8Array(working.width * working.height).fill(255);
  return { roi: { x: 0, y: 0, ...working }, alpha, band: computeRing(alpha, working.width, working.height, DEFAULT_MATTE_BAND_PX),
    reliable: true, edge: 'bounded' };
};

const luma = (data: ArrayLike<number>, i: number) =>
  0.2126 * lin(data[i * 4]!) + 0.7152 * lin(data[i * 4 + 1]!) + 0.0722 * lin(data[i * 4 + 2]!);

function inkLuma(raster: Raster) {
  let sum = 0, count = 0;
  for (let y = 0; y < raster.height; y++) for (let x = 0; x < raster.width; x++) {
    if (!text(x, y) || veil(x, y) < 0.3) continue;
    sum += luma(raster.data, y * raster.width + x);
    count++;
  }
  return sum / count;
}

describe('repair-glare wiring', () => {
  it('runs through the default Source registry and changes only reflected pixels', async () => {
    const crop = boxDown(photo(true));
    const matte = wholePhoto();
    const patch = await runSource(glare, crop, matte.alpha, matte.band);
    let changed = 0;
    for (let i = 0; i < crop.width * crop.height; i++) {
      const moved = [0, 1, 2].some(c => patch.data[i * 4 + c] !== crop.data[i * 4 + c]);
      if (moved) changed++;
      const x = (i % crop.width) * scale, y = Math.floor(i / crop.width) * scale;
      if (veil(x, y) < 0.002) expect(moved).toBe(false);
    }
    expect(changed).toBeGreaterThan(1000);
  });

  it('keeps a clean photo exact through the registry', async () => {
    const crop = boxDown(photo(false));
    const matte = wholePhoto();
    const patch = await runSource(glare, crop, matte.alpha, matte.band);
    expect(Array.from(patch.data)).toEqual(Array.from(crop.data));
  });

  it('replays the repair on native pixels at Keep, keeping 1 px print that the working grid blurred', async () => {
    const full = photo(true);
    const truth = photo(false);
    const crop = boxDown(full);
    const matte = wholePhoto();
    const result = await renderLayerSource(glare, crop, matte, undefined, runSource, crop, 'none');
    expect(result.nativeReplay?.kind).toBe('ground-ratio');
    const step = { sourceSize: working, roi: matte.roi, patch: result.patch, mask: result.alpha, band: matte.band,
      workingSource: crop, detail: 'none' as const, nativeReplay: result.nativeReplay, featherPx: 0 };
    // Same grid: the replay reproduces the preview exactly.
    expect(Array.from(applyRetainedMaskedPatch(crop, step).data)).toEqual(Array.from(result.raster.data));
    const kept = applyRetainedMaskedPatch(full, step);
    // Without the replay, Keep upsamples the working patch, which carries the strokes at half strength.
    const upsampled = applyRetainedMaskedPatch(full, { ...step, nativeReplay: undefined });
    expect(inkLuma(full)).toBeGreaterThan(inkLuma(truth) + 0.15);
    expect(inkLuma(kept)).toBeLessThan(inkLuma(truth) + 0.02);
    expect(inkLuma(kept)).toBeLessThan(inkLuma(upsampled) - 0.02);
    // Away from the reflection, native pixels are exact.
    for (let y = 0; y < native.height; y += 3) for (let x = 0; x < native.width; x += 3) {
      if (veil(x, y) >= 0.002) continue;
      const p = (y * native.width + x) * 4;
      expect([kept.data[p], kept.data[p + 1], kept.data[p + 2]]).toEqual([full.data[p], full.data[p + 1], full.data[p + 2]]);
    }
  });

  it('is on the planner schema as a device op', () => {
    const scene: LayerProgramWireScene = {
      native, working, backdrop: 'plain', subject: { x: 20, y: 20, width: 120, height: 80 }, tilt: 0, corners: [],
      logoReference: false, upscale: true,
      parts: [{ pick: 1, id: 'subject', kind: 'product', label: 'Jar', box: { left: 1250, top: 1667, right: 8750, bottom: 8333 }, reliable: true }],
    };
    expect(JSON.stringify(generalImageLayerProgramSchema({ mode: 'plan', scene, refusedRungs: [] }, false, true))).toContain('"repair-glare"');
  });
});
