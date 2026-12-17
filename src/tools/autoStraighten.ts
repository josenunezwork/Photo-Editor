export interface StraightenSample { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
export type StraightenAxis = 'vertical' | 'horizontal';
export interface StraightenProposal { angle: number; confidence: number; axis: StraightenAxis }

/** One full-contrast (weight 100) straight edge spanning 5% of the axis length. */
const MIN_LINE_EVIDENCE = 100 * .05;

/** How often each angled-product abstention fired (replay and study counts). */
export const straightenAbstentions = { outOfWindow: 0, weakOtherAxis: 0, noLine: 0 };

/**
 * How often `proposeStraighten` partitioned its edges by axis (once per call that reaches voting) and how many
 * passes `scoreLines` made over a step's votes (one per step and axis), how many edges reached the voting loops and
 * how many window sums `scoreLines` formed; tests read them.
 */
export const straightenWork = { edgePartitions: 0, lineScans: 0, votedEdges: 0, scannedBins: 0 };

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
let grayScratch = new Float32Array(0);
let edgePixelScratch = new Int32Array(0);
let votesScratch = new Float32Array(0);
let lineBinScratch = new Uint8Array(0);
/** The vote planes the last voting call filled (vertical then horizontal, 121 steps of 2 * radius + 1 bins each). */
export const straightenVotePlanes = () => votesScratch;
/** The 31 best window sums of one step, by value (descending) then bin (ascending); see `scoreLines`. */
const topValues = new Float64Array(31), topBins = new Int32Array(31);

/** Bounded Sobel/Hough voting favours long horizontal and vertical edges over local texture. */
export function proposeStraighten(sample: StraightenSample, axis?: StraightenAxis): StraightenProposal | null {
  const { width, height, data } = sample;
  if (width < 8 || height < 8 || width * height > 512 * 512 || data.length !== width * height * 4) return null;
  if (grayScratch.length < width * height) {
    grayScratch = new Float32Array(width * height);
    edgePixelScratch = new Int32Array(width * height);
  }
  const gray = grayScratch, edgePixels = edgePixelScratch;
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
  straightenWork.edgePartitions++;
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
  // Only window sums that can be positive are formed: a bin outside [lo, hi] receives no vote, so a window centred
  // outside [lo - 1, hi + 1] sums three zeros and the full scan skipped it at `value <= 0`.
  const scoreLines = (votes: Float32Array, lo: number, hi: number) => {
    straightenWork.lineScans++;
    let count = 0;
    const start = Math.max(2, lo - 1), end = Math.min(votes.length - 3, hi + 1);
    if (end >= start) straightenWork.scannedBins += end - start + 1;
    let previous = votes[start - 1]!, current = votes[start]!;
    for (let i = start; i <= end; i++) {
      const next = votes[i + 1]!;
      const value = previous + current + next;
      previous = current; current = next;
      if (value <= 0 || (count === 31 && value <= topValues[30]!)) continue;
      let slot = count < 31 ? count++ : 30;
      for (; slot > 0 && topValues[slot - 1]! < value; slot--) { topValues[slot] = topValues[slot - 1]!; topBins[slot] = topBins[slot - 1]!; }
      topValues[slot] = value; topBins[slot] = i;
    }
    const selected: number[] = [];
    let score = 0;
    for (let line = 0; line < 3; line++) {
      const first = line > 0 ? selected[0]! : -100, second = line > 1 ? selected[1]! : -100;
      let pick = -1;
      for (let k = 0; k < count; k++) {
        const i = topBins[k]!;
        if (Math.abs(first - i) < 8 || Math.abs(second - i) < 8) continue;
        pick = k;
        break;
      }
      if (pick < 0) break;
      selected.push(topBins[pick]!);
      score += topValues[pick]!;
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
  // The bin is `Math.floor(v + .5) | 0`, equal to `Math.round(v)` for every projection voting can form: |v| is at
  // most the edge's distance from the origin (< 32768, as w, h >= 8 and w * h <= 512 * 512), a half-way v = k + .5
  // gives k + 1 either way (v + .5 is exact), and v + .5 is exact unless 0 < v < .25 or v sits within 2^-53 below a
  // half-integer, where the only value whose rounded sum crosses an integer is .5 - 2^-54. The voting test enumerates
  // every reachable (x, y, step) projection on both axes and finds both forms equal (no reachable v is that value).
  const bins = radius * 2 + 1;
  if (votesScratch.length < 2 * 121 * bins) votesScratch = new Float32Array(2 * 121 * bins);
  else votesScratch.fill(0, 0, 2 * 121 * bins);
  const verticalVotes = votesScratch.subarray(0, 121 * bins), horizontalVotes = votesScratch.subarray(121 * bins, 2 * 121 * bins);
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
    straightenWork.votedEdges++;
    for (let index = first, row = first * bins + radius; index <= last; index++, row += bins) {
      verticalVotes[row + (Math.floor(x * cosines[index]! + y * sines[index]! + .5) | 0)]! += weight;
    }
  }
  for (let k = 0; k < horizontalCount; k++) {
    const edge = horizontalEdges[k]!, x = edges[edge]!, y = edges[edge + 1]!, nx = edges[edge + 2]!, ny = edges[edge + 3]!;
    const weight = edges[edge + 4]!;
    const centre = ((ny < 0 ? Math.atan2(-ny, -nx) : Math.atan2(ny, nx)) - Math.PI / 2) * 720 / Math.PI;
    let first = Math.max(-60, Math.ceil(centre - gateSteps) - 2) + 60, last = Math.min(60, Math.floor(centre + gateSteps) + 2) + 60;
    while (first <= last && !(Math.abs(nx * cosines[first]! + ny * sines[first]!) < .28)) first++;
    while (last > first && !(Math.abs(nx * cosines[last]! + ny * sines[last]!) < .28)) last--;
    straightenWork.votedEdges++;
    for (let index = first, row = first * bins + radius; index <= last; index++, row += bins) {
      horizontalVotes[row + (Math.floor(-x * sines[index]! + y * cosines[index]! + .5) | 0)]! += weight;
    }
  }
  for (let step = -60; step <= 60; step++) {
    const index = step + 60;
    const horizontal = horizontalVotes.subarray(index * bins, (index + 1) * bins);
    const vertical = verticalVotes.subarray(index * bins, (index + 1) * bins);
    const prior = Math.exp(-Math.abs(step) / 240);
    // Every voting edge has x in [2, width - 3] and y in [2, height - 3], so its projection lies between the box's
    // corner projections; the bins are padded by one for the rounding of v and of these bounds.
    const c = cosines[index]!, s = sines[index]!, xHigh = width - 3, yHigh = height - 3;
    const verticalLow = 2 * c + (s >= 0 ? 2 * s : yHigh * s), verticalHigh = xHigh * c + (s >= 0 ? yHigh * s : 2 * s);
    const horizontalLow = 2 * c - (s >= 0 ? xHigh * s : 2 * s), horizontalHigh = yHigh * c - (s >= 0 ? 2 * s : xHigh * s);
    const horizontalLinesAtStep = scoreLines(horizontal, radius + Math.floor(horizontalLow) - 1, radius + Math.ceil(horizontalHigh) + 1);
    const verticalLinesAtStep = scoreLines(vertical, radius + Math.floor(verticalLow) - 1, radius + Math.ceil(verticalHigh) + 1);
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
    if (lineBinScratch.length < bins) lineBinScratch = new Uint8Array(bins);
    const lineBins = lineBinScratch;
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
    if (kept.peak < dropped.peak * .45) { straightenAbstentions.weakOtherAxis++; return null; }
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
  if (chosenAxis === 'vertical' ? verticalAliased : horizontalAliased) { straightenAbstentions.outOfWindow++; return null; }
  const chosen = chosenAxis === 'vertical' ? verticalPeak : horizontalPeak;
  // Scores are the three best lines' gradient weight (capped at 100 per pixel) over the axis length, so a peak
  // under MIN_LINE_EVIDENCE is less than one full-contrast straight edge spanning 5% of the frame: corner
  // pixels of a product at 45 degrees, not a line.
  if (!Number.isFinite(chosen.confidence) || chosen.confidence < .18) return null;
  if (chosen.peak < MIN_LINE_EVIDENCE) { straightenAbstentions.noLine++; return null; }
  return { angle: chosen.angle, confidence: chosen.confidence, axis: chosenAxis };
}
