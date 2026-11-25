export interface StraightenSample { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
export type StraightenAxis = 'vertical' | 'horizontal';
export interface StraightenProposal { angle: number; confidence: number; axis: StraightenAxis }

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
      return score;
    };
    const prior = Math.exp(-Math.abs(step) / 240);
    horizontalScores.push(scoreLines(horizontal) / width * prior);
    verticalScores.push(scoreLines(vertical) / height * prior);
  }
  const verticalPeak = bestAxisPeak(verticalScores);
  const horizontalPeak = bestAxisPeak(horizontalScores);
  // Architectural verticals stay plumb under horizontal 1-point perspective while receding
  // ceiling, floor, and cabinet lines slope toward the vanishing point. Prefer verticals
  // whenever they form a confident architectural peak relative to horizontals.
  const chosenAxis: StraightenAxis = axis ?? (
    (verticalPeak.confidence >= .30 && verticalPeak.peak >= horizontalPeak.peak * .45)
    || (verticalPeak.confidence >= .18 && verticalPeak.peak > horizontalPeak.peak * .8)
      ? 'vertical'
      : 'horizontal'
  );
  const chosen = chosenAxis === 'vertical' ? verticalPeak : horizontalPeak;
  if (!Number.isFinite(chosen.confidence) || chosen.confidence < .18) return null;
  return { angle: chosen.angle, confidence: chosen.confidence, axis: chosenAxis };
}
