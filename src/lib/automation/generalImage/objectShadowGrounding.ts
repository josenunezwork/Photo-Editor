/**
 * The cast shadow attached to a removal target, measured on the source photo. A shadow is the surface it falls on
 * under less light: darker than the local surround by a common factor on every channel (its chromaticity is kept),
 * connected to the object, and lightening away from it or fading softly at its far edge. A dark neighbour (a watch
 * strap, a black box) fails one of those: its colour differs from the surface, or it is as dark at its far side as
 * at contact and ends in a hard edge. Reflections are not measured yet. Every side of the object is examined, so diagonal, multi-sided and ambient shadows are
 * found alike. The result is never written by itself; the removal zone may include it (see `buildRemovalZone`).
 */

export interface AttachedObjectShadow {
  /** 0/255 plane on the source grid: shadow pixels outside the core. */
  readonly mask: Uint8Array;
  readonly pixels: number;
  /** Mean surface fraction left under the shadow (1 = no shadow). */
  readonly meanRatio: number;
}

/** A shadow candidate keeps at most this fraction of the surround's light. */
const SHADOW_RATIO = 0.88;
/** A shadow component must reach at least this darkness somewhere. */
const SHADOW_CORE_RATIO = 0.8;
/** Largest chromaticity drift (normalised rgb) a shadow may carry relative to its surface. */
const CHROMA_TOLERANCE = 0.035;
/** Median outward light step across a component's far edge above which the edge is hard (an object, not a shadow). */
const HARD_EDGE_STEP = 0.16;
const MIN_COMPONENT_PIXELS = 12;
/** Light gained from contact to the component's far side that marks a fading shadow. */
const SHADOW_FADE = 0.08;

export function detectAttachedObjectShadow(input: Readonly<{
  source: Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;
  core: Uint8Array;
  protectedMask?: Uint8Array | null;
  bound?: Uint8Array | null;
  /** Furthest reach from the core, in source pixels (default 5% of the short edge, 8..40). */
  maxReach?: number;
}>): AttachedObjectShadow | null {
  const { source, core, protectedMask, bound } = input;
  const { width, height, data } = source;
  const n = width * height;
  if (core.length !== n || data.length < n * 4) return null;
  const reach = input.maxReach ?? Math.max(8, Math.min(40, Math.round(0.05 * Math.min(width, height))));
  const ring = 8;

  // 8-connected distance from the core, out to the surround ring.
  const distance = new Int16Array(n).fill(-1);
  let front: number[] = [];
  for (let i = 0; i < n; i++) if (core[i]! >= 128) { distance[i] = 0; front.push(i); }
  if (front.length < 16) return null;
  const limit = reach + ring;
  for (let d = 1; d <= limit && front.length; d++) {
    const next: number[] = [];
    for (const i of front) {
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (distance[j] !== -1) continue;
        distance[j] = d;
        next.push(j);
      }
    }
    front = next;
  }

  // The lit surround: the ring just beyond the reach, as integral images so each pixel compares with its own area.
  const w1 = width + 1;
  const sums = [0, 1, 2, 3].map(() => new Float64Array(w1 * (height + 1)));
  for (let y = 0; y < height; y++) {
    const row = [0, 0, 0, 0];
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const d = distance[i]!;
      if (d > reach && !protectedMask?.[i]) {
        for (let c = 0; c < 3; c++) row[c] += data[i * 4 + c]!;
        row[3]++;
      }
      for (let c = 0; c < 4; c++) sums[c]![(y + 1) * w1 + x + 1] = sums[c]![y * w1 + x + 1]! + row[c]!;
    }
  }
  const window = reach + ring;
  const surround = (i: number): [number, number, number] | null => {
    const x = i % width, y = (i - x) / width;
    const x0 = Math.max(0, x - window), y0 = Math.max(0, y - window);
    const x1 = Math.min(width, x + window + 1), y1 = Math.min(height, y + window + 1);
    const box = (c: number) => sums[c]![y1 * w1 + x1]! - sums[c]![y0 * w1 + x1]! - sums[c]![y1 * w1 + x0]! + sums[c]![y0 * w1 + x0]!;
    const count = box(3);
    if (count < 24) return null;
    return [box(0) / count, box(1) / count, box(2) / count];
  };

  // Light ratio of each pixel within reach; NaN where it is not shadow-coloured.
  const ratio = new Float32Array(n).fill(Number.NaN);
  for (let i = 0; i < n; i++) {
    const d = distance[i]!;
    if (d < 1 || d > reach) continue;
    const lit = surround(i);
    if (!lit) continue;
    const litSum = lit[0] + lit[1] + lit[2];
    const o = i * 4;
    const sum = data[o]! + data[o + 1]! + data[o + 2]!;
    if (litSum < 30 || sum < 6) continue;
    let drift = 0;
    for (let c = 0; c < 3; c++) drift = Math.max(drift, Math.abs(data[o + c]! / sum - lit[c]! / litSum));
    ratio[i] = drift <= CHROMA_TOLERANCE ? sum / litSum : Number.POSITIVE_INFINITY;
  }
  const admissible = (i: number) => (!bound || bound[i]! > 0) && !protectedMask?.[i];
  const candidate = (i: number) => ratio[i]! <= SHADOW_RATIO && admissible(i);

  // Components of candidates that touch the core.
  const label = new Int32Array(n).fill(-1);
  const mask = new Uint8Array(n);
  let pixels = 0, ratioSum = 0;
  for (let seed = 0; seed < n; seed++) {
    if (distance[seed] !== 1 || label[seed] !== -1 || !candidate(seed)) continue;
    const members = [seed];
    label[seed] = seed;
    for (let head = 0; head < members.length; head++) {
      const i = members[head]!;
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (label[j] !== -1 || !candidate(j)) continue;
        label[j] = seed;
        members.push(j);
      }
    }
    if (members.length < MIN_COMPONENT_PIXELS) continue;
    let darkest = Infinity;
    const steps: number[] = [];
    const ringSum = new Float64Array(reach + 1), ringCount = new Uint32Array(reach + 1);
    for (const i of members) {
      darkest = Math.min(darkest, ratio[i]!);
      ringSum[distance[i]!] += ratio[i]!;
      ringCount[distance[i]!]++;
      const x = i % width, y = (i - x) / width;
      // The light step across the outer edge, away from the object: a shadow fades there, an object's edge jumps.
      // Lateral edges are not judged: a cast shadow's sides are sharp near the object.
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (label[j] === seed || distance[j]! <= distance[i]! || distance[j]! > reach || !admissible(j)) continue;
        const outside = ratio[j]!;
        steps.push(Number.isFinite(outside) ? outside - ratio[i]! : 1);
      }
    }
    if (darkest > SHADOW_CORE_RATIO) continue;
    // A shadow lightens with distance from the object; a dark product is as dark at its far side as at contact.
    const rings: number[] = [];
    for (let d = 1; d <= reach; d++) if (ringCount[d]! >= 3) rings.push(ringSum[d]! / ringCount[d]!);
    const fades = rings.length >= 2 && rings[rings.length - 1]! - rings[0]! >= SHADOW_FADE;
    steps.sort((a, b) => a - b);
    const softEdge = steps.length >= 4 && steps[steps.length >> 1]! <= HARD_EDGE_STEP;
    if (!fades && !softEdge) continue;
    for (const i of members) {
      mask[i] = 255;
      pixels++;
      ratioSum += ratio[i]!;
    }
  }
  if (!pixels) return null;
  return { mask, pixels, meanRatio: Math.round(ratioSum / pixels * 1000) / 1000 };
}
