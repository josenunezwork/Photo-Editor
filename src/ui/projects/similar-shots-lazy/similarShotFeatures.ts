export const SIMILAR_SHOT_FEATURE_VERSION = 5;
export const SIMILAR_GRID_SIDE = 24;
export const SIMILAR_GRID_LEN = SIMILAR_GRID_SIDE * SIMILAR_GRID_SIDE;

export interface ShotPixels { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

export interface SimilarShotFeature {
  readonly version: number;
  readonly aspectRatio: number;
  readonly lumaGrid: readonly number[];
  readonly chromaA: readonly number[];
  readonly chromaB: readonly number[];
  readonly edgeGrid: readonly number[];
  readonly fgWeight: readonly number[];
  readonly meanA: number;
  readonly meanB: number;
  readonly subjectX: number;
  readonly subjectY: number;
  readonly subjectSharpness: number;
  readonly noise: number;
  readonly highlightsClipped: number;
  readonly subjectHighlightsClipped: number;
  readonly shadowsClipped: number;
  readonly subjectShadowsClipped: number;
  readonly subjectLumaMean: number;
  readonly lumaContrast: number;
  readonly borderCutScore: number;
  readonly tiltDegrees: number;
  readonly tiltConfidence: number;
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const quant = (v: number, s: number) => clamp(Math.round(v * s), -127, 127);
const median = (vals: readonly number[]) => (vals.length ? [...vals].sort((a, b) => a - b)[vals.length >> 1]! : 0);

function smooth(src: Float32Array, w: number, h: number, passes = 1): Float32Array {
  let cur = src;
  for (let p = 0; p < passes; p++) {
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0, r = y * w; x < w; x++) tmp[r + x] = 0.25 * cur[r + Math.max(0, x - 1)]! + 0.5 * cur[r + x]! + 0.25 * cur[r + Math.min(w - 1, x + 1)]!;
    for (let y = 0; y < h; y++) for (let x = 0, rm = Math.max(0, y - 1) * w, rc = y * w, rp = Math.min(h - 1, y + 1) * w; x < w; x++) out[rc + x] = 0.25 * tmp[rm + x]! + 0.5 * tmp[rc + x]! + 0.25 * tmp[rp + x]!;
    cur = out;
  }
  return cur;
}

function sobel(img: Float32Array, w: number, h: number): [Float32Array, Float32Array] {
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1, rm = (y - 1) * w, rc = y * w, rp = (y + 1) * w; x < w - 1; x++) {
    gx[rc + x] = (-img[rm + x - 1]! + img[rm + x + 1]! - 2 * img[rc + x - 1]! + 2 * img[rc + x + 1]! - img[rp + x - 1]! + img[rp + x + 1]!) * 0.25;
    gy[rc + x] = (-img[rm + x - 1]! - 2 * img[rm + x]! - img[rm + x + 1]! + img[rp + x - 1]! + 2 * img[rp + x]! + img[rp + x + 1]!) * 0.25;
  }
  return [gx, gy];
}

function quantile(hist: Uint32Array, total: number, frac: number): number {
  if (total <= 0) return 0;
  for (let i = 0, acc = 0, target = total * frac; i < hist.length; i++) if ((acc += hist[i]!) >= target) return i;
  return hist.length - 1;
}

/** Extracts a shift/zoom/light-tolerant visual fingerprint plus subject sharpness, clipping, framing, and tilt. */
export function extractSimilarShotFeature(pixels: ShotPixels): SimilarShotFeature {
  const { width, height, data } = pixels, count = width * height;
  if (width < 8 || height < 8 || data.length < count * 4) throw new Error('Similar-shot feature extraction requires an RGBA frame at least 8 × 8.');
  const S = SIMILAR_GRID_SIDE, L = SIMILAR_GRID_LEN;
  const luma = new Float32Array(count), lumaHist = new Uint32Array(256);
  const cN = new Float32Array(L), cY = new Float32Array(L), cA = new Float32Array(L), cB = new Float32Array(L), cHi = new Float32Array(L), cLo = new Float32Array(L);
  let visible = 0, sumY = 0, sumA = 0, sumB = 0, highN = 0, lowN = 0;

  for (let y = 0; y < height; y++) {
    const gy = Math.min(S - 1, Math.floor((y * S) / height)), row = y * width;
    for (let x = 0; x < width; x++) {
      const idx = row + x, off = idx * 4, r = data[off]! / 255, g = data[off + 1]! / 255, b = data[off + 2]! / 255;
      const yv = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      luma[idx] = yv * 255;
      if (data[off + 3]! < 128) continue;
      const denom = yv + 0.18, a = (r - g) / denom, bv = (0.5 * (r + g) - b) / denom;
      const hi = yv >= 246 / 255 || (r >= 253 / 255 && g >= 253 / 255 && b >= 253 / 255), lo = yv <= 5 / 255;
      visible++; lumaHist[clamp(Math.round(yv * 255), 0, 255)]! += 1; sumY += yv; sumA += a; sumB += bv;
      if (hi) highN++;
      if (lo) lowN++;
      const cell = gy * S + Math.min(S - 1, Math.floor((x * S) / width));
      cN[cell]! += 1; cY[cell]! += yv; cA[cell]! += a; cB[cell]! += bv;
      if (hi) cHi[cell]! += 1;
      if (lo) cLo[cell]! += 1;
    }
  }

  const safeVis = Math.max(1, visible), lumaMean = sumY / safeVis, meanA = sumA / safeVis, meanB = sumB / safeVis;
  const lumaContrast = Math.max(0.05, (quantile(lumaHist, visible, 0.9) - quantile(lumaHist, visible, 0.1)) / 255);
  let varY = 0;
  for (let i = 0; i < L; i++) {
    const n = cN[i]!;
    if (n > 0) { cY[i]! /= n; cA[i]! /= n; cB[i]! /= n; cHi[i]! /= n; cLo[i]! /= n; } else { cY[i] = lumaMean; cA[i] = meanA; cB[i] = meanB; }
    varY += (cY[i]! - lumaMean) ** 2;
  }
  const stdY = Math.sqrt(varY / L);

  // Immerkaer noise estimate on smooth pixels.
  const noiseHist = new Uint32Array(256);
  let noiseN = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1, r = y * width; x < width - 1; x++) {
    const i = r + x;
    if (Math.abs(luma[i + 1]! - luma[i - 1]!) + Math.abs(luma[i + width]! - luma[i - width]!) >= 18) continue;
    noiseHist[Math.min(255, Math.round(Math.abs(luma[i - width - 1]! - 2 * luma[i - width]! + luma[i - width + 1]! - 2 * luma[i - 1]! + 4 * luma[i]! - 2 * luma[i + 1]! + luma[i + width - 1]! - 2 * luma[i + width]! + luma[i + width + 1]!) / 6))]! += 1;
    noiseN++;
  }
  const noise = noiseN >= 32 ? quantile(noiseHist, noiseN, 0.5) / 0.6745 : 0;

  // Coherent multi-scale sharpness, edge magnitude, and tilt histogram.
  const smooth1 = smooth(luma, width, height, 1);
  const [gx1, gy1] = sobel(smooth1, width, height), [gx2, gy2] = sobel(smooth(smooth1, width, height, 3), width, height);
  const cFine = new Float64Array(L), cCoarse = new Float64Array(L), cEdge = new Float64Array(L), cGradN = new Float64Array(L), tiltHist = new Float64Array(90);
  const noiseFloorSq = (1.15 * noise) ** 2;
  let tiltW = 0;

  for (let y = 2; y < height - 2; y++) {
    const gyCell = Math.min(S - 1, Math.floor((y * S) / height)), rm = (y - 1) * width, rc = y * width, rp = (y + 1) * width;
    for (let x = 2; x < width - 2; x++) {
      const i = rc + x;
      let sx = 0, sy = 0, eSq = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1, rr = (y + dy) * width; dx <= 1; dx++) {
        const ux = gx1[rr + x + dx]!, uy = gy1[rr + x + dx]!; sx += ux; sy += uy; eSq += ux * ux + uy * uy;
      }
      const mgx = sx / 9, mgy = sy / 9, mvSq = mgx * mgx + mgy * mgy, coh = eSq > 9e-4 ? mvSq / (eSq / 9) : 0, dirMag = Math.sqrt(mvSq);
      const rawProj = dirMag > 1e-3 ? (((luma[rc + x + 1]! - luma[rc + x - 1]!) * 0.5) * mgx + ((luma[rp + x]! - luma[rm + x]!) * 0.5) * mgy) / dirMag : 0;
      const fineSq = (rawProj > 0 ? rawProj * rawProj : 0) * coh * coh;
      const unclipped = luma[i]! > 5 && luma[i]! < 248 && luma[rc + x - 1]! < 248 && luma[rc + x + 1]! < 248 && luma[rm + x]! < 248 && luma[rp + x]! < 248;
      const mag = Math.sqrt(mvSq > noiseFloorSq ? mvSq - noiseFloorSq : 0);
      const cell = gyCell * S + Math.min(S - 1, Math.floor((x * S) / width));
      if (unclipped && fineSq > noiseFloorSq && coh >= 0.42) { cFine[cell]! += fineSq; cCoarse[cell]! += (gx2[i]! * gx2[i]! + gy2[i]! * gy2[i]!) * coh * coh; }
      cEdge[cell]! += mag; cGradN[cell]! += 1;
      if (mag > 4 && coh >= 0.8) {
        let ang = Math.atan2(mgy, mgx); if (ang < 0) ang += Math.PI;
        const wt = mag * mag * (coh - 0.74);
        tiltHist[clamp(Math.floor(((((ang * 180) / Math.PI + 45) % 90) - 45) + 45), 0, 89)]! += wt;
        tiltW += wt;
      }
    }
  }

  let maxEdge = 1e-6;
  for (let i = 0; i < L; i++) if (cGradN[i]! > 0) { cFine[i]! /= cGradN[i]!; cCoarse[i]! /= cGradN[i]!; cEdge[i]! /= cGradN[i]!; maxEdge = Math.max(maxEdge, cEdge[i]!); }

  // Subject saliency & scale-invariant subject sharpness.
  const sides = [Array.from({ length: S }, (_, i) => i), Array.from({ length: S }, (_, i) => i * S + S - 1), Array.from({ length: S }, (_, i) => (S - 1) * S + i), Array.from({ length: S }, (_, i) => i * S)];
  const protos = sides.map(s => [median(s.map(i => cY[i]!)), median(s.map(i => cA[i]!)), median(s.map(i => cB[i]!))] as const);
  const bDist = new Float32Array(L);
  let maxBDist = 1e-6;
  for (let i = 0; i < L; i++) {
    let best = Infinity;
    for (const [py, pa, pb] of protos) best = Math.min(best, Math.hypot((cY[i]! - py) * 1.1, (cA[i]! - pa) * 1.6, (cB[i]! - pb) * 1.6));
    bDist[i] = best; maxBDist = Math.max(maxBDist, best);
  }
  const rawSal = new Float32Array(L);
  for (let gy = 0; gy < S; gy++) for (let gx = 0, dy = (gy + 0.5) / S - 0.5; gx < S; gx++) {
    const i = gy * S + gx, dx = (gx + 0.5) / S - 0.5;
    rawSal[i] = (0.52 * (bDist[i]! / maxBDist) + 0.48 * Math.min(1, cEdge[i]! / Math.max(4, maxEdge * 0.85))) * (0.28 + 0.72 * Math.exp(-3.2 * (dx * dx + dy * dy)));
  }
  const smoothSal = smooth(rawSal, S, S, 1), sortedSal = [...smoothSal].sort((a, b) => a - b);
  const salFloor = Math.max(0.14, (sortedSal[Math.floor(L * 0.6)] ?? 0.2) * 0.85), salSpan = Math.max(0.08, (sortedSal[L - 1] ?? 1) - salFloor);
  const mask = new Float32Array(L);
  let sW = 0, sX = 0, sY = 0, sHi = 0, sLo = 0, sLuma = 0;
  const fillMask = (fallback: boolean) => {
    sW = sX = sY = sHi = sLo = sLuma = 0;
    for (let gy = 0; gy < S; gy++) for (let gx = 0; gx < S; gx++) {
      const i = gy * S + gx, dx = (gx + 0.5) / S - 0.5, dy = (gy + 0.5) / S - 0.5;
      const w = fallback ? Math.exp(-6 * (dx * dx + dy * dy)) : clamp((smoothSal[i]! - salFloor) / salSpan, 0, 1);
      mask[i] = w;
      if (fallback || w > 0.05) { sW += w; sX += w * ((gx + 0.5) / S); sY += w * ((gy + 0.5) / S); sHi += w * cHi[i]!; sLo += w * cLo[i]!; sLuma += w * cY[i]!; }
    }
  };
  fillMask(false); if (sW < 4) fillMask(true);

  let sf = 0, sc = 0, swSum = 0;
  for (let gy = 1; gy < S - 1; gy++) for (let gx = 1; gx < S - 1; gx++) {
    const i = gy * S + gx, sw = mask[i]!;
    if (sw > 0.05) { const w = sw * (0.35 + 0.65 * Math.min(1, cEdge[i]! / Math.max(3, maxEdge * 0.65))); sf += w * cFine[i]!; sc += w * cCoarse[i]!; swSum += w; }
  }
  const subjectSharpness = swSum > 0 ? Math.sqrt((sf / swSum) / (sc / swSum + 0.02)) : 0;

  // Border cut-off & horizon tilt.
  const allBorder = [...sides[0]!, ...sides[2]!, ...sides[3]!.slice(1, -1), ...sides[1]!.slice(1, -1)];
  const intEdge: number[] = [], intFine: number[] = [];
  for (let gy = 2; gy < S - 2; gy++) for (let gx = 2; gx < S - 2; gx++) { intEdge.push(cEdge[gy * S + gx]!); intFine.push(cFine[gy * S + gx]!); }
  intEdge.sort((a, b) => a - b); intFine.sort((a, b) => a - b);
  const edgeRef = Math.max(4, intEdge[Math.floor(intEdge.length * 0.9)] ?? maxEdge * 0.6), fineRef = Math.max(10, intFine[Math.floor(intFine.length * 0.9)] ?? 14);
  const quiet = [...allBorder].sort((a, b) => cEdge[a]! - cEdge[b]!).slice(0, Math.max(12, Math.floor(allBorder.length * 0.35)));
  const bgY = median(quiet.map(i => cY[i]!)), bgA = median(quiet.map(i => cA[i]!)), bgB = median(quiet.map(i => cB[i]!));
  const quietEdge = median(quiet.map(i => cEdge[i]!)) / edgeRef, invC = 1 / Math.max(0.18, lumaContrast);
  const cDist = (y1: number, a1: number, b1: number, y2: number, a2: number, b2: number) => Math.hypot((y1 - y2) * invC * 0.55, (a1 - a2) * 1.6, (b1 - b2) * 1.6);
  const plainSurround = quietEdge < 0.14 && median(quiet.map(i => cDist(cY[i]!, cA[i]!, cB[i]!, bgY, bgA, bgB))) < 0.18;
  const surroundFactor = clamp(1 - (quietEdge - 0.18) / 0.35, 0, 1);

  const sideInward = [S, -1, -S, 1] as const;
  const cuts = sides.map((edge, sIdx) => {
    if (surroundFactor <= 0.05) return 0;
    const step = sideInward[sIdx]!;
    let contact = 0, run = 0, maxRun = 0;
    for (let k = 1; k < S - 1; k++) {
      const e = edge[k]!, in1 = e + step, in2 = in1 + step, eEdge = cEdge[e]! / edgeRef;
      const edgeStr = Math.min(1, 0.65 * eEdge + 0.35 * (cEdge[in1]! / edgeRef)), fineStr = Math.min(1, 0.65 * Math.sqrt(cFine[e]! / fineRef) + 0.35 * Math.sqrt(cFine[in1]! / fineRef));
      const dBg = cDist(cY[e]!, cA[e]!, cB[e]!, bgY, bgA, bgB), dIn = cDist(cY[e]!, cA[e]!, cB[e]!, cY[in1]!, cA[in1]!, cB[in1]!);
      const inSal = Math.max(mask[in1]!, mask[in2]! * 0.85);
      const sharpHit = eEdge > 0.52 && fineStr > 0.64 && (inSal > 0.24 || (plainSurround && dBg > 0.26));
      const toneHit = plainSurround && dBg > 0.3 && dIn < 0.24 && (inSal > 0.22 || edgeStr > 0.3);
      if (sharpHit || toneHit) { maxRun = Math.max(maxRun, ++run); contact += sharpHit ? Math.max(0.65, edgeStr, fineStr) : Math.max(0.55, Math.min(1, dBg * 0.85), inSal); } else run = 0;
    }
    return maxRun < 2 ? 0 : clamp((contact / Math.max(1, (S - 2) * 0.32)) * surroundFactor, 0, 1);
  });
  const openSurround = clamp(1 - ([cuts[0]!, cuts[1]!, cuts[3]!].sort((a, b) => a - b)[0]! - 0.14) / 0.28, 0, 1);
  const wEdges = [1.2 * cuts[0]!, 1.1 * cuts[1]!, 1.1 * cuts[3]!, 0.2 * cuts[2]!].sort((a, b) => b - a);
  const borderCutScore = clamp((0.78 * wEdges[0]! + 0.22 * wEdges[1]!) * openSurround, 0, 1);

  let tiltDegrees = 0, tiltConfidence = 0;
  if (tiltW > 120) {
    const sm = Array.from({ length: 90 }, (_, i) => (tiltHist[(i + 88) % 90]! + 4 * tiltHist[(i + 89) % 90]! + 6 * tiltHist[i]! + 4 * tiltHist[(i + 1) % 90]! + tiltHist[(i + 2) % 90]!) / 16);
    let bestBin = 45, bestVal = 0;
    for (let i = 25; i <= 65; i++) if (sm[i]! > bestVal) { bestVal = sm[i]!; bestBin = i; }
    const offBins: number[] = [];
    let peakMass = 0;
    for (let i = 0; i < 90; i++) { const d = Math.min(Math.abs(i - bestBin), 90 - Math.abs(i - bestBin)); if (d <= 4) peakMass += tiltHist[i]!; else if (d >= 10) offBins.push(sm[i]!); }
    const base = Math.max(1e-6, 0.5 * median(offBins) + 0.5 * (offBins.length ? offBins.reduce((s, v) => s + v, 0) / offBins.length : tiltW / 90));
    tiltConfidence = Math.min(clamp((bestVal / base - 2.4) / 5, 0, 1), clamp((peakMass / Math.max(1e-6, tiltW) - 0.11) / 0.22, 0, 1));
    if (tiltConfidence >= 0.3) {
      const lv = sm[(bestBin + 89) % 90]!, rv = sm[(bestBin + 1) % 90]!, den = lv - 2 * bestVal + rv;
      tiltDegrees = clamp(bestBin + (Math.abs(den) > 1e-6 ? clamp(0.5 * (lv - rv) / den, -0.5, 0.5) : 0) + 0.5 - 45, -20, 20);
    }
  }

  const invStdY = stdY > 0.02 ? 1 / stdY : 0, r3 = (v: number) => Math.round(v * 1000) / 1000;
  const lumaGrid = new Array<number>(L), chromaA = new Array<number>(L), chromaB = new Array<number>(L), edgeGrid = new Array<number>(L), fgWeight = new Array<number>(L);
  for (let i = 0; i < L; i++) {
    lumaGrid[i] = quant((cY[i]! - lumaMean) * invStdY, 32);
    chromaA[i] = quant(cA[i]!, 100);
    chromaB[i] = quant(cB[i]!, 100);
    edgeGrid[i] = clamp(Math.round((cEdge[i]! / Math.max(4, maxEdge)) * 255), 0, 255);
    fgWeight[i] = clamp(Math.round(32 + 223 * Math.max(bDist[i]! / maxBDist, Math.min(1, cEdge[i]! / Math.max(4, maxEdge * 0.8)))), 32, 255);
  }
  return {
    version: SIMILAR_SHOT_FEATURE_VERSION, aspectRatio: width / height, lumaGrid, chromaA, chromaB, edgeGrid, fgWeight,
    meanA: r3(meanA), meanB: r3(meanB), subjectX: clamp(sX / sW, 0.05, 0.95), subjectY: clamp(sY / sW, 0.05, 0.95),
    subjectSharpness, noise, highlightsClipped: highN / safeVis, subjectHighlightsClipped: sHi / sW, shadowsClipped: lowN / safeVis,
    subjectShadowsClipped: sLo / sW, subjectLumaMean: sLuma / sW, lumaContrast, borderCutScore, tiltDegrees, tiltConfidence,
  };
}
