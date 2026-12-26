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

export type CleanPageMode = 'color' | 'gray' | 'bw' | 'photo';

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

/** Runs in-place SOR harmonic relaxation on masked cells while keeping known bare-paper cells fixed. */
function relaxSor(out: Float32Array, masked: Uint8Array, w: number, h: number, iterations: number, omega = 1.68): void {
  for (let iter = 0; iter < iterations; iter += 1) {
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      for (let x = 0; x < w; x += 1) {
        const c = row + x;
        if (!masked[c]) continue;
        let sum = 0;
        let n = 0;
        if (x > 0) { sum += out[c - 1]!; n += 1; }
        if (x + 1 < w) { sum += out[c + 1]!; n += 1; }
        if (y > 0) { sum += out[c - w]!; n += 1; }
        if (y + 1 < h) { sum += out[c + w]!; n += 1; }
        if (n > 0) {
          out[c] = out[c]! + omega * (sum / n - out[c]!);
        }
      }
    }
  }
}

/**
 * Harmonically fills `field` across cells where `masked[i] === 1` from the surrounding unmasked paper cells.
 * Solves coarse-to-fine across a 2× pyramid down to `<= 20 px` so shadows bridge wide colored drawings (100+ cells)
 * smoothly to equilibrium instead of leaving opposing seed-front seams.
 */
function diffuseAcrossMasked(field: Float32Array, masked: Uint8Array, w: number, h: number): Float32Array {
  let hasMasked = false;
  let hasKnown = false;
  for (let i = 0; i < masked.length; i += 1) {
    if (masked[i]) hasMasked = true;
    else hasKnown = true;
  }
  if (!hasMasked || !hasKnown) return field.slice();

  interface PyramidLevel {
    readonly w: number;
    readonly h: number;
    readonly field: Float32Array;
    readonly masked: Uint8Array;
  }
  const levels: PyramidLevel[] = [{ w, h, field, masked }];
  while (Math.max(levels[levels.length - 1]!.w, levels[levels.length - 1]!.h) > 20) {
    const prev = levels[levels.length - 1]!;
    const nw = Math.max(4, Math.ceil(prev.w * 0.5));
    const nh = Math.max(4, Math.ceil(prev.h * 0.5));
    const nf = new Float32Array(nw * nh);
    const nm = new Uint8Array(nw * nh);
    for (let y = 0; y < nh; y += 1) {
      const y0 = y * 2;
      const y1 = Math.min(prev.h - 1, y0 + 1);
      for (let x = 0; x < nw; x += 1) {
        const x0 = x * 2;
        const x1 = Math.min(prev.w - 1, x0 + 1);
        let sum = 0;
        let knownCount = 0;
        for (let py = y0; py <= y1; py += 1) {
          const row = py * prev.w;
          for (let px = x0; px <= x1; px += 1) {
            const idx = row + px;
            if (!prev.masked[idx]) {
              sum += prev.field[idx]!;
              knownCount += 1;
            }
          }
        }
        const dst = y * nw + x;
        if (knownCount > 0) {
          nf[dst] = sum / knownCount;
          nm[dst] = 0;
        } else {
          nm[dst] = 1;
        }
      }
    }
    levels.push({ w: nw, h: nh, field: nf, masked: nm });
  }

  // Seed coarsest grid from known paper cells, then relax to full harmonic convergence.
  const coarsest = levels[levels.length - 1]!;
  let cur = coarsest.field.slice();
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
        let sum = 0;
        let n = 0;
        if (x > 0 && known[c - 1]) { sum += cur[c - 1]!; n += 1; }
        if (x + 1 < coarsest.w && known[c + 1]) { sum += cur[c + 1]!; n += 1; }
        if (y > 0 && known[c - coarsest.w]) { sum += cur[c - coarsest.w]!; n += 1; }
        if (y + 1 < coarsest.h && known[c + coarsest.w]) { sum += cur[c + coarsest.w]!; n += 1; }
        if (n > 0) {
          cur[c] = sum / n;
          known[c] = 1;
        } else {
          remaining = true;
        }
      }
    }
    if (!remaining) break;
  }
  relaxSor(cur, coarsest.masked, coarsest.w, coarsest.h, 80, 1.55);

  // Prolongate coarse -> fine via bilinear interpolation on masked cells, anchored to known cells, then relax.
  for (let lvl = levels.length - 2; lvl >= 0; lvl -= 1) {
    const fine = levels[lvl]!;
    const coarse = levels[lvl + 1]!;
    const next = fine.field.slice();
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
        const v0 = cur[row0 + x0]! * (1 - fx) + cur[row0 + x1]! * fx;
        const v1 = cur[row1 + x0]! * (1 - fx) + cur[row1 + x1]! * fx;
        next[dst] = v0 * ify + v1 * fy;
      }
    }
    relaxSor(next, fine.masked, fine.w, fine.h, lvl === 0 ? 32 : 40, 1.68);
    cur = next;
  }
  return cur;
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
    const diffR = diffuseAcrossMasked(clR, dilated, w, h);
    const diffG = diffuseAcrossMasked(clG, dilated, w, h);
    const diffB = diffuseAcrossMasked(clB, dilated, w, h);
    const smoothR = Math.max(2, Math.round(Math.min(w, h) * 0.012));
    const baseR = boxBlurExtrapolated(boxBlurExtrapolated(diffR, w, h, smoothR), w, h, smoothR);
    const baseG = boxBlurExtrapolated(boxBlurExtrapolated(diffG, w, h, smoothR), w, h, smoothR);
    const baseB = boxBlurExtrapolated(boxBlurExtrapolated(diffB, w, h, smoothR), w, h, smoothR);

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

  // Measure normalized content fractions on the downsampled copy to guide automatic mode choice.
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
    if (chroma < 0.095 && ny >= 0.28 && ny <= 0.78) midGrayCount += 1;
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

  if (f.midGrayFraction >= 0.14) return 'gray';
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

  // Sample ~32,000 pixels to adapt white-point (paper grain / show-through) and black-point (pale receipts vs bold ink).
  const stride = Math.max(1, Math.round(Math.sqrt((width * height) / 32000)));
  const paperDevs: number[] = [];
  const inkLumas: number[] = [];
  for (let y = stride >> 1; y < height; y += stride) {
    loadIllumRow(illum, height, y, rowLR, rowLG, rowLB);
    const rowOff = y * width * 4;
    for (let x = stride >> 1; x < width; x += stride) {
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
      }
    }
  }

  const paperMad = paperDevs.length > 32 ? quantile(paperDevs, 0.5) : 0.018;
  const inkLow = inkLumas.length > 24 ? quantile(inkLumas, 0.15) : 0.22;
  const inkMed = inkLumas.length > 24 ? quantile(inkLumas, 0.5) : 0.45;
  const isPalePrint = inkLow > 0.44 || (inkLow > 0.36 && inkMed > 0.68);

  // Base white threshold clears paper grain and faint backside show-through; raised for pale thermal receipts so thin 7pt ink holds.
  let whitePoint = Math.max(0.84, Math.min(0.915, 0.908 - Math.min(0.055, paperMad * 1.55)));
  if (isPalePrint) {
    whitePoint = Math.min(0.96, Math.max(0.94, Math.max(whitePoint, inkMed + 0.14)));
  } else if (inkLow < 0.34) {
    // Bold dark writing leaves ample room above ink strokes to sweep away thin-page backside show-through cleanly.
    whitePoint = Math.min(whitePoint, 0.888);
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
      const wp = whitePoint + colorGuard * (0.985 - whitePoint);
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
