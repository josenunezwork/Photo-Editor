export interface StraightenSample { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
export interface StraightenProposal { angle: number; confidence: number }

/** Bounded Sobel/Hough voting favours long horizontal and vertical edges over local texture. */
export function proposeStraighten(sample: StraightenSample): StraightenProposal | null {
  const { width, height, data } = sample;
  if (width < 8 || height < 8 || data.length !== width * height * 4) return null;
  const gray = new Float32Array(width * height);
  for (let i = 0; i < gray.length; i++) gray[i] = (data[i * 4]! * .2126 + data[i * 4 + 1]! * .7152 + data[i * 4 + 2]! * .0722) * data[i * 4 + 3]! / 255;
  const edges: { x: number; y: number; normal: number; weight: number }[] = [];
  for (let y = 2; y < height - 2; y += 2) for (let x = 2; x < width - 2; x += 2) {
    const i = y * width + x;
    const gx = -gray[i - width - 1]! + gray[i - width + 1]! - 2 * gray[i - 1]! + 2 * gray[i + 1]! - gray[i + width - 1]! + gray[i + width + 1]!;
    const gy = -gray[i - width - 1]! - 2 * gray[i - width]! - gray[i - width + 1]! + gray[i + width - 1]! + 2 * gray[i + width]! + gray[i + width + 1]!;
    const weight = Math.hypot(gx, gy);
    if (weight < 70) continue;
    edges.push({ x, y, normal: Math.atan2(gy, gx), weight: Math.min(300, weight) });
  }
  if (edges.length < 20) return null;
  const radius = Math.ceil(Math.hypot(width, height));
  const scores: number[] = [];
  for (let step = -60; step <= 60; step++) {
    const angle = step * Math.PI / 720;
    const c = Math.cos(angle), s = Math.sin(angle);
    const horizontal = new Float32Array(radius * 2 + 1), vertical = new Float32Array(radius * 2 + 1);
    for (const edge of edges) {
      const alignment = Math.abs(Math.cos(edge.normal - angle));
      if (alignment > .96) vertical[Math.round(edge.x * c + edge.y * s) + radius]! += edge.weight;
      if (alignment < .28) horizontal[Math.round(-edge.x * s + edge.y * c) + radius]! += edge.weight;
    }
    let score = 0;
    for (let i = 1; i < horizontal.length - 1; i++) {
      const h = horizontal[i - 1]! + horizontal[i]! + horizontal[i + 1]!;
      const v = vertical[i - 1]! + vertical[i]! + vertical[i + 1]!;
      score = Math.max(score, h, v);
    }
    scores.push(score);
  }
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i]! > scores[best]!) best = i;
  const average = scores.reduce((a, b) => a + b, 0) / scores.length;
  const confidence = Math.max(0, Math.min(1, 1 - average / scores[best]!));
  if (!Number.isFinite(confidence) || confidence < .12) return null;
  return { angle: -(best - 60) * Math.PI / 720, confidence };
}
