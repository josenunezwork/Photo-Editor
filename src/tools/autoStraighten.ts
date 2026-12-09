export interface StraightenSample { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
export type StraightenAxis = 'vertical' | 'horizontal';
export interface StraightenProposal { angle: number; confidence: number; axis: StraightenAxis }

/** One full-contrast (weight 100) straight edge spanning 5% of the axis length. */
const MIN_LINE_EVIDENCE = 100 * .05;

/** How often each angled-product abstention fired (replay and study counts). */
export const straightenAbstentions = { outOfWindow: 0, weakOtherAxis: 0, noLine: 0 };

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
export function proposeStraighten(sample: StraightenSample, axis?: StraightenAxis): StraightenProposal | null {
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
  if (edgeCount < 20) return null;
  const radius = Math.ceil(Math.hypot(width, height));
  const horizontalScores: number[] = [], verticalScores: number[] = [];
  const horizontalLines: number[][] = [], verticalLines: number[][] = [];
  for (let step = -60; step <= 60; step++) {
    const angle = step * Math.PI / 720;
    const c = Math.cos(angle), s = Math.sin(angle);
    const horizontal = new Float32Array(radius * 2 + 1), vertical = new Float32Array(radius * 2 + 1);
    for (let edge = 0; edge < edgeCount * 5; edge += 5) {
      const x = edges[edge]!, y = edges[edge + 1]!, weight = edges[edge + 4]!;
      const alignment = Math.abs(edges[edge + 2]! * c + edges[edge + 3]! * s);
      if (alignment > .96) vertical[Math.round(x * c + y * s) + radius]! += weight;
      if (alignment < .28 && y > height * .15 && y < height * .8) horizontal[Math.round(-x * s + y * c) + radius]! += weight;
    }
    const scoreLines = (votes: Float32Array) => {
      const selected: number[] = [];
      let score = 0;
      for (let line = 0; line < 3; line++) {
        let bestValue = 0, bestIndex = -1;
        for (let i = 2; i < votes.length - 2; i++) {
          if (selected.some(index => Math.abs(index - i) < 8)) continue;
          const value = votes[i - 1]! + votes[i]! + votes[i + 1]!;
          if (value > bestValue) { bestValue = value; bestIndex = i; }
        }
        if (bestIndex < 0) break;
        selected.push(bestIndex);
        score += bestValue;
      }
      return { score, selected };
    };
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
