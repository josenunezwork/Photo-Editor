// Roll (in-plane tilt) of a rectilinear product on a plain backdrop, measured from the product's own long straight
// edges. Pure and synchronous; used by the project's source check, which works on ~320-px copies.
//
// The engine's measurePerspectiveCorrection (generalImage/perspectiveStraighten.ts) is written for room scenes: it
// needs three or more spread vertical lines and reports the largest line angle, keystone included, without a sign.
// On one product on a plain backdrop it finds too few lines (scripts/bench/tiltMeasure/measure.ts measures this), so
// this measure fits the outline instead: near-level and near-plumb edges, each fitted to sub-pixel accuracy, and an
// answer only when at least two distinct straight edges agree. Round or organic outlines, busy photos and poses
// leaning past 8 degrees return null.

export interface ProductTilt {
  /** Positive: the product is turned clockwise on screen by this many degrees. */
  readonly degrees: number;
  /** Share of the straight-edge length that agrees with the answer, 0..1. */
  readonly confidence: number;
}

type Pixels = { readonly width: number; readonly height: number; readonly data: ArrayLike<number> };
/** A fitted straight edge: across = position + slope*along (centred pixels), kept between `from` and `to` along it. */
type Edge = {
  readonly roll: number; readonly length: number; readonly vertical: boolean;
  readonly position: number; readonly slope: number; readonly from: number; readonly to: number;
};

const MAX_SIDE = 640;
const SEARCH_SLOPE = Math.tan(8.5 * Math.PI / 180);
const POSE_DEGREES = 8;
const SLOPE_STEP = Math.tan(0.1 * Math.PI / 180);
const EDGE_STRENGTH = 40;
const AGREE = 0.35 * Math.PI / 180;
const MIN_CONFIDENCE = 0.7;

function luminance({ width, height, data }: Pixels): { gray: Float32Array; width: number; height: number } {
  const factor = Math.max(1, Math.ceil(Math.max(width, height) / MAX_SIDE));
  const w = Math.floor(width / factor), h = Math.floor(height / factor);
  const gray = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let j = 0; j < factor; j++) {
        for (let i = 0; i < factor; i++) {
          const o = ((y * factor + j) * width + x * factor + i) * 4;
          const value = 0.2126 * data[o]! + 0.7152 * data[o + 1]! + 0.0722 * data[o + 2]!;
          sum += 255 + (value - 255) * data[o + 3]! / 255;
        }
      }
      gray[y * w + x] = sum / (factor * factor);
    }
  }
  return { gray, width: w, height: h };
}

/**
 * Straight edges running along `along` (rows when vertical): x = c + s*y in centred coordinates, s within +-8.5 deg.
 * Edge points are sub-pixel maxima of the Sobel response across the edge.
 */
function straightEdges(gray: Float32Array, imageWidth: number, imageHeight: number, vertical: boolean): Edge[] {
  const across = vertical ? imageWidth : imageHeight, along = vertical ? imageHeight : imageWidth;
  const at = (a: number, b: number) => gray[vertical ? b * imageWidth + a : a * imageWidth + b]!;
  // Sobel across (d/da) and along (d/db) for a pixel at (a, b).
  const response = (a: number, b: number) => {
    const ga = (at(a + 1, b - 1) + 2 * at(a + 1, b) + at(a + 1, b + 1)) - (at(a - 1, b - 1) + 2 * at(a - 1, b) + at(a - 1, b + 1));
    const gb = (at(a - 1, b + 1) + 2 * at(a, b + 1) + at(a + 1, b + 1)) - (at(a - 1, b - 1) + 2 * at(a, b - 1) + at(a + 1, b - 1));
    return { ga, gb };
  };
  const xs: number[] = [], ys: number[] = [];
  const row = new Float32Array(across);
  const keep = new Uint8Array(across);
  for (let b = 1; b < along - 1; b++) {
    row.fill(0); keep.fill(0);
    for (let a = 1; a < across - 1; a++) {
      const { ga, gb } = response(a, b);
      const strength = Math.abs(ga);
      if (strength < EDGE_STRENGTH || Math.abs(gb) > 0.35 * strength) continue;
      // A step between two tones, not a thin line (a groove or door gap): its two sides alias and bias the angle.
      if (a < 3 || a >= across - 3 || Math.abs(at(a + 3, b) - at(a - 3, b)) < strength / 8) continue;
      row[a] = strength; keep[a] = 1;
    }
    for (let a = 2; a < across - 2; a++) {
      if (!keep[a]) continue;
      const left = row[a - 1]!, middle = row[a]!, right = row[a + 1]!;
      if (middle < left || middle <= right) continue;
      const curve = left - 2 * middle + right;
      const offset = curve < 0 ? 0.5 * (left - right) / curve : 0;
      xs.push(a + 0.5 + offset - across / 2);
      ys.push(b + 0.5 - along / 2);
    }
  }
  if (xs.length === 0) return [];

  const minLength = Math.max(24, 0.22 * Math.min(imageWidth, imageHeight));
  const spread = Math.ceil(along * SEARCH_SLOPE);
  const bins = across + 2 * spread + 4, center = Math.floor(bins / 2);
  const votes = new Float32Array(bins);
  const peaks: { intercept: number; slope: number; score: number }[] = [];
  const steps = Math.round(SEARCH_SLOPE / SLOPE_STEP);
  for (let step = -steps; step <= steps; step++) {
    const slope = step * SLOPE_STEP;
    votes.fill(0);
    for (let i = 0; i < xs.length; i++) votes[Math.round(xs[i]! - slope * ys[i]!) + center]! += 1;
    for (let i = 1; i < bins - 1; i++) {
      const score = votes[i]! + 0.5 * (votes[i - 1]! + votes[i + 1]!);
      if (votes[i]! >= minLength * 0.45 && votes[i]! >= votes[i - 1]! && votes[i]! > votes[i + 1]!) {
        peaks.push({ intercept: i - center, slope, score });
      }
    }
  }
  peaks.sort((p, q) => q.score - p.score);

  const edges: Edge[] = [];
  const tested: { intercept: number; slope: number }[] = [];
  const gap = Math.max(3, Math.round(along * 0.015));
  const occupied = new Uint8Array(along);
  for (const peak of peaks) {
    if (tested.length >= 64 || edges.length >= 24) break;
    if (tested.some(line => Math.abs(line.intercept - peak.intercept) < 3 && Math.abs(line.slope - peak.slope) * along < 4)) continue;
    tested.push(peak);
    // Longest run of rows with an edge point near the peak line, allowing short gaps (door lines, handles).
    occupied.fill(0);
    for (let i = 0; i < xs.length; i++) {
      if (Math.abs(xs[i]! - peak.intercept - peak.slope * ys[i]!) <= 1.5) occupied[Math.floor(ys[i]! + along / 2)] = 1;
    }
    let bestStart = 0, bestEnd = -1, start = -1, lastHit = -gap - 1;
    for (let b = 0; b <= along; b++) {
      const hit = b < along && occupied[b] === 1;
      if (hit) {
        if (b - lastHit > gap) start = b;
        lastHit = b;
        if (b - start > bestEnd - bestStart) { bestStart = start; bestEnd = b; }
      }
    }
    if (bestEnd - bestStart + 1 < minLength) continue;
    const low = bestStart - along / 2, high = bestEnd + 1 - along / 2;
    let intercept = peak.intercept, slope = peak.slope, count = 0, residual = Infinity, bend = Infinity;
    for (const band of [1.5, 0.9, 0.7]) {
      const px: number[] = [], py: number[] = [];
      for (let i = 0; i < xs.length; i++) {
        const y = ys[i]!;
        if (y < low || y > high || Math.abs(xs[i]! - intercept - slope * y) > band) continue;
        px.push(xs[i]!); py.push(y);
      }
      count = px.length;
      if (count < minLength * 0.5) break;
      const fit = fitLine(px, py);
      if (!fit) { count = 0; break; }
      ({ intercept, slope } = fit);
      residual = fit.rms;
      bend = sagitta(px, py, intercept, slope);
    }
    const length = high - low;
    if (count < Math.max(minLength * 0.5, length * 0.55) || residual > 0.6 || bend > 0.5) continue;
    if (Math.abs(slope) > SEARCH_SLOPE) continue;
    // A line hugging the frame is a border or letterbox, not the product.
    if (Math.abs(intercept) > across / 2 - 3 - Math.abs(slope) * along / 2) continue;
    if (edges.some(edge => Math.abs(edge.position - intercept) < Math.max(4, across * 0.012))) continue;
    edges.push({ roll: vertical ? -Math.atan(slope) : Math.atan(slope), length, vertical, position: intercept, slope, from: low, to: high });
  }
  return edges;
}

function fitLine(xs: readonly number[], ys: readonly number[]) {
  const n = xs.length;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) { sx += xs[i]!; sy += ys[i]!; }
  const mx = sx / n, my = sy / n;
  let syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) { const dy = ys[i]! - my; syy += dy * dy; sxy += dy * (xs[i]! - mx); }
  if (syy <= 0) return null;
  const slope = sxy / syy, intercept = mx - slope * my;
  let squared = 0;
  for (let i = 0; i < n; i++) { const r = xs[i]! - intercept - slope * ys[i]!; squared += r * r; }
  return { intercept, slope, rms: Math.sqrt(squared / n) };
}

/** Bow of the residuals: half-span squared times the fitted quadratic term. A curved outline bows; a straight edge does not. */
function sagitta(xs: readonly number[], ys: readonly number[], intercept: number, slope: number): number {
  const n = xs.length;
  let my = 0;
  for (const y of ys) my += y;
  my /= n;
  let half = 0, s2 = 0, s4 = 0, sr = 0, sr2 = 0;
  for (let i = 0; i < n; i++) {
    const t = ys[i]! - my, r = xs[i]! - intercept - slope * ys[i]!;
    half = Math.max(half, Math.abs(t));
    s2 += t * t; s4 += t ** 4; sr += r; sr2 += r * t * t;
  }
  // Least-squares r = a + c*t^2 (the linear term is already removed by the line fit).
  const det = n * s4 - s2 * s2;
  if (det <= 0) return 0;
  const c = (n * sr2 - s2 * sr) / det;
  return Math.abs(c) * half * half;
}

/** Roll of the product in `pixels` (RGBA), or null for round or organic outlines, busy photos and leaning poses. */
export function measureProductTilt(pixels: Pixels): ProductTilt | null {
  if (Math.min(pixels.width, pixels.height) < 48) return null;
  const { gray, width, height } = luminance(pixels);
  const edges = [...straightEdges(gray, width, height, true), ...straightEdges(gray, width, height, false)];
  if (edges.length < 2) return null;
  const total = edges.reduce((sum, edge) => sum + edge.length, 0);
  // Every agreeing group that reads as one rectilinear outline, heaviest first.
  const groups = edges.map(seed => edges.filter(edge => Math.abs(edge.roll - seed.roll) <= AGREE))
    .filter(members => distinctPair(members, width, height))
    .map(members => ({ members, roll: members.reduce((sum, edge) => sum + edge.roll, 0) / members.length,
      weight: members.reduce((sum, edge) => sum + edge.length, 0) }))
    .sort((a, b) => b.weight - a.weight);
  const best = groups[0];
  if (!best) return null;
  // A second outline at a clearly different angle with comparable weight means the answer is ambiguous
  // (the flat stretches of an organic shape, or two products).
  if (groups.some(group => Math.abs(group.roll - best.roll) > 2 * AGREE && group.weight >= 0.5 * best.weight)) return null;
  let sum = 0, weights = 0;
  for (const edge of best.members) { const w = edge.length ** 2; sum += w * edge.roll; weights += w; }
  const roll = sum / weights;
  const members = edges.filter(edge => Math.abs(edge.roll - roll) <= AGREE);
  const confidence = members.reduce((acc, edge) => acc + edge.length, 0) / total;
  const degrees = roll * 180 / Math.PI;
  if (confidence < MIN_CONFIDENCE || Math.abs(degrees) > POSE_DEGREES) return null;
  return { degrees: Math.round(degrees * 100) / 100, confidence: Math.round(confidence * 100) / 100 };
}

/**
 * Two agreeing edges that belong to one rectilinear outline, not the same edge seen twice and not two flat stretches of
 * a curved one: opposite sides that face each other along most of their length, or a vertical and a level edge that
 * meet (at a corner or a T, such as a door line reaching the frame of a cabinet).
 */
function distinctPair(members: readonly Edge[], width: number, height: number): boolean {
  const reach = Math.max(6, 0.06 * Math.min(width, height));
  for (const a of members) {
    for (const b of members) {
      if (a === b) continue;
      if (a.vertical === b.vertical) {
        const across = a.vertical ? width : height;
        const overlap = Math.min(a.to, b.to) - Math.max(a.from, b.from);
        if (Math.abs(a.position - b.position) >= across * 0.05 && overlap >= 0.5 * Math.min(a.length, b.length)) return true;
      } else if (a.vertical) {
        // a: x = pa + sa*y; b: y = pb + sb*x. Solve the crossing in centred image coordinates.
        const det = 1 - a.slope * b.slope;
        const x = (a.position + a.slope * b.position) / det, y = b.position + b.slope * x;
        if (y >= a.from - reach && y <= a.to + reach && x >= b.from - reach && x <= b.to + reach) return true;
      }
    }
  }
  return false;
}
