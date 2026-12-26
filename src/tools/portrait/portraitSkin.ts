/**
 * Deterministic, model-free skin coverage and Smooth Skin preview kernel for Touch Up Portrait.
 *
 * No face detector, no person classifier, no recognition: skin coverage comes purely from
 * lightness-normalized Oklab chromaticity (so light, medium and dark skin sit on the same
 * locus), backdrop separation (uniform border-touching walls are excluded), and local
 * feature exclusion (dark narrow brows/lashes/nostrils, lip red-turn, sclera/pupils).
 *
 * Reuses the editor's morphological kernels (`@/lib/pixelOps/scalarFieldFilter`) and
 * mirrors the exact Oklab guided-filter math (including `toneSigma = spotSize * 8`)
 * of `src/engine/shaders/ops/smoothSkin.ts`.
 */
import {
  SMOOTH_SKIN_DARK_LIMIT,
  SMOOTH_SKIN_EPS,
  SMOOTH_SKIN_LEAST_YELLOW,
  SMOOTH_SKIN_LIGHT_LIMIT,
  SMOOTH_SKIN_RED_SHARE,
  SMOOTH_SKIN_TONE_LEAN,
} from '@/engine/ops/smoothSkin';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { maxFilterSeparable, minFilterSeparable } from '@/lib/pixelOps/scalarFieldFilter';

import {
  clamp01,
  gaussianBlurApprox,
  linearToSrgb8,
  skinClearLightness,
  skinRedness,
  smoothstep,
  SRGB8_TO_LINEAR,
  srgb8ToOklab,
  weightedGaussianMean,
} from './portraitColor';
import { PORTRAIT_SKIN_DEFAULT_STRENGTH, PORTRAIT_SKIN_NODE_AMOUNT } from './touchUpPortraitProtocol';

export { PORTRAIT_SKIN_DEFAULT_STRENGTH, PORTRAIT_SKIN_NODE_AMOUNT };

export interface PortraitImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

export interface PortraitSkinAnalysis {
  /** Soft 0..1 coverage of skin pixels (excludes eyes, brows, lips, hair and uniform walls). */
  readonly coverage: Float32Array;
  /** Interior-eroded binary skin mask (0 or 1) safe for automatic spot detection. */
  readonly spotSafe: Uint8Array;
  /** Suggested Smooth Skin `spotSize` in source pixels of this image. */
  readonly spotSize: number;
  /** Fraction of pixels classified as skin (0..1). */
  readonly skinFraction: number;
}

export interface PortraitSkinToneField {
  readonly width: number;
  readonly height: number;
  readonly ownRed: Float32Array;
  readonly ownYellow: Float32Array;
  readonly hasWeight: Float32Array;
}

/** Fast bilinear downscale used to keep skin analysis bounded to <= 1280 px on large photos. */
export function downscalePortraitImage(image: PortraitImage, maxEdge: number): PortraitImage {
  const longest = Math.max(image.width, image.height);
  if (longest <= maxEdge) return image;
  const scale = maxEdge / longest;
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const out = new Uint8Array(w * h * 4);
  const src = image.data;
  const sw = image.width;
  const sh = image.height;
  for (let y = 0; y < h; y += 1) {
    const sy = (y + 0.5) * (sh / h) - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = clamp01(sy - y0);
    for (let x = 0; x < w; x += 1) {
      const sx = (x + 0.5) * (sw / w) - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = clamp01(sx - x0);
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const oi = (y * w + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const top = src[i00 + c]! * (1 - fx) + src[i10 + c]! * fx;
        const bot = src[i01 + c]! * (1 - fx) + src[i11 + c]! * fx;
        out[oi + c] = Math.round(top * (1 - fy) + bot * fy);
      }
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Lightness-normalized Oklab skin probability in [0..1].
 *
 * Human skin across Fitzpatrick I–VI lies in the warm red-yellow Oklab wedge:
 * hue atan2(b, a) in ~[0.36, 1.16] rad, relative chroma C / (L + 0.14) in ~[0.035, 0.27].
 * Normalizing chroma by (L + 0.14) keeps dark skin and light skin on the exact same scale.
 */
export function oklabSkinScore(L: number, a: number, b: number): number {
  if (L < 0.14 || L > 0.96 || a <= 0.002) return 0;
  const chroma = Math.hypot(a, b);
  const relChroma = chroma / (L + 0.14);
  const hue = Math.atan2(b, a);

  // Hue window: lips sit lower (redder, < 0.36); yellow fabrics sit higher (> 1.12).
  // Allow cooler sky-lit speculars on dark skin down toward hue ~0.24 while rejecting pure magenta/pink.
  const hueLow = smoothstep(0.22, 0.42, hue);
  const hueHigh = 1 - smoothstep(1.04, 1.18, hue);
  // Relative chroma window: gray/sclera sit lower; vivid orange/terracotta fabric sits higher.
  const chromaLow = smoothstep(0.018, 0.040, relChroma);
  const chromaHigh = 1 - smoothstep(0.21, 0.28, relChroma);
  // Lightness bounds: dark hair/pupils drop below ~0.16; clipped white highlights above 0.94.
  const lLow = smoothstep(0.14, 0.22, L);
  const lHigh = 1 - smoothstep(0.92, 0.97, L);

  return hueLow * hueHigh * chromaLow * chromaHigh * lLow * lHigh;
}

/** Thin 0/1 wrapper around `@/lib/pixelOps/scalarFieldFilter` min/max filters (avoids upward `lib/marketplace` import). */
function morphMask(mask: Uint8Array, width: number, height: number, radius: number, dilateOp: boolean): Uint8Array {
  const f = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) f[i] = mask[i] ? 1 : 0;
  const filtered = dilateOp ? maxFilterSeparable(f, width, height, radius) : minFilterSeparable(f, width, height, radius);
  const out = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) out[i] = filtered[i]! > 0.5 ? 1 : 0;
  return out;
}

/**
 * Computes deterministic, model-free skin coverage over a portrait photo.
 * Works identically on light, medium and dark skin; excludes uniform warm backdrops,
 * lips, brows, lashes, eyes, hair and clothing.
 */
export function analyzePortraitSkin(image: PortraitImage): PortraitSkinAnalysis {
  const { width, height, data } = image;
  const n = width * height;
  const shortEdge = Math.min(width, height);

  // Extract Oklab planes once.
  const L = new Float32Array(n);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  const rawScore = new Float32Array(n);
  const lab = new Float32Array(3);

  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    if (data[o + 3]! < 16) continue;
    srgb8ToOklab(data[o]!, data[o + 1]!, data[o + 2]!, lab, 0);
    const l = lab[0]!;
    const a = lab[1]!;
    const b = lab[2]!;
    L[i] = l;
    A[i] = a;
    B[i] = b;
    rawScore[i] = oklabSkinScore(l, a, b);
  }

  // Detect smooth wall/studio backdrops touching the top, left, or right frame borders via
  // edge-stopping color region growing on 2 px smoothed Oklab planes (ignores film grain while
  // stopping sharply at hair edges, face contours and clothing seams).
  const smL = L.slice();
  const smA = A.slice();
  const smB = B.slice();
  gaussianBlurApprox(smL, width, height, 2.0, 2);
  gaussianBlurApprox(smA, width, height, 2.0, 2);
  gaussianBlurApprox(smB, width, height, 2.0, 2);

  const grad = new Float32Array(n);
  const smGrad = new Float32Array(n);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      let g = 0;
      let sg = 0;
      if (x + 1 < width) {
        g += Math.abs(L[i]! - L[i + 1]!) + 2 * Math.abs(A[i]! - A[i + 1]!) + 2 * Math.abs(B[i]! - B[i + 1]!);
        sg += Math.abs(smL[i]! - smL[i + 1]!) + 2 * Math.abs(smA[i]! - smA[i + 1]!) + 2 * Math.abs(smB[i]! - smB[i + 1]!);
      }
      if (y + 1 < height) {
        g += Math.abs(L[i]! - L[i + width]!) + 2 * Math.abs(A[i]! - A[i + width]!) + 2 * Math.abs(B[i]! - B[i + width]!);
        sg += Math.abs(smL[i]! - smL[i + width]!) + 2 * Math.abs(smA[i]! - smA[i + width]!) + 2 * Math.abs(smB[i]! - smB[i + width]!);
      }
      grad[i] = g;
      smGrad[i] = sg;
    }
  }

  const backdropMask = new Uint8Array(n);
  {
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);
    const seedA = new Float32Array(n);
    const seedB = new Float32Array(n);
    let qHead = 0;
    let qTail = 0;
    let borderSeedCount = 0;
    const enqueue = (idx: number) => {
      if (visited[idx] || smGrad[idx]! >= 0.014) return;
      visited[idx] = 1;
      seedA[idx] = smA[idx]!;
      seedB[idx] = smB[idx]!;
      queue[qTail++] = idx;
      borderSeedCount += 1;
    };
    for (let x = 0; x < width; x += 1) enqueue(x);
    for (let y = 1; y < height; y += 1) {
      enqueue(y * width);
      enqueue(y * width + (width - 1));
    }
    let smGradSum = 0;
    while (qHead < qTail) {
      const cur = queue[qHead++]!;
      smGradSum += smGrad[cur]!;
      const cx = cur % width;
      const cy = (cur - cx) / width;
      const cl = smL[cur]!;
      const ca = smA[cur]!;
      const cb = smB[cur]!;
      const sa = seedA[cur]!;
      const sb = seedB[cur]!;
      const tryStep = (nxt: number) => {
        if (visited[nxt] || smGrad[nxt]! >= 0.016) return;
        if (
          Math.abs(smL[nxt]! - cl) <= 0.012
          && Math.abs(smA[nxt]! - ca) <= 0.008
          && Math.abs(smB[nxt]! - cb) <= 0.008
          && Math.abs(smA[nxt]! - sa) <= 0.028
          && Math.abs(smB[nxt]! - sb) <= 0.028
        ) {
          visited[nxt] = 1;
          seedA[nxt] = sa;
          seedB[nxt] = sb;
          queue[qTail++] = nxt;
        }
      };
      if (cx > 0) tryStep(cur - 1);
      if (cx + 1 < width) tryStep(cur + 1);
      if (cy > 0) tryStep(cur - width);
      if (cy + 1 < height) tryStep(cur + width);
    }
    const framePerim = width + 2 * height;
    const grownPixels = qTail;
    const meanSmGrad = grownPixels > 0 ? smGradSum / grownPixels : 1;
    // Only exclude as backdrop when a large, smooth border-connected sheet was found.
    if (grownPixels > n * 0.08 && borderSeedCount / framePerim > 0.14 && meanSmGrad < 0.010) {
      for (let i = 0; i < grownPixels; i += 1) backdropMask[queue[i]!] = 1;
    }
  }

  // Compute narrow dark seams (collar shadows, hair strands, brow/lash lines) via morphological closing.
  const seamRadius = Math.max(3, Math.round(shortEdge * 0.008));
  const seamL = minFilterSeparable(maxFilterSeparable(L, width, height, seamRadius), width, height, seamRadius);

  // Binary candidate mask to separate connected components (backdrop walls & garments vs foreground skin).
  const candidate = new Uint8Array(n);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (backdropMask[i]) continue;
      if (rawScore[i]! < 0.35) continue;
      const cL = seamL[i]! + 0.14;
      const hL = L[i]! + 0.14;
      const seamDrop = cL > 0.05 ? Math.max(0, 1 - hL / cL) : 0;
      if (seamDrop > 0.22) continue;
      if (smGrad[i]! > 0.034) continue;
      candidate[i] = 1;
    }
  }
  const { components, labels } = labelComponents(candidate, width, height, 4);
  const keptComp = new Uint8Array(components.length + 1);

  // Measure per-component frame-edge contact, lightness spread, color and texture gradient.
  const topLeftRightEdgeCount = new Int32Array(components.length + 1);
  const bottomEdgeCount = new Int32Array(components.length + 1);
  const sumL = new Float64Array(components.length + 1);
  const sumL2 = new Float64Array(components.length + 1);
  const sumA = new Float64Array(components.length + 1);
  const sumB = new Float64Array(components.length + 1);
  const sumRed = new Float64Array(components.length + 1);
  const sumGrad = new Float64Array(components.length + 1);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const cid = labels[i]!;
      if (!cid) continue;
      if (y === 0 || x === 0 || x === width - 1) topLeftRightEdgeCount[cid] = topLeftRightEdgeCount[cid]! + 1;
      if (y === height - 1) bottomEdgeCount[cid] = bottomEdgeCount[cid]! + 1;
      const lv = L[i]!;
      sumL[cid] = sumL[cid]! + lv;
      sumL2[cid] = sumL2[cid]! + lv * lv;
      sumA[cid] = sumA[cid]! + A[i]!;
      sumB[cid] = sumB[cid]! + B[i]!;
      sumRed[cid] = sumRed[cid]! + skinRedness(lv, A[i]!, B[i]!);
      sumGrad[cid] = sumGrad[cid]! + grad[i]!;
    }
  }

  const minPixels = Math.max(80, Math.round(n * 0.0012));
  const framePerim = width + 2 * height;

  // First pass: identify clean interior skin anchor(s) to compare bottom-edge garments against.
  let anchorPixels = 0;
  let anchorSumL = 0;
  let anchorSumA = 0;
  let anchorSumB = 0;
  let anchorSumRed = 0;

  for (const comp of components) {
    if (comp.pixels < minPixels) continue;
    const cid = comp.id;
    const tlrShare = topLeftRightEdgeCount[cid]! / framePerim;
    const bottomShare = bottomEdgeCount[cid]! / width;
    const meanL = sumL[cid]! / comp.pixels;
    const varL = Math.max(0, sumL2[cid]! / comp.pixels - meanL * meanL);
    const stdL = Math.sqrt(varL);
    const meanGrad = sumGrad[cid]! / comp.pixels;
    const isWall = tlrShare > 0.14 && (stdL < 0.095 || meanGrad < 0.015 || comp.pixels > n * 0.42);
    if (!isWall && bottomShare < 0.25 && comp.box.y < height * 0.65) {
      anchorPixels += comp.pixels;
      anchorSumL += sumL[cid]!;
      anchorSumA += sumA[cid]!;
      anchorSumB += sumB[cid]!;
      anchorSumRed += sumRed[cid]!;
    }
  }

  const anchorL = anchorPixels > 0 ? anchorSumL / anchorPixels : 0;
  const anchorA = anchorPixels > 0 ? anchorSumA / anchorPixels : 0;
  const anchorB = anchorPixels > 0 ? anchorSumB / anchorPixels : 0;
  const anchorRed = anchorPixels > 0 ? anchorSumRed / anchorPixels : 0;

  for (const comp of components) {
    if (comp.pixels < minPixels) continue;
    const cid = comp.id;
    const meanL = sumL[cid]! / comp.pixels;
    const varL = Math.max(0, sumL2[cid]! / comp.pixels - meanL * meanL);
    const stdL = Math.sqrt(varL);
    const meanA = sumA[cid]! / comp.pixels;
    const meanB = sumB[cid]! / comp.pixels;
    const meanRed = sumRed[cid]! / comp.pixels;
    const meanGrad = sumGrad[cid]! / comp.pixels;
    const tlrShare = topLeftRightEdgeCount[cid]! / framePerim;

    // A wall backdrop touches a wide span of the top/left/right frame AND has low lightness spread or flat texture.
    const isWallBackdrop = tlrShare > 0.14 && (stdL < 0.095 || meanGrad < 0.015 || comp.pixels > n * 0.42);
    // Warm rust/terracotta/mustard clothing along the bottom edge differs from the person's own skin tone or is vivid rust.
    const bottomShare = bottomEdgeCount[cid]! / width;
    const hue = Math.atan2(meanB, meanA);
    const relChroma = Math.hypot(meanA, meanB) / (meanL + 0.14);
    const differsFromAnchor = anchorPixels > minPixels && (
      Math.hypot(meanA - anchorA, meanB - anchorB) > 0.015
      || meanRed - anchorRed > 0.006
      || Math.abs(meanL - anchorL) > 0.095
    );
    const isBottomGarment = bottomShare > 0.14 && comp.box.y > height * 0.50 && (
      relChroma > 0.165 || hue < 0.64 || meanA > 0.064 || differsFromAnchor
    );

    if (!isWallBackdrop && !isBottomGarment) keptComp[cid] = 1;
  }

  // Also reject small isolated warm-hair wisps that are much higher-gradient/redder than the main skin anchor.
  if (anchorPixels > minPixels * 4) {
    for (const comp of components) {
      const cid = comp.id;
      if (!keptComp[cid] || comp.pixels > anchorPixels * 0.25) continue;
      const meanGrad = sumGrad[cid]! / comp.pixels;
      const meanA = sumA[cid]! / comp.pixels;
      const meanB = sumB[cid]! / comp.pixels;
      const colorDiff = Math.hypot(meanA - anchorA, meanB - anchorB);
      if (meanGrad > 0.042 && colorDiff > 0.018) keptComp[cid] = 0;
    }
  }

  // Fallback: if every component was filtered out (e.g., extreme tight macro skin crop touching all edges),
  // keep the largest non-backdrop skin-toned component so tight portraits still work.
  let anyKept = false;
  for (let c = 1; c < keptComp.length; c += 1) {
    if (keptComp[c]) { anyKept = true; break; }
  }
  if (!anyKept && components.length > 0) {
    let best = components[0]!;
    for (const c of components) if (c.pixels > best.pixels) best = c;
    if (best.pixels >= minPixels) keptComp[best.id] = 1;
  }

  // Refine skin inside kept components (dilate by 1 px via shared morphology helper).
  const keptBinary = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (keptComp[labels[i]!]) keptBinary[i] = 1;
  }
  const keptExpanded = morphMask(keptBinary, width, height, 1, true);
  const weight = new Float32Array(n);
  let skinPixels = 0;
  for (let i = 0; i < n; i += 1) {
    if (keptExpanded[i] && !backdropMask[i] && rawScore[i]! > 0.15) {
      weight[i] = rawScore[i]!;
      skinPixels += 1;
    }
  }

  if (skinPixels < minPixels) {
    return {
      coverage: new Float32Array(n),
      spotSafe: new Uint8Array(n),
      spotSize: Math.max(8, Math.round(shortEdge * 0.018)),
      skinFraction: 0,
    };
  }

  // Estimate subject skin scale from sqrt(skinPixels) (model-free proxy for face/subject scale).
  const skinSpan = Math.max(shortEdge * 0.18, Math.min(shortEdge * 0.9, Math.sqrt(skinPixels)));

  // 1. Dark narrow lines (eyebrows, lash lines, nostrils, lip parting): morphological closing vs lightness.
  const lineRadius = Math.max(2, Math.round(skinSpan * 0.020));
  const closedL = minFilterSeparable(maxFilterSeparable(L, width, height, lineRadius), width, height, lineRadius);

  // 2. Local skin color neighborhood for lip-band rejection (excluding small red spots & cool highlights!).
  const localL = weightedGaussianMean(L, weight, width, height, Math.max(4, skinSpan * 0.09));
  const localA = weightedGaussianMean(A, weight, width, height, Math.max(4, skinSpan * 0.09));
  const localB = weightedGaussianMean(B, weight, width, height, Math.max(4, skinSpan * 0.09));

  // Identify lip candidates first, then keep ONLY lip-sized connected bands so small pimples stay in skin!
  const lipCand = new Uint8Array(n);
  const lipStrength = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    if (weight[i]! <= 0) continue;
    const na = localA[i]!;
    const nb = localB[i]!;
    // Must be genuinely redder than adjacent skin (prevents cool sky-lit dark skin from looking like a lip).
    if (A[i]! <= na + 0.012) continue;
    const nReach = Math.hypot(na, nb);
    const scaleHere = 1 / (L[i]! + 0.14);
    const scaleNear = 1 / (localL[i]! + 0.14);
    const ra = A[i]! * scaleHere;
    const rb = B[i]! * scaleHere;
    const nra = na * scaleNear;
    const nrb = nb * scaleNear;
    const nr = Math.hypot(nra, nrb);
    const lipCross = nReach > 0.004 && ra > nra ? Math.max(0, (ra * nrb - rb * nra) / Math.max(0.01, nr)) : 0;
    const s = smoothstep(0.036, 0.072, lipCross);
    if (s > 0.15) {
      lipCand[i] = 1;
      lipStrength[i] = s;
    }
  }

  const lipComps = labelComponents(lipCand, width, height, 8);
  const minLipArea = Math.max(60, Math.round((skinSpan * 0.048) ** 2));
  const isLipComp = new Uint8Array(lipComps.components.length + 1);
  for (const lc of lipComps.components) {
    if (lc.pixels >= minLipArea) isLipComp[lc.id] = 1;
  }

  const keep = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const base = weight[i]!;
    if (base <= 0) continue;

    // Dark line ratio (normalized by lightness above -0.14 so dark and light skin match).
    const cL = closedL[i]! + 0.14;
    const hL = L[i]! + 0.14;
    const lineDrop = cL > 0.05 ? Math.max(0, 1 - hL / cL) : 0;
    const linePass = 1 - smoothstep(0.15, 0.28, lineDrop);

    const lipPass = isLipComp[lipComps.labels[i]!] ? 1 - lipStrength[i]! : 1;
    keep[i] = base * linePass * lipPass;
  }

  // Fill tiny interior blemishes AND smooth cool specular highlights on dark skin (bright patches
  // bounded by skin and dark hair, never touching the frame or dark pupils/lashes).
  const nonSkin = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (keep[i]! < 0.5) nonSkin[i] = 1;
  }
  const maxSpotHoleArea = Math.max(36, Math.round((skinSpan * 0.048) ** 2));
  const maxSpecularHoleArea = Math.max(160, Math.round((skinSpan * 0.24) ** 2));
  const holes = labelComponents(nonSkin, width, height, 8);
  const holeMinL = new Float32Array(holes.components.length + 1).fill(1);
  const holeMeanL = new Float64Array(holes.components.length + 1);
  const holeMeanA = new Float64Array(holes.components.length + 1);
  const holeSkinNeighbors = new Int32Array(holes.components.length + 1);
  const holeBorderCount = new Int32Array(holes.components.length + 1);

  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const i = row + x;
      const hid = holes.labels[i]!;
      if (!hid) continue;
      const lv = L[i]!;
      if (lv < holeMinL[hid]!) holeMinL[hid] = lv;
      holeMeanL[hid] = holeMeanL[hid]! + lv;
      holeMeanA[hid] = holeMeanA[hid]! + A[i]!;
      if (
        holes.labels[i - 1]! !== hid
        || holes.labels[i + 1]! !== hid
        || holes.labels[i - width]! !== hid
        || holes.labels[i + width]! !== hid
      ) {
        holeBorderCount[hid] = holeBorderCount[hid]! + 1;
        if (
          keep[i - 1]! >= 0.5
          || keep[i + 1]! >= 0.5
          || keep[i - width]! >= 0.5
          || keep[i + width]! >= 0.5
        ) {
          holeSkinNeighbors[hid] = holeSkinNeighbors[hid]! + 1;
        }
      }
    }
  }

  const fillHole = new Uint8Array(holes.components.length + 1);
  for (const h of holes.components) {
    if (h.touchesFrame) continue;
    const hid = h.id;
    const border = holeBorderCount[hid]!;
    if (border < 1) continue;
    const skinBorderShare = holeSkinNeighbors[hid]! / border;
    const minL = holeMinL[hid]!;
    const meanL = holeMeanL[hid]! / h.pixels;
    const meanA = holeMeanA[hid]! / h.pixels;
    if (h.pixels <= maxSpotHoleArea && skinBorderShare >= 0.72 && minL > 0.18) {
      fillHole[hid] = 1;
    } else if (
      h.pixels <= maxSpecularHoleArea
      && skinBorderShare >= 0.42
      && minL > 0.34
      && meanL > 0.44
      && meanA > 0.006
    ) {
      fillHole[hid] = 1;
    }
  }
  for (let i = 0; i < n; i += 1) {
    if (fillHole[holes.labels[i]!]) keep[i] = 1;
  }

  // Recover cool sky/window specular highlights on dark & medium skin bounded strictly to low-gradient skin neighbours.
  {
    const maxSteps = Math.max(12, Math.round(skinSpan * 0.16));
    const dist = new Int16Array(n).fill(-1);
    const queue = new Int32Array(n);
    let qHead = 0;
    let qTail = 0;
    for (let i = 0; i < n; i += 1) {
      if (keep[i]! >= 0.6 && L[i]! < 0.62) {
        dist[i] = 0;
        queue[qTail++] = i;
      }
    }
    while (qHead < qTail) {
      const cur = queue[qHead++]!;
      const d = dist[cur]!;
      if (d >= maxSteps) continue;
      const cx = cur % width;
      const cy = (cur - cx) / width;
      const tryGrow = (nxt: number) => {
        if (dist[nxt]! >= 0 || backdropMask[nxt]) return;
        if (keep[nxt]! >= 0.5) return;
        const lv = L[nxt]!;
        const av = A[nxt]!;
        const bv = B[nxt]!;
        if (lv < 0.36 || lv > 0.90) return;
        if (av < 0.004 || av > 0.048) return;
        if (bv < -0.028 || bv > 0.055) return;
        const rc = Math.hypot(av, bv) / (lv + 0.14);
        if (rc > 0.085) return;
        if (smGrad[nxt]! > 0.026) return;
        dist[nxt] = d + 1;
        keep[nxt] = 1;
        queue[qTail++] = nxt;
      };
      if (cx > 0) tryGrow(cur - 1);
      if (cx + 1 < width) tryGrow(cur + 1);
      if (cy > 0) tryGrow(cur - width);
      if (cy + 1 < height) tryGrow(cur + width);
    }
  }

  // Build interior-eroded mask safe for automatic spot detection via shared separable min filter.
  const binarySkin = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (keep[i]! >= 0.5) binarySkin[i] = 1;
  const erodeR = Math.max(4, Math.round(skinSpan * 0.018));
  const spotSafe = morphMask(binarySkin, width, height, erodeR, false);

  // Soften skin mask edge gently so Smooth Skin never shows a seam along hair or jawlines.
  const softSigma = Math.max(1.2, skinSpan * 0.008);
  gaussianBlurApprox(keep, width, height, softSigma, 2);
  let keptSum = 0;
  for (let i = 0; i < n; i += 1) {
    const v = clamp01((keep[i]! - 0.2) / 0.8);
    keep[i] = v;
    keptSum += v;
  }
  gaussianBlurApprox(keep, width, height, softSigma * 0.75, 1);

  const spotSize = Math.min(200, Math.max(8, Math.round(skinSpan * 0.038)));
  return {
    coverage: keep,
    spotSafe,
    spotSize,
    skinFraction: keptSum / Math.max(1, n),
  };
}

/** Downsamples a float plane by integer factor `step` via box averaging (for wide `toneSigma = spotSize * 8` blurs). */
function downsamplePlane(src: Float32Array, width: number, height: number, step: number): { readonly data: Float32Array; readonly w: number; readonly h: number } {
  const w = Math.max(1, Math.ceil(width / step));
  const h = Math.max(1, Math.ceil(height / step));
  const data = new Float32Array(w * h);
  for (let dy = 0; dy < h; dy += 1) {
    const y0 = dy * step;
    const y1 = Math.min(height, y0 + step);
    for (let dx = 0; dx < w; dx += 1) {
      const x0 = dx * step;
      const x1 = Math.min(width, x0 + step);
      let sum = 0;
      let cnt = 0;
      for (let y = y0; y < y1; y += 1) {
        const row = y * width;
        for (let x = x0; x < x1; x += 1) {
          sum += src[row + x]!;
          cnt += 1;
        }
      }
      data[dy * w + dx] = cnt > 0 ? sum / cnt : 0;
    }
  }
  return { data, w, h };
}

function sampleBilinear(plane: Float32Array, w: number, h: number, fxCoord: number, fyCoord: number): number {
  const sx = Math.max(0, Math.min(w - 1, fxCoord));
  const sy = Math.max(0, Math.min(h - 1, fyCoord));
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = sx - x0;
  const ty = sy - y0;
  const top = plane[y0 * w + x0]! * (1 - tx) + plane[y0 * w + x1]! * tx;
  const bot = plane[y1 * w + x0]! * (1 - tx) + plane[y1 * w + x1]! * tx;
  return top * (1 - ty) + bot * ty;
}

/**
 * Computes the wide-window skin tone field (`toneSigma = spotSize * 8`, matching
 * `smoothSkinToneSigma` in `src/engine/ops/smoothSkin.ts`) on a compact grid so both
 * preview renders and 100% native tiles sample the exact same global skin tone with zero seams.
 */
export function computePortraitSkinToneField(
  image: PortraitImage,
  coverage: Float32Array,
  spotSize: number,
): PortraitSkinToneField {
  const { width, height, data } = image;
  const n = width * height;
  const toneSigma = spotSize * 8;
  const toneRed = new Float32Array(n);
  const toneYellow = new Float32Array(n);
  const toneWeight = new Float32Array(n);

  for (let i = 0; i < n; i += 1) {
    const cov = coverage[i]!;
    if (cov <= 0) continue;
    const o = i * 4;
    const lr = SRGB8_TO_LINEAR[data[o]!]!;
    const lg = SRGB8_TO_LINEAR[data[o + 1]!]!;
    const lb = SRGB8_TO_LINEAR[data[o + 2]!]!;
    const lC = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const mC = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const sC = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const L = 0.2104542553 * lC + 0.7936177850 * mC - 0.0040720468 * sC;
    const a = 1.9779984951 * lC - 2.4285922050 * mC + 0.4505937099 * sC;
    const b = 0.0259040371 * lC + 0.7827717662 * mC - 0.8086757660 * sC;
    const red = skinRedness(L, a, b);
    const denom = Math.max(L, 0.05);
    const tr = Math.min(0.5, Math.max(0, red / denom));
    const ty = Math.min(0.5, Math.max(0, b / denom));
    const w = cov * Math.exp(-SMOOTH_SKIN_TONE_LEAN * tr);
    toneRed[i] = tr * w;
    toneYellow[i] = ty * w;
    toneWeight[i] = w;
  }

  const step = toneSigma >= 24 ? 4 : toneSigma >= 12 ? 2 : 1;
  const dsRed = step > 1 ? downsamplePlane(toneRed, width, height, step) : { data: toneRed, w: width, h: height };
  const dsYellow = step > 1 ? downsamplePlane(toneYellow, width, height, step) : { data: toneYellow, w: width, h: height };
  const dsWeight = step > 1 ? downsamplePlane(toneWeight, width, height, step) : { data: toneWeight, w: width, h: height };
  const sigma = toneSigma / step;
  gaussianBlurApprox(dsRed.data, dsRed.w, dsRed.h, sigma, 2);
  gaussianBlurApprox(dsYellow.data, dsYellow.w, dsYellow.h, sigma, 2);
  gaussianBlurApprox(dsWeight.data, dsWeight.w, dsWeight.h, sigma, 2);

  const count = dsRed.w * dsRed.h;
  const ownRed = new Float32Array(count);
  const ownYellow = new Float32Array(count);
  const hasWeight = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const w = dsWeight.data[i]!;
    if (w > 1e-5) {
      ownRed[i] = dsRed.data[i]! / w;
      ownYellow[i] = dsYellow.data[i]! / w;
      hasWeight[i] = 1;
    }
  }
  return { width: dsRed.w, height: dsRed.h, ownRed, ownYellow, hasWeight };
}

/**
 * CPU equivalent of `src/engine/shaders/ops/smoothSkin.ts` (including exact `toneSigma = spotSize * 8`)
 * for fast, faithful dialog preview and native 100% tiles.
 * Preserves pores (detail finer than `spotSize / 16`), evens blotches and wide redness toward the
 * skin's own tone, and mixes at `strength` (where `strength = 0.33` is one third of Smooth Skin's default).
 */
export function applyPortraitSmoothSkinPreview(
  image: PortraitImage,
  coverage: Float32Array,
  spotSize: number,
  strength: number,
  precomputedTone?: {
    readonly field: PortraitSkinToneField;
    readonly tileX: number;
    readonly tileY: number;
    readonly fullWidth: number;
    readonly fullHeight: number;
  },
): Uint8Array<ArrayBuffer> {
  const op = clamp01(strength);
  const { width, height, data } = image;
  const out = new Uint8Array(data);
  if (op <= 0) return out;

  // Bound the guided-filter work to the padded skin bounding box so wide frames run fast.
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (coverage[row + x]! > 0.001) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return out;

  const amount = PORTRAIT_SKIN_NODE_AMOUNT;
  const spotSigma = Math.max(1, spotSize / 2);
  const fineSigma = Math.max(0.5, spotSize / 16);
  const pad = Math.ceil(spotSigma * 3) + 2;
  const bx0 = Math.max(0, minX - pad);
  const by0 = Math.max(0, minY - pad);
  const bx1 = Math.min(width, maxX + pad + 1);
  const by1 = Math.min(height, maxY + pad + 1);
  const bw = bx1 - bx0;
  const bh = by1 - by0;
  const bn = bw * bh;

  const toneField = precomputedTone?.field ?? computePortraitSkinToneField(image, coverage, spotSize);
  const toneFullW = precomputedTone?.fullWidth ?? width;
  const toneFullH = precomputedTone?.fullHeight ?? height;
  const tileOffX = precomputedTone?.tileX ?? 0;
  const tileOffY = precomputedTone?.tileY ?? 0;

  // Linear RGB planes inside the active skin bounding box.
  const rLin = new Float32Array(bn);
  const gLin = new Float32Array(bn);
  const bLin = new Float32Array(bn);
  for (let py = 0; py < bh; py += 1) {
    const gy = by0 + py;
    const dstRow = py * bw;
    for (let px = 0; px < bw; px += 1) {
      const o = (gy * width + (bx0 + px)) * 4;
      rLin[dstRow + px] = SRGB8_TO_LINEAR[data[o]!]!;
      gLin[dstRow + px] = SRGB8_TO_LINEAR[data[o + 1]!]!;
      bLin[dstRow + px] = SRGB8_TO_LINEAR[data[o + 2]!]!;
    }
  }

  // Fine-blurred source (everything finer than this = pores & grain, restored verbatim!)
  const rFine = rLin.slice();
  const gFine = gLin.slice();
  const bFine = bLin.slice();
  if (fineSigma >= 0.5) {
    gaussianBlurApprox(rFine, bw, bh, fineSigma, 2);
    gaussianBlurApprox(gFine, bw, bh, fineSigma, 2);
    gaussianBlurApprox(bFine, bw, bh, fineSigma, 2);
  }

  // Soft-blurred source for blue-sky / cool-light tone check
  const rSoft = rLin.slice();
  const gSoft = gLin.slice();
  const bSoft = bLin.slice();
  gaussianBlurApprox(rSoft, bw, bh, spotSigma, 2);
  gaussianBlurApprox(gSoft, bw, bh, spotSigma, 2);
  gaussianBlurApprox(bSoft, bw, bh, spotSigma, 2);

  // Pack clear lightness, clear^2, and redness inside the skin box
  const clearPlane = new Float32Array(bn);
  const clearSqPlane = new Float32Array(bn);
  const redPlane = new Float32Array(bn);

  for (let i = 0; i < bn; i += 1) {
    const lr = rLin[i]!;
    const lg = gLin[i]!;
    const lb = bLin[i]!;
    const lC = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const mC = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const sC = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const L = 0.2104542553 * lC + 0.7936177850 * mC - 0.0040720468 * sC;
    const a = 1.9779984951 * lC - 2.4285922050 * mC + 0.4505937099 * sC;
    const b = 0.0259040371 * lC + 0.7827717662 * mC - 0.8086757660 * sC;

    const clear = skinClearLightness(L, a, b);
    const red = skinRedness(L, a, b);
    clearPlane[i] = clear;
    clearSqPlane[i] = clear * clear;
    redPlane[i] = red;
  }

  // Moments blur -> guided filter coefficients (a, b) -> smoothed (a, b, meanRed)
  gaussianBlurApprox(clearPlane, bw, bh, spotSigma, 2);
  gaussianBlurApprox(clearSqPlane, bw, bh, spotSigma, 2);
  gaussianBlurApprox(redPlane, bw, bh, spotSigma, 2);

  const coeffA = new Float32Array(bn);
  const coeffB = new Float32Array(bn);
  for (let i = 0; i < bn; i += 1) {
    const mR = clearPlane[i]!;
    const variance = Math.max(clearSqPlane[i]! - mR * mR, 0);
    const a = variance / (variance + SMOOTH_SKIN_EPS);
    coeffA[i] = a;
    coeffB[i] = mR - a * mR;
  }
  gaussianBlurApprox(coeffA, bw, bh, spotSigma, 2);
  gaussianBlurApprox(coeffB, bw, bh, spotSigma, 2);
  gaussianBlurApprox(redPlane, bw, bh, spotSigma, 2);

  const toneScaleX = toneField.width / Math.max(1, toneFullW);
  const toneScaleY = toneField.height / Math.max(1, toneFullH);

  // Final pass (mirrors `smoothSkinFragmentShader` equation-for-equation)
  for (let py = 0; py < bh; py += 1) {
    const gy = by0 + py;
    const tyCoord = (tileOffY + gy + 0.5) * toneScaleY - 0.5;
    for (let px = 0; px < bw; px += 1) {
      const gx = bx0 + px;
      const cov = coverage[gy * width + gx]!;
      if (cov <= 0.001) continue;
      const blend = cov * op;
      if (blend <= 0.001) continue;

      const i = py * bw + px;
      const rf = rFine[i]!;
      const gf = gFine[i]!;
      const bf = bFine[i]!;
      const lf = Math.cbrt(0.4122214708 * rf + 0.5363325363 * gf + 0.0514459929 * bf);
      const mf = Math.cbrt(0.2119034982 * rf + 0.6806995451 * gf + 0.1073969566 * bf);
      const sf = Math.cbrt(0.0883024619 * rf + 0.2817188376 * gf + 0.6299787005 * bf);
      const fineL = 0.2104542553 * lf + 0.7936177850 * mf - 0.0040720468 * sf;
      const fineA = 1.9779984951 * lf - 2.4285922050 * mf + 0.4505937099 * sf;
      const fineB = 0.0259040371 * lf + 0.7827717662 * mf - 0.8086757660 * sf;

      const clear = skinClearLightness(fineL, fineA, fineB);
      const redness = skinRedness(fineL, fineA, fineB);
      const ca = coeffA[i]!;
      const cb = coeffB[i]!;
      const cRed = redPlane[i]!;

      const rs = rSoft[i]!;
      const gs = gSoft[i]!;
      const bs = bSoft[i]!;
      const ls = Math.cbrt(0.4122214708 * rs + 0.5363325363 * gs + 0.0514459929 * bs);
      const ms = Math.cbrt(0.2119034982 * rs + 0.6806995451 * gs + 0.1073969566 * bs);
      const ss = Math.cbrt(0.0883024619 * rs + 0.2817188376 * gs + 0.6299787005 * bs);
      const nearL = 0.2104542553 * ls + 0.7936177850 * ms - 0.0040720468 * ss;
      const nearB = 0.0259040371 * ls + 0.7827717662 * ms - 0.8086757660 * ss;

      const txCoord = (tileOffX + gx + 0.5) * toneScaleX - 0.5;
      const hasTone = sampleBilinear(toneField.hasWeight, toneField.width, toneField.height, txCoord, tyCoord);
      const ownRed = hasTone > 0.01 ? sampleBilinear(toneField.ownRed, toneField.width, toneField.height, txCoord, tyCoord) : 0;
      const ownYellow = hasTone > 0.01 ? sampleBilinear(toneField.ownYellow, toneField.width, toneField.height, txCoord, tyCoord) : 0;
      const lack = ownYellow - Math.max(nearB / Math.max(nearL, 0.05), SMOOTH_SKIN_LEAST_YELLOW);
      const cTone = ownRed + Math.max(lack, 0);

      let light = (ca * clear + cb - clear) * clamp01(fineL / Math.max(clear, 0.001));
      const even = fineL + light;
      const limit = light > 0 ? SMOOTH_SKIN_DARK_LIMIT : SMOOTH_SKIN_LIGHT_LIMIT;
      const past = light / limit;
      light *= amount / (1 + past * past * past * past);

      let red = (1 - ca) * Math.min(cRed - redness, 0) * amount;
      if (hasTone > 0.01) {
        const over = Math.min(redness + red - cTone * (fineL + light), cRed - cTone * even);
        red -= amount * SMOOTH_SKIN_RED_SHARE * Math.max(over, 0);
      }

      const br = rLin[i]!;
      const bg = gLin[i]!;
      const bb = bLin[i]!;
      const l0 = Math.cbrt(0.4122214708 * br + 0.5363325363 * bg + 0.0514459929 * bb);
      const m0 = Math.cbrt(0.2119034982 * br + 0.6806995451 * bg + 0.1073969566 * bb);
      const s0 = Math.cbrt(0.0883024619 * br + 0.2817188376 * bg + 0.6299787005 * bb);
      const baseL = 0.2104542553 * l0 + 0.7936177850 * m0 - 0.0040720468 * s0;

      const scalePos = Math.max(light, 0) / Math.max(baseL, 0.02);
      const addNeg = Math.min(light, 0);
      const ml = l0 * scalePos + addNeg + red * 0.3963377774;
      const mm = m0 * scalePos + addNeg - red * 0.1055613458;
      const ms2 = s0 * scalePos + addNeg - red * 0.0894841775;

      const dl = ml * (3 * l0 * l0 + 3 * l0 * ml + ml * ml);
      const dm = mm * (3 * m0 * m0 + 3 * m0 * mm + mm * mm);
      const ds = ms2 * (3 * s0 * s0 + 3 * s0 * ms2 + ms2 * ms2);

      const or = Math.min(Math.max(br, 1), Math.max(Math.min(br, 0), br + 4.0767416621 * dl - 3.3077115913 * dm + 0.2309699292 * ds));
      const og = Math.min(Math.max(bg, 1), Math.max(Math.min(bg, 0), bg - 1.2684380046 * dl + 2.6097574011 * dm - 0.3413193965 * ds));
      const ob = Math.min(Math.max(bb, 1), Math.max(Math.min(bb, 0), bb - 0.0041960863 * dl - 0.7034186147 * dm + 1.7076147010 * ds));

      const inv = 1 - blend;
      const o = (gy * width + gx) * 4;
      out[o] = linearToSrgb8(br * inv + or * blend);
      out[o + 1] = linearToSrgb8(bg * inv + og * blend);
      out[o + 2] = linearToSrgb8(bb * inv + ob * blend);
    }
  }
  return out;
}

/** Upsamples preview-resolution skin coverage bilinearly for a native 1:1 viewport tile. */
export function sampleSkinCoverageTile(
  previewCoverage: Float32Array,
  previewW: number,
  previewH: number,
  tileX: number,
  tileY: number,
  tileW: number,
  tileH: number,
  fullW: number,
  fullH: number,
): Float32Array {
  const out = new Float32Array(tileW * tileH);
  const scaleX = previewW / Math.max(1, fullW);
  const scaleY = previewH / Math.max(1, fullH);
  for (let py = 0; py < tileH; py += 1) {
    const sy = (tileY + py + 0.5) * scaleY - 0.5;
    const row = py * tileW;
    for (let px = 0; px < tileW; px += 1) {
      const sx = (tileX + px + 0.5) * scaleX - 0.5;
      out[row + px] = sampleBilinear(previewCoverage, previewW, previewH, sx, sy);
    }
  }
  return out;
}
