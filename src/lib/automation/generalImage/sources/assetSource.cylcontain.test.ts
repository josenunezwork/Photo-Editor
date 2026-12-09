import { describe, expect, it, vi } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeDefaultMarkTargetRect } from '@/lib/automation/generalImage/assetPlacement';
import { cylinderWrapBounds, detectCylindricalSurface, fitArtworkOnCylinder } from '@/lib/automation/generalImage/cylinderSurface';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { maskBoundingBox } from '@/lib/automation/generalImage/sceneModelAnalysis';
import * as logoPlacement from '@/lib/automation/generalImage/logoPlacement';
import { replayContainAssetCrop, replayLocalMarkReplaceCrop } from './assetSource';
import { runSourceWithContext } from './runSource';

// Count the curved paints and record whether each asked for the scene-light finish.
const cylinderPaints: boolean[] = [];
vi.mock('@/lib/automation/generalImage/logoPlacement', async importOriginal => {
  const actual = await importOriginal<typeof logoPlacement>();
  return {
    ...actual,
    paintBrandMark: (...args: Parameters<typeof actual.paintBrandMark>) => {
      if (args[2].kind === 'surface-cylinder') cylinderPaints.push(Boolean(args[3]?.surface?.sceneLight));
      return actual.paintBrandMark(...args);
    },
  };
});

const BASE = { width: 220, height: 240, cx: 110, top: 40, radius: 70, length: 150 };
const TINT = [0.9, 0.8, 0.7] as const;
/** Rows at the bottom of the body excluded from the matte: a same-colour protected neighbour (a cap band). */
const PROTECTED_ROWS = 18;

/**
 * Upright side-on cylinder, warm-lit: Lambert shading plus a soft specular highlight left of centre.
 * `flat` paints a plain, evenly lit panel of the same matte (the planar path). Scales every length by `scale`.
 */
function fixture(scale: number, options: { flat?: boolean } = {}) {
  const width = BASE.width * scale, height = BASE.height * scale;
  const cx = BASE.cx * scale, top = BASE.top * scale, radius = BASE.radius * scale, length = BASE.length * scale;
  const guard = top + length - PROTECTED_ROWS * scale;
  const alpha = new Uint8Array(width * height);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let hits = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x + (sx + 0.5) / 4, py = y + (sy + 0.5) / 4;
      if (Math.abs(px - cx) < radius && py >= top && py <= top + length) hits++;
    }
    const i = y * width + x;
    const a = hits / 16;
    alpha[i] = y + 0.5 >= guard ? 0 : Math.round(a * 255);
    const ratio = Math.max(-1, Math.min(1, (x + 0.5 - cx) / radius));
    const highlight = 0.04 * Math.exp(-(((ratio + 0.35) / 0.25) ** 2));
    const light = options.flat ? 0.4 : 0.06 + 0.55 * Math.sqrt(1 - ratio * ratio) + 0.08 * ratio + highlight;
    const product = TINT.map(t => SRGB8_TO_LINEAR[encodeLinear(light * t)]!);
    const back = [38, 52, 70];
    data.set([0, 1, 2].map(c => encodeLinear(product[c]! * a + SRGB8_TO_LINEAR[back[c]!]! * (1 - a))), i * 4);
    data[i * 4 + 3] = 255;
  }
  const raster: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
  return { raster, alpha, width, height, cx, radius };
}

/** Flat two-colour logo: cream ground with mid-grey lettering bars (the grey sits near the substrate's luminance). */
const INK_LIGHT = [245, 238, 225] as const;
const INK_LETTER = [176, 176, 176] as const;
function twoColourLogo(ground: readonly number[] = INK_LIGHT, letter: readonly number[] = INK_LETTER): RgbaImage {
  const width = 160, height = 60;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inLetter = y >= 18 && y < 42 && (x % 20) >= 6 && (x % 20) < 12;
    data.set([...(inLetter ? letter : ground), 255], (y * width + x) * 4);
  }
  return { width, height, data };
}
const logo = twoColourLogo();
/** Same geometry in white / black: run through the same path, it labels which output pixels are ground and lettering cores. */
const labelLogo = twoColourLogo([255, 255, 255], [0, 0, 0]);

const lin = (data: Uint8Array, p: number, c: number) => SRGB8_TO_LINEAR[data[p * 4 + c]!]!;
const lumaAt = (data: Uint8Array, p: number) => 0.2126 * lin(data, p, 0) + 0.7152 * lin(data, p, 1) + 0.0722 * lin(data, p, 2);
const ratioOf = (a: number, b: number) => Math.max(a + 0.05, b + 0.05) / Math.min(a + 0.05, b + 0.05);

/**
 * Finish over the logo's cores (anti-aliased edges excluded via the white/black label run): warmth (linear R/B)
 * and peak green level of the cream ground, and the lettering's least luminance contrast against the substrate.
 */
function measureFinish(source: Uint8Array, out: Uint8Array, label: Uint8Array) {
  const n = source.length / 4;
  let warmR = 0, warmB = 0, ground = 0, peak = 0, minContrast = Infinity, letters = 0;
  for (let p = 0; p < n; p++) {
    const back = lumaAt(source, p), tag = lumaAt(label, p);
    if (label[p * 4] === source[p * 4] && label[p * 4 + 1] === source[p * 4 + 1] && label[p * 4 + 2] === source[p * 4 + 2]) continue;
    if (tag > back * 1.02) {
      warmR += lin(out, p, 0); warmB += lin(out, p, 2); ground++;
      peak = Math.max(peak, out[p * 4 + 1]!);
    } else if (tag < back * 0.05) {
      letters++;
      minContrast = Math.min(minContrast, ratioOf(lumaAt(out, p), back));
    }
  }
  return { warmth: warmR / Math.max(1e-9, warmB), groundPixels: ground, peakLevel: peak, letters, minContrast };
}

function changedOutside(source: Uint8Array, out: Uint8Array, alpha: Uint8Array): number {
  let n = 0;
  for (let p = 0; p < alpha.length; p++) {
    if (alpha[p] !== 0) continue;
    for (let c = 0; c < 4; c++) if (source[p * 4 + c] !== out[p * 4 + c]) { n++; break; }
  }
  return n;
}

function fnv(data: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i]!, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}

function markReplace(asset: RgbaImage) {
  const { raster, alpha } = fixture(1);
  const zeros = new Uint8Array(alpha.length);
  return replayLocalMarkReplaceCrop({
    rgbCrop: raster,
    fullPhoto: { width: raster.width, height: raster.height, data: raster.data },
    asset,
    allowed: alpha.map(v => (v === 255 ? 255 : 0)),
    ring: zeros,
    oldMarkAlpha: zeros,
    localMethod: 'match-ring',
  })!;
}

/**
 * The mark-replace finish at the same spot: the sandwich's own projection (binary matte, scene light on) on the
 * wrap the contain / mark placement uses. `panel: 'matte'` lights it from the whole part's bounds as the sandwich
 * does; `'local'` from the wrap bounds plus 16 px, the light panel contain / mark placements already use (planar too).
 */
function markReplaceSameSpot(fit: 'contain' | 'mark', scale: number, asset: RgbaImage, panel: 'matte' | 'local') {
  const { raster, alpha } = fixture(scale);
  const box = maskBoundingBox(alpha, raster.width, raster.height, 1)!;
  const cylinder = detectCylindricalSurface(raster, alpha, box)!;
  const target = fit === 'mark' ? computeDefaultMarkTargetRect(box, asset) : null;
  const wrap = fitArtworkOnCylinder(cylinder, asset, { insetPx: 2, targetRect: target })!;
  const b = cylinderWrapBounds(cylinder, wrap);
  const x0 = Math.max(box.x, Math.floor(b.x0) - 16), y0 = Math.max(box.y, Math.floor(b.y0) - 16);
  const x1 = Math.min(box.x + box.width, Math.ceil(b.x1) + 16), y1 = Math.min(box.y + box.height, Math.ceil(b.y1) + 16);
  return logoPlacement.projectReplacementMarkOntoCleanPlate({
    ...(panel === 'local' ? { panelBox: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } } : {}),
    cleanPlate: raster,
    asset,
    corners: [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }],
    allowed: alpha.map(v => (v === 255 ? 255 : 0)),
    cylinder: { cylinder, wrap },
  })!.image;
}

/** Mean and largest per-channel difference, in levels, over the pixels either image changed. */
function levelDiff(source: Uint8Array, a: Uint8Array, b: Uint8Array) {
  let sum = 0, n = 0, max = 0;
  for (let p = 0; p < source.length; p += 4) {
    let touched = false;
    for (let c = 0; c < 3; c++) if (a[p + c] !== source[p + c] || b[p + c] !== source[p + c]) touched = true;
    if (!touched) continue;
    for (let c = 0; c < 3; c++) { const d = Math.abs(a[p + c]! - b[p + c]!); sum += d; n++; max = Math.max(max, d); }
  }
  return { mean: sum / Math.max(1, n), max };
}

type Fit = 'contain' | 'mark' | 'corner-inset';
async function preview(fit: Fit, flat = false, asset = logo) {
  const { raster, alpha } = fixture(1, { flat });
  const ring = computeRing(alpha, raster.width, raster.height, 6);
  return { raster, alpha, out: await runSourceWithContext({ asset: 'logo', fit }, raster, alpha, ring, { resolveAsset: () => asset }) };
}

function nativeKeep(fit: Fit, scale: number, flat = false, asset = logo) {
  const { raster, alpha } = fixture(scale, { flat });
  const ring = computeRing(alpha, raster.width, raster.height, 6);
  return { raster, alpha, out: replayContainAssetCrop({ rgbCrop: raster, alpha, ring, asset, fit, finish: 'print', insetPx: 2 })! };
}

describe('contain and mark placements on a cylinder take the mark-replace scene-light finish', () => {
  const sandwich = measureFinish(fixture(1).raster.data, markReplace(logo).data, markReplace(labelLogo).data);

  for (const fit of ['contain', 'mark'] as const) {
    it(`${fit}: preview and 2x native Keep match the mark-replace finish and keep lettering above the floor`, async () => {
      cylinderPaints.length = 0;
      const runs = [
        ['preview', 1, await preview(fit), (await preview(fit, false, labelLogo)).out],
        ['2x keep', 2, nativeKeep(fit, 2), nativeKeep(fit, 2, false, labelLogo).out],
      ] as const;
      for (const [label, scale, run, labelRun] of runs) {
        const finish = measureFinish(run.raster.data, run.out.data, labelRun.data);
        const local = markReplaceSameSpot(fit, scale, logo, 'local');
        const matte = markReplaceSameSpot(fit, scale, logo, 'matte');
        const reference = measureFinish(run.raster.data, local.data, labelRun.data);
        const matteRef = measureFinish(run.raster.data, matte.data, labelRun.data);
        const diff = levelDiff(run.raster.data, run.out.data, local.data);
        const matteDiff = levelDiff(run.raster.data, run.out.data, matte.data);
        console.log(`${fit} ${label}: warmth ${finish.warmth.toFixed(3)} (mark replace same spot: local panel `
          + `${reference.warmth.toFixed(3)}, matte panel ${matteRef.warmth.toFixed(3)}; whole-body sandwich ${sandwich.warmth.toFixed(3)}); `
          + `ground peak level ${finish.peakLevel} (${reference.peakLevel}, ${matteRef.peakLevel}; ${sandwich.peakLevel}); `
          + `lettering min contrast ${finish.minContrast.toFixed(3)} (${reference.minContrast.toFixed(3)}, ${matteRef.minContrast.toFixed(3)}; `
          + `${sandwich.minContrast.toFixed(3)}); diff vs local-panel mark replace mean ${diff.mean.toFixed(2)} / max ${diff.max} levels, `
          + `vs matte-panel mean ${matteDiff.mean.toFixed(2)} / max ${matteDiff.max}; ${finish.letters} lettering px, ${finish.groundPixels} ground px`);
        expect(finish.letters).toBeGreaterThan(40);
        // Same finish as the sandwich's projection on the same wrap and light panel.
        expect(Math.abs(finish.warmth - reference.warmth)).toBeLessThan(0.02);
        expect(Math.abs(finish.peakLevel - reference.peakLevel)).toBeLessThanOrEqual(2);
        expect(diff.mean).toBeLessThan(1);
        // The sandwich's floor is a 1.4 luminance ratio; allow sensor rounding.
        expect(finish.minContrast).toBeGreaterThanOrEqual(1.39);
        // No write outside the matte, including the same-colour protected band at the bottom of the body.
        expect(changedOutside(run.raster.data, run.out.data, run.alpha)).toBe(0);
        expect(changedOutside(run.raster.data, labelRun.data, run.alpha)).toBe(0);
      }
      // Preview and native replay (logo and label runs) each reached the curved paint and asked for the scene light.
      console.log(`${fit}: curved paints ${JSON.stringify(cylinderPaints)}`);
      expect(cylinderPaints).toEqual([true, true, true, true]);
    });
  }
});

describe('flat parts and corner-inset are byte-identical to main', () => {
  // Hashes recorded on main (c7f927fb5) with this exact fixture and logo.
  const MAIN: Record<string, string> = {
    'contain preview': 'a2afcac5',
    'mark preview': 'cfed6ea5',
    'corner-inset preview': 'bef37135',
    'contain 2x keep': '76bc3685',
    'mark 2x keep': '9c94f005',
    'corner-inset 2x keep': '4bfabcdd',
  };

  it('planar contain / mark and corner-inset placements never reach the curved paint and keep main bytes', async () => {
    cylinderPaints.length = 0;
    const got: Record<string, string> = {};
    for (const fit of ['contain', 'mark', 'corner-inset'] as const) {
      const live = await preview(fit, fit !== 'corner-inset');
      got[`${fit} preview`] = fnv(live.out.data);
      expect(changedOutside(live.raster.data, live.out.data, live.alpha)).toBe(0);
      const keep = nativeKeep(fit, 2, fit !== 'corner-inset');
      got[`${fit} 2x keep`] = fnv(keep.out.data);
      expect(changedOutside(keep.raster.data, keep.out.data, keep.alpha)).toBe(0);
    }
    console.log(`planar hashes ${JSON.stringify(got)}; curved paints ${cylinderPaints.length}`);
    expect(cylinderPaints).toEqual([]);
    expect(got).toEqual(MAIN);
  });
});
