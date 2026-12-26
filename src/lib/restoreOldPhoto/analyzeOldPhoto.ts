import { cleanSpeckPatch } from '@/lib/specks/cleanSpecks';
import { findSpecks, type SpeckFind } from '@/lib/specks/findSpecks';
import { planSpeckPatches } from '@/lib/specks/speckPatches';
import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import type { Homography } from '@/lib/homography';

import { detectAngledPrint, extractRectifiedPrint, rectifiedDimensionsForAspect } from './detectAngledPrint';
import { detectLongScratches, scaleSpeckMasks } from './detectScratchesAndFolds';
import { detectStains } from './detectStains';
import type {
  ContrastParams,
  FadedColorParams,
  RestoreFault,
  RestoreFaultOverlay,
  RestoreImage,
  RestorePhotoAnalysis,
  SoftnessParams,
  YellowingParams,
} from './restoreTypes';

/**
 * Measures all eight old-photo faults honestly on one working image:
 * angle, dust, scratches/folds, stains, yellowing, faded/shifted colors, low contrast, soft picture.
 * Clean modern photos return zero faults so the dialog tells the truth ("This photo needs no repair").
 */

const WORK_MAX_EDGE = 1600;
const HEAT_COLS = 24;
const HEAT_ROWS = 18;
/** Minimum speck score to count as automatic dust (plain marks, hardly ever wrong). */
const DUST_SCORE_MIN = 0.46;
/** Scattered dust requirement so a few stray grains or natural surface speckles never trigger "dust". */
const MIN_DUST_S60 = 6;
const MIN_DUST_S75 = 4;
const MIN_DUST_S85 = 10;
const MIN_DUST_HIGH_SHARE = 0.64;
const MIN_DUST_CELLS = 4;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function srgbToLin(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function rgbToOklab(r: number, g: number, b: number): readonly [number, number, number] {
  const lr = srgbToLin(r);
  const lg = srgbToLin(g);
  const lb = srgbToLin(b);
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

function quantile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))]!;
}

/** Downscale cleanly (area-averaged) when longer edge exceeds `maxEdge`. */
export function downscaleImage(source: RestoreImage, maxEdge: number): RestoreImage {
  const longest = Math.max(source.width, source.height);
  if (longest <= maxEdge) return source;
  const scale = maxEdge / longest;
  const width = Math.max(32, Math.round(source.width * scale));
  const height = Math.max(32, Math.round(source.height * scale));
  const data = new Uint8Array(width * height * 4);
  const sx = source.width / width;
  const sy = source.height / height;
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.min(source.height, Math.max(y0 + 1, Math.floor((y + 1) * sy)));
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.min(source.width, Math.max(x0 + 1, Math.floor((x + 1) * sx)));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let py = y0; py < y1; py += 1) {
        for (let px = x0; px < x1; px += 1) {
          const at = (py * source.width + px) * 4;
          r += source.data[at]!;
          g += source.data[at + 1]!;
          b += source.data[at + 2]!;
          a += source.data[at + 3]!;
          n += 1;
        }
      }
      const dst = (y * width + x) * 4;
      data[dst] = Math.round(r / n);
      data[dst + 1] = Math.round(g / n);
      data[dst + 2] = Math.round(b / n);
      data[dst + 3] = Math.round(a / n);
    }
  }
  return { width, height, data };
}

/** Build a normalized 24×18 heatmap overlay showing where a global/tonal repair acts most strongly. */
function buildHeatOverlay(image: RestoreImage, scoreAt: (r: number, g: number, b: number, y: number) => number): RestoreFaultOverlay {
  const { width, height, data } = image;
  const sums = new Float64Array(HEAT_COLS * HEAT_ROWS);
  const counts = new Uint32Array(HEAT_COLS * HEAT_ROWS);
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 45000)));
  for (let y = 0; y < height; y += step) {
    const row = Math.min(HEAT_ROWS - 1, Math.floor((y * HEAT_ROWS) / height));
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4;
      if (data[at + 3]! < 250) continue;
      const col = Math.min(HEAT_COLS - 1, Math.floor((x * HEAT_COLS) / width));
      const r = data[at]!;
      const g = data[at + 1]!;
      const b = data[at + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const cell = row * HEAT_COLS + col;
      sums[cell] = sums[cell]! + Math.max(0, scoreAt(r, g, b, luma));
      counts[cell] = counts[cell]! + 1;
    }
  }
  let maxVal = 0;
  const raw = new Float32Array(HEAT_COLS * HEAT_ROWS);
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = counts[i]! > 0 ? sums[i]! / counts[i]! : 0;
    if (raw[i]! > maxVal) maxVal = raw[i]!;
  }
  const cells = Array.from(raw, (v) => (maxVal > 1e-6 ? Math.round(clamp(v / maxVal, 0, 1) * 100) / 100 : 0));
  return { kind: 'heat', cols: HEAT_COLS, rows: HEAT_ROWS, cells };
}

/** Measure peak edge reblur drop at a consistent ~1600px working scale; returns { drop, softParams, overlay }. */
function measureSoftness(image: RestoreImage): { readonly params: SoftnessParams; readonly severity: number; readonly overlay: RestoreFaultOverlay } | null {
  const { width: w, height: h, data } = image;
  if (Math.min(w, h) < 96) return null;
  const bw = Math.min(w, 1200);
  const x0 = Math.floor((w - bw) / 2);
  const rowsPerBand = Math.min(80, Math.max(24, Math.floor(h / 6)));
  const bands = 5;
  const blurK = [0.06136, 0.24477, 0.38774, 0.24477, 0.06136]; // sigma ~ 1.0
  const gradOrig: number[] = [];
  const gradDrops: number[] = [];
  const heatSums = new Float64Array(HEAT_COLS * HEAT_ROWS);
  const heatCounts = new Uint32Array(HEAT_COLS * HEAT_ROWS);

  for (let b = 0; b < bands; b += 1) {
    const y0 = Math.max(0, Math.min(h - rowsPerBand, Math.floor(((h - rowsPerBand) * (b + 0.5)) / bands)));
    const luma = new Float32Array(bw * rowsPerBand);
    for (let y = 0; y < rowsPerBand; y += 1) {
      for (let x = 0; x < bw; x += 1) {
        const at = ((y0 + y) * w + (x0 + x)) * 4;
        luma[y * bw + x] = 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!;
      }
    }
    const tmp = new Float32Array(bw * rowsPerBand);
    const blurred = new Float32Array(bw * rowsPerBand);
    for (let y = 0; y < rowsPerBand; y += 1) {
      for (let x = 2; x < bw - 2; x += 1) {
        let s = 0;
        for (let k = -2; k <= 2; k += 1) s += luma[y * bw + x + k]! * blurK[k + 2]!;
        tmp[y * bw + x] = s;
      }
    }
    for (let y = 2; y < rowsPerBand - 2; y += 1) {
      for (let x = 2; x < bw - 2; x += 1) {
        let s = 0;
        for (let k = -2; k <= 2; k += 1) s += tmp[(y + k) * bw + x]! * blurK[k + 2]!;
        blurred[y * bw + x] = s;
      }
    }
    for (let y = 3; y < rowsPerBand - 3; y += 2) {
      const hr = Math.min(HEAT_ROWS - 1, Math.floor(((y0 + y) * HEAT_ROWS) / h));
      for (let x = 3; x < bw - 3; x += 2) {
        const idx = y * bw + x;
        const g0 = Math.hypot(luma[idx + 1]! - luma[idx - 1]!, luma[idx + bw]! - luma[idx - bw]!);
        if (g0 < 12) continue;
        const g1 = Math.hypot(blurred[idx + 1]! - blurred[idx - 1]!, blurred[idx + bw]! - blurred[idx - bw]!);
        const drop = (g0 - g1) / g0;
        gradOrig.push(g0);
        gradDrops.push(drop);
        const hc = Math.min(HEAT_COLS - 1, Math.floor(((x0 + x) * HEAT_COLS) / w));
        const cell = hr * HEAT_COLS + hc;
        heatSums[cell] = heatSums[cell]! + g0;
        heatCounts[cell] = heatCounts[cell]! + 1;
      }
    }
  }
  if (gradOrig.length < 60) return null;
  const order = gradOrig.map((_, i) => i).sort((a, b) => gradOrig[b]! - gradOrig[a]!);
  const topN = Math.max(30, Math.floor(order.length * 0.15));
  const topDrops = order.slice(0, topN).map((i) => gradDrops[i]!).sort((a, b) => a - b);
  const medianDrop = topDrops[topDrops.length >> 1]!;
  const p80Drop = topDrops[Math.min(topDrops.length - 1, Math.floor(topDrops.length * 0.80))]!;
  // Clean sharp photos (even shallow-DOF portraits & softly fluted studio objects) keep crispest edges >= 0.34;
  // genuinely soft prints have both median < 0.215 and p80 < 0.285.
  if (medianDrop >= 0.215 || p80Drop >= 0.285) return null;

  const severity = clamp((0.22 - medianDrop) / 0.14, 0.2, 1);
  let maxHeat = 0;
  const raw = new Float32Array(HEAT_COLS * HEAT_ROWS);
  for (let i = 0; i < raw.length; i += 1) {
    raw[i] = heatCounts[i]! > 0 ? heatSums[i]! / heatCounts[i]! : 0;
    if (raw[i]! > maxHeat) maxHeat = raw[i]!;
  }
  const cells = Array.from(raw, (v) => (maxHeat > 1e-6 ? Math.round(clamp(v / maxHeat, 0, 1) * 100) / 100 : 0));
  return {
    severity,
    params: {
      stdDev: Math.round((1.15 + severity * 0.65) * 100) / 100,
      scale: Math.round((0.65 + severity * 0.65) * 100) / 100,
      // Lightness threshold protects smooth skin and paper grain from sharpening.
      threshold: 0.035,
    },
    overlay: { kind: 'heat', cols: HEAT_COLS, rows: HEAT_ROWS, cells },
  };
}

interface ColorAndToneMeasurements {
  readonly isMonochrome: boolean;
  readonly yellowing: { readonly params: YellowingParams; readonly severity: number; readonly overlay: RestoreFaultOverlay } | null;
  readonly faded: { readonly params: FadedColorParams; readonly severity: number; readonly overlay: RestoreFaultOverlay } | null;
  readonly contrast: { readonly params: ContrastParams; readonly severity: number; readonly overlay: RestoreFaultOverlay } | null;
}

function measureColorAndTone(image: RestoreImage): ColorAndToneMeasurements {
  const { width, height, data } = image;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 48000)));
  const rArr: number[] = [];
  const gArr: number[] = [];
  const bArr: number[] = [];
  const yArr: number[] = [];
  const oaArr: number[] = [];
  const obArr: number[] = [];
  const hiB: number[] = [];
  const binsA: number[][] = Array.from({ length: 8 }, () => []);
  const binsB: number[][] = Array.from({ length: 8 }, () => []);

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const at = (y * width + x) * 4;
      if (data[at + 3]! < 250) continue;
      const r = data[at]!;
      const g = data[at + 1]!;
      const b = data[at + 2]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      rArr.push(r); gArr.push(g); bArr.push(b); yArr.push(luma);
      const [L, a, ob] = rgbToOklab(r, g, b);
      oaArr.push(a); obArr.push(ob);
      if (L > 0.70) hiB.push(ob);
      const bin = Math.min(7, Math.max(0, Math.floor(L * 8)));
      binsA[bin]!.push(a);
      binsB[bin]!.push(ob);
    }
  }
  if (yArr.length < 100) return { isMonochrome: false, yellowing: null, faded: null, contrast: null };

  // 1. Monochrome detection: luminance-binned chromatic scatter (invariant to uniform yellowing/sepia!).
  const medA = binsA.map((bin) => (bin.length ? quantile(bin.slice().sort((x, y) => x - y), 0.5) : 0));
  const medB = binsB.map((bin) => (bin.length ? quantile(bin.slice().sort((x, y) => x - y), 0.5) : 0));
  const resC: number[] = [];
  for (let bin = 0; bin < 8; bin += 1) {
    const ba = binsA[bin]!;
    const bb = binsB[bin]!;
    for (let i = 0; i < ba.length; i += 1) {
      resC.push(Math.hypot(ba[i]! - medA[bin]!, bb[i]! - medB[bin]!));
    }
  }
  resC.sort((x, y) => x - y);
  const mono95 = quantile(resC, 0.95);
  const isMonochrome = mono95 < 0.012;

  const sR = rArr.slice().sort((x, y) => x - y);
  const sG = gArr.slice().sort((x, y) => x - y);
  const sB = bArr.slice().sort((x, y) => x - y);
  const sY = yArr.slice().sort((x, y) => x - y);
  const sA = oaArr.slice().sort((x, y) => x - y);
  const sOB = obArr.slice().sort((x, y) => x - y);
  const sHB = hiB.slice().sort((x, y) => x - y);

  const yLo = quantile(sY, 0.005);
  const yHi = quantile(sY, 0.995);
  const spanY = yHi - yLo;
  const rLo = quantile(sR, 0.005);
  const gLo = quantile(sG, 0.005);
  const bLo = quantile(sB, 0.005);
  const rHi = quantile(sR, 0.99);
  const gHi = quantile(sG, 0.99);
  const bHi = quantile(sB, 0.99);
  const b05 = quantile(sOB, 0.05);
  const b50 = quantile(sOB, 0.50);
  const a50 = quantile(sA, 0.50);
  const hb10 = sHB.length >= 20 ? quantile(sHB, 0.10) : b50;
  const bOverR = bHi / Math.max(1, rHi);

  // 2. Yellowing detection (paper-base yellowing vs natural warm lighting / terracotta wall / cream studio sweep).
  let yellowing: ColorAndToneMeasurements['yellowing'] = null;
  const monoYellowed = isMonochrome && bOverR < 0.89 && (b50 > 0.020 || hb10 > 0.022);
  // Pure paper yellowing shifts the yellow-blue axis (b*) strongly without a strong red-terracotta (a*) scene bias.
  const colorYellowed = !isMonochrome
    && bOverR <= 0.845
    && hb10 >= 0.032
    && b05 >= 0.022
    && (Math.abs(a50) < 0.020 || hb10 > 1.8 * Math.abs(a50));

  if (monoYellowed) {
    const severity = clamp((Math.max(b50, hb10) - 0.014) / 0.035, 0.25, 1);
    yellowing = {
      severity,
      params: { monochrome: true, gains: [0.2126, 0.7152, 0.0722] },
      overlay: buildHeatOverlay(image, (r, g, b) => Math.max(0, (r + g) * 0.5 - b)),
    };
  } else if (colorYellowed) {
    const targetRef = 0.2126 * rHi + 0.7152 * gHi + 0.0722 * bHi;
    const rawR = targetRef / Math.max(1, rHi);
    const rawG = targetRef / Math.max(1, gHi);
    const rawB = targetRef / Math.max(1, bHi);
    const damp = Math.abs(a50) > 0.015 ? 0.65 : 0.88;
    let rr = 1 + (rawR - 1) * damp;
    let gg = 1 + (rawG - 1) * damp;
    let bb = 1 + (rawB - 1) * damp;
    const lumaFactor = 0.2126 * rr + 0.7152 * gg + 0.0722 * bb;
    rr = clamp(rr / lumaFactor, 0.80, 1.15);
    gg = clamp(gg / lumaFactor, 0.85, 1.15);
    bb = clamp(bb / lumaFactor, 1.04, 1.40);
    const severity = clamp((0.88 - bOverR) / 0.24, 0.25, 1);
    yellowing = {
      severity,
      params: { monochrome: false, gains: [Math.round(rr * 1000) / 1000, Math.round(gg * 1000) / 1000, Math.round(bb * 1000) / 1000] },
      overlay: buildHeatOverlay(image, (r, g, b, luma) => Math.max(0, ((r + g) * 0.5 - b) * (0.4 + 0.6 * (luma / 255)))),
    };
  }

  // Simulate post-yellowing channel distribution so `faded` and `contrast` are orthogonal to `yellowing`!
  const yGains = yellowing && !yellowing.params.monochrome ? yellowing.params.gains : null;
  const rAfterY = yGains ? sR.map((v) => clamp(v * yGains[0], 0, 255)) : sR;
  const gAfterY = yGains ? sG.map((v) => clamp(v * yGains[1], 0, 255)) : sG;
  const bAfterY = yGains ? sB.map((v) => clamp(v * yGains[2], 0, 255)) : sB;
  const rLoY = quantile(rAfterY, 0.005);
  const gLoY = quantile(gAfterY, 0.005);
  const bLoY = quantile(bAfterY, 0.005);
  const rHiY = quantile(rAfterY, 0.995);
  const gHiY = quantile(gAfterY, 0.995);
  const bHiY = quantile(bAfterY, 0.995);

  // 3. Faded or shifted colors (color photos only — NEVER on monochrome!).
  let faded: ColorAndToneMeasurements['faded'] = null;
  if (!isMonochrome) {
    const minFloor = Math.min(rLo, gLo, bLo);
    const floorSpread = Math.max(rLo, gLo, bLo) - minFloor;
    const spanR = Math.max(1, rHi - rLo);
    const spanG = Math.max(1, gHi - gLo);
    const spanB = Math.max(1, bHi - bLo);
    const minSpan = Math.min(spanR, spanG, spanB);
    const maxSpan = Math.max(spanR, spanG, spanB);
    const spanRatio = minSpan / maxSpan;
    const a05 = quantile(sA, 0.05);
    const a95 = quantile(sA, 0.95);
    // Genuine faded prints show both a milky lifted black floor AND dulled/shifted highlights (never a crisp white
    // high-key studio sweep where yHi >= 230 and all highlight channels stay >= 210!).
    const highlightsDulled = yHi <= 228 || Math.min(rHi, gHi, bHi) <= 205;
    const strongMagentaOrGreenShift = highlightsDulled && yLo >= 22 && Math.abs(a50) > 0.035 && a05 * a95 > 0 && Math.abs(a05) > 0.025;
    const milkyDyeFade = highlightsDulled && minFloor >= 24 && minFloor <= 78 && (floorSpread >= 13 || spanRatio < 0.84);

    if (milkyDyeFade || strongMagentaOrGreenShift) {
      // Align unequal per-channel black floors (and subtly high ceilings only on neutral scenes so warm terracotta/sunset subjects keep their authentic hue!).
      const commonLo = (rLoY + gLoY + bLoY) / 3;
      const commonHi = (rHiY + gHiY + bHiY) / 3;
      const warmScene = Math.abs(a50) > 0.024;
      const channelLevel = (cLo: number, cHi: number): readonly [number, number, number] => {
        const deltaLo = (cLo - commonLo) * (warmScene ? 0.35 : 0.68);
        const deltaHi = warmScene ? 0 : (cHi - commonHi) * 0.55;
        const lowIn = clamp(deltaLo / 255, 0, 0.16);
        const highIn = clamp(1 + deltaHi / 255, 0.84, 1);
        return [
          Math.round(lowIn * 1000) / 1000,
          Math.round(Math.max(lowIn + 0.3, highIn) * 1000) / 1000,
          1,
        ];
      };
      const vibrance = Math.round(clamp(0.16 + (minFloor - 20) * 0.005 + (1 - spanRatio) * 0.20, 0.14, 0.34) * 100) / 100;
      const severity = clamp(Math.max((floorSpread - 10) / 28, (0.90 - spanRatio) / 0.30, (minFloor - 22) / 35), 0.25, 1);
      faded = {
        severity,
        params: {
          red: channelLevel(rLoY, rHiY),
          green: channelLevel(gLoY, gHiY),
          blue: channelLevel(bLoY, bHiY),
          vibrance,
        },
        overlay: buildHeatOverlay(image, (r, g, b, luma) => {
          const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(1, Math.max(r, g, b));
          return (1 - sat * 0.6) * (luma > 25 && luma < 230 ? 1 : 0.4);
        }),
      };
    }
  }

  // 4. Low contrast (tonal range compressed from BOTH ends — lifted milky shadow floor AND dulled whites!).
  // High-key / pastel studio scenes have bright crisp whites (yHi >= 230) and are never mistaken for low-contrast prints.
  let contrast: ColorAndToneMeasurements['contrast'] = null;
  const lowContrast = yLo >= 30 && yLo <= 90 && yHi <= 226 && spanY <= 185;
  if (lowContrast) {
    // Leave clean headroom (~12 levels at shadow & ~14 at highlight) so shadows keep detail and warm highlights never clip!
    const lowIn = clamp((yLo - 10) / 255, 0.04, 0.28);
    // Do not stretch highlights all the way up if the scene is naturally mid-key (like a terracotta studio portrait)
    const targetHigh = yHi < 195 ? Math.min(240, yHi + 26) : Math.min(250, yHi + 10);
    const highIn = clamp(targetHigh / 255, 0.78, 0.985);
    const yMed = quantile(sY, 0.50);
    const stretchedMed = clamp((yMed / 255 - lowIn) / Math.max(0.2, highIn - lowIn), 0.1, 0.9);
    const gamma = stretchedMed < 0.36 ? Math.min(1.15, Math.log(stretchedMed) / Math.log(0.40)) : 1;
    const severity = clamp((195 - spanY) / 70, 0.25, 1);
    contrast = {
      severity,
      params: {
        lowInput: Math.round(lowIn * 1000) / 1000,
        highInput: Math.round(highIn * 1000) / 1000,
        gamma: Math.round(gamma * 1000) / 1000,
      },
      overlay: buildHeatOverlay(image, (_r, _g, _b, luma) => {
        // Highlight lifted shadows and dulled highlights where contrast expansion acts most visibly
        if (luma < yLo + 45) return 1;
        if (luma > yHi - 35) return 0.9;
        return 0.2;
      }),
    };
  }

  return { isMonochrome, yellowing, faded, contrast };
}

/** Build a sparse RGBA dust-repair layer (opaque only inside speck masks, transparent elsewhere). */
export function buildDustRepairLayer(
  target: RestoreImage,
  dustFinds: readonly SpeckFind[],
  fromW: number,
  fromH: number,
  native: TextureFillNative | null = null,
  onProgress?: (fraction: number) => void,
  printToTarget: Homography | null = null,
  targetToPrint: Homography | null = null,
): Uint8Array {
  const { width: w, height: h, data: src } = target;
  const out = new Uint8Array(w * h * 4);
  if (dustFinds.length === 0) return out;
  const scaled = scaleSpeckMasks(dustFinds, fromW, fromH, w, h, printToTarget, targetToPrint);
  const plans = planSpeckPatches(scaled, w, h);
  plans.forEach((plan, index) => {
    const { x, y, w: sw, h: sh } = plan.surround;
    const surround = new Uint8Array(sw * sh * 4);
    for (let row = 0; row < sh; row += 1) {
      const from = ((y + row) * w + x) * 4;
      surround.set(src.subarray(from, from + sw * 4), row * sw * 4);
    }
    const cleaned = cleanSpeckPatch(plan, surround, scaled, native);
    if (cleaned) {
      for (let row = 0; row < plan.rect.h; row += 1) {
        for (let col = 0; col < plan.rect.w; col += 1) {
          if (!plan.mask[row * plan.rect.w + col]) continue;
          const sIdx = (row * plan.rect.w + col) * 4;
          const dIdx = ((plan.rect.y + row) * w + (plan.rect.x + col)) * 4;
          out[dIdx] = cleaned[sIdx]!;
          out[dIdx + 1] = cleaned[sIdx + 1]!;
          out[dIdx + 2] = cleaned[sIdx + 2]!;
          out[dIdx + 3] = 255;
        }
      }
    }
    if (onProgress && (index % 4 === 3 || index === plans.length - 1)) {
      onProgress((index + 1) / plans.length);
    }
  });
  return out;
}

/** Deduplicate `findSpecks` short scratches that already overlap a long traced scratch. */
function dedupeSpeckScratches(
  speckScratches: readonly SpeckFind[],
  longScratches: readonly { readonly points: readonly { readonly x: number; readonly y: number }[]; readonly workingWidth: number; readonly workingHeight: number }[],
  workW: number,
  workH: number,
): SpeckFind[] {
  if (longScratches.length === 0) return [...speckScratches];
  return speckScratches.filter((s) => {
    const nx = s.x / workW;
    const ny = s.y / workH;
    for (const ls of longScratches) {
      for (const p of ls.points) {
        if (Math.hypot(p.x / ls.workingWidth - nx, p.y / ls.workingHeight - ny) < 0.025) return false;
      }
    }
    return true;
  });
}

/**
 * Full analysis of an open photo (designed to run inside our Web Worker).
 * Reports progress from 0..1 across stages so large photos stay responsive.
 */
export function analyzeOldPhoto(
  source: RestoreImage,
  onProgress?: (fraction: number, stage: string) => void,
): RestorePhotoAnalysis {
  onProgress?.(0.05, 'Looking at the photo…');
  const workingRaw = downscaleImage(source, WORK_MAX_EDGE);

  // 1. Check whether this is a physical print photographed at an angle.
  const angle = detectAngledPrint(workingRaw);
  onProgress?.(0.18, 'Checking print edges…');

  // If angled print detected, analyze the aspect-preserving rectified print interior so the dark table/desk never fools
  // tone/dust/scratches and localized finds live in undistorted natural-aspect print coordinates!
  let working: RestoreImage = workingRaw;
  if (angle) {
    const rectDims = rectifiedDimensionsForAspect(WORK_MAX_EDGE, angle.aspectRatio);
    working = {
      width: rectDims.width,
      height: rectDims.height,
      data: extractRectifiedPrint(workingRaw, angle.corners, rectDims.width, rectDims.height),
    };
  }

  // 2. Dust and short scratches via the editor's own `findSpecks` (already protects eyes, buttons, stars, freckles!).
  onProgress?.(0.32, 'Checking for dust and specks…');
  const speckSearch = findSpecks({ width: working.width, height: working.height, data: working.data });
  const candidateDust = speckSearch.finds.filter((f) => f.kind === 'speck' && f.score >= DUST_SCORE_MIN);
  const s60Count = candidateDust.filter((f) => f.score >= 0.60).length;
  const s75Count = candidateDust.filter((f) => f.score >= 0.75).length;
  const s85Count = candidateDust.filter((f) => f.score >= 0.85).length;
  const dustHighShare = candidateDust.length > 0 ? s75Count / candidateDust.length : 0;
  const dustCells = new Set(
    candidateDust.map((f) => Math.floor((f.y / working.height) * 3) * 4 + Math.floor((f.x / working.width) * 4)),
  ).size;
  const hasDust = s60Count >= MIN_DUST_S60
    && s75Count >= MIN_DUST_S75
    && s85Count >= MIN_DUST_S85
    && dustHighShare >= MIN_DUST_HIGH_SHARE
    && dustCells >= MIN_DUST_CELLS;
  const dustFinds = hasDust ? candidateDust : [];
  const rawSpeckScratches = speckSearch.finds.filter((f) => f.kind === 'scratch' && f.score >= 0.72);

  // 3. Long scratches and paper folds.
  onProgress?.(0.55, 'Checking for scratches and folds…');
  const longScratches = detectLongScratches(working);
  // Only adopt short findSpecks scratches if long scratches were found OR multiple very high-confidence hairs exist.
  const keepSpeckScratches = longScratches.length > 0 || rawSpeckScratches.filter((s) => s.score >= 0.80).length >= 3;
  const speckScratches = keepSpeckScratches ? dedupeSpeckScratches(rawSpeckScratches, longScratches, working.width, working.height) : [];

  // 4. Translucent stains (coffee/water rings & damp blotches).
  onProgress?.(0.72, 'Checking for stains…');
  const stains = detectStains(working);

  // 5. Monochrome, yellowing, faded colors, low contrast, and softness.
  onProgress?.(0.86, 'Checking colors, tone and detail…');
  const { isMonochrome, yellowing, faded, contrast } = measureColorAndTone(working);
  // Measure softness near native resolution (capped at 3000px so 24 MP sensors aren't penalized, while 2-4 MP prints keep true blur radius!).
  const softSource = angle ? working : downscaleImage(source, 3000);
  const soft = measureSoftness(softSource);

  const faults: RestoreFault[] = [];

  if (angle) {
    faults.push({
      id: 'angle',
      severity: clamp(angle.skewDegrees / 14, 0.3, 1),
      defaultStrength: 1,
      overlay: { kind: 'quad', corners: angle.corners },
    });
  }

  if (dustFinds.length > 0) {
    faults.push({
      id: 'dust',
      severity: clamp(dustFinds.length / 40, 0.25, 1),
      defaultStrength: 1,
      count: dustFinds.length,
      overlay: {
        kind: 'spots',
        spots: dustFinds.map((f) => ({
          x: f.x / working.width,
          y: f.y / working.height,
          r: Math.max(0.008, Math.max(f.halfLength, f.halfWidth) / Math.max(working.width, working.height)),
        })),
      },
    });
  }

  const scratchCount = longScratches.length + speckScratches.length;
  if (scratchCount > 0) {
    const lines = [
      ...longScratches.map((s) => s.points.map((p) => ({ x: p.x / s.workingWidth, y: p.y / s.workingHeight }))),
      ...speckScratches.map((s) => {
        const dx = Math.cos(s.angle) * s.halfLength;
        const dy = Math.sin(s.angle) * s.halfLength;
        return [
          { x: (s.x - dx) / working.width, y: (s.y - dy) / working.height },
          { x: (s.x + dx) / working.width, y: (s.y + dy) / working.height },
        ];
      }),
    ];
    faults.push({
      id: 'scratches',
      severity: clamp(scratchCount / 5, 0.3, 1),
      defaultStrength: 1,
      count: scratchCount,
      overlay: { kind: 'lines', lines },
    });
  }

  if (stains.length > 0) {
    faults.push({
      id: 'stains',
      severity: clamp(stains.length / 2, 0.35, 1),
      defaultStrength: 1,
      count: stains.length,
      overlay: {
        kind: 'spots',
        spots: stains.map((s) => ({ x: s.cx, y: s.cy, r: Math.max(s.rx, s.ry) })),
      },
    });
  }

  if (yellowing) {
    faults.push({
      id: 'yellowing',
      severity: yellowing.severity,
      defaultStrength: yellowing.params.monochrome ? 1 : 0.85,
      overlay: yellowing.overlay,
    });
  }

  if (faded) {
    faults.push({
      id: 'faded',
      severity: faded.severity,
      defaultStrength: 0.8,
      overlay: faded.overlay,
    });
  }

  if (contrast) {
    faults.push({
      id: 'contrast',
      severity: contrast.severity,
      defaultStrength: 0.85,
      overlay: contrast.overlay,
    });
  }

  if (soft) {
    faults.push({
      id: 'soft',
      severity: soft.severity,
      defaultStrength: 0.8,
      overlay: soft.overlay,
    });
  }

  onProgress?.(1, 'Ready');
  return {
    sourceWidth: source.width,
    sourceHeight: source.height,
    workingWidth: working.width,
    workingHeight: working.height,
    isMonochrome,
    faults,
    angle,
    dustFinds,
    speckScratches,
    longScratches,
    stains,
    yellowing: yellowing?.params ?? null,
    faded: faded?.params ?? null,
    contrast: contrast?.params ?? null,
    soft: soft?.params ?? null,
  };
}
