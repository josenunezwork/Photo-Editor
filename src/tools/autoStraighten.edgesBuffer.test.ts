import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModelBuilder';
import { proposeStraighten, straightenWork, type StraightenAxis, type StraightenProposal, type StraightenSample } from './autoStraighten';

// es-straightenbuf: proposeStraighten sizes its edges buffer from a count pass and reuses its gray, edge-pixel and
// vote planes across calls. The oracle below is main's proposeStraighten (8edbe750cd) copied verbatim, with the
// abstention counters dropped and the edge count exposed; every proposal must deep-equal it.

let oracleEdgeCount = -1;
const MIN_LINE_EVIDENCE = 100 * .05;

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

/** Bounded Sobel/Hough voting favours long horizontal and vertical edges over local texture. */
function oracleProposeStraighten(sample: StraightenSample, axis?: StraightenAxis): StraightenProposal | null {
  const { width, height, data } = sample;
  if (width < 8 || height < 8 || width * height > 512 * 512 || data.length !== width * height * 4) return null;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4]! * .2126 + data[i * 4 + 1]! * .7152 + data[i * 4 + 2]! * .0722) * data[i * 4 + 3]! / 255;
  const edges = new Float32Array(width * height * 5);
  let edgeCount = 0;
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    const i = y * width + x;
    const gx = -gray[i - width - 1]! + gray[i - width + 1]! - 2 * gray[i - 1]! + 2 * gray[i + 1]! - gray[i + width - 1]! + gray[i + width + 1]!;
    const gy = -gray[i - width - 1]! - 2 * gray[i - width]! - gray[i - width + 1]! + gray[i + width - 1]! + 2 * gray[i + width]! + gray[i + width + 1]!;
    const weight = Math.hypot(gx, gy);
    if (weight < 70) continue;
    const edge = edgeCount++ * 5;
    edges[edge] = x; edges[edge + 1] = y; edges[edge + 2] = gx / weight; edges[edge + 3] = gy / weight; edges[edge + 4] = Math.min(100, weight);
  }
  oracleEdgeCount = edgeCount;
  if (edgeCount < 20) return null;
  // The alignment gates (|cos| > .96 vertical, < .28 horizontal) admit normals within ~16.3 degrees of each axis
  // and the window turns by at most 15 degrees, so an edge whose normal sits more than ~31.3 degrees off an axis
  // never votes for it at any step. Partition once, with margin (|n| > .83 is ~33.9 degrees), in edge order so
  // every bin receives the same additions in the same order; the exact per-step test still decides each vote.
  const verticalEdges = new Int32Array(edgeCount), horizontalEdges = new Int32Array(edgeCount);
  let verticalCount = 0, horizontalCount = 0;
  for (let edge = 0; edge < edgeCount * 5; edge += 5) {
    const y = edges[edge + 1]!;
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
  const verticalVotes = new Float32Array(121 * bins), horizontalVotes = new Float32Array(121 * bins);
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
    if (kept.peak < dropped.peak * .45) { return null; }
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
  if (chosenAxis === 'vertical' ? verticalAliased : horizontalAliased) { return null; }
  const chosen = chosenAxis === 'vertical' ? verticalPeak : horizontalPeak;
  // Scores are the three best lines' gradient weight (capped at 100 per pixel) over the axis length, so a peak
  // under MIN_LINE_EVIDENCE is less than one full-contrast straight edge spanning 5% of the frame: corner
  // pixels of a product at 45 degrees, not a line.
  if (!Number.isFinite(chosen.confidence) || chosen.confidence < .18) return null;
  if (chosen.peak < MIN_LINE_EVIDENCE) { return null; }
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

/** Light background with dark lines at `degrees`, `across` picks line direction, optional texture. */
function tiltedLines(width: number, height: number, degrees: number, across: 'vertical' | 'horizontal', seed = 1) {
  const random = mulberry32(seed), t = Math.tan(degrees * Math.PI / 180);
  return paint(width, height, (x, y) => {
    const u = across === 'vertical' ? x + t * (y - height / 2) : y - t * (x - width / 2);
    const v = Math.floor(u / 37) % 3 === 0 ? 40 : 205;
    const n = Math.floor(random() * 9) - 4;
    return [v + n, v + n, v + n, 255];
  });
}

const samples: [string, StraightenSample][] = [];
for (let degrees = -15; degrees <= 15; degrees += 2.5) {
  samples.push([`vertical lines ${degrees} deg`, tiltedLines(240, 180, degrees, 'vertical', 3 + degrees * 4)]);
  samples.push([`horizontal lines ${degrees} deg`, tiltedLines(200, 260, degrees, 'horizontal', 99 + degrees * 4)]);
}
samples.push(['steep 24 deg lines (aliased)', tiltedLines(256, 256, 24, 'vertical', 7)]);
samples.push(['flat field', paint(160, 120, () => [128, 128, 128, 255])]);
{
  const random = mulberry32(42);
  samples.push(['noise', paint(200, 150, () => { const v = Math.floor(random() * 256); return [v, Math.floor(random() * 256), v, 255]; })]);
}
samples.push(['fewer than 20 edges', paint(64, 64, (x, y) => (x === 30 && y > 28 && y < 34 ? [0, 0, 0, 255] : [250, 250, 250, 255]))]);
samples.push(['8x8', paint(8, 8, x => (x < 4 ? [0, 0, 0, 255] : [255, 255, 255, 255]))]);
samples.push(['512x512 tilted', tiltedLines(512, 512, -6.5, 'vertical', 11)]);
samples.push(['512x512 horizon', tiltedLines(512, 512, 4, 'horizontal', 12)]);
samples.push(['transparent', paint(120, 90, (x, y) => [x * 2, y * 2, 90, 0])]);
samples.push(['half transparent product', paint(180, 180, (x, y) => (Math.abs(x - 90 + (y - 90) * .1) < 40 ? [30, 60, 90, 255] : [255, 255, 255, 0]))]);
samples.push(['too large', paint(513, 512, () => [0, 0, 0, 255])]);

describe('proposeStraighten edges buffer (es-straightenbuf)', () => {
  it('deep-equals main on every synthetic sample for each axis argument, across interleaved sizes', () => {
    let compared = 0;
    for (const pass of [0, 1]) {
      for (const [name, sample] of pass ? [...samples].reverse() : samples) {
        for (const axis of [undefined, 'vertical', 'horizontal'] as (StraightenAxis | undefined)[]) {
          const expected = oracleProposeStraighten(sample, axis);
          expect(proposeStraighten(sample, axis), `${name} axis=${axis}`).toEqual(expected);
          compared++;
        }
      }
    }
    expect(compared).toBe(samples.length * 3 * 2);
    // The set reaches both outcomes, so the comparison covers the voting path and the early returns.
    const outcomes = samples.map(([, sample]) => oracleProposeStraighten(sample));
    expect(outcomes.filter(Boolean).length).toBeGreaterThan(10);
    expect(outcomes.filter(result => result === null).length).toBeGreaterThan(3);
  });

  it('allocates the edges buffer for exactly the edge count (no width * height * 5 plane)', () => {
    const sample = tiltedLines(512, 512, 3, 'vertical', 5);
    proposeStraighten(sample); // grow the reusable planes to this size first
    const expected = oracleProposeStraighten(sample);
    const edgeCount = oracleEdgeCount;
    expect(edgeCount).toBeGreaterThan(1000);
    expect(edgeCount * 5).toBeLessThan(512 * 512);

    const Native = globalThis.Float32Array;
    const lengths: number[] = [];
    class Counting extends (Native as new (...args: unknown[]) => Float32Array) {
      constructor(...args: unknown[]) {
        super(...args);
        if (typeof args[0] === 'number') lengths.push(args[0]);
      }
    }
    globalThis.Float32Array = Counting as unknown as Float32ArrayConstructor;
    const partitionsBefore = straightenWork.edgePartitions;
    let result = null as StraightenProposal | null;
    try {
      result = proposeStraighten(sample);
    } finally {
      globalThis.Float32Array = Native;
    }
    expect(straightenWork.edgePartitions).toBe(partitionsBefore + 1);
    expect(result).toEqual(expected);
    expect(lengths).toContain(edgeCount * 5);
    expect(lengths.reduce((sum, length) => sum + length, 0)).toBeLessThanOrEqual(edgeCount * 5);
  });

  it('is reached from buildTier0SceneModel (rule 12)', () => {
    const width = 300, height = 220;
    const sample = tiltedLines(width, height, 5, 'vertical', 21);
    const pixels = encodeGeneralImagePixels(width, height, sample.data)!;
    const before = straightenWork.edgePartitions;
    const model = buildTier0SceneModel({ pixels, nativeSize: { width, height }, documentRevision: 'es-straightenbuf' });
    expect(model).toBeTruthy();
    expect(straightenWork.edgePartitions).toBeGreaterThan(before);
  });
});
