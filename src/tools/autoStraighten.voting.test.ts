import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import { proposeStraighten, straightenAbstentions, straightenWork, type StraightenAxis, type StraightenProposal, type StraightenSample } from './autoStraighten';

// es-straightenvote: voting applies the gate only inward from each end of an edge's step range, scoreLines picks
// its three lines from one pass over each step's votes, and supportingOrientation reads only the axis's partition
// against a bin mask. The oracle below is main's proposeStraighten (d1074806a7) copied verbatim, with its counters
// and scratch planes renamed; every proposal and abstention count must deep-equal it.

const MIN_LINE_EVIDENCE = 100 * .05;
const oracleAbstentions = { outOfWindow: 0, weakOtherAxis: 0, noLine: 0 };
const oracleWork = { edgePartitions: 0 };

function bestAxisPeak(scores: readonly number[]) {
  let best = 0;
  let sum = scores[0]!;
  for (let i = 1; i < scores.length; i++) {
    const value = scores[i]!;
    sum += value;
    if (value > scores[best]!) best = i;
  }
  const peak = scores[best]!;
  const average = sum / scores.length;
  const confidence = peak > 0 ? Math.max(0, Math.min(1, 1 - average / peak)) : 0;
  return { best, peak, confidence, angle: -(best - 60) * Math.PI / 720 };
}

/**
 * Scratch planes reused across calls. `proposeStraighten` is synchronous and calls nothing outside this module,
 * so no second call can start while one is using them (a worker has its own module instance). Each is sized for
 * the largest sample seen (at most 512x512) and every element a call reads is written by that call first.
 */
let oracleGray = new Float32Array(0);
let oracleEdgePixels = new Int32Array(0);
let oracleVotes = new Float32Array(0);

/** Bounded Sobel/Hough voting favours long horizontal and vertical edges over local texture. */
function oracleProposeStraighten(sample: StraightenSample, axis?: StraightenAxis): StraightenProposal | null {
  const { width, height, data } = sample;
  if (width < 8 || height < 8 || width * height > 512 * 512 || data.length !== width * height * 4) return null;
  if (oracleGray.length < width * height) {
    oracleGray = new Float32Array(width * height);
    oracleEdgePixels = new Int32Array(width * height);
  }
  const gray = oracleGray, edgePixels = oracleEdgePixels;
  for (let i = 0; i < width * height; i++) gray[i] = (data[i * 4]! * .2126 + data[i * 4 + 1]! * .7152 + data[i * 4 + 2]! * .0722) * data[i * 4 + 3]! / 255;
  // Count pass: list the edge pixels in scan order, then allocate the edges buffer for exactly that many. A pixel
  // whose squared gradient is under 4899 is skipped without Math.hypot: the two rounded squares and their rounded
  // sum are each within one part in 2^52, so the true magnitude is under sqrt(4899) * (1 + 2^-50) < 69.993, and
  // Math.hypot is within a few ulps (~1e-14 at 70) of it, so it would return under 70 and be skipped anyway.
  let edgeCount = 0;
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    const i = y * width + x;
    const gx = -gray[i - width - 1]! + gray[i - width + 1]! - 2 * gray[i - 1]! + 2 * gray[i + 1]! - gray[i + width - 1]! + gray[i + width + 1]!;
    const gy = -gray[i - width - 1]! - 2 * gray[i - width]! - gray[i - width + 1]! + gray[i + width - 1]! + 2 * gray[i + width]! + gray[i + width + 1]!;
    if (gx * gx + gy * gy < 4899 || Math.hypot(gx, gy) < 70) continue;
    edgePixels[edgeCount++] = i;
  }
  if (edgeCount < 20) return null;
  oracleWork.edgePartitions++;
  // The alignment gates (|cos| > .96 vertical, < .28 horizontal) admit normals within ~16.3 degrees of each axis
  // and the window turns by at most 15 degrees, so an edge whose normal sits more than ~31.3 degrees off an axis
  // never votes for it at any step. Partition once, with margin (|n| > .83 is ~33.9 degrees), in edge order so
  // every bin receives the same additions in the same order; the exact per-step test still decides each vote.
  // The fill recomputes each listed edge's gradient with the count pass's own expressions (same values), stores
  // it, and partitions it from the stored floats in the same loop.
  const edges = new Float32Array(edgeCount * 5);
  const verticalEdges = new Int32Array(edgeCount), horizontalEdges = new Int32Array(edgeCount);
  let verticalCount = 0, horizontalCount = 0;
  for (let k = 0; k < edgeCount; k++) {
    const i = edgePixels[k]!, y = (i / width) | 0, x = i - y * width;
    const gx = -gray[i - width - 1]! + gray[i - width + 1]! - 2 * gray[i - 1]! + 2 * gray[i + 1]! - gray[i + width - 1]! + gray[i + width + 1]!;
    const gy = -gray[i - width - 1]! - 2 * gray[i - width]! - gray[i - width + 1]! + gray[i + width - 1]! + 2 * gray[i + width]! + gray[i + width + 1]!;
    const weight = Math.hypot(gx, gy);
    const edge = k * 5;
    edges[edge] = x; edges[edge + 1] = y; edges[edge + 2] = gx / weight; edges[edge + 3] = gy / weight; edges[edge + 4] = Math.min(100, weight);
    if (Math.abs(edges[edge + 2]!) > .83) verticalEdges[verticalCount++] = edge;
    else if (Math.abs(edges[edge + 3]!) > .83 && y > height * .15 && y < height * .8) horizontalEdges[horizontalCount++] = edge;
  }
  const radius = Math.ceil(Math.hypot(width, height));
  const horizontalScores: number[] = [], verticalScores: number[] = [];
  const horizontalLines: number[][] = [], verticalLines: number[][] = [];
  const windowSums = new Float64Array(radius * 2 + 1);
  const scoreLines = (votes: Float32Array) => {
    // The three-bin window sum at each bin, computed once per step instead of once per selected line.
    for (let i = 2; i < votes.length - 2; i++) windowSums[i] = votes[i - 1]! + votes[i]! + votes[i + 1]!;
    const selected: number[] = [];
    let score = 0;
    for (let line = 0; line < 3; line++) {
      let bestValue = 0, bestIndex = -1;
      const first = line > 0 ? selected[0]! : -100, second = line > 1 ? selected[1]! : -100;
      for (let i = 2; i < votes.length - 2; i++) {
        if (Math.abs(first - i) < 8 || Math.abs(second - i) < 8) continue;
        const value = windowSums[i]!;
        if (value > bestValue) { bestValue = value; bestIndex = i; }
      }
      if (bestIndex < 0) break;
      selected.push(bestIndex);
      score += bestValue;
    }
    return { score, selected };
  };
  // Edge-major voting: each edge votes only across the steps its normal can pass the gate at (the gate admits
  // ~16.3 degrees, the range adds 2 steps of margin), and the exact per-step test still decides each vote. Edges
  // stay in order, so each (step, bin) receives the same additions in the same order as a step-major scan.
  const bins = radius * 2 + 1;
  if (oracleVotes.length < 2 * 121 * bins) oracleVotes = new Float32Array(2 * 121 * bins);
  else oracleVotes.fill(0, 0, 2 * 121 * bins);
  const verticalVotes = oracleVotes.subarray(0, 121 * bins), horizontalVotes = oracleVotes.subarray(121 * bins, 2 * 121 * bins);
  const cosines = new Float64Array(121), sines = new Float64Array(121);
  for (let step = -60; step <= 60; step++) {
    const angle = step * Math.PI / 720;
    cosines[step + 60] = Math.cos(angle);
    sines[step + 60] = Math.sin(angle);
  }
  const gateSteps = Math.acos(.96) * 720 / Math.PI;
  const stepRange = (offAxis: number) => {
    const centre = offAxis * 720 / Math.PI;
    return [Math.max(-60, Math.ceil(centre - gateSteps) - 2) + 60, Math.min(60, Math.floor(centre + gateSteps) + 2) + 60] as const;
  };
  for (let k = 0; k < verticalCount; k++) {
    const edge = verticalEdges[k]!, x = edges[edge]!, y = edges[edge + 1]!, nx = edges[edge + 2]!, ny = edges[edge + 3]!;
    const weight = edges[edge + 4]!;
    const [first, last] = stepRange(nx < 0 ? Math.atan2(-ny, -nx) : Math.atan2(ny, nx));
    for (let index = first; index <= last; index++) {
      const c = cosines[index]!, s = sines[index]!;
      if (Math.abs(nx * c + ny * s) > .96) verticalVotes[index * bins + Math.round(x * c + y * s) + radius]! += weight;
    }
  }
  for (let k = 0; k < horizontalCount; k++) {
    const edge = horizontalEdges[k]!, x = edges[edge]!, y = edges[edge + 1]!, nx = edges[edge + 2]!, ny = edges[edge + 3]!;
    const weight = edges[edge + 4]!;
    const [first, last] = stepRange((ny < 0 ? Math.atan2(-ny, -nx) : Math.atan2(ny, nx)) - Math.PI / 2);
    for (let index = first; index <= last; index++) {
      const c = cosines[index]!, s = sines[index]!;
      if (Math.abs(nx * c + ny * s) < .28) horizontalVotes[index * bins + Math.round(-x * s + y * c) + radius]! += weight;
    }
  }
  for (let step = -60; step <= 60; step++) {
    const index = step + 60;
    const horizontal = horizontalVotes.subarray(index * bins, (index + 1) * bins);
    const vertical = verticalVotes.subarray(index * bins, (index + 1) * bins);
    const prior = Math.exp(-Math.abs(step) / 240);
    const horizontalLinesAtStep = scoreLines(horizontal), verticalLinesAtStep = scoreLines(vertical);
    horizontalScores.push(horizontalLinesAtStep.score / width * prior);
    verticalScores.push(verticalLinesAtStep.score / height * prior);
    horizontalLines.push(horizontalLinesAtStep.selected);
    verticalLines.push(verticalLinesAtStep.selected);
  }
  /**
   * Orientation (radians, same convention as the steps) of the edges that voted for the axis's winning lines,
   * read from their own gradients: the weighted mean signed difference between each edge's normal and the
   * step's normal, added to the step angle. A line inside the window reads back near the step; edges of a line
   * past the window all lean the same way and read back past it.
   */
  const supportingOrientation = (lineAxis: StraightenAxis, stepIndex: number) => {
    const angle = (stepIndex - 60) * Math.PI / 720, c = Math.cos(angle), s = Math.sin(angle);
    const [ix, iy] = lineAxis === 'vertical' ? [c, s] : [-s, c];
    const lines = (lineAxis === 'vertical' ? verticalLines : horizontalLines)[stepIndex]!;
    let sum = 0, total = 0;
    for (let edge = 0; edge < edgeCount * 5; edge += 5) {
      const x = edges[edge]!, y = edges[edge + 1]!, nx = edges[edge + 2]!, ny = edges[edge + 3]!, weight = edges[edge + 4]!;
      const dot = nx * ix + ny * iy;
      if (lineAxis === 'vertical' ? Math.abs(dot) <= .96 : Math.abs(nx * c + ny * s) >= .28 || y <= height * .15 || y >= height * .8) continue;
      const bin = Math.round(lineAxis === 'vertical' ? x * c + y * s : -x * s + y * c) + radius;
      if (!lines.some(line => Math.abs(line - bin) <= 1)) continue;
      const sign = dot < 0 ? -1 : 1;
      sum += weight * Math.atan2(sign * (ix * ny - iy * nx), sign * dot);
      total += weight;
    }
    return total > 0 ? angle + sum / total : angle;
  };
  const verticalPeak = bestAxisPeak(verticalScores);
  const horizontalPeak = bestAxisPeak(horizontalScores);
  // The alignment gate (|cos| > .96 / < .28) admits edges up to ~16 degrees off each step, so a line lying
  // 15-31 degrees off its axis (a pen or key placed diagonally) still votes near the window's last step, and its
  // votes concentrate more the closer the step gets to the line. Its score maximum therefore lands at the window
  // edge, where the clamp turned it into a 15 degree roll. Reading the winning lines' orientation back from their
  // own gradients tells the two apart: past the window means a product at an angle, not camera roll, so that axis
  // carries no roll evidence. The other axis is used only when its own lines are comparable in strength (the
  // existing .45 ratio); otherwise they are likely the same angled product's short ends.
  const windowEdge = 60 * Math.PI / 720;
  const verticalAliased = Math.abs(supportingOrientation('vertical', verticalPeak.best)) > windowEdge;
  const horizontalAliased = Math.abs(supportingOrientation('horizontal', horizontalPeak.best)) > windowEdge;
  let chosenAxis: StraightenAxis;
  if (axis) chosenAxis = axis;
  else if (verticalAliased !== horizontalAliased) {
    const [kept, dropped] = verticalAliased ? [horizontalPeak, verticalPeak] : [verticalPeak, horizontalPeak];
    if (kept.peak < dropped.peak * .45) { oracleAbstentions.weakOtherAxis++; return null; }
    chosenAxis = verticalAliased ? 'horizontal' : 'vertical';
  } else {
    // Architectural verticals stay plumb under horizontal 1-point perspective while receding
    // ceiling, floor, and cabinet lines slope toward the vanishing point. Prefer verticals
    // whenever they form a confident architectural peak relative to horizontals.
    chosenAxis = (verticalPeak.confidence >= .30 && verticalPeak.peak >= horizontalPeak.peak * .45)
      || (verticalPeak.confidence >= .18 && verticalPeak.peak > horizontalPeak.peak * .8)
      ? 'vertical'
      : 'horizontal';
  }
  if (chosenAxis === 'vertical' ? verticalAliased : horizontalAliased) { oracleAbstentions.outOfWindow++; return null; }
  const chosen = chosenAxis === 'vertical' ? verticalPeak : horizontalPeak;
  // Scores are the three best lines' gradient weight (capped at 100 per pixel) over the axis length, so a peak
  // under MIN_LINE_EVIDENCE is less than one full-contrast straight edge spanning 5% of the frame: corner
  // pixels of a product at 45 degrees, not a line.
  if (!Number.isFinite(chosen.confidence) || chosen.confidence < .18) return null;
  if (chosen.peak < MIN_LINE_EVIDENCE) { oracleAbstentions.noLine++; return null; }
  return { angle: chosen.angle, confidence: chosen.confidence, axis: chosenAxis };
}

function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function paint(width: number, height: number, rgba: (x: number, y: number) => readonly [number, number, number, number]): StraightenSample & { data: Uint8Array } {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(rgba(x, y), (y * width + x) * 4);
  return { width, height, data };
}

const gray = (v: number) => [v, v, v, 255] as const;

/** Light background with dark bands at `degrees`, `across` picks the line direction, with texture. */
function tiltedLines(width: number, height: number, degrees: number, across: 'vertical' | 'horizontal', seed = 1) {
  const random = mulberry32(seed), t = Math.tan(degrees * Math.PI / 180);
  return paint(width, height, (x, y) => {
    const u = across === 'vertical' ? x + t * (y - height / 2) : y - t * (x - width / 2);
    const v = Math.floor(u / 37) % 3 === 0 ? 40 : 205;
    return gray(v + Math.floor(random() * 9) - 4);
  });
}

/** Two straight edges `gap` pixels apart (a dark band), so the 8-bin exclusion decides the second pick. */
function band(width: number, height: number, gap: number, across: 'vertical' | 'horizontal', degrees = 0) {
  const t = Math.tan(degrees * Math.PI / 180);
  return paint(width, height, (x, y) => {
    const u = across === 'vertical' ? x + t * (y - height / 2) : y - t * (x - width / 2);
    const start = Math.floor((across === 'vertical' ? width : height) / 2) - gap / 2;
    return gray(u >= start && u < start + gap ? 30 : 220);
  });
}

/** Evenly spaced identical stripes: several exactly equal peaks, so tie-breaks (lowest bin first) decide. */
function stripes(width: number, height: number, period: number, across: 'vertical' | 'horizontal') {
  return paint(width, height, (x, y) => gray(Math.floor((across === 'vertical' ? x : y) / period) % 2 ? 20 : 235));
}

/** Soft ramps: broad vote bumps whose shoulders (just outside the exclusion) win the second and third picks. */
function ramps(width: number, height: number, length: number, across: 'vertical' | 'horizontal', degrees = 0) {
  const t = Math.tan(degrees * Math.PI / 180);
  return paint(width, height, (x, y) => {
    const u = across === 'vertical' ? x + t * (y - height / 2) : y - t * (x - width / 2);
    const phase = ((u % (length * 3)) + length * 3) % (length * 3);
    return gray(phase < length ? Math.round(phase / length * 255) : phase < 2 * length ? 255 : 0);
  });
}

/** Random rectangles and lines: many edges in both partitions, at assorted angles. */
function clutter(width: number, height: number, seed: number) {
  const random = mulberry32(seed);
  const shapes = Array.from({ length: 12 }, () => ({
    cx: random() * width, cy: random() * height, w: 8 + random() * width / 2, h: 8 + random() * height / 2,
    a: (random() - .5) * Math.PI / 3, v: Math.floor(random() * 256),
  }));
  return paint(width, height, (x, y) => {
    let v = 128;
    for (const s of shapes) {
      const dx = x - s.cx, dy = y - s.cy, u = dx * Math.cos(s.a) + dy * Math.sin(s.a), w = -dx * Math.sin(s.a) + dy * Math.cos(s.a);
      if (Math.abs(u) < s.w / 2 && Math.abs(w) < s.h / 2) v = s.v;
    }
    return gray(v);
  });
}

const samples: [string, StraightenSample][] = [];
for (let quarter = -60; quarter <= 60; quarter++) {
  const degrees = quarter / 4;
  samples.push([`vertical lines ${degrees} deg`, tiltedLines(120, 96, degrees, 'vertical', 3 + quarter)]);
  samples.push([`horizontal lines ${degrees} deg`, tiltedLines(96, 128, degrees, 'horizontal', 501 + quarter)]);
}
for (const gap of [6, 7, 8, 9, 10]) {
  samples.push([`band ${gap} px vertical`, band(140, 110, gap, 'vertical')]);
  samples.push([`band ${gap} px horizontal`, band(110, 140, gap, 'horizontal')]);
  samples.push([`band ${gap} px vertical at 3 deg`, band(160, 120, gap, 'vertical', 3)]);
  samples.push([`band ${gap} px horizontal at -2 deg`, band(120, 160, gap, 'horizontal', -2)]);
}
for (const period of [5, 7, 8, 9, 16, 30]) {
  samples.push([`stripes ${period} vertical`, stripes(150, 100, period, 'vertical')]);
  samples.push([`stripes ${period} horizontal`, stripes(100, 150, period, 'horizontal')]);
}
for (const length of [12, 20, 28]) {
  samples.push([`ramps ${length} vertical`, ramps(180, 140, length, 'vertical', 1.5)]);
  samples.push([`ramps ${length} horizontal`, ramps(140, 180, length, 'horizontal', -4)]);
}
for (const degrees of [15.25, 15.5, 16, 18, 24, -15.5, -20]) {
  samples.push([`lines just past the window ${degrees} deg`, tiltedLines(200, 160, degrees, 'vertical', 77)]);
  samples.push([`horizontal lines past the window ${degrees} deg`, tiltedLines(160, 200, degrees, 'horizontal', 78)]);
}
for (let seed = 1; seed <= 8; seed++) samples.push([`clutter ${seed}`, clutter(160 + seed * 9, 140 - seed * 5, seed)]);
samples.push(['flat field', paint(160, 120, () => gray(128))]);
{
  const random = mulberry32(42);
  samples.push(['noise', paint(200, 150, () => { const v = Math.floor(random() * 256); return [v, Math.floor(random() * 256), v, 255]; })]);
}
samples.push(['fewer than 20 edges', paint(64, 64, (x, y) => (x === 30 && y > 28 && y < 34 ? gray(0) : gray(250)))]);
samples.push(['8x8', paint(8, 8, x => (x < 4 ? gray(0) : gray(255)))]);
samples.push(['512x512 tilted', tiltedLines(512, 512, -6.5, 'vertical', 11)]);
samples.push(['512x512 horizon', tiltedLines(512, 512, 4, 'horizontal', 12)]);
samples.push(['512x512 clutter', clutter(512, 512, 99)]);
samples.push(['transparent', paint(120, 90, (x, y) => [x * 2, y * 2, 90, 0])]);
samples.push(['half transparent product', paint(180, 180, (x, y) => (Math.abs(x - 90 + (y - 90) * .1) < 40 ? [30, 60, 90, 255] : [255, 255, 255, 0]))]);

describe('proposeStraighten voting, line scoring and orientation (es-straightenvote)', () => {
  it('deep-equals main (proposal and abstention counts) on every synthetic sample for each axis argument', () => {
    let compared = 0;
    const kinds = { proposals: 0, nulls: 0 };
    for (const [name, sample] of samples) {
      for (const axis of [undefined, 'vertical', 'horizontal'] as (StraightenAxis | undefined)[]) {
        const oracleBefore = { ...oracleAbstentions }, before = { ...straightenAbstentions };
        const expected = oracleProposeStraighten(sample, axis);
        const actual = proposeStraighten(sample, axis);
        expect(actual, `${name} axis=${axis}`).toEqual(expected);
        for (const key of Object.keys(before) as (keyof typeof before)[]) {
          expect(straightenAbstentions[key] - before[key], `${name} axis=${axis} ${key}`).toBe(oracleAbstentions[key] - oracleBefore[key]);
        }
        if (expected) kinds.proposals++; else kinds.nulls++;
        compared++;
      }
    }
    expect(compared).toBe(samples.length * 3);
    // The set reaches proposals, abstentions and early returns, so it covers every changed block.
    expect(kinds.proposals).toBeGreaterThan(400);
    expect(kinds.nulls).toBeGreaterThan(20);
    expect(oracleAbstentions.outOfWindow).toBeGreaterThan(0);
  });

  it('scans each step\'s votes once per axis (121 steps x 2 axes per call that votes)', () => {
    const sample = tiltedLines(200, 160, 2.25, 'vertical', 5);
    const partitions = straightenWork.edgePartitions, scans = straightenWork.lineScans;
    expect(proposeStraighten(sample)).toEqual(oracleProposeStraighten(sample));
    expect(straightenWork.edgePartitions - partitions).toBe(1);
    expect(straightenWork.lineScans - scans).toBe(121 * 2);
  });

  it('is reached from buildTier0SceneModel (rule 12)', () => {
    const width = 300, height = 220;
    const sample = tiltedLines(width, height, 5, 'vertical', 21);
    const pixels = encodeGeneralImagePixels(width, height, sample.data)!;
    const scans = straightenWork.lineScans;
    const model = buildTier0SceneModel({ pixels, nativeSize: { width, height }, documentRevision: 'es-straightenvote' });
    expect(model).toBeTruthy();
    expect(straightenWork.lineScans - scans).toBeGreaterThanOrEqual(121 * 2);
  });

  it('the vote gate passes on one run of steps for every stored unit normal (the inward search relies on it)', () => {
    const cosines = new Float64Array(121), sines = new Float64Array(121);
    for (let step = -60; step <= 60; step++) {
      cosines[step + 60] = Math.cos(step * Math.PI / 720);
      sines[step + 60] = Math.sin(step * Math.PI / 720);
    }
    const stored = new Float32Array(2);
    let runs = 0;
    for (let k = 0; k < 400_000; k++) {
      const angle = k / 400_000 * 2 * Math.PI;
      stored[0] = Math.cos(angle); stored[1] = Math.sin(angle);
      const nx = stored[0]!, ny = stored[1]!;
      for (const vertical of [true, false]) {
        if (vertical ? !(Math.abs(nx) > .83) : !(Math.abs(nx) <= .83 && Math.abs(ny) > .83)) continue;
        let state = 0; // 0 before the run, 1 inside it, 2 after it
        for (let index = 0; index < 121; index++) {
          const dot = Math.abs(nx * cosines[index]! + ny * sines[index]!);
          const pass = vertical ? dot > .96 : dot < .28;
          if (pass && state === 2) throw new Error(`gate passes twice for normal ${nx},${ny}`);
          if (pass) state = 1; else if (state === 1) state = 2;
        }
        if (state) runs++;
      }
    }
    expect(runs).toBeGreaterThan(100_000);
  });
});
