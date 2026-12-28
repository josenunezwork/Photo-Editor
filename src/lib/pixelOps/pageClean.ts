import type { CLEAN_PAGE_MODES } from '@/lib/repairChoices';

import { REC709, type RgbaImage } from './rgbaImage';
import {
  boxBlurExtrapolated,
  buildHorizontalTaps,
  fillSurrounded,
  fitGuidedField,
  maxFilterSeparable,
  minFilterSeparable,
} from './scalarFieldFilter';

/**
 * Cleans up a flattened photograph of a page: removes uneven lighting, yellow lamp cast, hand and phone shadows,
 * paper grain, and thin-page show-through while keeping small writing sharp and colored stamps, markers, and crayons
 * vivid.
 *
 * Per-channel illumination `L_c(x, y)` is estimated on a small working copy by erasing thin strokes via morphological
 * closing, masking larger colored or dark surrounded objects so they are never washed out, and harmonically diffusing
 * the surrounding bare paper's lighting across them. Dividing `I_c / L_c` flattens shadows and neutralizes warm casts
 * simultaneously.
 */

export type CleanPageMode = (typeof CLEAN_PAGE_MODES)[number];

export interface PageIlluminationField {
  readonly width: number;
  readonly height: number;
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  readonly paperFraction: number;
  readonly strongColorFraction: number;
  readonly mediumColorFraction: number;
  readonly midGrayFraction: number;
}

export interface PageToneProfile {
  readonly whitePoint: number;
  readonly blackPointColor: number;
  readonly blackPointGray: number;
  readonly blackPointBw: number;
  readonly isPalePrint: boolean;
}

export interface CleanPageRegionOptions {
  readonly x: number;
  readonly y: number;
  readonly fullWidth: number;
  readonly fullHeight: number;
  readonly tone: PageToneProfile;
}

const ILLUM_MAX_EDGE = 288;
const [RED, GREEN, BLUE] = REC709;

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (x <= edge0) return 0;
  if (x >= edge1) return 1;
  const t = (x - edge0) / (edge1 - edge0);
  return t * t * (3 - 2 * t);
}

function quantile(values: Float32Array | readonly number[], q: number): number {
  if (values.length === 0) return 0;
  const sorted = Float32Array.from(values);
  sorted.sort();
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q)))]!;
}

/** Runs fused 3-channel SOR relaxation for `Σ w*(u_p - u_q - g_pq) = 0` on masked cells, sharing one material-edge pass. */
function relaxPoissonSorRgb(
  uR: Float32Array,
  uG: Float32Array,
  uB: Float32Array,
  masked: Uint8Array,
  guideY: Float32Array,
  sameX: Uint8Array,
  sameY: Uint8Array,
  gradScale: number,
  bounds: readonly [number, number, number, number, number, number],
  w: number,
  h: number,
  iterations: number,
  omega = 1.6,
): void {
  const [minR, maxR, minG, maxG, minB, maxB] = bounds;
  const diffW = 0.25;
  for (let iter = 0; iter < iterations; iter += 1) {
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const c = row + x;
        if (!masked[c]) continue;
        const gc = guideY[c]!;
        let sumR = 0, sumG = 0, sumB = 0, wSum = 0;
        if (x > 0) {
          const n = c - 1;
          const same = sameX[n]!;
          const wt = !masked[n] || same ? 1 : diffW;
          const rawG = same ? gc - guideY[n]! : 0;
          const g = gradScale * (rawG < -0.22 ? -0.22 : rawG > 0.22 ? 0.22 : rawG);
          sumR += (uR[n]! + g) * wt;
          sumG += (uG[n]! + g) * wt;
          sumB += (uB[n]! + g) * wt;
          wSum += wt;
        }
        if (x + 1 < w) {
          const n = c + 1;
          const same = sameX[c]!;
          const wt = !masked[n] || same ? 1 : diffW;
          const rawG = same ? gc - guideY[n]! : 0;
          const g = gradScale * (rawG < -0.22 ? -0.22 : rawG > 0.22 ? 0.22 : rawG);
          sumR += (uR[n]! + g) * wt;
          sumG += (uG[n]! + g) * wt;
          sumB += (uB[n]! + g) * wt;
          wSum += wt;
        }
        if (y > 0) {
          const n = c - w;
          const same = sameY[n]!;
          const wt = !masked[n] || same ? 1 : diffW;
          const rawG = same ? gc - guideY[n]! : 0;
          const g = gradScale * (rawG < -0.22 ? -0.22 : rawG > 0.22 ? 0.22 : rawG);
          sumR += (uR[n]! + g) * wt;
          sumG += (uG[n]! + g) * wt;
          sumB += (uB[n]! + g) * wt;
          wSum += wt;
        }
        if (y + 1 < h) {
          const n = c + w;
          const same = sameY[c]!;
          const wt = !masked[n] || same ? 1 : diffW;
          const rawG = same ? gc - guideY[n]! : 0;
          const g = gradScale * (rawG < -0.22 ? -0.22 : rawG > 0.22 ? 0.22 : rawG);
          sumR += (uR[n]! + g) * wt;
          sumG += (uG[n]! + g) * wt;
          sumB += (uB[n]! + g) * wt;
          wSum += wt;
        }
        if (wSum > 0) {
          const invW = 1 / wSum;
          const nr = uR[c]! + omega * (sumR * invW - uR[c]!);
          const ng = uG[c]! + omega * (sumG * invW - uG[c]!);
          const nb = uB[c]! + omega * (sumB * invW - uB[c]!);
          uR[c] = nr < minR ? minR : nr > maxR ? maxR : nr;
          uG[c] = ng < minG ? minG : ng > maxG ? maxG : ng;
          uB[c] = nb < minB ? minB : nb > maxB ? maxB : nb;
        }
      }
    }
  }
}

/**
 * Marks adjacent masked cell pairs that share material chromaticity and exhibit pure illumination (shadow) change
 * rather than color bleed across an object boundary. Returns `sameX`/`sameY` once for all three RGB channels.
 */
function buildSameMaterialEdges(
  masked: Uint8Array,
  logR: Float32Array,
  logG: Float32Array,
  logB: Float32Array,
  rg: Float32Array,
  gb: Float32Array,
  w: number,
  h: number,
): { readonly sameX: Uint8Array; readonly sameY: Uint8Array } {
  const cells = w * h;
  const sameX = new Uint8Array(cells);
  const sameY = new Uint8Array(cells);
  const isSame = (a: number, b: number): number => {
    if (!masked[a] || !masked[b]) return 0;
    const dRg = rg[a]! - rg[b]!;
    const dGb = gb[a]! - gb[b]!;
    const warmCool = (dRg + dGb) * 0.7071;
    const ortho = (dRg - dGb) * 0.7071;
    if (Math.hypot(warmCool * 0.65, ortho * 1.35) >= 0.13) return 0;
    // Reject edges with opposite-sign / uneven channel jumps (bleed from an adjacent colored object like a brown door).
    const dR = logR[a]! - logR[b]!;
    const dG = logG[a]! - logG[b]!;
    const dB = logB[a]! - logB[b]!;
    if (Math.abs(dR - dG) > 0.075 || Math.abs(dG - dB) > 0.075) return 0;
    return 1;
  };
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const c = row + x;
      if (x + 1 < w) sameX[c] = isSame(c, c + 1);
      if (y + 1 < h) sameY[c] = isSame(c, c + w);
    }
  }
  return { sameX, sameY };
}

/**
 * Solves per-channel log-illumination `(L_R, L_G, L_B)` across masked drawings/stamps coarse-to-fine down to `<= 20 px`.
 * When a cast shadow crosses the bare paper around a masked object, same-material interior edges guide all three
 * channels with the shared log-luminance shadow gradient so curved hand/thumb shadows follow the true shadow edge
 * right across crayon grass and solid blocks without blurring or introducing color fringes at object borders.
 */
function diffuseRgbAcrossMasked(
  clR: Float32Array,
  clG: Float32Array,
  clB: Float32Array,
  masked: Uint8Array,
  rg: Float32Array,
  gb: Float32Array,
  w: number,
  h: number,
): { readonly r: Float32Array; readonly g: Float32Array; readonly b: Float32Array } {
  const cells = w * h;
  let hasMasked = false;
  let hasKnown = false;
  let uMinR = Infinity, uMaxR = -Infinity;
  let uMinG = Infinity, uMaxG = -Infinity;
  let uMinB = Infinity, uMaxB = -Infinity;
  const logR = new Float32Array(cells);
  const logG = new Float32Array(cells);
  const logB = new Float32Array(cells);
  const logY = new Float32Array(cells);
  for (let i = 0; i < cells; i += 1) {
    const lr = Math.log(Math.max(8, clR[i]!));
    const lg = Math.log(Math.max(8, clG[i]!));
    const lb = Math.log(Math.max(8, clB[i]!));
    logR[i] = lr;
    logG[i] = lg;
    logB[i] = lb;
    logY[i] = Math.log(Math.max(8, clR[i]! * RED + clG[i]! * GREEN + clB[i]! * BLUE));
    if (masked[i]) {
      hasMasked = true;
    } else {
      hasKnown = true;
      if (lr < uMinR) uMinR = lr;
      if (lr > uMaxR) uMaxR = lr;
      if (lg < uMinG) uMinG = lg;
      if (lg > uMaxG) uMaxG = lg;
      if (lb < uMinB) uMinB = lb;
      if (lb > uMaxB) uMaxB = lb;
    }
  }
  if (!hasMasked || !hasKnown) {
    return { r: clR.slice(), g: clG.slice(), b: clB.slice() };
  }

  // Only engage same-material shadow tracking when bare paper actually has uneven lighting / cast shadows;
  // on an evenly lit page, pure harmonic diffusion preserves every subtle artistic shading gradient.
  const paperSpan = Math.max(uMaxR - uMinR, uMaxG - uMinG, uMaxB - uMinB);
  const gradScale = smoothstep(0.14, 0.32, paperSpan);
  const guideY0 = boxBlurExtrapolated(logY, w, h, 1);
  const guideR0 = boxBlurExtrapolated(logR, w, h, 1);
  const guideG0 = boxBlurExtrapolated(logG, w, h, 1);
  const guideB0 = boxBlurExtrapolated(logB, w, h, 1);
  const guideRg0 = boxBlurExtrapolated(rg, w, h, 1);
  const guideGb0 = boxBlurExtrapolated(gb, w, h, 1);

  interface PyramidLevel {
    readonly w: number;
    readonly h: number;
    readonly uR: Float32Array;
    readonly uG: Float32Array;
    readonly uB: Float32Array;
    readonly guideY: Float32Array;
    readonly guideR: Float32Array;
    readonly guideG: Float32Array;
    readonly guideB: Float32Array;
    readonly masked: Uint8Array;
    readonly rg: Float32Array;
    readonly gb: Float32Array;
  }
  const levels: PyramidLevel[] = [{
    w, h, uR: logR, uG: logG, uB: logB,
    guideY: guideY0, guideR: guideR0, guideG: guideG0, guideB: guideB0,
    masked, rg: guideRg0, gb: guideGb0,
  }];

  while (Math.max(levels[levels.length - 1]!.w, levels[levels.length - 1]!.h) > 20) {
    const prev = levels[levels.length - 1]!;
    const nw = Math.max(4, Math.ceil(prev.w * 0.5));
    const nh = Math.max(4, Math.ceil(prev.h * 0.5));
    const nLen = nw * nh;
    const nuR = new Float32Array(nLen);
    const nuG = new Float32Array(nLen);
    const nuB = new Float32Array(nLen);
    const ngY = new Float32Array(nLen);
    const ngR = new Float32Array(nLen);
    const ngG = new Float32Array(nLen);
    const ngB = new Float32Array(nLen);
    const nm = new Uint8Array(nLen);
    const nrg = new Float32Array(nLen);
    const ngb = new Float32Array(nLen);
    for (let y = 0; y < nh; y += 1) {
      const y0 = y * 2;
      const y1 = Math.min(prev.h - 1, y0 + 1);
      for (let x = 0; x < nw; x += 1) {
        const x0 = x * 2;
        const x1 = Math.min(prev.w - 1, x0 + 1);
        let sUR = 0, sUG = 0, sUB = 0, knownCount = 0;
        let sGY = 0, sGR = 0, sGG = 0, sGB = 0, sRg = 0, sGb = 0, allCount = 0;
        for (let py = y0; py <= y1; py += 1) {
          const row = py * prev.w;
          for (let px = x0; px <= x1; px += 1) {
            const idx = row + px;
            sGY += prev.guideY[idx]!;
            sGR += prev.guideR[idx]!;
            sGG += prev.guideG[idx]!;
            sGB += prev.guideB[idx]!;
            sRg += prev.rg[idx]!;
            sGb += prev.gb[idx]!;
            allCount += 1;
            if (!prev.masked[idx]) {
              sUR += prev.uR[idx]!;
              sUG += prev.uG[idx]!;
              sUB += prev.uB[idx]!;
              knownCount += 1;
            }
          }
        }
        const dst = y * nw + x;
        const invAll = allCount > 0 ? 1 / allCount : 1;
        ngY[dst] = sGY * invAll;
        ngR[dst] = sGR * invAll;
        ngG[dst] = sGG * invAll;
        ngB[dst] = sGB * invAll;
        nrg[dst] = sRg * invAll;
        ngb[dst] = sGb * invAll;
        if (knownCount > 0) {
          const invK = 1 / knownCount;
          nuR[dst] = sUR * invK;
          nuG[dst] = sUG * invK;
          nuB[dst] = sUB * invK;
          nm[dst] = 0;
        } else {
          nm[dst] = 1;
        }
      }
    }
    levels.push({
      w: nw, h: nh, uR: nuR, uG: nuG, uB: nuB,
      guideY: ngY, guideR: ngR, guideG: ngG, guideB: ngB,
      masked: nm, rg: nrg, gb: ngb,
    });
  }

  // Seed coarsest grid from known paper cells, then relax all three channels against the shared material edges.
  const coarsest = levels[levels.length - 1]!;
  let curR = coarsest.uR.slice();
  let curG = coarsest.uG.slice();
  let curB = coarsest.uB.slice();
  const known = new Uint8Array(coarsest.w * coarsest.h);
  for (let i = 0; i < coarsest.masked.length; i += 1) {
    if (!coarsest.masked[i]) known[i] = 1;
  }
  for (let pass = 0; pass < 24; pass += 1) {
    let remaining = false;
    const fwd = pass % 2 === 0;
    const step = fwd ? 1 : -1;
    for (let y = fwd ? 0 : coarsest.h - 1; y >= 0 && y < coarsest.h; y += step) {
      const row = y * coarsest.w;
      for (let x = fwd ? 0 : coarsest.w - 1; x >= 0 && x < coarsest.w; x += step) {
        const c = row + x;
        if (known[c]) continue;
        let sr = 0, sg = 0, sb = 0, n = 0;
        if (x > 0 && known[c - 1]) { sr += curR[c - 1]!; sg += curG[c - 1]!; sb += curB[c - 1]!; n += 1; }
        if (x + 1 < coarsest.w && known[c + 1]) { sr += curR[c + 1]!; sg += curG[c + 1]!; sb += curB[c + 1]!; n += 1; }
        if (y > 0 && known[c - coarsest.w]) { sr += curR[c - coarsest.w]!; sg += curG[c - coarsest.w]!; sb += curB[c - coarsest.w]!; n += 1; }
        if (y + 1 < coarsest.h && known[c + coarsest.w]) { sr += curR[c + coarsest.w]!; sg += curG[c + coarsest.w]!; sb += curB[c + coarsest.w]!; n += 1; }
        if (n > 0) {
          const inv = 1 / n;
          curR[c] = sr * inv;
          curG[c] = sg * inv;
          curB[c] = sb * inv;
          known[c] = 1;
        } else {
          remaining = true;
        }
      }
    }
    if (!remaining) break;
  }
  const bounds: readonly [number, number, number, number, number, number] = [
    uMinR - 0.04, uMaxR + 0.04,
    uMinG - 0.04, uMaxG + 0.04,
    uMinB - 0.04, uMaxB + 0.04,
  ];
  const coarseEdges = buildSameMaterialEdges(
    coarsest.masked, coarsest.guideR, coarsest.guideG, coarsest.guideB, coarsest.rg, coarsest.gb, coarsest.w, coarsest.h,
  );
  relaxPoissonSorRgb(curR, curG, curB, coarsest.masked, coarsest.guideY, coarseEdges.sameX, coarseEdges.sameY, gradScale, bounds, coarsest.w, coarsest.h, 64, 1.55);

  // Prolongate coarse -> fine via bilinear interpolation on masked cells, anchored to known cells, then relax.
  for (let lvl = levels.length - 2; lvl >= 0; lvl -= 1) {
    const fine = levels[lvl]!;
    const coarse = levels[lvl + 1]!;
    const nextR = fine.uR.slice();
    const nextG = fine.uG.slice();
    const nextB = fine.uB.slice();
    for (let y = 0; y < fine.h; y += 1) {
      const cy = Math.min(coarse.h - 1, Math.max(0, ((y + 0.5) * coarse.h) / fine.h - 0.5));
      const y0 = Math.min(Math.max(0, coarse.h - 2), Math.floor(cy));
      const y1 = coarse.h > 1 ? y0 + 1 : y0;
      const fy = coarse.h > 1 ? cy - y0 : 0;
      const ify = 1 - fy;
      const row0 = y0 * coarse.w;
      const row1 = y1 * coarse.w;
      const dstRow = y * fine.w;
      for (let x = 0; x < fine.w; x += 1) {
        const dst = dstRow + x;
        if (!fine.masked[dst]) continue;
        const cx = Math.min(coarse.w - 1, Math.max(0, ((x + 0.5) * coarse.w) / fine.w - 0.5));
        const x0 = Math.min(Math.max(0, coarse.w - 2), Math.floor(cx));
        const x1 = coarse.w > 1 ? x0 + 1 : x0;
        const fx = coarse.w > 1 ? cx - x0 : 0;
        const ifx = 1 - fx;
        const i00 = row0 + x0, i10 = row0 + x1, i01 = row1 + x0, i11 = row1 + x1;
        nextR[dst] = (curR[i00]! * ifx + curR[i10]! * fx) * ify + (curR[i01]! * ifx + curR[i11]! * fx) * fy;
        nextG[dst] = (curG[i00]! * ifx + curG[i10]! * fx) * ify + (curG[i01]! * ifx + curG[i11]! * fx) * fy;
        nextB[dst] = (curB[i00]! * ifx + curB[i10]! * fx) * ify + (curB[i01]! * ifx + curB[i11]! * fx) * fy;
      }
    }
    const fineEdges = buildSameMaterialEdges(
      fine.masked, fine.guideR, fine.guideG, fine.guideB, fine.rg, fine.gb, fine.w, fine.h,
    );
    relaxPoissonSorRgb(nextR, nextG, nextB, fine.masked, fine.guideY, fineEdges.sameX, fineEdges.sameY, gradScale, bounds, fine.w, fine.h, lvl === 0 ? 22 : 28, 1.6);
    curR = nextR;
    curG = nextG;
    curB = nextB;
  }

  const outR = new Float32Array(cells);
  const outG = new Float32Array(cells);
  const outB = new Float32Array(cells);
  for (let i = 0; i < cells; i += 1) {
    outR[i] = masked[i] ? Math.exp(curR[i]!) : clR[i]!;
    outG[i] = masked[i] ? Math.exp(curG[i]!) : clG[i]!;
    outB[i] = masked[i] ? Math.exp(curB[i]!) : clB[i]!;
  }
  return { r: outR, g: outG, b: outB };
}

/**
 * Estimates the smooth per-channel local paper illumination `(L_R, L_G, L_B)` on a downsampled copy of `img`,
 * plus color and tone fractions used to pick the initial cleanup mode.
 */
export function estimatePageIllumination(img: RgbaImage): PageIlluminationField {
  const { width, height, data } = img;
  const scale = Math.min(1, ILLUM_MAX_EDGE / Math.max(width, height));
  const w = Math.max(4, Math.round(width * scale));
  const h = Math.max(4, Math.round(height * scale));
  const cells = w * h;

  const r = new Float32Array(cells);
  const g = new Float32Array(cells);
  const b = new Float32Array(cells);
  const cnt = new Float32Array(cells);

  const sx = Math.max(1, Math.floor(width / w / 4));
  const sy = Math.max(1, Math.floor(height / h / 4));
  for (let y = sy >> 1; y < height; y += sy) {
    const row = Math.min(h - 1, Math.floor((y * h) / height)) * w;
    const srcRow = y * width;
    for (let x = sx >> 1; x < width; x += sx) {
      const i = (srcRow + x) * 4;
      const c = row + Math.min(w - 1, Math.floor((x * w) / width));
      r[c]! += data[i]!;
      g[c]! += data[i + 1]!;
      b[c]! += data[i + 2]!;
      cnt[c]! += 1;
    }
  }
  for (let c = 0; c < cells; c += 1) {
    const n = cnt[c]!;
    if (n > 0) {
      const inv = 1 / n;
      r[c] = r[c]! * inv;
      g[c] = g[c]! * inv;
      b[c] = b[c]! * inv;
    } else {
      r[c] = 255;
      g[c] = 255;
      b[c] = 255;
    }
  }

  // Small morphological closing erases all text strokes, table lines, and receipt print while tracking sharp shadows.
  const rText = Math.max(3, Math.min(8, Math.round(Math.min(w, h) * 0.022)));
  const clR = minFilterSeparable(maxFilterSeparable(r, w, h, rText), w, h, rText);
  const clG = minFilterSeparable(maxFilterSeparable(g, w, h, rText), w, h, rText);
  const clB = minFilterSeparable(maxFilterSeparable(b, w, h, rText), w, h, rText);

  const clY = new Float32Array(cells);
  const rg = new Float32Array(cells);
  const gb = new Float32Array(cells);
  for (let i = 0; i < cells; i += 1) {
    const rv = clR[i]!;
    const gv = clG[i]!;
    const bv = clB[i]!;
    clY[i] = rv * RED + gv * GREEN + bv * BLUE;
    rg[i] = Math.log((rv + 10) / (gv + 10));
    gb[i] = Math.log((gv + 10) / (bv + 10));
  }

  // Estimate the page's lit bare-paper chromaticity from the top-luminance quartile (low local chroma first).
  const yCut = quantile(clY, 0.72);
  const litRg: number[] = [];
  const litGb: number[] = [];
  for (let i = 0; i < cells; i += 1) {
    if (clY[i]! >= yCut) {
      litRg.push(rg[i]!);
      litGb.push(gb[i]!);
    }
  }
  const paperRG = quantile(litRg, 0.5);
  const paperGB = quantile(litGb, 0.5);

  // Separate bare paper (including shadowed bare paper) from larger chromatic or dark surrounded ink/drawings.
  const surrY = fillSurrounded(clY, w, h);
  const masked = new Uint8Array(cells);
  let paperCells = 0;

  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      const dRg = rg[i]! - paperRG;
      const dGb = gb[i]! - paperGB;
      // Shadows shift slightly cool (negative dRg and negative dGb along the warm-cool diagonal); orthogonal color
      // (red/green/magenta/yellow/blue crayons and stamps) has strong chromatic deviation from paper.
      const warmCool = (dRg + dGb) * 0.7071;
      const ortho = (dRg - dGb) * 0.7071;
      const chromaErr = Math.hypot(
        warmCool < 0 ? warmCool * 0.55 : warmCool * 1.15,
        ortho * 1.35,
      );

      // Local edge steepness distinguishes sharp dark graphics from soft internal phone shadows.
      const gx = x > 0 && x + 1 < w ? Math.abs(clY[i + 1]! - clY[i - 1]!) * 0.5 : 0;
      const gy = y > 0 && y + 1 < h ? Math.abs(clY[i + w]! - clY[i - w]!) * 0.5 : 0;
      const gradY = Math.hypot(gx, gy);

      const darkSurrounded = surrY[i]! - clY[i]! > 42 && (clY[i]! < surrY[i]! * 0.45 || gradY > 11);
      if (chromaErr > 0.135 || darkSurrounded) {
        masked[i] = 1;
      } else {
        paperCells += 1;
      }
    }
  }

  let lumR: Float32Array;
  let lumG: Float32Array;
  let lumB: Float32Array;

  if (paperCells < cells * 0.08) {
    // Almost no uniform bare paper (e.g. a full-bleed photograph): use a wide smooth envelope so tones stay natural.
    const rWide = Math.max(8, Math.round(Math.min(w, h) * 0.14));
    lumR = boxBlurExtrapolated(minFilterSeparable(maxFilterSeparable(clR, w, h, rWide), w, h, rWide), w, h, 4);
    lumG = boxBlurExtrapolated(minFilterSeparable(maxFilterSeparable(clG, w, h, rWide), w, h, rWide), w, h, 4);
    lumB = boxBlurExtrapolated(minFilterSeparable(maxFilterSeparable(clB, w, h, rWide), w, h, rWide), w, h, 4);
  } else {
    // Dilate the ink mask by 2 cells so crayon/stamp edge fringe never bleeds into paper lighting.
    const dilated = new Uint8Array(cells);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        let hit = 0;
        for (let dy = -2; dy <= 2 && !hit; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          const nrow = ny * w;
          for (let dx = -2; dx <= 2; dx += 1) {
            const nx = x + dx;
            if (nx >= 0 && nx < w && masked[nrow + nx]) {
              hit = 1;
              break;
            }
          }
        }
        dilated[y * w + x] = hit;
      }
    }
    const { r: diffR, g: diffG, b: diffB } = diffuseRgbAcrossMasked(clR, clG, clB, dilated, rg, gb, w, h);
    const smoothR = Math.max(2, Math.round(Math.min(w, h) * 0.01));
    const baseR = boxBlurExtrapolated(diffR, w, h, smoothR);
    const baseG = boxBlurExtrapolated(diffG, w, h, smoothR);
    const baseB = boxBlurExtrapolated(diffB, w, h, smoothR);

    // Edge-aware guided refinement on bare paper lets the illumination field track crisp hand/phone shadow edges
    // without glowing halos, while masked colored regions keep the pure harmonic diffusion.
    const guideY = new Float32Array(cells);
    for (let i = 0; i < cells; i += 1) {
      guideY[i] = (diffR[i]! * RED + diffG[i]! * GREEN + diffB[i]! * BLUE) * (1 / 255);
    }
    const guidedBlur = (values: Float32Array) => boxBlurExtrapolated(values, w, h, Math.max(2, smoothR + 1));
    const gR = fitGuidedField(guideY, diffR, 0.0025, guidedBlur);
    const gG = fitGuidedField(guideY, diffG, 0.0025, guidedBlur);
    const gB = fitGuidedField(guideY, diffB, 0.0025, guidedBlur);
    lumR = new Float32Array(cells);
    lumG = new Float32Array(cells);
    lumB = new Float32Array(cells);
    for (let i = 0; i < cells; i += 1) {
      if (dilated[i]) {
        lumR[i] = baseR[i]!;
        lumG[i] = baseG[i]!;
        lumB[i] = baseB[i]!;
      } else {
        const gy = guideY[i]!;
        lumR[i] = gR.slopes[i]! * gy + gR.bases[i]!;
        lumG[i] = gG.slopes[i]! * gy + gG.bases[i]!;
        lumB[i] = gB.slopes[i]! * gy + gB.bases[i]!;
      }
    }
  }

  // Clamp illumination floor so extreme black pockets never divide by zero.
  for (let i = 0; i < cells; i += 1) {
    lumR[i] = Math.max(24, lumR[i]!);
    lumG[i] = Math.max(24, lumG[i]!);
    lumB[i] = Math.max(24, lumB[i]!);
  }

  // Refine narrow edge-to-edge paper fold creases (horizontal or vertical) bridged by morphological closing.
  // Requires a narrow, peaked trough flanked immediately by clean paper on both sides so flat gray banners, table
  // headers, and borders stay intact, and uses smooth gates + 1D smoothing to avoid row-to-row jumps.
  if (paperCells >= cells * 0.25 && w >= 24 && h >= 24) {
    const isNeutralPaper = new Uint8Array(cells);
    const ratioY = new Float32Array(cells);
    for (let i = 0; i < cells; i += 1) {
      const dRg = Math.log((r[i]! + 10) / (g[i]! + 10)) - paperRG;
      const dGb = Math.log((g[i]! + 10) / (b[i]! + 10)) - paperGB;
      const warmCool = (dRg + dGb) * 0.7071;
      const ortho = (dRg - dGb) * 0.7071;
      const chromaErr = Math.hypot(warmCool < 0 ? warmCool * 0.55 : warmCool * 1.15, ortho * 1.35);
      const rawY = r[i]! * RED + g[i]! * GREEN + b[i]! * BLUE;
      const estY = lumR[i]! * RED + lumG[i]! * GREEN + lumB[i]! * BLUE;
      ratioY[i] = rawY / Math.max(24, estY);
      if (chromaErr <= 0.135) isNeutralPaper[i] = 1;
    }

    const applyCreaseAxis = (horizontal: boolean, updateRatio: boolean): void => {
      const axisLen = horizontal ? h : w;
      const crossLen = horizontal ? w : h;
      const margin = Math.max(3, Math.floor(crossLen * 0.12));
      const pAll = new Float32Array(axisLen).fill(1);
      const localWeight = new Float32Array(axisLen);

      for (let a = 0; a < axisLen; a += 1) {
        const all: number[] = [];
        const startM: number[] = [];
        const endM: number[] = [];
        for (let c = 0; c < crossLen; c += 1) {
          const idx = horizontal ? a * w + c : c * w + a;
          if (!isNeutralPaper[idx]) continue;
          const rv = ratioY[idx]!;
          all.push(rv);
          if (c < margin) startM.push(rv);
          if (c >= crossLen - margin) endM.push(rv);
        }
        if (all.length === 0 || startM.length < 2 || endM.length < 2) continue;
        const pa = quantile(all, 0.75);
        const ps = quantile(startM, 0.75);
        const pe = quantile(endM, 0.75);
        pAll[a] = pa;
        const wDepth = 1 - smoothstep(0.925, 0.965, pa);
        const wFloor = smoothstep(0.40, 0.52, pa);
        const wStart = 1 - smoothstep(0.925, 0.965, ps);
        const wEnd = 1 - smoothstep(0.925, 0.965, pe);
        const wSym = 1 - smoothstep(0.12, 0.22, Math.abs(ps - pe));
        const wCov = smoothstep(0.40, 0.52, all.length / crossLen);
        localWeight[a] = wDepth * wFloor * wStart * wEnd * wSym * wCov;
      }

      const rawFactor = new Float32Array(axisLen).fill(1);
      const flankWin = Math.max(3, Math.round(axisLen * 0.025));
      let a = 0;
      while (a < axisLen) {
        if (pAll[a]! >= 0.975) { a += 1; continue; }
        let b = a;
        while (b + 1 < axisLen && pAll[b + 1]! < 0.975) b += 1;
        const runLen = b - a + 1;
        // Reject bands touching either edge (page headers/footers/borders) and broad flat banners.
        if (a > 0 && b < axisLen - 1) {
          let flankBefore = 0;
          for (let k = Math.max(0, a - flankWin); k < a; k += 1) flankBefore = Math.max(flankBefore, pAll[k]!);
          let flankAfter = 0;
          for (let k = b + 1; k <= Math.min(axisLen - 1, b + flankWin); k += 1) flankAfter = Math.max(flankAfter, pAll[k]!);
          let sumDepth = 0;
          let maxDepth = 0;
          for (let k = a; k <= b; k += 1) {
            const d = Math.max(0, 1 - pAll[k]!);
            sumDepth += d;
            if (d > maxDepth) maxDepth = d;
          }
          const fillRatio = maxDepth > 1e-4 ? (sumDepth / runLen) / maxDepth : 1;
          const wFlanks = smoothstep(0.94, 0.985, Math.min(flankBefore, flankAfter));
          const wWidth = 1 - smoothstep(axisLen * 0.038, axisLen * 0.055, runLen);
          const wShape = 1 - smoothstep(0.68, 0.78, fillRatio);
          const wRun = wFlanks * wWidth * wShape;
          if (wRun > 1e-4) {
            for (let k = a; k <= b; k += 1) {
              const blend = localWeight[k]! * wRun;
              rawFactor[k] = 1 - blend * (1 - pAll[k]!);
            }
          }
        }
        a = b + 1;
      }

      // Light 1-2-1 smoothing across neighboring lines prevents single-row light/dark jumps.
      const factor = new Float32Array(axisLen);
      for (let k = 0; k < axisLen; k += 1) {
        const prev = k > 0 ? rawFactor[k - 1]! : 1;
        const curr = rawFactor[k]!;
        const next = k + 1 < axisLen ? rawFactor[k + 1]! : 1;
        factor[k] = 0.25 * prev + 0.5 * curr + 0.25 * next;
      }

      for (let k = 0; k < axisLen; k += 1) {
        const f = factor[k]!;
        if (f >= 0.999) continue;
        for (let c = 0; c < crossLen; c += 1) {
          const idx = horizontal ? k * w + c : c * w + k;
          lumR[idx] = Math.max(24, lumR[idx]! * f);
          lumG[idx] = Math.max(24, lumG[idx]! * f);
          lumB[idx] = Math.max(24, lumB[idx]! * f);
          if (updateRatio) ratioY[idx] = ratioY[idx]! / f;
        }
      }
    };

    applyCreaseAxis(true, true);
    applyCreaseAxis(false, false);
  }

  // Measure normalized content fractions on the downsampled copy to guide automatic mode choice.
  // Use morphologically closed luminance (`clY`) for `midGrayFraction` so thin text strokes (including dense or pale
  // receipts) never inflate mid-gray via downsampling blur, while genuine shaded grayscale sketches/photos do.
  let paperCount = 0;
  let strongColorCount = 0;
  let mediumColorCount = 0;
  let midGrayCount = 0;
  for (let i = 0; i < cells; i += 1) {
    const nr = Math.min(1.15, r[i]! / lumR[i]!);
    const ng = Math.min(1.15, g[i]! / lumG[i]!);
    const nb = Math.min(1.15, b[i]! / lumB[i]!);
    const ny = nr * RED + ng * GREEN + nb * BLUE;
    const chroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
    if (ny >= 0.8 && chroma < 0.12) paperCount += 1;
    if (chroma >= 0.16 && ny < 0.96) strongColorCount += 1;
    if (chroma >= 0.105 && ny < 0.94) mediumColorCount += 1;
    const cnr = Math.min(1.15, clR[i]! / lumR[i]!);
    const cng = Math.min(1.15, clG[i]! / lumG[i]!);
    const cnb = Math.min(1.15, clB[i]! / lumB[i]!);
    const cny = cnr * RED + cng * GREEN + cnb * BLUE;
    const cChroma = Math.max(cnr, cng, cnb) - Math.min(cnr, cng, cnb);
    if (cChroma < 0.095 && cny >= 0.25 && cny <= 0.78) midGrayCount += 1;
  }

  return {
    width: w,
    height: h,
    r: lumR,
    g: lumG,
    b: lumB,
    paperFraction: paperCount / cells,
    strongColorFraction: strongColorCount / cells,
    mediumColorFraction: mediumColorCount / cells,
    midGrayFraction: midGrayCount / cells,
  };
}

/** Chooses the initial cleanup mode that fits what was photographed: drawings, stamps, and colored markers stay Color. */
export function detectPageMode(img: RgbaImage, field?: PageIlluminationField): CleanPageMode {
  const f = field ?? estimatePageIllumination(img);
  if (f.paperFraction < 0.22) return 'photo';
  if (f.strongColorFraction >= 0.002 || f.mediumColorFraction >= 0.011) return 'color';

  // Full-resolution stride check catches thin colored whiteboard markers, ballpoint signatures, or fine red stamps
  // whose chroma gets diluted when box-averaged into the 288 px illumination grid.
  const { width, height, data } = img;
  if (width >= 16 && height >= 16) {
    const stride = Math.max(1, Math.round(Math.sqrt((width * height) / 18000)));
    let total = 0;
    let vividInk = 0;
    let mediumInk = 0;
    for (let y = stride >> 1; y < height; y += stride) {
      const iy = Math.min(f.height - 1, Math.floor((y * f.height) / height)) * f.width;
      const rowOff = y * width * 4;
      for (let x = stride >> 1; x < width; x += stride) {
        const c = iy + Math.min(f.width - 1, Math.floor((x * f.width) / width));
        const idx = rowOff + x * 4;
        const nr = Math.min(1.15, data[idx]! / f.r[c]!);
        const ng = Math.min(1.15, data[idx + 1]! / f.g[c]!);
        const nb = Math.min(1.15, data[idx + 2]! / f.b[c]!);
        const ny = nr * RED + ng * GREEN + nb * BLUE;
        const chroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
        total += 1;
        if (ny < 0.9 && chroma >= 0.22) vividInk += 1;
        if (ny < 0.88 && chroma >= 0.145) mediumInk += 1;
      }
    }
    if (total > 0 && (vividInk / total >= 0.0012 || mediumInk / total >= 0.008)) {
      return 'color';
    }
  }

  if (f.midGrayFraction >= 0.12) return 'gray';
  return 'bw';
}

function loadIllumRow(
  illum: PageIlluminationField,
  fullHeight: number,
  y: number,
  rowLR: Float32Array,
  rowLG: Float32Array,
  rowLB: Float32Array,
): void {
  const { width: iw, height: ih, r: iR, g: iG, b: iB } = illum;
  if (ih <= 1) {
    rowLR.set(iR.subarray(0, iw));
    rowLG.set(iG.subarray(0, iw));
    rowLB.set(iB.subarray(0, iw));
    return;
  }
  const at = Math.min(ih - 1, Math.max(0, ((y + 0.5) * ih) / fullHeight - 0.5));
  const y0 = Math.min(ih - 2, Math.floor(at));
  const fy = at - y0;
  const ify = 1 - fy;
  const top = y0 * iw;
  const bot = top + iw;
  for (let cx = 0; cx < iw; cx += 1) {
    rowLR[cx] = iR[top + cx]! * ify + iR[bot + cx]! * fy;
    rowLG[cx] = iG[top + cx]! * ify + iG[bot + cx]! * fy;
    rowLB[cx] = iB[top + cx]! * ify + iB[bot + cx]! * fy;
  }
}

function normalizedLumaAt(data: Uint8ClampedArray, offset: number, invL: number): number {
  return (data[offset]! * RED + data[offset + 1]! * GREEN + data[offset + 2]! * BLUE) * invL;
}

/** Samples a warped page against its illumination field to compute adaptive white- and black-point thresholds. */
export function analyzePageTone(warped: RgbaImage, illum: PageIlluminationField): PageToneProfile {
  const { width, height, data } = warped;
  const { width: iw } = illum;
  const { left, frac } = buildHorizontalTaps(width, iw);
  const rowLR = new Float32Array(iw);
  const rowLG = new Float32Array(iw);
  const rowLB = new Float32Array(iw);

  // Sample ~32,000 interior pixels (skipping a 2% border so tiny corner overhang onto a dark table never skews ink stats)
  // to adapt white-point (paper grain / show-through) and black-point (pale receipts vs bold ink).
  const stride = Math.max(1, Math.round(Math.sqrt((width * height) / 32000)));
  const marginX = Math.min(16, Math.floor(width * 0.02));
  const marginY = Math.min(16, Math.floor(height * 0.02));
  const paperDevs: number[] = [];
  const inkLumas: number[] = [];
  const strongInkLumas: number[] = [];
  for (let y = marginY + (stride >> 1); y < height - marginY; y += stride) {
    loadIllumRow(illum, height, y, rowLR, rowLG, rowLB);
    const rowOff = y * width * 4;
    for (let x = marginX + (stride >> 1); x < width - marginX; x += stride) {
      const c = left[x]!;
      const f = frac[x]!;
      const invF = 1 - f;
      const lr = rowLR[c]! * invF + rowLR[c + 1]! * f;
      const lg = rowLG[c]! * invF + rowLG[c + 1]! * f;
      const lb = rowLB[c]! * invF + rowLB[c + 1]! * f;
      const idx = rowOff + x * 4;
      const nr = data[idx]! / lr;
      const ng = data[idx + 1]! / lg;
      const nb = data[idx + 2]! / lb;
      const ny = nr * RED + ng * GREEN + nb * BLUE;
      const chroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
      if (ny >= 0.92 && chroma < 0.085) {
        paperDevs.push(Math.abs(1 - Math.min(1.06, ny)));
      } else if (ny < 0.9) {
        inkLumas.push(ny);
        // Separate clear ink strokes (< 0.83) from faint backside show-through (0.83–0.90) so show-through on a
        // dark-ink letter never fools preview or full-res tone analysis into treating the page as a pale receipt.
        if (ny < 0.83) strongInkLumas.push(ny);
      }
    }
  }

  const paperMad = paperDevs.length > 32 ? quantile(paperDevs, 0.5) : 0.018;
  const inkSource = strongInkLumas.length > 24 ? strongInkLumas : inkLumas;
  const inkDark = inkSource.length > 24 ? quantile(inkSource, 0.05) : 0.14;
  const inkLow = inkSource.length > 24 ? quantile(inkSource, 0.15) : 0.22;
  const inkMed = inkLumas.length > 24 ? quantile(inkLumas, 0.5) : 0.45;
  const strongMed = inkSource.length > 24 ? quantile(inkSource, 0.5) : inkMed;
  // Dark-ink letters keep their darkest 5% of ink well below 0.43 even at 960 px preview resolution, whereas genuine
  // pale thermal receipts sit above 0.48 everywhere; checking both stops heavy show-through from flipping preview tone.
  const isPalePrint = inkDark > 0.43 && (inkLow > 0.44 || (inkLow > 0.36 && strongMed > 0.68));

  // Base white threshold clears paper grain and faint backside show-through; raised for pale thermal receipts so thin 7pt ink holds.
  let whitePoint = Math.max(0.84, Math.min(0.915, 0.908 - Math.min(0.055, paperMad * 1.55)));
  if (isPalePrint) {
    whitePoint = Math.min(0.96, Math.max(0.94, Math.max(whitePoint, inkMed + 0.14)));
  } else if (inkLow < 0.34) {
    // Bold dark writing leaves ample room above ink strokes to sweep away thin-page backside show-through cleanly.
    whitePoint = Math.min(whitePoint, 0.872);
  }

  const blackPointColor = isPalePrint ? Math.min(0.36, (inkLow - 0.22) * 0.68) : 0.055;
  const blackPointGray = isPalePrint ? Math.min(0.4, (inkLow - 0.2) * 0.74) : 0.065;
  const blackPointBw = Math.min(
    whitePoint - 0.12,
    Math.max(0.16, isPalePrint ? Math.max(inkLow * 0.86, inkMed * 0.7) : inkLow * 0.85 + 0.03),
  );

  return { whitePoint, blackPointColor, blackPointGray, blackPointBw, isPalePrint };
}

/**
 * Cleans up a perspective-flattened page (or a sub-rectangle `region` of it for 1:1 100% previews) in the chosen mode.
 *
 * Designed for 12 MP+ pages well under a second: uses precomputed bilinear horizontal taps and per-row vertical blends
 * of the 288 px illumination field, zero-allocation isolated-speck suppression inside shadowed paper, and local
 * stroke-bridge protection in Black on White so thin 7-point pale strokes stay continuous without white holes.
 */
export function cleanWarpedPage(
  warped: RgbaImage,
  mode: CleanPageMode,
  field?: PageIlluminationField,
  onProgress?: (fraction: number) => void,
  region?: CleanPageRegionOptions,
): RgbaImage {
  const { width, height, data } = warped;
  if (mode === 'photo' || width < 2 || height < 2) {
    onProgress?.(1);
    return { width, height, data: new Uint8ClampedArray(data) };
  }

  const illum = field ?? estimatePageIllumination(warped);
  const { width: iw } = illum;
  const fullW = region ? region.fullWidth : width;
  const fullH = region ? region.fullHeight : height;
  const offX = region ? region.x : 0;
  const offY = region ? region.y : 0;

  let left: Int32Array;
  let frac: Float32Array;
  if (region) {
    left = new Int32Array(width);
    frac = new Float32Array(width);
    if (iw > 1) {
      for (let x = 0; x < width; x += 1) {
        const at = Math.min(iw - 1, Math.max(0, ((offX + x + 0.5) * iw) / fullW - 0.5));
        const x0 = Math.min(iw - 2, Math.floor(at));
        left[x] = x0;
        frac[x] = at - x0;
      }
    }
  } else {
    ({ left, frac } = buildHorizontalTaps(width, iw));
  }

  const rowLR = new Float32Array(iw);
  const rowLG = new Float32Array(iw);
  const rowLB = new Float32Array(iw);

  const tone = region ? region.tone : analyzePageTone(warped, illum);
  const { whitePoint, blackPointColor, blackPointGray, blackPointBw, isPalePrint } = tone;

  const out = new Uint8ClampedArray(width * height * 4);
  const rowBytes = width * 4;
  const progressStep = Math.max(64, Math.floor(height / 16));
  const invSpanGray = 1 / Math.max(0.08, whitePoint - blackPointGray);
  const invSpanBw = 1 / Math.max(0.08, whitePoint - blackPointBw);
  const bwGamma = isPalePrint ? 1.8 : 1.32;

  for (let y = 0; y < height; y += 1) {
    if (onProgress && y % progressStep === 0) onProgress(y / height);
    loadIllumRow(illum, fullH, offY + y, rowLR, rowLG, rowLB);
    const rowOff = y * rowBytes;
    const hasTop = y > 0;
    const hasBot = y + 1 < height;

    for (let x = 0; x < width; x += 1) {
      const c = left[x]!;
      const f = frac[x]!;
      const invF = 1 - f;
      const lr = rowLR[c]! * invF + rowLR[c + 1]! * f;
      const lg = rowLG[c]! * invF + rowLG[c + 1]! * f;
      const lb = rowLB[c]! * invF + rowLB[c + 1]! * f;
      const idx = rowOff + x * 4;

      let nr = data[idx]! / lr;
      let ng = data[idx + 1]! / lg;
      let nb = data[idx + 2]! / lb;
      let ny = nr * RED + ng * GREEN + nb * BLUE;
      const maxC = nr > ng ? (nr > nb ? nr : nb) : (ng > nb ? ng : nb);
      const minC = nr < ng ? (nr < nb ? nr : nb) : (ng < nb ? ng : nb);
      const chroma = maxC - minC;

      // Inside shadows (where dividing by L amplifies sensor noise), suppress ONLY isolated 1-pixel noise specks
      // surrounded on all 4 cardinal sides (and at least 7 of 8 neighbors) by bright paper — never stroke tips or corners.
      const lumY = lr * RED + lg * GREEN + lb * BLUE;
      const inShadow = lumY < 176;
      if (inShadow && ny < whitePoint && ny > whitePoint - 0.18 && chroma < 0.095 && hasTop && hasBot && x > 0 && x + 1 < width) {
        const invL = 1 / lumY;
        const nL = normalizedLumaAt(data, idx - 4, invL);
        const nR = normalizedLumaAt(data, idx + 4, invL);
        const nT = normalizedLumaAt(data, idx - rowBytes, invL);
        const nB = normalizedLumaAt(data, idx + rowBytes, invL);
        const cardThresh = whitePoint - 0.04;
        if (nL >= cardThresh && nR >= cardThresh && nT >= cardThresh && nB >= cardThresh) {
          const diagBright =
            (normalizedLumaAt(data, idx - rowBytes - 4, invL) >= cardThresh ? 1 : 0)
            + (normalizedLumaAt(data, idx - rowBytes + 4, invL) >= cardThresh ? 1 : 0)
            + (normalizedLumaAt(data, idx + rowBytes - 4, invL) >= cardThresh ? 1 : 0)
            + (normalizedLumaAt(data, idx + rowBytes + 4, invL) >= cardThresh ? 1 : 0);
          if (diagBright >= 3) {
            const avgN = (nL + nR + nT + nB) * 0.25;
            const lift = avgN > ny ? avgN / Math.max(0.05, ny) : 1;
            nr *= lift;
            ng *= lift;
            nb *= lift;
            ny = avgN;
          }
        }
      }

      if (mode === 'bw') {
        let localWp = whitePoint;
        let effNy = ny;
        // Protect thin 1-pixel antialiased stems (especially pale 7pt receipts) from noise-driven white holes:
        // when opposite neighbors or adjacent ink pixels continue a stroke through this pixel, keep it connected.
        if (ny >= whitePoint - 0.09 && ny < whitePoint + 0.045 && hasTop && hasBot && x > 0 && x + 1 < width) {
          const invL = 1 / lumY;
          const nL = normalizedLumaAt(data, idx - 4, invL);
          const nR = normalizedLumaAt(data, idx + 4, invL);
          const nT = normalizedLumaAt(data, idx - rowBytes, invL);
          const nB = normalizedLumaAt(data, idx + rowBytes, invL);
          const nTL = normalizedLumaAt(data, idx - rowBytes - 4, invL);
          const nTR = normalizedLumaAt(data, idx - rowBytes + 4, invL);
          const nBL = normalizedLumaAt(data, idx + rowBytes - 4, invL);
          const nBR = normalizedLumaAt(data, idx + rowBytes + 4, invL);

          const bridgeCut = whitePoint - 0.025;
          let bestBridge = 2;
          if (nT < bridgeCut && nB < bridgeCut) bestBridge = Math.min(bestBridge, (nT + nB) * 0.5);
          if (nL < bridgeCut && nR < bridgeCut) bestBridge = Math.min(bestBridge, (nL + nR) * 0.5);
          if (nTL < bridgeCut && nBR < bridgeCut) bestBridge = Math.min(bestBridge, (nTL + nBR) * 0.5);
          if (nTR < bridgeCut && nBL < bridgeCut) bestBridge = Math.min(bestBridge, (nTR + nBL) * 0.5);

          const inkCut = whitePoint - 0.05;
          const inkNeighbors =
            (nL < inkCut ? 1 : 0) + (nR < inkCut ? 1 : 0) + (nT < inkCut ? 1 : 0) + (nB < inkCut ? 1 : 0)
            + (nTL < inkCut ? 1 : 0) + (nTR < inkCut ? 1 : 0) + (nBL < inkCut ? 1 : 0) + (nBR < inkCut ? 1 : 0);

          if (bestBridge < 1.5) {
            localWp = Math.min(0.992, whitePoint + 0.042);
            effNy = Math.min(ny, ny * 0.62 + bestBridge * 0.38);
          } else if (inkNeighbors >= 2) {
            localWp = Math.min(0.988, whitePoint + 0.032);
          }
        }

        if (effNy >= localWp) {
          out[idx] = 255;
          out[idx + 1] = 255;
          out[idx + 2] = 255;
          out[idx + 3] = 255;
          continue;
        }
        const invLocalSpan = localWp === whitePoint ? invSpanBw : 1 / Math.max(0.08, localWp - blackPointBw);
        const t = Math.max(0, Math.min(1, (effNy - blackPointBw) * invLocalSpan));
        // Single monotone power curve darkens pale 7pt ink cleanly without the upper-midtone smoothstep cliff that pits strokes.
        const v = Math.pow(t, bwGamma) * 255 + 0.5;
        out[idx] = v;
        out[idx + 1] = v;
        out[idx + 2] = v;
        out[idx + 3] = 255;
        continue;
      }

      if (mode === 'gray') {
        if (ny >= whitePoint) {
          out[idx] = 255;
          out[idx + 1] = 255;
          out[idx + 2] = 255;
          out[idx + 3] = 255;
          continue;
        }
        const t = Math.max(0, Math.min(1, (ny - blackPointGray) * invSpanGray));
        const shoulder = smoothstep(0.76, 1, t);
        const curve = Math.pow(t, 1.24) * (1 - 0.35 * shoulder) + t * (0.35 * shoulder);
        const v = curve * 255 + 0.5;
        out[idx] = v;
        out[idx + 1] = v;
        out[idx + 2] = v;
        out[idx + 3] = 255;
        continue;
      }

      // Color mode: spotless neutral white paper, crisp dark ink, vivid stamps/markers/crayons.
      const colorGuard = smoothstep(0.055, 0.165, chroma);
      // Inside deep shadows on dark-ink pages, amplified noise + show-through sit slightly lower in `ny`; lower
      // only the achromatic white point by up to 0.016 so shadowed white margins match lit ones without affecting colors.
      const shadowPaperBoost = !isPalePrint ? 0.016 * (1 - colorGuard) * smoothstep(172, 115, lumY) : 0;
      const wp = whitePoint - shadowPaperBoost + colorGuard * (0.985 - whitePoint);
      if (ny >= wp && colorGuard < 0.02) {
        out[idx] = 255;
        out[idx + 1] = 255;
        out[idx + 2] = 255;
        out[idx + 3] = 255;
        continue;
      }

      const bp = blackPointColor * (1 - 0.65 * colorGuard);
      const invSpan = 1 / Math.max(0.08, wp - bp);
      const t = Math.max(0, Math.min(1, (ny - bp) * invSpan));
      // Darken neutral ink crisply while keeping midtone crayon/marker drawings faithful.
      const gamma = 1.22 - 0.16 * colorGuard;
      const shoulder = smoothstep(0.78, 1, t) * (1 - 0.6 * colorGuard);
      const yOut = Math.pow(t, gamma) * (1 - 0.32 * shoulder) + t * (0.32 * shoulder);

      const scaleY = ny > 1e-4 ? yOut / ny : 0;
      const satBoost = 1 + 0.14 * colorGuard;
      // Neutralize faint residual paper tint on near-white achromatic pixels.
      const paperDesat = (1 - colorGuard) * smoothstep(wp - 0.12, wp, ny);
      const sat = satBoost * (1 - paperDesat);

      const sr = yOut + (nr * scaleY - yOut) * sat;
      const sg = yOut + (ng * scaleY - yOut) * sat;
      const sb = yOut + (nb * scaleY - yOut) * sat;

      out[idx] = Math.max(0, Math.min(255, sr * 255 + 0.5));
      out[idx + 1] = Math.max(0, Math.min(255, sg * 255 + 0.5));
      out[idx + 2] = Math.max(0, Math.min(255, sb * 255 + 0.5));
      out[idx + 3] = 255;
    }
  }

  onProgress?.(1);
  return { width, height, data: out };
}
