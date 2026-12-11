import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import { proposeStraighten, straightenAbstentions, straightenVotePlanes, straightenWork, type StraightenAxis, type StraightenProposal, type StraightenSample } from './autoStraighten';

// es-straightenround: voting bins with `Math.floor(v + .5) | 0` instead of `Math.round(v)` and scoreLines forms
// only the window sums whose bins a voting edge can reach. The oracle below is main's proposeStraighten
// (6c70623b17) copied verbatim, with its exports, counters and scratch planes renamed; its vote planes must be
// bit-identical to the production ones and every proposal and abstention count must deep-equal it.

/** One full-contrast (weight 100) straight edge spanning 5% of the axis length. */
const MIN_LINE_EVIDENCE = 100 * .05;

/** How often each angled-product abstention fired (replay and study counts). */
const oracleAbstentions = { outOfWindow: 0, weakOtherAxis: 0, noLine: 0 };

/**
 * How often `proposeStraighten` partitioned its edges by axis (once per call that reaches voting) and how many
 * passes `scoreLines` made over a step's votes (one per step and axis); tests read them.
 */
const oracleWork = { edgePartitions: 0, lineScans: 0 };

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
let oracleLineBins = new Uint8Array(0);
/** The 31 best window sums of one step, by value (descending) then bin (ascending); see `scoreLines`. */
const oracleTopValues = new Float64Array(31), oracleTopBins = new Int32Array(31);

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
  // Each line pick is the first bin (lowest index on equal values) with the largest positive three-bin window sum
  // more than 7 bins from every earlier pick. In the order (value descending, bin ascending) over positive sums,
  // every sum ahead of a pick lies within 7 bins of an earlier pick, at most 15 per pick, so the third pick ranks
  // at most 31st. One pass keeps the first 31 in that order (an equal value never displaces an earlier bin), and
  // the picks are read from them with the same exclusion test.
  const scoreLines = (votes: Float32Array) => {
    oracleWork.lineScans++;
    let count = 0;
    let previous = votes[1]!, current = votes[2]!;
    for (let i = 2; i < votes.length - 2; i++) {
      const next = votes[i + 1]!;
      const value = previous + current + next;
      previous = current; current = next;
      if (value <= 0 || (count === 31 && value <= oracleTopValues[30]!)) continue;
      let slot = count < 31 ? count++ : 30;
      for (; slot > 0 && oracleTopValues[slot - 1]! < value; slot--) { oracleTopValues[slot] = oracleTopValues[slot - 1]!; oracleTopBins[slot] = oracleTopBins[slot - 1]!; }
      oracleTopValues[slot] = value; oracleTopBins[slot] = i;
    }
    const selected: number[] = [];
    let score = 0;
    for (let line = 0; line < 3; line++) {
      const first = line > 0 ? selected[0]! : -100, second = line > 1 ? selected[1]! : -100;
      let pick = -1;
      for (let k = 0; k < count; k++) {
        const i = oracleTopBins[k]!;
        if (Math.abs(first - i) < 8 || Math.abs(second - i) < 8) continue;
        pick = k;
        break;
      }
      if (pick < 0) break;
      selected.push(oracleTopBins[pick]!);
      score += oracleTopValues[pick]!;
    }
    return { score, selected };
  };
  // Edge-major voting: each edge votes only across the steps its normal can pass the gate at (the gate admits
  // ~16.3 degrees, the range adds 2 steps of margin). Edges stay in order, so each (step, bin) receives the same
  // additions in the same order as a step-major scan. Within an edge's range the gate passes on one run of steps:
  // the dot is cos(step - normal angle) to within ~1e-15, the vertical gate sees angles within ~49 degrees (where
  // cosine is concave) and the horizontal one angles within 90 +- 49 degrees (where it is monotonic), and near
  // either threshold it changes by over 1e-3 per step. So the exact test is applied inward from each end of the
  // range until it passes, and every step between the two passing ends votes.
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
  for (let k = 0; k < verticalCount; k++) {
    const edge = verticalEdges[k]!, x = edges[edge]!, y = edges[edge + 1]!, nx = edges[edge + 2]!, ny = edges[edge + 3]!;
    const weight = edges[edge + 4]!;
    const centre = (nx < 0 ? Math.atan2(-ny, -nx) : Math.atan2(ny, nx)) * 720 / Math.PI;
    let first = Math.max(-60, Math.ceil(centre - gateSteps) - 2) + 60, last = Math.min(60, Math.floor(centre + gateSteps) + 2) + 60;
    while (first <= last && !(Math.abs(nx * cosines[first]! + ny * sines[first]!) > .96)) first++;
    while (last > first && !(Math.abs(nx * cosines[last]! + ny * sines[last]!) > .96)) last--;
    for (let index = first, row = first * bins + radius; index <= last; index++, row += bins) {
      verticalVotes[row + Math.round(x * cosines[index]! + y * sines[index]!)]! += weight;
    }
  }
  for (let k = 0; k < horizontalCount; k++) {
    const edge = horizontalEdges[k]!, x = edges[edge]!, y = edges[edge + 1]!, nx = edges[edge + 2]!, ny = edges[edge + 3]!;
    const weight = edges[edge + 4]!;
    const centre = ((ny < 0 ? Math.atan2(-ny, -nx) : Math.atan2(ny, nx)) - Math.PI / 2) * 720 / Math.PI;
    let first = Math.max(-60, Math.ceil(centre - gateSteps) - 2) + 60, last = Math.min(60, Math.floor(centre + gateSteps) + 2) + 60;
    while (first <= last && !(Math.abs(nx * cosines[first]! + ny * sines[first]!) < .28)) first++;
    while (last > first && !(Math.abs(nx * cosines[last]! + ny * sines[last]!) < .28)) last--;
    for (let index = first, row = first * bins + radius; index <= last; index++, row += bins) {
      horizontalVotes[row + Math.round(-x * sines[index]! + y * cosines[index]!)]! += weight;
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
   * past the window all lean the same way and read back past it. Only the axis's partition is read (an edge
   * outside it fails the gate at every step, as in voting) and each winning line marks its bins +-1 once.
   */
  const supportingOrientation = (lineAxis: StraightenAxis, stepIndex: number) => {
    const angle = (stepIndex - 60) * Math.PI / 720, c = Math.cos(angle), s = Math.sin(angle);
    const [ix, iy] = lineAxis === 'vertical' ? [c, s] : [-s, c];
    const lines = (lineAxis === 'vertical' ? verticalLines : horizontalLines)[stepIndex]!;
    const [list, count] = lineAxis === 'vertical' ? [verticalEdges, verticalCount] : [horizontalEdges, horizontalCount];
    if (oracleLineBins.length < bins) oracleLineBins = new Uint8Array(bins);
    const lineBins = oracleLineBins;
    for (const line of lines) lineBins[line - 1] = lineBins[line] = lineBins[line + 1] = 1;
    let sum = 0, total = 0;
    for (let k = 0; k < count; k++) {
      const edge = list[k]!, x = edges[edge]!, y = edges[edge + 1]!, nx = edges[edge + 2]!, ny = edges[edge + 3]!, weight = edges[edge + 4]!;
      const dot = nx * ix + ny * iy;
      if (lineAxis === 'vertical' ? Math.abs(dot) <= .96 : Math.abs(nx * c + ny * s) >= .28 || y <= height * .15 || y >= height * .8) continue;
      const bin = Math.round(lineAxis === 'vertical' ? x * c + y * s : -x * s + y * c) + radius;
      if (!lineBins[bin]) continue;
      const sign = dot < 0 ? -1 : 1;
      sum += weight * Math.atan2(sign * (ix * ny - iy * nx), sign * dot);
      total += weight;
    }
    for (const line of lines) lineBins[line - 1] = lineBins[line] = lineBins[line + 1] = 0;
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

/** Dark bands every 37 px at `degrees` (lines run vertical or horizontal), with a little texture. */
function lines(width: number, height: number, degrees: number, across: 'vertical' | 'horizontal', seed: number) {
  const random = mulberry32(seed), t = Math.tan(degrees * Math.PI / 180);
  return paint(width, height, (x, y) => {
    const u = across === 'vertical' ? x + t * (y - height / 2) : y - t * (x - width / 2);
    return gray((Math.floor(u / 37) % 3 === 0 ? 40 : 205) + Math.floor(random() * 9) - 4);
  });
}

/** A dense checker at `degrees`: many edges in both partitions across most bins. */
function checker(width: number, height: number, degrees: number, period: number, seed: number) {
  const random = mulberry32(seed), t = Math.tan(degrees * Math.PI / 180);
  return paint(width, height, (x, y) => {
    const on = (Math.floor((x + t * y) / period) + Math.floor((y - t * x) / period)) % 2 === 0;
    return gray((on ? 40 : 205) + Math.floor(random() * 9) - 4);
  });
}

const samples: [string, StraightenSample][] = [];
for (const degrees of [0, .5, -.5, 1, -1, 7, -7, 44.9, -44.9, 3.25, -14.75]) {
  samples.push([`vertical lines ${degrees} deg`, lines(131, 97, degrees, 'vertical', 7)]);
  samples.push([`horizontal lines ${degrees} deg`, lines(97, 131, degrees, 'horizontal', 8)]);
}
for (const [width, height] of [[8, 300], [300, 8], [9, 4001], [4001, 9], [8, 32768], [32768, 8], [511, 513], [513, 511], [127, 129]] as const) {
  samples.push([`${width}x${height} lines`, lines(width, height, 2, width < height ? 'horizontal' : 'vertical', width + height)]);
  samples.push([`${width}x${height} checker`, checker(width, height, -3, 5, width * 3 + height)]);
}
samples.push(['512x512 checker', checker(512, 512, 1, 7, 11)]);
samples.push(['512x384 checker', checker(512, 384, -4, 9, 10)]);
samples.push(['512x384 lines at 6 deg', lines(512, 384, 6, 'vertical', 12)]);
samples.push(['flat field', paint(160, 120, () => gray(128))]);
{
  const random = mulberry32(42);
  samples.push(['noise', paint(200, 151, () => { const v = Math.floor(random() * 256); return [v, Math.floor(random() * 256), v, 255]; })]);
}
samples.push(['1x400 (refused)', paint(1, 400, (_x, y) => gray(y % 2 ? 0 : 255))]);
samples.push(['8x8', paint(8, 8, x => (x < 4 ? gray(0) : gray(255)))]);

const planeBits = (planes: Float32Array, width: number, height: number) => {
  const bins = Math.ceil(Math.hypot(width, height)) * 2 + 1;
  return new Uint32Array(planes.buffer, planes.byteOffset, 2 * 121 * bins);
};

describe('proposeStraighten integer vote bins and bounded line scan (es-straightenround)', () => {
  it('fills bit-identical vote planes and deep-equals main on every synthetic sample for each axis argument', () => {
    let proposals = 0, planesCompared = 0;
    for (const [name, sample] of samples) {
      for (const axis of [undefined, 'vertical', 'horizontal'] as (StraightenAxis | undefined)[]) {
        const oracleBefore = { ...oracleAbstentions }, before = { ...straightenAbstentions };
        const partitions = oracleWork.edgePartitions;
        const expected = oracleProposeStraighten(sample, axis);
        const voted = oracleWork.edgePartitions > partitions;
        const actual = proposeStraighten(sample, axis);
        expect(actual, `${name} axis=${axis}`).toEqual(expected);
        for (const key of Object.keys(before) as (keyof typeof before)[]) {
          expect(straightenAbstentions[key] - before[key], `${name} axis=${axis} ${key}`).toBe(oracleAbstentions[key] - oracleBefore[key]);
        }
        if (voted) {
          const want = planeBits(oracleVotes, sample.width, sample.height), got = planeBits(straightenVotePlanes(), sample.width, sample.height);
          let differing = 0;
          for (let i = 0; i < want.length; i++) if (want[i] !== got[i]) differing++;
          expect(differing, `${name} axis=${axis} differing vote bins`).toBe(0);
          planesCompared++;
        }
        if (expected) proposals++;
      }
    }
    expect(planesCompared).toBeGreaterThan(80);
    expect(proposals).toBeGreaterThan(40);
  });

  it('Math.floor(v + .5) | 0 equals Math.round(v) for every projection voting can form', () => {
    // Every voting edge has integer x in [2, w - 3], y in [2, h - 3] for some w, h >= 8 with w * h <= 512 * 512.
    const cosines = new Float64Array(121), sines = new Float64Array(121);
    for (let step = -60; step <= 60; step++) {
      cosines[step + 60] = Math.cos(step * Math.PI / 720);
      sines[step + 60] = Math.sin(step * Math.PI / 720);
    }
    const stored = new Float32Array(2);
    let checked = 0, differing = 0, negative = 0, maxAbs = 0;
    for (let x = 2; x <= 512 * 512 / 8 - 3; x++) {
      const yLast = Math.floor(512 * 512 / Math.max(8, x + 3)) - 3;
      for (let y = 2; y <= yLast; y++) {
        stored[0] = x; stored[1] = y;
        const fx = stored[0]!, fy = stored[1]!;
        for (let index = 0; index < 121; index++) {
          const vertical = fx * cosines[index]! + fy * sines[index]!, horizontal = -fx * sines[index]! + fy * cosines[index]!;
          if ((Math.floor(vertical + .5) | 0) !== Math.round(vertical)) differing++;
          if ((Math.floor(horizontal + .5) | 0) !== Math.round(horizontal)) differing++;
          if (horizontal < 0) negative++;
          maxAbs = Math.max(maxAbs, Math.abs(vertical), Math.abs(horizontal));
          checked += 2;
        }
      }
    }
    expect(differing).toBe(0);
    expect(checked).toBeGreaterThan(500_000_000);
    expect(negative).toBeGreaterThan(1_000_000);
    expect(maxAbs).toBeLessThan(32768);
    // Half-way and negative values round the same (Math.round takes .5 toward +Infinity); the one double whose sum
    // crosses an integer is unreachable (above), which is why the enumeration is the proof.
    for (const v of [.5, 1.5, 2.5, 640.5, -.5, -1.5, -2.5, -640.5, -.49999999999999994, 1e-300, -1e-300, 32767.5, -32767.5]) {
      expect(Math.floor(v + .5) | 0, `${v}`).toBe(Math.round(v) | 0);
    }
    expect(Math.floor(.49999999999999994 + .5)).not.toBe(Math.round(.49999999999999994));
  });

  it('is reached from buildTier0SceneModel and scans fewer window sums than the full planes (rule 12)', () => {
    const width = 300, height = 220;
    const sample = lines(width, height, 5, 'vertical', 21);
    const pixels = encodeGeneralImagePixels(width, height, sample.data)!;
    const edges = straightenWork.votedEdges, scanned = straightenWork.scannedBins, scans = straightenWork.lineScans;
    const model = buildTier0SceneModel({ pixels, nativeSize: { width, height }, documentRevision: 'es-straightenround' });
    expect(model).toBeTruthy();
    expect(straightenWork.votedEdges - edges).toBeGreaterThan(0);
    const passes = straightenWork.lineScans - scans;
    expect(passes).toBeGreaterThanOrEqual(121 * 2);
    const fullWindows = (Math.ceil(Math.hypot(width, height)) * 2 + 1 - 4) * passes;
    expect(straightenWork.scannedBins - scanned).toBeGreaterThan(0);
    expect(straightenWork.scannedBins - scanned).toBeLessThan(fullWindows * .75);
  });
});
