/**
 * Deterministic pure-TypeScript detector for partial-application defects on localized edits:
 * (1) enclosed unchanged islands inside the filled hull of the changed region, and
 * (2) unchanged or weakly-changed source-colored boundary fringes along the edited region edge.
 * Operates on RGBA8 buffers in bounded O(W * H) memory and time with typed arrays only.
 */
import { GENERAL_IMAGE_LIMITS, type GeneralImageInspectionRect, type GeneralImagePixels } from './types';
import { decodeGeneralImagePixels } from './pixels';

export const GENERAL_IMAGE_PARTIAL_APPLICATION_SCHEMA = 'partial-application-diagnostics-v1';

export type PartialApplicationFindingKind = 'enclosed-unchanged-island' | 'boundary-fringe';

export interface PartialApplicationRaster {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface PartialApplicationNormalizedBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PartialApplicationComponent {
  readonly id: string;
  readonly kind: PartialApplicationFindingKind;
  readonly pixelCount: number;
  readonly bbox: GeneralImageInspectionRect;
  readonly normalizedBbox: PartialApplicationNormalizedBox;
  readonly cropRect: GeneralImageInspectionRect;
  readonly meanCandidateDelta: number;
  readonly meanSourceToRefDelta: number;
  readonly meanCandidateToChangedDelta: number;
  readonly maxDistanceFromChanged: number;
  readonly insideEffectiveMaskPixels: number;
}

export interface PartialApplicationDiagnostics {
  readonly schema: typeof GENERAL_IMAGE_PARTIAL_APPLICATION_SCHEMA;
  readonly advisoryOnly: true;
  readonly width: number;
  readonly height: number;
  readonly changedThreshold: number;
  readonly unchangedThreshold: number;
  readonly changedPixelCount: number;
  readonly filledHullPixelCount: number;
  readonly effectiveMaskActivePixels: number | null;
  readonly enclosedIslandCount: number;
  readonly enclosedIslandPixels: number;
  readonly boundaryFringeCount: number;
  readonly boundaryFringePixels: number;
  readonly enclosedIslands: readonly PartialApplicationComponent[];
  readonly boundaryFringes: readonly PartialApplicationComponent[];
  readonly surfacedFindings: readonly PartialApplicationComponent[];
  readonly recommendedCropRects: readonly GeneralImageInspectionRect[];
}

export interface MeasurePartialApplicationOptions {
  readonly source: PartialApplicationRaster;
  readonly candidate: PartialApplicationRaster;
  readonly effectiveMask?: PartialApplicationRaster | null;
  readonly protectionMask?: PartialApplicationRaster | null;
  readonly maxCropRects?: number;
}

const MAX_ANALYSIS_PIXELS = 1_048_576;
const MAX_BFS_DIST = 24;
const MAX_BRIDGE_SPAN_PX = 28;
const MAX_REPORTED_PER_KIND = 6;
const MAX_SURFACED_FINDINGS = 3;
const MAX_CROP_SPAN = 384;
const MIN_CROP_SPAN = 96;
const CROP_PADDING = 28;

const FLAG_PROTECTED = 1;
const FLAG_EFFECTIVE = 2;
const FLAG_CHANGED = 4;
const FLAG_CORE_CHANGED = 8;
const FLAG_HULL_OBSTACLE = 16;
const FLAG_EXTERIOR = 32;
const FLAG_STRICT_EXTERIOR = 64;
const FLAG_CANDIDATE = 128;

const clamp = (value: number, min: number, max: number): number => Math.max(min, Math.min(max, value));
const round3 = (value: number): number => Math.round(value * 1000) / 1000;

function checkRaster(raster: PartialApplicationRaster, width: number, height: number): void {
  if (!Number.isSafeInteger(raster.width) || !Number.isSafeInteger(raster.height) || raster.width < 1 || raster.height < 1
    || raster.width * raster.height > GENERAL_IMAGE_LIMITS.maxPixels || raster.width !== width || raster.height !== height
    || !(raster.rgba instanceof Uint8Array) || raster.rgba.byteLength !== width * height * 4) {
    throw new Error('Invalid partial-application diagnostic raster.');
  }
}

interface RawComponent {
  readonly kind: PartialApplicationFindingKind;
  pixelCount: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  sumCandidateDelta: number;
  sumSourceToRefDelta: number;
  sumCandidateToChangedDelta: number;
  maxDist: number;
  insideEffectivePixels: number;
  strictInteriorPixels: number;
  touchesStrictExteriorPixels: number;
  sameColorPixels: number;
}

function mergeNearbyComponents(components: readonly RawComponent[], gapPx: number, maxSpanPx: number): RawComponent[] {
  const list = components.map(item => ({ ...item }));
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < list.length; i += 1) {
      const a = list[i]!;
      for (let j = i + 1; j < list.length; j += 1) {
        const b = list[j]!;
        const gapX = Math.max(0, Math.max(a.minX, b.minX) - Math.min(a.maxX, b.maxX) - 1);
        const gapY = Math.max(0, Math.max(a.minY, b.minY) - Math.min(a.maxY, b.maxY) - 1);
        const minX = Math.min(a.minX, b.minX);
        const minY = Math.min(a.minY, b.minY);
        const maxX = Math.max(a.maxX, b.maxX);
        const maxY = Math.max(a.maxY, b.maxY);
        if (gapX <= gapPx && gapY <= gapPx && maxX - minX + 1 <= maxSpanPx && maxY - minY + 1 <= maxSpanPx) {
          a.pixelCount += b.pixelCount;
          a.minX = minX;
          a.minY = minY;
          a.maxX = maxX;
          a.maxY = maxY;
          a.sumCandidateDelta += b.sumCandidateDelta;
          a.sumSourceToRefDelta += b.sumSourceToRefDelta;
          a.sumCandidateToChangedDelta += b.sumCandidateToChangedDelta;
          a.maxDist = Math.max(a.maxDist, b.maxDist);
          a.insideEffectivePixels += b.insideEffectivePixels;
          a.strictInteriorPixels += b.strictInteriorPixels;
          a.touchesStrictExteriorPixels += b.touchesStrictExteriorPixels;
          a.sameColorPixels += b.sameColorPixels;
          list.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }
  return list;
}

function buildCropRect(bbox: GeneralImageInspectionRect, imageWidth: number, imageHeight: number): GeneralImageInspectionRect {
  const maxW = Math.min(imageWidth, MAX_CROP_SPAN);
  const maxH = Math.min(imageHeight, MAX_CROP_SPAN);
  const minW = Math.min(imageWidth, MIN_CROP_SPAN);
  const minH = Math.min(imageHeight, MIN_CROP_SPAN);
  const targetW = clamp(bbox.width + CROP_PADDING * 2, minW, maxW);
  const targetH = clamp(bbox.height + CROP_PADDING * 2, minH, maxH);
  const centerX = bbox.x + Math.floor(bbox.width / 2);
  const centerY = bbox.y + Math.floor(bbox.height / 2);
  const x = clamp(centerX - Math.floor(targetW / 2), 0, Math.max(0, imageWidth - targetW));
  const y = clamp(centerY - Math.floor(targetH / 2), 0, Math.max(0, imageHeight - targetH));
  return Object.freeze({ x, y, width: targetW, height: targetH });
}

function unionRect(a: GeneralImageInspectionRect, b: GeneralImageInspectionRect): GeneralImageInspectionRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return { x, y, width: right - x, height: bottom - y };
}

/** Clamps and rounds bbox so normalizedBbox is strictly inside cropRect and passes qualityEvidenceProtocol bounds. */
function clampFindingToCrop(
  rawBbox: GeneralImageInspectionRect,
  cropRect: GeneralImageInspectionRect,
  imageWidth: number,
  imageHeight: number,
): Readonly<{ bbox: GeneralImageInspectionRect; normalizedBbox: PartialApplicationNormalizedBox }> {
  const marginX = cropRect.width > 6 ? 1 : 0;
  const marginY = cropRect.height > 6 ? 1 : 0;
  const minLeft = cropRect.x + marginX;
  const minTop = cropRect.y + marginY;
  const maxRight = cropRect.x + cropRect.width - marginX;
  const maxBottom = cropRect.y + cropRect.height - marginY;
  const minSpanX = Math.min(maxRight - minLeft, Math.max(1, Math.ceil(imageWidth / 2500)));
  const minSpanY = Math.min(maxBottom - minTop, Math.max(1, Math.ceil(imageHeight / 2500)));

  let left = clamp(rawBbox.x, minLeft, Math.max(minLeft, maxRight - minSpanX));
  let top = clamp(rawBbox.y, minTop, Math.max(minTop, maxBottom - minSpanY));
  const right = clamp(rawBbox.x + rawBbox.width, left + minSpanX, maxRight);
  const bottom = clamp(rawBbox.y + rawBbox.height, top + minSpanY, maxBottom);
  if (right - left < minSpanX) left = Math.max(minLeft, right - minSpanX);
  if (bottom - top < minSpanY) top = Math.max(minTop, bottom - minSpanY);

  const bbox = Object.freeze({ x: left, y: top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) });
  const cropRight = cropRect.x + cropRect.width;
  const cropBottom = cropRect.y + cropRect.height;

  let normX = clamp(Math.ceil((bbox.x / imageWidth) * 10000) / 10000, 0, 0.9999);
  let normY = clamp(Math.ceil((bbox.y / imageHeight) * 10000) / 10000, 0, 0.9999);
  if (normX * imageWidth < cropRect.x) normX = clamp(Math.ceil((cropRect.x / imageWidth) * 10000) / 10000, 0, 0.9999);
  if (normY * imageHeight < cropRect.y) normY = clamp(Math.ceil((cropRect.y / imageHeight) * 10000) / 10000, 0, 0.9999);

  const maxNormRight = Math.min(1, Math.floor((cropRight / imageWidth) * 10000) / 10000);
  const maxNormBottom = Math.min(1, Math.floor((cropBottom / imageHeight) * 10000) / 10000);
  const rawNormRight = clamp(Math.floor(((bbox.x + bbox.width) / imageWidth) * 10000) / 10000, normX + 0.0001, Math.max(normX + 0.0001, maxNormRight));
  const rawNormBottom = clamp(Math.floor(((bbox.y + bbox.height) / imageHeight) * 10000) / 10000, normY + 0.0001, Math.max(normY + 0.0001, maxNormBottom));

  let normW = Math.max(0.0001, Math.round((rawNormRight - normX) * 10000) / 10000);
  let normH = Math.max(0.0001, Math.round((rawNormBottom - normY) * 10000) / 10000);
  if ((normX + normW) * imageWidth - cropRight > 0.25 && normW > 0.0001) {
    normW = Math.max(0.0001, Math.round((maxNormRight - normX) * 10000) / 10000);
  }
  if ((normY + normH) * imageHeight - cropBottom > 0.25 && normH > 0.0001) {
    normH = Math.max(0.0001, Math.round((maxNormBottom - normY) * 10000) / 10000);
  }
  if (normX + normW > 1) normX = Math.max(0, Math.round((1 - normW) * 10000) / 10000);
  if (normY + normH > 1) normY = Math.max(0, Math.round((1 - normH) * 10000) / 10000);

  return {
    bbox,
    normalizedBbox: Object.freeze({ x: normX, y: normY, width: normW, height: normH }),
  };
}

export function measurePartialApplicationDiagnostics(options: MeasurePartialApplicationOptions): PartialApplicationDiagnostics {
  const { source, candidate, effectiveMask = null, protectionMask = null } = options;
  const maxCropRects = clamp(options.maxCropRects ?? 2, 1, GENERAL_IMAGE_LIMITS.maxInspections);
  const { width, height } = source;
  checkRaster(source, width, height);
  checkRaster(candidate, width, height);
  if (effectiveMask) checkRaster(effectiveMask, width, height);
  if (protectionMask) checkRaster(protectionMask, width, height);

  const src = source.rgba;
  const cand = candidate.rgba;
  const eff = effectiveMask?.rgba ?? null;
  const prot = protectionMask?.rgba ?? null;

  const step = Math.max(1, Math.ceil(Math.sqrt((width * height) / MAX_ANALYSIS_PIXELS)));
  const gw = Math.ceil(width / step);
  const gh = Math.ceil(height / step);
  const gn = gw * gh;
  const scaleArea = step * step;

  const delta = new Uint8Array(gn);
  const flags = new Uint8Array(gn);
  const hist = new Int32Array(256);

  let meaningfulCount = 0;
  let effectiveActiveCount = 0;
  let effectiveZeroCount = 0;

  for (let gy = 0; gy < gh; gy += 1) {
    const ny = Math.min(height - 1, gy * step);
    const rowOffset = gy * gw;
    const nativeRowOffset = ny * width;
    for (let gx = 0; gx < gw; gx += 1) {
      const nx = Math.min(width - 1, gx * step);
      const gi = rowOffset + gx;
      const pi = (nativeRowOffset + nx) * 4;
      const dR = Math.abs(cand[pi]! - src[pi]!);
      const dG = Math.abs(cand[pi + 1]! - src[pi + 1]!);
      const dB = Math.abs(cand[pi + 2]! - src[pi + 2]!);
      const dA = Math.abs(cand[pi + 3]! - src[pi + 3]!);
      const d = Math.max(dR, dG, dB, dA);
      delta[gi] = d;

      let f = 0;
      if (prot && prot[pi + 3] === 0) f |= FLAG_PROTECTED;
      if (eff) {
        if (eff[pi + 3]! >= 128) {
          f |= FLAG_EFFECTIVE;
          effectiveActiveCount += 1;
        } else if (eff[pi + 3] === 0) {
          effectiveZeroCount += 1;
        }
      }
      flags[gi] = f;
      if ((f & FLAG_PROTECTED) === 0 && d >= 6) {
        hist[d]! += 1;
        meaningfulCount += 1;
      }
    }
  }

  const effectiveMaskActivePixels = eff ? Math.min(width * height, effectiveActiveCount * scaleArea) : null;
  const emptyResult = (changedThreshold: number, unchangedThreshold: number, changedPixelCount: number, filledHullPixelCount = changedPixelCount): PartialApplicationDiagnostics => Object.freeze({
    schema: GENERAL_IMAGE_PARTIAL_APPLICATION_SCHEMA,
    advisoryOnly: true,
    width,
    height,
    changedThreshold,
    unchangedThreshold,
    changedPixelCount,
    filledHullPixelCount,
    effectiveMaskActivePixels,
    enclosedIslandCount: 0,
    enclosedIslandPixels: 0,
    boundaryFringeCount: 0,
    boundaryFringePixels: 0,
    enclosedIslands: Object.freeze([]),
    boundaryFringes: Object.freeze([]),
    surfacedFindings: Object.freeze([]),
    recommendedCropRects: Object.freeze([]),
  });

  if (meaningfulCount < 16 || gw < 6 || gh < 6) {
    return emptyResult(8, 4, meaningfulCount * scaleArea);
  }

  let acc = 0;
  let medianDelta = 16;
  const halfMeaningful = Math.ceil(meaningfulCount * 0.5);
  for (let d = 6; d < 256; d += 1) {
    acc += hist[d]!;
    if (acc >= halfMeaningful) {
      medianDelta = d;
      break;
    }
  }

  const changedThreshold = clamp(Math.round(medianDelta * 0.35), 8, 24);
  const unchangedThreshold = clamp(Math.round(changedThreshold * 0.45), 4, 10);
  const coreThreshold = Math.max(changedThreshold, Math.round(medianDelta * 0.55));
  const hasSelectiveEffectiveMask = eff !== null && effectiveActiveCount > 0 && effectiveZeroCount > 0;

  let changedGridCount = 0;
  for (let gi = 0; gi < gn; gi += 1) {
    if ((flags[gi]! & FLAG_PROTECTED) === 0 && delta[gi]! >= changedThreshold) {
      flags[gi]! |= FLAG_CHANGED | FLAG_HULL_OBSTACLE;
      changedGridCount += 1;
    } else if (hasSelectiveEffectiveMask && (flags[gi]! & FLAG_EFFECTIVE) !== 0) {
      flags[gi]! |= FLAG_HULL_OBSTACLE;
    }
  }

  const changedPixelCount = Math.min(width * height, changedGridCount * scaleArea);
  if (changedGridCount < 16) {
    return emptyResult(changedThreshold, unchangedThreshold, changedPixelCount);
  }

  const dist = new Uint8Array(gn);
  dist.fill(255);
  const seed = new Int32Array(gn);
  seed.fill(-1);
  const queue = new Int32Array(gn);
  let head = 0;
  let tail = 0;

  for (let gy = 0; gy < gh; gy += 1) {
    const rowOffset = gy * gw;
    for (let gx = 0; gx < gw; gx += 1) {
      const gi = rowOffset + gx;
      if ((flags[gi]! & FLAG_CHANGED) === 0) continue;
      const interior = gx > 0 && gx + 1 < gw && gy > 0 && gy + 1 < gh
        && (flags[gi - 1]! & FLAG_CHANGED) !== 0
        && (flags[gi + 1]! & FLAG_CHANGED) !== 0
        && (flags[gi - gw]! & FLAG_CHANGED) !== 0
        && (flags[gi + gw]! & FLAG_CHANGED) !== 0;
      if (delta[gi]! >= coreThreshold || interior) {
        flags[gi]! |= FLAG_CORE_CHANGED;
        dist[gi] = 0;
        seed[gi] = gi;
        queue[tail++] = gi;
      }
    }
  }

  if (tail === 0) {
    for (let gi = 0; gi < gn; gi += 1) {
      if ((flags[gi]! & FLAG_CHANGED) !== 0) {
        flags[gi]! |= FLAG_CORE_CHANGED;
        dist[gi] = 0;
        seed[gi] = gi;
        queue[tail++] = gi;
      }
    }
  }

  const maxBfsSteps = Math.max(4, Math.round(MAX_BFS_DIST / step));
  while (head < tail) {
    const cur = queue[head++]!;
    const nextDist = dist[cur]! + 1;
    if (nextDist > maxBfsSteps) continue;
    const cx = cur % gw;
    const cy = (cur - cx) / gw;
    const curSeed = seed[cur]!;
    if (cx > 0 && dist[cur - 1] === 255) { dist[cur - 1] = nextDist; seed[cur - 1] = curSeed; queue[tail++] = cur - 1; }
    if (cx + 1 < gw && dist[cur + 1] === 255) { dist[cur + 1] = nextDist; seed[cur + 1] = curSeed; queue[tail++] = cur + 1; }
    if (cy > 0 && dist[cur - gw] === 255) { dist[cur - gw] = nextDist; seed[cur - gw] = curSeed; queue[tail++] = cur - gw; }
    if (cy + 1 < gh && dist[cur + gw] === 255) { dist[cur + gw] = nextDist; seed[cur + gw] = curSeed; queue[tail++] = cur + gw; }
  }

  // 1. Strict exterior flood-fill (unbridged CHANGED) to identify true topological interior holes.
  head = 0;
  tail = 0;
  const pushStrictBorder = (gi: number): void => {
    if ((flags[gi]! & (FLAG_CHANGED | FLAG_STRICT_EXTERIOR)) === 0) {
      flags[gi]! |= FLAG_STRICT_EXTERIOR;
      queue[tail++] = gi;
    }
  };
  for (let gx = 0; gx < gw; gx += 1) {
    pushStrictBorder(gx);
    pushStrictBorder((gh - 1) * gw + gx);
  }
  for (let gy = 1; gy + 1 < gh; gy += 1) {
    pushStrictBorder(gy * gw);
    pushStrictBorder(gy * gw + gw - 1);
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % gw;
    const cy = (cur - cx) / gw;
    if (cx > 0) pushStrictBorder(cur - 1);
    if (cx + 1 < gw) pushStrictBorder(cur + 1);
    if (cy > 0) pushStrictBorder(cur - gw);
    if (cy + 1 < gh) pushStrictBorder(cur + gw);
  }

  // 2. Span-bridged filled hull to close recesses and concavities up to MAX_BRIDGE_SPAN_PX.
  const maxBridgeSpan = Math.max(3, Math.round(MAX_BRIDGE_SPAN_PX / step));
  for (let gy = 0; gy < gh; gy += 1) {
    const rowOffset = gy * gw;
    let lastX = -1;
    for (let gx = 0; gx < gw; gx += 1) {
      if ((flags[rowOffset + gx]! & FLAG_CHANGED) !== 0) {
        if (lastX >= 0 && gx - lastX > 1 && gx - lastX <= maxBridgeSpan + 1) {
          for (let fillX = lastX + 1; fillX < gx; fillX += 1) flags[rowOffset + fillX]! |= FLAG_HULL_OBSTACLE;
        }
        lastX = gx;
      }
    }
  }
  for (let gx = 0; gx < gw; gx += 1) {
    let lastY = -1;
    for (let gy = 0; gy < gh; gy += 1) {
      if ((flags[gy * gw + gx]! & FLAG_CHANGED) !== 0) {
        if (lastY >= 0 && gy - lastY > 1 && gy - lastY <= maxBridgeSpan + 1) {
          for (let fillY = lastY + 1; fillY < gy; fillY += 1) flags[fillY * gw + gx]! |= FLAG_HULL_OBSTACLE;
        }
        lastY = gy;
      }
    }
  }

  head = 0;
  tail = 0;
  const pushHullBorder = (gi: number): void => {
    if ((flags[gi]! & (FLAG_HULL_OBSTACLE | FLAG_EXTERIOR)) === 0) {
      flags[gi]! |= FLAG_EXTERIOR;
      queue[tail++] = gi;
    }
  };
  for (let gx = 0; gx < gw; gx += 1) {
    pushHullBorder(gx);
    pushHullBorder((gh - 1) * gw + gx);
  }
  for (let gy = 1; gy + 1 < gh; gy += 1) {
    pushHullBorder(gy * gw);
    pushHullBorder(gy * gw + gw - 1);
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % gw;
    const cy = (cur - cx) / gw;
    if (cx > 0) pushHullBorder(cur - 1);
    if (cx + 1 < gw) pushHullBorder(cur + 1);
    if (cy > 0) pushHullBorder(cur - gw);
    if (cy + 1 < gh) pushHullBorder(cur + gw);
  }

  let filledHullGridCount = 0;
  for (let gi = 0; gi < gn; gi += 1) {
    if ((flags[gi]! & FLAG_EXTERIOR) === 0) filledHullGridCount += 1;
  }
  const filledHullPixelCount = Math.min(width * height, filledHullGridCount * scaleArea);

  const nativeByteOffset = (gi: number): number => {
    const gx = gi % gw;
    const gy = (gi - gx) / gw;
    return (Math.min(height - 1, gy * step) * width + Math.min(width - 1, gx * step)) * 4;
  };

  const evaluateColorRelation = (gi: number, ref: number) => {
    const pi = nativeByteOffset(gi);
    const pr = nativeByteOffset(ref);
    const sR = src[pi]!, sG = src[pi + 1]!, sB = src[pi + 2]!;
    const srR = src[pr]!, srG = src[pr + 1]!, srB = src[pr + 2]!;
    const cR = cand[pi]!, cG = cand[pi + 1]!, cB = cand[pi + 2]!;
    const crR = cand[pr]!, crG = cand[pr + 1]!, crB = cand[pr + 2]!;

    const dSrcR = Math.abs(sR - srR), dSrcG = Math.abs(sG - srG), dSrcB = Math.abs(sB - srB);
    const srcMaxDiff = Math.max(dSrcR, dSrcG, dSrcB);
    const srcL1Diff = dSrcR + dSrcG + dSrcB;
    const srcLuma = (sR * 77 + sG * 150 + sB * 29) >> 8;
    const srLuma = (srR * 77 + srG * 150 + srB * 29) >> 8;
    const srcLumaDiff = Math.abs(srcLuma - srLuma);
    const srcChromaDiff = Math.max(
      Math.abs((sR - sG) - (srR - srG)),
      Math.abs((sG - sB) - (srG - srB)),
      Math.abs((sR - sB) - (srR - srB)),
    );
    const candToRefDiff = Math.max(Math.abs(cR - crR), Math.abs(cG - crG), Math.abs(cB - crB));
    const refDelta = delta[ref]!;
    const sourceMatches = (srcMaxDiff <= 52 && srcL1Diff <= 120) || (srcChromaDiff <= 24 && srcLumaDiff <= 68);
    const candidateMissed = delta[gi]! <= Math.max(unchangedThreshold, Math.round(refDelta * 0.42))
      && candToRefDiff >= Math.max(14, Math.round(refDelta * 0.35));
    return { srcMaxDiff, candToRefDiff, refDelta, sourceMatches, candidateMissed };
  };

  // 3. Detect enclosed unchanged islands inside the filled hull.
  for (let gi = 0; gi < gn; gi += 1) {
    const f = flags[gi]!;
    if ((f & (FLAG_PROTECTED | FLAG_CHANGED | FLAG_EXTERIOR)) !== 0) continue;
    const d = dist[gi]!;
    const ref = seed[gi]!;
    if (d < 1 || d > maxBfsSteps || ref < 0) continue;
    const rel = evaluateColorRelation(gi, ref);
    const strictInteriorActiveHole = (f & FLAG_STRICT_EXTERIOR) === 0
      && (!hasSelectiveEffectiveMask || (f & FLAG_EFFECTIVE) !== 0)
      && delta[gi]! <= unchangedThreshold
      && rel.candToRefDiff >= Math.max(14, Math.round(rel.refDelta * 0.35));
    if ((rel.sourceMatches && rel.candidateMissed) || strictInteriorActiveHole) {
      flags[gi] = f | FLAG_CANDIDATE;
    }
  }

  const visited = new Uint8Array(gn);
  const rawIslands: RawComponent[] = [];
  const componentMembers: number[] = [];

  for (let start = 0; start < gn; start += 1) {
    if ((flags[start]! & FLAG_CANDIDATE) === 0 || visited[start] !== 0) continue;
    visited[start] = 1;
    head = 0;
    tail = 0;
    queue[tail++] = start;
    componentMembers.length = 0;

    let minX = gw, minY = gh, maxX = 0, maxY = 0;
    let sumCandidateDelta = 0, sumSourceToRefDelta = 0, sumCandidateToChangedDelta = 0;
    let maxDist = 0, insideEffectivePixels = 0, strictInteriorPixels = 0, touchesStrictExteriorPixels = 0, sameColorPixels = 0;

    while (head < tail) {
      const cur = queue[head++]!;
      componentMembers.push(cur);
      const cx = cur % gw;
      const cy = (cur - cx) / gw;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      const f = flags[cur]!;
      const d = dist[cur]! * step;
      if (d > maxDist) maxDist = d;
      if ((f & FLAG_EFFECTIVE) !== 0) insideEffectivePixels += scaleArea;
      if ((f & FLAG_STRICT_EXTERIOR) === 0) strictInteriorPixels += scaleArea;

      const touchesStrictExt = (cx > 0 && (flags[cur - 1]! & FLAG_STRICT_EXTERIOR) !== 0)
        || (cx + 1 < gw && (flags[cur + 1]! & FLAG_STRICT_EXTERIOR) !== 0)
        || (cy > 0 && (flags[cur - gw]! & FLAG_STRICT_EXTERIOR) !== 0)
        || (cy + 1 < gh && (flags[cur + gw]! & FLAG_STRICT_EXTERIOR) !== 0);
      if (touchesStrictExt) touchesStrictExteriorPixels += scaleArea;

      const rel = evaluateColorRelation(cur, seed[cur]!);
      if (rel.sourceMatches) sameColorPixels += scaleArea;
      sumCandidateDelta += delta[cur]! * scaleArea;
      sumSourceToRefDelta += rel.srcMaxDiff * scaleArea;
      sumCandidateToChangedDelta += rel.candToRefDiff * scaleArea;

      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = cy + dy;
        if (ny < 0 || ny >= gh) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= gw) continue;
          const nb = ny * gw + nx;
          if ((flags[nb]! & FLAG_CANDIDATE) !== 0 && visited[nb] === 0) {
            visited[nb] = 1;
            queue[tail++] = nb;
          }
        }
      }
    }

    const pixelCount = componentMembers.length * scaleArea;
    const isOuterBoundaryRim = strictInteriorPixels === 0 && (maxDist <= 2 || touchesStrictExteriorPixels * 3 > pixelCount);
    const isOversizedDifferentColorHole = sameColorPixels * 2 < pixelCount && pixelCount > 240;
    const qualifiesAsIsland = pixelCount >= 6
      && !isOuterBoundaryRim
      && !isOversizedDifferentColorHole
      && (maxDist >= 2 || strictInteriorPixels >= 6);

    if (qualifiesAsIsland) {
      rawIslands.push({
        kind: 'enclosed-unchanged-island',
        pixelCount,
        minX: minX * step,
        minY: minY * step,
        maxX: Math.min(width - 1, (maxX + 1) * step - 1),
        maxY: Math.min(height - 1, (maxY + 1) * step - 1),
        sumCandidateDelta,
        sumSourceToRefDelta,
        sumCandidateToChangedDelta,
        maxDist,
        insideEffectivePixels,
        strictInteriorPixels,
        touchesStrictExteriorPixels,
        sameColorPixels,
      });
    } else {
      for (const member of componentMembers) flags[member]! &= ~FLAG_CANDIDATE;
    }
  }

  const mergedIslands = mergeNearbyComponents(rawIslands, 6, 160)
    .sort((a, b) => b.sumCandidateToChangedDelta - a.sumCandidateToChangedDelta || b.pixelCount - a.pixelCount || a.minY - b.minY || a.minX - b.minX);

  // 4. Detect boundary fringes (thin band just inside/outside the changed region whose color stays close to source object color).
  const maxFringeDist = Math.max(1, Math.round(4 / step));
  const outwardDivergesFromObject = (gi: number, ref: number): boolean => {
    const f = flags[gi]!;
    // Permission alone does not identify the object's edge; enclosed holes bypass exterior sampling.
    if ((f & FLAG_STRICT_EXTERIOR) === 0) return true;
    const gx = gi % gw, gy = (gi - gx) / gw;
    const rx = ref % gw, ry = (ref - rx) / gw;
    const dx = gx - rx, dy = gy - ry;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len, uy = dy / len;
    const pr = nativeByteOffset(ref);
    const srR = src[pr]!, srG = src[pr + 1]!, srB = src[pr + 2]!;
    const srLuma = (srR * 77 + srG * 150 + srB * 29) >> 8;
    const maxOutSteps = Math.max(2, Math.round(6 / step));
    for (let s = 1; s <= maxOutSteps; s += 1) {
      const ox = Math.round(gx + ux * s);
      const oy = Math.round(gy + uy * s);
      if (ox < 0 || ox >= gw || oy < 0 || oy >= gh) return true;
      const oi = oy * gw + ox;
      if ((flags[oi]! & FLAG_CHANGED) !== 0) return true;
      const po = nativeByteOffset(oi);
      const oR = src[po]!, oG = src[po + 1]!, oB = src[po + 2]!;
      const maxDiff = Math.max(Math.abs(oR - srR), Math.abs(oG - srG), Math.abs(oB - srB));
      const oLuma = (oR * 77 + oG * 150 + oB * 29) >> 8;
      if (maxDiff >= 36 || Math.abs(oLuma - srLuma) >= 28) return true;
    }
    return false;
  };

  visited.fill(0);
  for (let gi = 0; gi < gn; gi += 1) {
    const f = flags[gi]!;
    if ((f & (FLAG_PROTECTED | FLAG_CANDIDATE | FLAG_CORE_CHANGED)) !== 0) continue;
    const d = dist[gi]!;
    const ref = seed[gi]!;
    if (d < 1 || d > maxFringeDist || ref < 0) continue;
    const rel = evaluateColorRelation(gi, ref);
    if (rel.sourceMatches && rel.candidateMissed && outwardDivergesFromObject(gi, ref)) {
      visited[gi] = 1;
    }
  }

  const rawFringes: RawComponent[] = [];
  for (let start = 0; start < gn; start += 1) {
    if (visited[start] !== 1) continue;
    visited[start] = 2;
    head = 0;
    tail = 0;
    queue[tail++] = start;

    let count = 0;
    let minX = gw, minY = gh, maxX = 0, maxY = 0;
    let sumCandidateDelta = 0, sumSourceToRefDelta = 0, sumCandidateToChangedDelta = 0;
    let maxDist = 0, insideEffectivePixels = 0;

    while (head < tail) {
      const cur = queue[head++]!;
      count += 1;
      const cx = cur % gw;
      const cy = (cur - cx) / gw;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      const d = dist[cur]! * step;
      if (d > maxDist) maxDist = d;
      if ((flags[cur]! & FLAG_EFFECTIVE) !== 0) insideEffectivePixels += scaleArea;

      const rel = evaluateColorRelation(cur, seed[cur]!);
      sumCandidateDelta += delta[cur]! * scaleArea;
      sumSourceToRefDelta += rel.srcMaxDiff * scaleArea;
      sumCandidateToChangedDelta += rel.candToRefDiff * scaleArea;

      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = cy + dy;
        if (ny < 0 || ny >= gh) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= gw) continue;
          const nb = ny * gw + nx;
          if (visited[nb] === 1) {
            visited[nb] = 2;
            queue[tail++] = nb;
          }
        }
      }
    }

    const pixelCount = count * scaleArea;
    const nativeMinX = minX * step;
    const nativeMinY = minY * step;
    const nativeMaxX = Math.min(width - 1, (maxX + 1) * step - 1);
    const nativeMaxY = Math.min(height - 1, (maxY + 1) * step - 1);
    const span = Math.max(nativeMaxX - nativeMinX + 1, nativeMaxY - nativeMinY + 1);

    if (pixelCount >= 12 && span >= 8) {
      rawFringes.push({
        kind: 'boundary-fringe',
        pixelCount,
        minX: nativeMinX,
        minY: nativeMinY,
        maxX: nativeMaxX,
        maxY: nativeMaxY,
        sumCandidateDelta,
        sumSourceToRefDelta,
        sumCandidateToChangedDelta,
        maxDist,
        insideEffectivePixels,
        strictInteriorPixels: 0,
        touchesStrictExteriorPixels: pixelCount,
        sameColorPixels: pixelCount,
      });
    }
  }

  const mergedFringes = mergeNearbyComponents(rawFringes, 6, 280)
    .sort((a, b) => b.sumCandidateToChangedDelta - a.sumCandidateToChangedDelta || b.pixelCount - a.pixelCount || a.minY - b.minY || a.minX - b.minX);

  const enclosedIslandCount = mergedIslands.length;
  const enclosedIslandPixels = mergedIslands.reduce((sum, item) => sum + item.pixelCount, 0);
  const boundaryFringeCount = mergedFringes.length;
  const boundaryFringePixels = mergedFringes.reduce((sum, item) => sum + item.pixelCount, 0);

  const toComponent = (raw: RawComponent, index: number, customCrop?: GeneralImageInspectionRect): PartialApplicationComponent => {
    const rawBbox: GeneralImageInspectionRect = {
      x: raw.minX,
      y: raw.minY,
      width: Math.max(1, raw.maxX - raw.minX + 1),
      height: Math.max(1, raw.maxY - raw.minY + 1),
    };
    const cropRect = customCrop ?? buildCropRect(rawBbox, width, height);
    const { bbox, normalizedBbox } = clampFindingToCrop(rawBbox, cropRect, width, height);
    const prefix = raw.kind === 'enclosed-unchanged-island' ? 'partial-island' : 'partial-fringe';
    return Object.freeze({
      id: `${prefix}-${index + 1}`,
      kind: raw.kind,
      pixelCount: raw.pixelCount,
      bbox,
      normalizedBbox,
      cropRect,
      meanCandidateDelta: round3(raw.sumCandidateDelta / raw.pixelCount),
      meanSourceToRefDelta: round3(raw.sumSourceToRefDelta / raw.pixelCount),
      meanCandidateToChangedDelta: round3(raw.sumCandidateToChangedDelta / raw.pixelCount),
      maxDistanceFromChanged: raw.maxDist,
      insideEffectiveMaskPixels: raw.insideEffectivePixels,
    });
  };

  const enclosedIslands = Object.freeze(mergedIslands.slice(0, MAX_REPORTED_PER_KIND).map((raw, index) => toComponent(raw, index)));
  const boundaryFringes = Object.freeze(mergedFringes.slice(0, MAX_REPORTED_PER_KIND).map((raw, index) => toComponent(raw, index)));

  // 5. Select worst locations for surfacedFindings and recommendedCropRects (clustering nearby findings when they fit in <= 384x384).
  const candidates: { raw: RawComponent; index: number }[] = [];
  if (mergedIslands[0]) candidates.push({ raw: mergedIslands[0], index: 0 });
  if (mergedFringes[0]) candidates.push({ raw: mergedFringes[0], index: 0 });
  if (mergedIslands[1]) candidates.push({ raw: mergedIslands[1], index: 1 });
  if (mergedFringes[1]) candidates.push({ raw: mergedFringes[1], index: 1 });

  const cropGroups: { bbox: GeneralImageInspectionRect; members: { raw: RawComponent; index: number }[] }[] = [];
  for (const entry of candidates) {
    if (cropGroups.reduce((sum, group) => sum + group.members.length, 0) >= MAX_SURFACED_FINDINGS) break;
    const itemBox: GeneralImageInspectionRect = {
      x: entry.raw.minX,
      y: entry.raw.minY,
      width: Math.max(1, entry.raw.maxX - entry.raw.minX + 1),
      height: Math.max(1, entry.raw.maxY - entry.raw.minY + 1),
    };
    let placed = false;
    for (const group of cropGroups) {
      const combined = unionRect(group.bbox, itemBox);
      if (combined.width + CROP_PADDING * 2 <= MAX_CROP_SPAN && combined.height + CROP_PADDING * 2 <= MAX_CROP_SPAN) {
        group.bbox = combined;
        group.members.push(entry);
        placed = true;
        break;
      }
    }
    if (!placed && cropGroups.length < maxCropRects) {
      cropGroups.push({ bbox: itemBox, members: [entry] });
    }
  }

  const recommendedCropRects: GeneralImageInspectionRect[] = [];
  const surfacedFindings: PartialApplicationComponent[] = [];
  for (const group of cropGroups) {
    const cropRect = buildCropRect(group.bbox, width, height);
    recommendedCropRects.push(cropRect);
    for (const member of group.members) {
      surfacedFindings.push(toComponent(member.raw, member.index, cropRect));
    }
  }

  return Object.freeze({
    schema: GENERAL_IMAGE_PARTIAL_APPLICATION_SCHEMA,
    advisoryOnly: true,
    width,
    height,
    changedThreshold,
    unchangedThreshold,
    changedPixelCount,
    filledHullPixelCount,
    effectiveMaskActivePixels,
    enclosedIslandCount,
    enclosedIslandPixels,
    boundaryFringeCount,
    boundaryFringePixels,
    enclosedIslands,
    boundaryFringes,
    surfacedFindings: Object.freeze(surfacedFindings),
    recommendedCropRects: Object.freeze(recommendedCropRects),
  });
}

export function measureGeneralImagePartialApplication(options: Readonly<{
  source: GeneralImagePixels;
  candidate: GeneralImagePixels;
  effectiveMask?: GeneralImagePixels | null;
  protectionMask?: GeneralImagePixels | null;
  maxCropRects?: number;
}>): PartialApplicationDiagnostics | null {
  const { source, candidate, effectiveMask = null, protectionMask = null, maxCropRects } = options;
  if (source.width !== candidate.width || source.height !== candidate.height) return null;
  if (effectiveMask && (effectiveMask.width !== source.width || effectiveMask.height !== source.height)) return null;
  if (protectionMask && (protectionMask.width !== source.width || protectionMask.height !== source.height)) return null;
  const sourceBytes = decodeGeneralImagePixels(source);
  const candidateBytes = decodeGeneralImagePixels(candidate);
  const effectiveBytes = effectiveMask ? decodeGeneralImagePixels(effectiveMask) : null;
  const protectionBytes = protectionMask ? decodeGeneralImagePixels(protectionMask) : null;
  try {
    if (!sourceBytes || !candidateBytes || (effectiveMask && !effectiveBytes) || (protectionMask && !protectionBytes)) return null;
    return measurePartialApplicationDiagnostics({
      source: { width: source.width, height: source.height, rgba: sourceBytes },
      candidate: { width: candidate.width, height: candidate.height, rgba: candidateBytes },
      effectiveMask: effectiveMask && effectiveBytes ? { width: effectiveMask.width, height: effectiveMask.height, rgba: effectiveBytes } : null,
      protectionMask: protectionMask && protectionBytes ? { width: protectionMask.width, height: protectionMask.height, rgba: protectionBytes } : null,
      maxCropRects,
    });
  } catch {
    return null;
  } finally {
    sourceBytes?.fill(0);
    candidateBytes?.fill(0);
    effectiveBytes?.fill(0);
    protectionBytes?.fill(0);
  }
}

function formatRect(rect: GeneralImageInspectionRect): string {
  return `(x=${rect.x},y=${rect.y},w=${rect.width},h=${rect.height})`;
}

export function formatPartialApplicationCriticFeedback(diagnostics: PartialApplicationDiagnostics): string {
  if (diagnostics.enclosedIslandCount === 0 && diagnostics.boundaryFringeCount === 0) return '';
  const parts: string[] = [];
  if (diagnostics.enclosedIslandCount > 0) {
    const locations = diagnostics.enclosedIslands.slice(0, 2).map(item => `${item.id}${formatRect(item.bbox)} [${item.pixelCount}px]`).join(', ');
    parts.push(`${diagnostics.enclosedIslandCount} enclosed unchanged island(s) (${diagnostics.enclosedIslandPixels} px total; top: ${locations})`);
  }
  if (diagnostics.boundaryFringeCount > 0) {
    const locations = diagnostics.boundaryFringes.slice(0, 2).map(item => `${item.id}${formatRect(item.bbox)} [${item.pixelCount}px]`).join(', ');
    parts.push(`${diagnostics.boundaryFringeCount} unchanged/weakly-changed boundary fringe segment(s) (${diagnostics.boundaryFringePixels} px total; top: ${locations})`);
  }
  return `Advisory partial-application check: detected ${parts.join(' and ')} where pixels stayed close to the source object color while neighboring pixels changed. Inspect the attached native close-up crops and address each surfaced finding in localizedEvidence.findings.`;
}

export function formatPartialApplicationPlannerFeedback(diagnostics: PartialApplicationDiagnostics, label: string): string {
  if (diagnostics.enclosedIslandCount === 0 && diagnostics.boundaryFringeCount === 0) return '';
  const parts: string[] = [];
  if (diagnostics.enclosedIslandCount > 0) {
    const locations = diagnostics.enclosedIslands.slice(0, 3).map(item => `${formatRect(item.bbox)} [${item.pixelCount}px]`).join(', ');
    parts.push(`enclosed unchanged islands=${diagnostics.enclosedIslandCount} (${diagnostics.enclosedIslandPixels}px at ${locations})`);
  }
  if (diagnostics.boundaryFringeCount > 0) {
    const locations = diagnostics.boundaryFringes.slice(0, 3).map(item => `${formatRect(item.bbox)} [${item.pixelCount}px]`).join(', ');
    parts.push(`boundary fringes=${diagnostics.boundaryFringeCount} (${diagnostics.boundaryFringePixels}px at ${locations})`);
  }
  return `Advisory partial-application diagnostics for ${label}: ${parts.join('; ')}. When repairing a localized edit, fill interior mask holes/recesses around excluded hardware if they belong to the target surface, and feather/extend or color-match boundary transitions so source-colored fringes do not remain.`;
}
