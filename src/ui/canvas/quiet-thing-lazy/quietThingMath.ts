/**
 * Quiet a Thing: reads a thing and a calm ring around it in OKLab (excluding other loud things and faces), then builds
 * editable adjustment layers (at most 3 ops: optional Vibrance, Tritone, and optional Levels) that pull hue, chroma and
 * brightness into the surroundings while keeping light, shade and readable text intact.
 */
import { createNewAdjustmentNode, defaultLevelsMap } from '@/engine/ops/registry';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { linearRgbOfLab, oklabOf } from '@/lib/color/oklab';
import {
  admitPredictedDocumentByteGrowth,
  type AdmissionHistoryStacks,
  type DocumentByteAdmissionVerdict,
} from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { DetectedFaceCandidate } from '@/lib/pixelOps/hidePrivate/findPrivateFaces';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';
import { replaceLayers, type Document } from '@/model/Document';
import { createAdjustmentLayer, createId, type Layer } from '@/model/Layer';

export interface QuietPhotoSample {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface QuietThingAnalysis {
  readonly ringL: number;
  readonly ringLMin: number;
  readonly ringLMax: number;
  readonly ringA: number;
  readonly ringB: number;
  readonly ringC: number;
  readonly ringC75: number;
  readonly thingL: number;
  readonly thingLuma: number;
  readonly thingLP10: number;
  readonly thingLP90: number;
  readonly thingA: number;
  readonly thingB: number;
  readonly thingC: number;
  readonly thingC85: number;
  readonly defaultQuiet: number;
  readonly thingHex: string;
}

export interface QuietThingItemPlan {
  readonly layerId: string;
  readonly name: string;
  readonly analysis: QuietThingAnalysis;
  readonly quietness: number;
  readonly alpha8: Uint8Array;
}

export interface QuietThingMaskPayload {
  readonly layerId: string;
  readonly width: number;
  readonly height: number;
  readonly alpha8: Uint8Array;
}

export interface QuietThingPlan {
  readonly after: Document;
  readonly affectedEffectNodeIds: readonly string[];
  readonly masks: readonly QuietThingMaskPayload[];
  readonly lastLayerId: string | null;
}

const LINEAR_BYTE = Float32Array.from({ length: 256 }, (_, v) => srgbToLinearChannel(v / 255));
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const tidy = (v: number): number => Math.round(v * 100) / 100 || 0;
const percentile = (sorted: readonly number[], p: number): number =>
  sorted.length ? sorted[clamp(Math.floor(sorted.length * p), 0, sorted.length - 1)]! : 0;

/** Projects OKLab (L, a, b) into linear sRGB gamut at constant L & hue, returning encoded sRGB (0..1). */
export function oklabToInGamutSrgb(L: number, a: number, b: number): readonly [number, number, number] {
  const lc = clamp(L, 0, 1);
  let rgb = linearRgbOfLab(lc, a, b);
  if (rgb[0] < 0 || rgb[0] > 1 || rgb[1] < 0 || rgb[1] > 1 || rgb[2] < 0 || rgb[2] > 1) {
    let lo = 0;
    let hi = 1;
    for (let step = 0; step < 10; step += 1) {
      const mid = (lo + hi) * 0.5;
      const t = linearRgbOfLab(lc, a * mid, b * mid);
      if (t[0] >= 0 && t[0] <= 1 && t[1] >= 0 && t[1] <= 1 && t[2] >= 0 && t[2] <= 1) lo = mid;
      else hi = mid;
    }
    rgb = linearRgbOfLab(lc, a * lo, b * lo);
  }
  return [linearToSrgbChannel(clamp(rgb[0], 0, 1)), linearToSrgbChannel(clamp(rgb[1], 0, 1)), linearToSrgbChannel(clamp(rgb[2], 0, 1))];
}

function srgbToHex(r: number, g: number, b: number): string {
  const byte = (v: number) => clamp(Math.round(v * 255), 0, 255).toString(16).padStart(2, '0');
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

/** Fast 2-pass Manhattan distance from `solid` pixels inside a local crop, capped at `most`. */
function stepsFrom(solid: Uint8Array, w: number, h: number, most: number): Uint8Array {
  const dist = Uint8Array.from(solid, (on) => (on ? 0 : most));
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    for (let x = 0; x < w; x += 1) {
      const i = row + x;
      let d = dist[i]!;
      if (d === 0) continue;
      if (x > 0 && dist[i - 1]! + 1 < d) d = dist[i - 1]! + 1;
      if (y > 0 && dist[i - w]! + 1 < d) d = dist[i - w]! + 1;
      dist[i] = d;
    }
  }
  for (let y = h - 1; y >= 0; y -= 1) {
    const row = y * w;
    for (let x = w - 1; x >= 0; x -= 1) {
      const i = row + x;
      let d = dist[i]!;
      if (d === 0) continue;
      if (x + 1 < w && dist[i + 1]! + 1 < d) d = dist[i + 1]! + 1;
      if (y + 1 < h && dist[i + w]! + 1 < d) d = dist[i + w]! + 1;
      dist[i] = d;
    }
  }
  return dist;
}

/** Measures the thing and a calm surrounding ring in OKLab, rejecting other loud/outlier objects in the ring. */
export function measureQuietThing(
  photo: QuietPhotoSample,
  mask: Float32Array,
  excludeMask?: Uint8Array | null,
): QuietThingAnalysis | null {
  const { width, height, data } = photo;
  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let thingCount = 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! >= 0.5) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        thingCount += 1;
      }
    }
  }
  if (thingCount < 8 || maxX < minX) return null;

  const span = Math.max(maxX - minX + 1, maxY - minY + 1);
  const gap = Math.max(2, Math.round(span * 0.03));
  const outer = clamp(Math.round(span * 0.35), 14, 110);
  const pad = outer + 2;
  const rx0 = Math.max(0, minX - pad);
  const ry0 = Math.max(0, minY - pad);
  const rx1 = Math.min(width - 1, maxX + pad);
  const ry1 = Math.min(height - 1, maxY + pad);
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;

  const solid = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y += 1) {
    const srcRow = (ry0 + y) * width + rx0;
    const dstRow = y * rw;
    for (let x = 0; x < rw; x += 1) if (mask[srcRow + x]! >= 0.25) solid[dstRow + x] = 1;
  }
  const dist = stepsFrom(solid, rw, rh, outer + 1);

  const ringIndices: number[] = [];
  const collectRing = (minDist: number, maxDist: number, respectExclude: boolean) => {
    ringIndices.length = 0;
    for (let y = 0; y < rh; y += 1) {
      const srcRow = (ry0 + y) * width + rx0;
      const dstRow = y * rw;
      for (let x = 0; x < rw; x += 1) {
        const d = dist[dstRow + x]!;
        if (d < minDist || d > maxDist) continue;
        const idx = srcRow + x;
        if (mask[idx]! >= 0.05 || (respectExclude && excludeMask?.[idx]) || data[idx * 4 + 3]! < 128) continue;
        ringIndices.push(idx);
      }
    }
  };

  collectRing(gap, outer, true);
  if (ringIndices.length < 40) collectRing(1, outer, false);
  if (ringIndices.length < 24) {
    ringIndices.length = 0;
    const step = Math.max(1, Math.floor((width * height) / 2400));
    for (let i = 0; i < width * height; i += step) if (mask[i]! < 0.05 && data[i * 4 + 3]! >= 128) ringIndices.push(i);
  }
  if (ringIndices.length < 8) return null;

  const ringStep = Math.max(1, Math.floor(ringIndices.length / 2000));
  const ringLs: number[] = [];
  const ringAs: number[] = [];
  const ringBs: number[] = [];
  const ringCs: number[] = [];
  let midtoneCount = 0;

  for (let k = 0; k < ringIndices.length; k += ringStep) {
    const o = ringIndices[k]! * 4;
    const [L, a, b] = oklabOf(LINEAR_BYTE[data[o]!]!, LINEAR_BYTE[data[o + 1]!]!, LINEAR_BYTE[data[o + 2]!]!);
    ringLs.push(L);
    ringAs.push(a);
    ringBs.push(b);
    ringCs.push(Math.hypot(a, b));
    if (L > 0.04 && L < 0.96) midtoneCount += 1;
  }

  const medL = percentile([...ringLs].sort((x, y) => x - y), 0.5);
  const medA = percentile([...ringAs].sort((x, y) => x - y), 0.5);
  const medB = percentile([...ringBs].sort((x, y) => x - y), 0.5);
  const sortedC = [...ringCs].sort((x, y) => x - y);
  const medC = percentile(sortedC, 0.5);
  const c75All = percentile(sortedC, 0.75);

  const labDists = ringLs.map((L, i) => Math.hypot(L - medL, ringAs[i]! - medA, ringBs[i]! - medB));
  const mad = Math.max(0.025, percentile([...labDists].sort((x, y) => x - y), 0.5));
  const hasMidtones = midtoneCount >= Math.max(24, ringLs.length * 0.25);
  const chromaLimit = Math.max(0.075, medC * 1.8);

  const calmL: number[] = [];
  const calmC: number[] = [];
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < ringLs.length; i += 1) {
    const L = ringLs[i]!;
    const c = ringCs[i]!;
    if (labDists[i]! > mad * 2.2 || (c > chromaLimit && c > c75All) || (hasMidtones && (L <= 0.04 || L >= 0.96))) continue;
    calmL.push(L);
    calmC.push(c);
    sumA += ringAs[i]!;
    sumB += ringBs[i]!;
  }
  if (calmL.length < 16) {
    calmL.length = 0;
    calmC.length = 0;
    sumA = 0;
    sumB = 0;
    const fallbackC = Math.max(0.09, c75All);
    for (let i = 0; i < ringLs.length; i += 1) {
      if (ringCs[i]! > fallbackC && calmL.length >= 16) continue;
      calmL.push(ringLs[i]!);
      calmC.push(ringCs[i]!);
      sumA += ringAs[i]!;
      sumB += ringBs[i]!;
    }
  }
  calmL.sort((x, y) => x - y);
  calmC.sort((x, y) => x - y);
  const ringL = percentile(calmL, 0.5);
  const ringLMin = percentile(calmL, 0.15);
  const ringLMax = percentile(calmL, 0.85);
  const ringA = sumA / Math.max(1, calmL.length);
  const ringB = sumB / Math.max(1, calmL.length);
  const ringC = Math.hypot(ringA, ringB);
  const ringC75 = percentile(calmC, 0.75);

  const thingIndices: number[] = [];
  const collectThing = (minAlpha: number) => {
    for (let y = minY; y <= maxY; y += 1) {
      const row = y * width;
      for (let x = minX; x <= maxX; x += 1) {
        const idx = row + x;
        if (mask[idx]! >= minAlpha && data[idx * 4 + 3]! >= 128) thingIndices.push(idx);
      }
    }
  };
  collectThing(0.65);
  if (thingIndices.length < 8) { thingIndices.length = 0; collectThing(0.4); }
  if (thingIndices.length === 0) return null;

  const sampleStep = Math.max(1, Math.floor(thingIndices.length / 500));
  const thingLs: number[] = [];
  const thingLumas: number[] = [];
  const thingCs: number[] = [];
  let tSumA = 0;
  let tSumB = 0;
  let tSumW = 0;

  for (let k = 0; k < thingIndices.length; k += sampleStep) {
    const o = thingIndices[k]! * 4;
    const r = data[o]! / 255;
    const g = data[o + 1]! / 255;
    const b = data[o + 2]! / 255;
    thingLumas.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const [L, a, ob] = oklabOf(LINEAR_BYTE[data[o]!]!, LINEAR_BYTE[data[o + 1]!]!, LINEAR_BYTE[data[o + 2]!]!);
    const c = Math.hypot(a, ob);
    thingLs.push(L);
    thingCs.push(c);
    // Weight chromatic pixels more so a yellow sign with black text reports yellow as its color.
    const w = 0.15 + c;
    tSumA += a * w;
    tSumB += ob * w;
    tSumW += w;
  }

  thingLs.sort((x, y) => x - y);
  thingLumas.sort((x, y) => x - y);
  thingCs.sort((x, y) => x - y);
  const thingL = percentile(thingLs, 0.5);
  const thingLuma = percentile(thingLumas, 0.5);
  const thingLP10 = percentile(thingLs, 0.1);
  const thingLP90 = percentile(thingLs, 0.9);
  const thingA = tSumA / Math.max(1e-6, tSumW);
  const thingB = tSumB / Math.max(1e-6, tSumW);
  const thingC = Math.hypot(thingA, thingB);
  const thingC85 = percentile(thingCs, 0.85);

  const colorGap = Math.hypot(thingA - ringA, thingB - ringB);
  const chromaExcess = Math.max(0, thingC85 - ringC75);
  const lumaExcess = thingL > ringLMax ? thingL - ringLMax : thingL < ringLMin ? ringLMin - thingL : 0;
  const loudness = clamp(colorGap * 3.2 + chromaExcess * 2.8 + lumaExcess * 2.0, 0, 1);

  return {
    ringL, ringLMin, ringLMax, ringA, ringB, ringC, ringC75,
    thingL, thingLuma, thingLP10, thingLP90, thingA, thingB, thingC, thingC85,
    defaultQuiet: Math.round(68 + loudness * 14),
    thingHex: srgbToHex(...oklabToInGamutSrgb(thingL, thingA, thingB)),
  };
}

/**
 * Expands the initial sample mask outward into connected loud-colored parts (e.g. a red bag's thin handle or a
 * cushion's yellow piping) and a 2 px anti-aliased fringe, stopping immediately at calm background pixels.
 */
export function expandColorRimMask(
  photo: QuietPhotoSample,
  mask: Float32Array,
  analysis: QuietThingAnalysis,
  excludeMask?: Uint8Array | null,
): Float32Array {
  const { width, height, data } = photo;
  const colorGap = Math.hypot(analysis.thingA - analysis.ringA, analysis.thingB - analysis.ringB);
  if (colorGap < 0.04) return mask;

  let minX = width;
  let maxX = -1;
  let minY = height;
  let maxY = -1;
  let thingArea = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! >= 0.5) {
        thingArea += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX) return mask;

  const span = Math.max(maxX - minX + 1, maxY - minY + 1);
  // Allow connected loud parts (e.g. thin straps/handles) to trace outward within a bounded box, while stopping at neutral surround.
  const reach = clamp(Math.round(span * 0.42), 18, 96);
  const boxX0 = Math.max(0, minX - reach);
  const boxX1 = Math.min(width - 1, maxX + reach);
  const boxY0 = Math.max(0, minY - reach);
  const boxY1 = Math.min(height - 1, maxY + reach);
  const ux = (analysis.thingA - analysis.ringA) / colorGap;
  const uy = (analysis.thingB - analysis.ringB) / colorGap;
  const minRingDist = Math.max(0.032, analysis.ringC75 * 1.25);

  const out = mask.slice();
  const visited = new Uint8Array(width * height);
  let frontier: number[] = [];

  for (let y = Math.max(1, minY); y <= Math.min(height - 2, maxY); y += 1) {
    const row = y * width;
    for (let x = Math.max(1, minX); x <= Math.min(width - 2, maxX); x += 1) {
      const i = row + x;
      if (mask[i]! < 0.5) continue;
      visited[i] = 1;
      if (mask[i - 1]! < 0.5 || mask[i + 1]! < 0.5 || mask[i - width]! < 0.5 || mask[i + width]! < 0.5) frontier.push(i);
    }
  }

  const dirs = [
    [-1, 0], [1, 0], [0, -1], [0, 1],
    [-1, -1], [1, -1], [-1, 1], [1, 1],
  ] as const;
  const maxSteps = reach * 2;
  let nearEdge: Float32Array | null = null;
  let grown = 0;
  for (let step = 0; step < maxSteps && frontier.length > 0; step += 1) {
    const isNearEdge = step < 3;
    if (step === 3) nearEdge = out.slice();
    const minDist = isNearEdge ? minRingDist * 0.65 : minRingDist;
    const minProj = colorGap * (isNearEdge ? 0.14 : 0.22);
    // Away from the edge only the thing's own color counts: a wooden table is nearer to a mustard lamp than to the wall.
    const maxRatio = isNearEdge ? 1.65 : 0.45;
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % width;
      const y = (i - x) / width;
      for (const [dx, dy] of dirs) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < boxX0 || nx > boxX1 || ny < boxY0 || ny > boxY1) continue;
        const j = ny * width + nx;
        if (visited[j]) continue;
        visited[j] = 1;
        if (excludeMask?.[j] || data[j * 4 + 3]! < 128) continue;
        const o = j * 4;
        const [, a, b] = oklabOf(LINEAR_BYTE[data[o]!]!, LINEAR_BYTE[data[o + 1]!]!, LINEAR_BYTE[data[o + 2]!]!);
        const da = a - analysis.ringA;
        const db = b - analysis.ringB;
        const dRing = Math.hypot(da, db);
        const proj = da * ux + db * uy;
        const dThing = Math.hypot(a - analysis.thingA, b - analysis.thingB);
        if (dRing >= minDist && proj >= minProj && dThing <= dRing * maxRatio) {
          out[j] = Math.max(out[j]!, isNearEdge ? 0.94 : 0.96);
          next.push(j);
        }
      }
    }
    frontier = next;
    if (!isNearEdge) grown += next.length;
    // A handle or a piping is small beside the thing; more than that is ground of a like color.
    if (grown > thingArea * 0.3) return nearEdge!;
  }
  return out;
}

function makeNode(type: AdjustmentOpType, params: AdjustmentNode['params']): AdjustmentNode {
  const node = createNewAdjustmentNode(type);
  Object.assign(node.params, params);
  return node;
}

/**
 * Builds editable built-in adjustment nodes (at most 3 ops: optional Vibrance, Tritone, optional Levels).
 * Lightness shifts fold directly into the OKLab Tritone palette; a single Levels op handles any remaining lift/trim
 * without clipping specular highlights or flattening readable text.
 */
export function buildQuietEffects(analysis: QuietThingAnalysis, quietnessRaw: number): AdjustmentNode[] {
  const q = clamp(quietnessRaw, 0, 1);
  if (q <= 0.005) return [];

  const { ringL, ringLMin, ringLMax, ringA, ringB, ringC, ringC75, thingL, thingLuma, thingLP10, thingLP90, thingA, thingB, thingC85 } = analysis;
  const ringScale = ringC > 0.09 ? 0.09 / ringC : 1;
  const ra = ringA * ringScale;
  const rb = ringB * ringScale;

  // Target OKLab lightness inside the surrounding ring's natural range.
  const rangeSpan = Math.max(0.06, ringLMax - ringLMin);
  let desiredL: number;
  if (thingL > ringLMax) {
    const edgeL = ringLMax - 0.15 * rangeSpan;
    desiredL = edgeL + (ringL - edgeL) * clamp((q - 0.5) * 0.7, 0, 0.5);
  } else if (thingL < ringLMin) {
    const edgeL = ringLMin + 0.15 * rangeSpan;
    desiredL = edgeL + (ringL - edgeL) * clamp((q - 0.5) * 0.7, 0, 0.5);
  } else {
    desiredL = thingL + (ringL - thingL) * 0.35;
  }
  // Something dark is seldom loud for being dark: lifted all the way it would shine out instead.
  const targetL = clamp(thingL + (desiredL - thingL) * q * (desiredL > thingL ? 0.4 : 1), 0.08, 0.92);

  const colorGap = Math.hypot(thingA - ra, thingB - rb);
  const chromaExcess = Math.max(0, thingC85 - ringC75);
  const chromaPull = clamp(colorGap / 0.06 + chromaExcess / 0.06, 0, 1);
  const tritoneAmount = tidy(clamp((0.74 + 0.22 * chromaPull) * q, 0, 0.96));
  const preSatRaw = chromaExcess > 0.05 ? -clamp((chromaExcess / 0.18) * 0.65 * q, 0, 0.68) : 0;
  const preSat = Math.abs(preSatRaw) >= 0.04 ? tidy(preSatRaw) : 0;

  // Fold lightness directly into the Tritone palette so at `u = thingLuma` the mapped OKLab lightness approaches `targetL`,
  // while shadow stays dark (crisp black text) and highlight stays higher than midtone (no flat patch).
  const u = clamp(thingLuma, 0.05, 0.95);
  const shadowL = 0.04;
  let midtoneL: number;
  let highlightL: number;
  if (u >= 0.5) {
    const t = (u - 0.5) * 2;
    const spanHi = clamp(0.28 + (targetL - 0.55) * 0.25, 0.18, 0.36);
    midtoneL = clamp(targetL - t * spanHi, 0.22, 0.78);
    highlightL = clamp(midtoneL + spanHi, midtoneL + 0.16, 0.97);
  } else {
    const t = Math.max(0.2, u * 2);
    midtoneL = clamp((targetL - (1 - t) * shadowL) / t, 0.26, 0.82);
    highlightL = clamp(midtoneL + 0.24, Math.max(midtoneL + 0.14, 0.72), 0.97);
  }

  const shadow = oklabToInGamutSrgb(shadowL, ra * 0.25, rb * 0.25);
  const midtone = oklabToInGamutSrgb(midtoneL, ra, rb);
  const highlight = oklabToInGamutSrgb(highlightL, ra * 0.5, rb * 0.5);

  // Estimate post-tritone OKLab lightness at the thing's median luma to decide if one Levels op is needed.
  const mappedL = u < 0.5
    ? shadowL + (midtoneL - shadowL) * (u * 2)
    : midtoneL + (highlightL - midtoneL) * ((u - 0.5) * 2);
  const postL = thingL + (mappedL - thingL) * tritoneAmount;

  let gamma = 1;
  let lowOut = 0;
  let highOut = 1;
  const origSpread = Math.max(0, thingLP90 - thingLP10);

  if (Math.abs(postL - targetL) > 0.03) {
    const postSrgb = clamp(linearToSrgbChannel(Math.max(1e-4, postL ** 3)), 0.04, 0.96);
    const wantSrgb = clamp(linearToSrgbChannel(Math.max(1e-4, targetL ** 3)), 0.04, 0.96);
    const solved = tidy(clamp(Math.log(postSrgb) / Math.log(wantSrgb), 0.55, 2.2));
    if (Math.abs(solved - 1) >= 0.04) gamma = solved;

    // If a very dark saturated thing (e.g. deep red) or bright object still needs a small nudge after gamma,
    // adjust output endpoints gently without crushing contrast.
    const afterGammaSrgb = Math.pow(postSrgb, 1 / gamma);
    const afterGammaL = Math.cbrt(srgbToLinearChannel(afterGammaSrgb));
    if (afterGammaL < targetL - 0.04 && origSpread < 0.55) {
      lowOut = tidy(clamp((targetL - afterGammaL) * 0.45 * q, 0, 0.14));
    } else if (afterGammaL > targetL + 0.04) {
      highOut = tidy(clamp(1 - (afterGammaL - targetL) * 0.55 * q, 0.80, 1));
    }
  }

  const nodes: AdjustmentNode[] = [];
  if (preSat !== 0) nodes.push(makeNode('vibrance', { vibrance: 0, saturation: preSat }));
  if (tritoneAmount >= 0.02) {
    nodes.push(makeNode('tritone', {
      shadow: srgbToHex(...shadow),
      midtone: srgbToHex(...midtone),
      highlight: srgbToHex(...highlight),
      amount: tritoneAmount,
    }));
  }
  if (gamma !== 1 || lowOut !== 0 || highOut !== 1) {
    const levels = defaultLevelsMap();
    levels.value.gamma = gamma;
    levels.value.lowOutput = lowOut;
    levels.value.highOutput = highOut;
    nodes.push(makeNode('levels', { levels }));
  }
  return nodes;
}

/** True when a document point lands inside a detected face's mask. */
export function isPointOnFace(point: Readonly<{ x: number; y: number }>, faces: readonly DetectedFaceCandidate[]): boolean {
  for (const face of faces) {
    const { x, y, w, h } = face.rect;
    if (point.x < x || point.y < y || point.x >= x + w || point.y >= y + h) continue;
    const mx = clamp(Math.floor(((point.x - x) / Math.max(1, w)) * face.mask.width), 0, face.mask.width - 1);
    const my = clamp(Math.floor(((point.y - y) / Math.max(1, h)) * face.mask.height), 0, face.mask.height - 1);
    if ((face.mask.alpha[my * face.mask.width + mx] ?? 0) >= 64) return true;
  }
  return false;
}

/** The square of the photo the people model looks at, in photo pixels. */
export interface PeopleLook { readonly left: number; readonly top: number; readonly side: number }

/** The square round a person's outline, a little wider than it. */
export function peopleLookAt(person: Float32Array, width: number): PeopleLook {
  let minX = width, maxX = 0, minY = Infinity, maxY = 0;
  for (let i = 0; i < person.length; i += 1) {
    if (person[i]! < 0.5) continue;
    const x = i % width, y = (i - x) / width;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const side = Math.max(maxX - minX, maxY - minY, 1) * 1.15;
  return { left: (minX + maxX - side) / 2, top: (minY + maxY - side) / 2, side };
}

const PEOPLE_CLASSES = 6;
const HAIR = 1, FACE = 3, CLOTHES = 4, WORN = 5;

/**
 * What a person wears at the click, out of an outline that holds the person; null when the click is on hair or skin.
 * `scores` are the bundled people model's six scores for each pixel of its small square picture of `look`. The model
 * says which part is cloth; at the seams, where its large pixels are unsure, the photo's own colors decide.
 */
export function clothesAt(
  photo: QuietPhotoSample,
  person: Float32Array,
  point: Readonly<{ x: number; y: number }>,
  look: PeopleLook,
  scores: Float32Array,
): Float32Array | null {
  const { width, height, data } = photo;
  const edge = Math.round(Math.sqrt(scores.length / PEOPLE_CLASSES));
  const shares = new Float32Array(scores.length);
  for (let at = 0; at < scores.length; at += PEOPLE_CLASSES) {
    let top = -Infinity, sum = 0;
    for (let k = 0; k < PEOPLE_CLASSES; k += 1) top = Math.max(top, scores[at + k]!);
    for (let k = 0; k < PEOPLE_CLASSES; k += 1) sum += Math.exp(scores[at + k]! - top);
    for (let k = 0; k < PEOPLE_CLASSES; k += 1) shares[at + k] = Math.exp(scores[at + k]! - top) / sum;
  }
  // Hair, skin and cloth (with what is carried) at a photo pixel, read between the model's pixels.
  const partsAt = (i: number): readonly [number, number, number] => {
    const u = clamp((((i % width) + 0.5 - look.left) * edge) / look.side - 0.5, 0, edge - 1);
    const v = clamp(((Math.floor(i / width) + 0.5 - look.top) * edge) / look.side - 0.5, 0, edge - 1);
    const u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
    const read = (k: number) => {
      const of = (x: number, y: number) => shares[(Math.min(edge - 1, y) * edge + Math.min(edge - 1, x)) * PEOPLE_CLASSES + k]!;
      return (of(u0, v0) * (1 - fu) + of(u0 + 1, v0) * fu) * (1 - fv) + (of(u0, v0 + 1) * (1 - fu) + of(u0 + 1, v0 + 1) * fu) * fv;
    };
    return [read(HAIR), read(FACE - 1) + read(FACE), read(CLOTHES) + read(WORN)];
  };
  const at = clamp(Math.floor(point.y), 0, height - 1) * width + clamp(Math.floor(point.x), 0, width - 1);
  const [hairThere, skinThere, clothThere] = partsAt(at);
  if (clothThere < Math.max(hairThere, skinThere)) return null;

  const labAt = (i: number) => oklabOf(LINEAR_BYTE[data[i * 4]!]!, LINEAR_BYTE[data[i * 4 + 1]!]!, LINEAR_BYTE[data[i * 4 + 2]!]!);
  const part = new Uint8Array(person.length); // 1 hair, 2 skin, 3 cloth, 4 not sure
  const seen: number[][][] = [[[], [], []], [[], [], []], [[], [], []]];
  for (let i = 0; i < person.length; i += 1) {
    if (person[i]! < 0.05) continue;
    const parts = partsAt(i);
    const sure = parts.findIndex((share) => share > 0.9);
    part[i] = sure + 1 || 4;
    if (sure < 0 || i % 3 !== 0) continue;
    labAt(i).forEach((value, k) => seen[sure]![k]!.push(value));
  }
  const middles = seen.map((of) => (of[0]!.length < 12 ? null : of.map((values) => percentile(values.sort((x, y) => x - y), 0.5))));
  const out = new Float32Array(person.length);
  for (let i = 0; i < person.length; i += 1) {
    if (part[i] === 3) out[i] = person[i]!;
    if (part[i] === 0 || part[i] === 3) continue;
    const parts = partsAt(i);
    if (parts[2] < 0.02) continue;
    const lab = labAt(i);
    // Light and shade fall on all three alike, so lightness counts for less than color.
    const fits = middles.map((mid, k) => (mid ? Math.sqrt(parts[k]!) / (0.02 + Math.hypot((lab[0] - mid[0]!) * 0.35, lab[1] - mid[1]!, lab[2] - mid[2]!)) : Math.sqrt(parts[k]!) / 0.1));
    if (fits[2]! > fits[0]! && fits[2]! > fits[1]!) out[i] = person[i]!;
  }
  return out;
}

/** Share of `mask` (>= 0.5) that overlaps any detected face (0..1). */
export function faceOverlapShare(
  mask: Float32Array,
  maskWidth: number,
  maskHeight: number,
  docWidth: number,
  docHeight: number,
  faces: readonly DetectedFaceCandidate[],
): number {
  if (faces.length === 0) return 0;
  let total = 0;
  let onFace = 0;
  for (let y = 0; y < maskHeight; y += 1) {
    const dy = ((y + 0.5) * docHeight) / maskHeight;
    const row = y * maskWidth;
    for (let x = 0; x < maskWidth; x += 1) {
      if (mask[row + x]! < 0.5) continue;
      total += 1;
      if (isPointOnFace({ x: ((x + 0.5) * docWidth) / maskWidth, y: dy }, faces)) onFace += 1;
    }
  }
  return total > 0 ? onFace / total : 0;
}

/** Share of `candidate` (>= 0.5) that overlaps `existing` (>= 0.5). */
export function maskOverlapShare(candidate: Float32Array, existing: Float32Array): number {
  let total = 0;
  let hit = 0;
  for (let i = 0; i < candidate.length; i += 1) {
    if (candidate[i]! < 0.5) continue;
    total += 1;
    if (existing[i]! >= 0.5) hit += 1;
  }
  return total > 0 ? hit / total : 0;
}

/** Creates one masked adjustment layer per quieted thing on top of the document. */
export function buildQuietThingPlan(
  document: Document,
  items: readonly QuietThingItemPlan[],
  maskWidth = document.width,
  maskHeight = document.height,
): QuietThingPlan {
  const addedLayers: Layer[] = [];
  const affectedEffectNodeIds: string[] = [];
  const masks: QuietThingMaskPayload[] = [];

  for (const item of items) {
    const effects = buildQuietEffects(item.analysis, item.quietness / 100);
    if (effects.length === 0) continue;
    for (const node of effects) affectedEffectNodeIds.push(node.id);
    addedLayers.push({
      ...createAdjustmentLayer({
        id: item.layerId,
        name: item.name,
        width: maskWidth,
        height: maskHeight,
        effects,
        parentId: null,
      }),
      hasMask: true,
      maskEnabled: true,
    });
    masks.push({ layerId: item.layerId, width: maskWidth, height: maskHeight, alpha8: item.alpha8 });
  }

  const lastLayerId = addedLayers.at(-1)?.id ?? null;
  const after = addedLayers.length > 0 ? replaceLayers(document, [...document.layers, ...addedLayers], lastLayerId) : document;
  return { after, affectedEffectNodeIds, masks, lastLayerId };
}

export function createQuietLayerId(prefix = 'quiet'): string {
  return createId(prefix);
}

/** Checks session byte admission before allocating full-res GPU masks for Keep. */
export function admitQuietThingKeep(input: Readonly<{
  beforeDocument: Document;
  plan: QuietThingPlan;
  historyBytes: number;
  history?: AdmissionHistoryStacks;
}>): DocumentByteAdmissionVerdict {
  const additionalCommandHistoryBytes = input.plan.masks.reduce((sum, item) => sum + item.alpha8.byteLength, 0);
  const beforeBuffer = input.beforeDocument.selection?.data.buffer;
  return admitPredictedDocumentByteGrowth({
    beforeDocument: input.beforeDocument,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(input.plan.after),
    historyBytes: input.historyBytes,
    additionalCommandHistoryBytes,
    history: input.history,
    afterKeepsLiveSelection: beforeBuffer !== undefined && input.plan.after.selection?.data.buffer === beforeBuffer,
  });
}
