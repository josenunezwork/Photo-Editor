/**
 * The cast shadow attached to a removal target, measured on the source photo. A shadow is the surface it falls on
 * under less light: darker than the local surround by a common factor on every channel (its chromaticity is kept),
 * connected to the object, and lightening away from it or fading softly at its far edge. A dark neighbour (a watch
 * strap, a black box) fails one of those: its colour differs from the surface, or it is as dark at its far side as
 * at contact and ends in a hard edge. Every side of the object is examined, so diagonal, multi-sided and ambient shadows are found alike. A long soft shadow
 * still darkening at the default reach is followed further while it keeps lightening smoothly (see `extendShadow`).
 * On a glossy surface the object's mirror image under its contact line goes with it too (`detectAttachedReflection`).
 * The result is never written by itself; the removal zone may include it (see `buildRemovalZone`).
 */

export interface AttachedObjectShadow {
  /** 0/255 plane on the source grid: shadow and reflection pixels outside the core. */
  readonly mask: Uint8Array;
  readonly pixels: number;
  /** Mean surface fraction left under the shadow (1 = no shadow). */
  readonly meanRatio: number;
  /** Pixels of `mask` that are the object's mirrored reflection (0 when none was measured). */
  readonly reflectionPixels: number;
  /** How far from the core the shadow was followed, in source pixels. */
  readonly reach: number;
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
/**
 * Adaptive reach never goes past this many source pixels, nor past this fraction of the short edge. A low-angle
 * shadow on a 1536 px working grid runs about 110 px, so the bound is 160 px (it was 80); the fraction keeps a small
 * frame at 20%. The extension still stops at the first ring that darkens, jumps or meets a protected part.
 */
const MAX_ADAPTIVE_REACH = 160;
const MAX_ADAPTIVE_REACH_FRACTION = 0.2;
/** Beyond the default reach, a ring may darken by at most this much, and lighten by at most the hard-edge step. */
const EXTEND_DARKEN_TOLERANCE = 0.03;
/** A pixel beyond the default reach darker than the ring before it by more than this is something else. */
const EXTEND_PIXEL_TOLERANCE = 0.06;

type Source = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

interface ShadowMeasure {
  readonly reach: number;
  readonly distance: Int16Array;
  readonly ratio: Float32Array;
  /** Accepted shadow components, each a list of pixel indices. */
  readonly components: readonly (readonly number[])[];
}

type ShadowInput = Readonly<{
  source: Source;
  core: Uint8Array;
  protectedMask?: Uint8Array | null;
  bound?: Uint8Array | null;
  /**
   * Furthest reach from the core, in source pixels. Default 5% of the short edge (8..40), followed further (up to
   * 160 px or 20% of the short edge) while the shadow is still dark at that reach and keeps lightening smoothly.
   * Given explicitly, the reach is fixed.
   */
  maxReach?: number;
}>;

/** Width of the lit surround ring measured just beyond the reach (see `measureShadow`). */
const SURROUND_RING = 8;

/**
 * Measured on a window around the core: every read is within the furthest reach plus the surround ring of the core
 * (the reflection within its flanks and one object height below it), so the result is identical to the whole frame.
 */
export function detectAttachedObjectShadow(input: ShadowInput): AttachedObjectShadow | null {
  return detectShadow(input, true);
}

/** Test-only: the same measure run on the whole frame, the reference the windowed run must equal bit for bit. */
export function detectAttachedObjectShadowWholeFrame(input: ShadowInput): AttachedObjectShadow | null {
  return detectShadow(input, false);
}

function detectShadow(input: ShadowInput, windowed: boolean): AttachedObjectShadow | null {
  const { source, core, protectedMask, bound } = input;
  const { width, height, data } = source;
  const n = width * height;
  if (core.length !== n || data.length < n * 4) return null;
  const box = coreBox(core, width, height, 128);
  if (box.count < 16) return null;
  // Reach constants come from the frame, never from the window.
  const baseReach = input.maxReach ?? Math.max(8, Math.min(40, Math.round(0.05 * Math.min(width, height))));
  const cap = input.maxReach === undefined
    ? Math.max(baseReach, Math.min(MAX_ADAPTIVE_REACH, Math.round(MAX_ADAPTIVE_REACH_FRACTION * Math.min(width, height))))
    : baseReach;
  if (!windowed) return detectOnGrid(source, core, protectedMask, bound, baseReach, cap, input.maxReach === undefined);
  // The distance field and surround reach `cap + SURROUND_RING` from the core; the reflection reads its flanks
  // (`REFLECTION_FLANK` < the ring) and at most one core height below the contact line.
  const margin = cap + SURROUND_RING;
  const view = frameWindow(width, height, box, margin, margin, Math.max(margin, box.y1 - box.y0 + 1));
  const crop = cropGrid(source, view);
  const found = detectOnGrid(
    crop.source, crop.plane(core)!, crop.plane(protectedMask), crop.plane(bound), baseReach, cap, input.maxReach === undefined,
  );
  if (!found) return null;
  return { ...found, mask: crop.expand(found.mask) };
}

function detectOnGrid(
  source: Source, core: Uint8Array, protectedMask: Uint8Array | null | undefined, bound: Uint8Array | null | undefined,
  baseReach: number, cap: number, adaptive: boolean,
): AttachedObjectShadow | null {
  const n = source.width * source.height;
  const admissible = (i: number) => (!bound || bound[i]! > 0) && !protectedMask?.[i];

  const base = measureShadow(source, core, admissible, protectedMask, baseReach);
  const mask = new Uint8Array(n);
  let pixels = 0, shadowPixels = 0, ratioSum = 0;
  for (const members of base.components) for (const i of members) {
    mask[i] = 255;
    shadowPixels++;
    ratioSum += base.ratio[i]!;
  }
  let reach = baseReach;
  if (adaptive && shadowPixels) {
    reach = extendShadow(source, core, admissible, protectedMask, base, cap, mask, (i, r) => { shadowPixels++; ratioSum += r; });
  }
  pixels = shadowPixels;
  const reflection = detectAttachedReflection({ source, core, protectedMask, bound });
  let reflectionPixels = 0;
  if (reflection) for (let i = 0; i < n; i++) {
    if (!reflection.mask[i]) continue;
    reflectionPixels++;
    if (!mask[i]) { mask[i] = 255; pixels++; }
  }
  if (!pixels) return null;
  return {
    mask, pixels, reflectionPixels, reach,
    meanRatio: shadowPixels ? Math.round(ratioSum / shadowPixels * 1000) / 1000 : 1,
  };
}

interface GridBox { readonly count: number; readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** Count and inclusive bounding box of the pixels of `plane` at or above `threshold`, or set in `also`. */
function coreBox(plane: Uint8Array, width: number, height: number, threshold: number, also?: Uint8Array): GridBox {
  let count = 0, x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      if (plane[row + x]! < threshold && !also?.[row + x]) continue;
      count++;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  }
  return { count, x0, y0, x1, y1 };
}

interface FrameWindow { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** `box` grown by `side` left and right, `up` above and `down` below, clipped to the frame. */
function frameWindow(width: number, height: number, box: GridBox, side: number, up: number, down: number): FrameWindow {
  const x = Math.max(0, box.x0 - side), y = Math.max(0, box.y0 - up);
  return { x, y, width: Math.min(width, box.x1 + side + 1) - x, height: Math.min(height, box.y1 + down + 1) - y };
}

/** A window of the frame as its own grid, with planes cut to it and a mask on it put back on the frame. */
function cropGrid(source: Source, view: FrameWindow) {
  const { width, height } = source;
  const whole = view.x === 0 && view.y === 0 && view.width === width && view.height === height;
  const plane = <T extends Uint8Array | null | undefined>(values: T): T => {
    if (!values || whole) return values;
    const out = new Uint8Array(view.width * view.height);
    for (let y = 0; y < view.height; y++) {
      const from = (view.y + y) * width + view.x;
      out.set(values.subarray(from, from + view.width), y * view.width);
    }
    return out as T;
  };
  let cropped: Source = source;
  if (!whole) {
    const data = new Uint8Array(view.width * view.height * 4);
    for (let y = 0; y < view.height; y++) {
      const from = ((view.y + y) * width + view.x) * 4;
      data.set(source.data.subarray(from, from + view.width * 4), y * view.width * 4);
    }
    cropped = { width: view.width, height: view.height, data };
  }
  const expand = (mask: Uint8Array): Uint8Array => {
    if (whole) return mask;
    const out = new Uint8Array(width * height);
    for (let y = 0; y < view.height; y++) {
      out.set(mask.subarray(y * view.width, (y + 1) * view.width), (view.y + y) * width + view.x);
    }
    return out;
  };
  return { source: cropped, plane, expand };
}

/** A measured shadow joins a local removal matte only when it is at least this dark against the surface beside it. */
export const CONFIDENT_SHADOW_RATIO = 0.85;
/** ...covers at least this many pixels... */
export const CONFIDENT_SHADOW_MIN_PIXELS = 24;
/** ...and is no larger than this multiple of the object it belongs to. */
export const CONFIDENT_SHADOW_MAX_CORE_MULTIPLE = 4;
const CONFIDENCE_RING_PX = 4;

export interface AttachedShadowConfidence {
  readonly confident: boolean;
  /** Shadow pixels outside the core. */
  readonly pixels: number;
  readonly corePixels: number;
  /** Mean light of the shadow over the lit surface just beyond it (1 = no darker); NaN when unmeasured. */
  readonly ratio: number;
}

/**
 * Whether an attached-shadow mask is a cast shadow sure enough to be removed with its object on device: darker
 * than the surface just beyond it by `CONFIDENT_SHADOW_RATIO`, at least `CONFIDENT_SHADOW_MIN_PIXELS`, and at
 * most `CONFIDENT_SHADOW_MAX_CORE_MULTIPLE` times the object's area. A reflection-only mask is not darker and
 * stays out. Everything here is measured on the given source grid.
 */
export function measureAttachedShadowConfidence(input: ConfidenceInput): AttachedShadowConfidence {
  const { source, core, shadow } = input;
  const { width, height, data } = source;
  if (core.length !== width * height || shadow.length !== width * height || data.length < width * height * 4) {
    return measureConfidence(input);
  }
  // Every read is the object, its shadow, or within `CONFIDENCE_RING_PX` of the shadow: a window that far around both.
  const box = coreBox(core, width, height, 128, shadow);
  if (!box.count) return measureConfidence(input);
  const crop = cropGrid(source, frameWindow(width, height, box, CONFIDENCE_RING_PX, CONFIDENCE_RING_PX, CONFIDENCE_RING_PX));
  return measureConfidence({ source: crop.source, core: crop.plane(core), shadow: crop.plane(shadow) });
}

/** Test-only: the same measure run on the whole frame, the reference the windowed run must equal. */
export function measureAttachedShadowConfidenceWholeFrame(input: ConfidenceInput): AttachedShadowConfidence {
  return measureConfidence(input);
}

type ConfidenceInput = Readonly<{ source: Source; core: Uint8Array; shadow: Uint8Array }>;

function measureConfidence(input: ConfidenceInput): AttachedShadowConfidence {
  const { source, core, shadow } = input;
  const { width, height, data } = source;
  const n = width * height;
  const unmeasured = { confident: false, pixels: 0, corePixels: 0, ratio: Number.NaN } as const;
  if (core.length !== n || shadow.length !== n || data.length < n * 4) return unmeasured;
  const body = new Uint8Array(n);
  let pixels = 0, corePixels = 0, shadowLight = 0;
  for (let i = 0; i < n; i++) {
    const inCore = core[i]! >= 128;
    if (inCore) corePixels++;
    if (inCore || shadow[i]! > 0) body[i] = 1;
    if (!inCore && shadow[i]! > 0) {
      pixels++;
      shadowLight += data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!;
    }
  }
  if (!pixels || !corePixels) return { ...unmeasured, pixels, corePixels };
  // The lit surface: within a few pixels of the shadow, off the shadow and the object (and one pixel clear of both).
  const nearShadow = dilateSquare(Uint8Array.from(shadow, (value, i) => value > 0 && core[i]! < 128 ? 1 : 0), width, height, CONFIDENCE_RING_PX);
  const clear = dilateSquare(body, width, height, 1);
  let ringPixels = 0, ringLight = 0;
  for (let i = 0; i < n; i++) {
    if (!nearShadow[i] || clear[i]) continue;
    ringPixels++;
    ringLight += data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!;
  }
  if (ringPixels < CONFIDENT_SHADOW_MIN_PIXELS || ringLight <= 0) return { ...unmeasured, pixels, corePixels };
  const ratio = Math.round((shadowLight / pixels) / (ringLight / ringPixels) * 1000) / 1000;
  const confident = ratio <= CONFIDENT_SHADOW_RATIO && pixels >= CONFIDENT_SHADOW_MIN_PIXELS
    && pixels <= CONFIDENT_SHADOW_MAX_CORE_MULTIPLE * corePixels;
  return { confident, pixels, corePixels, ratio };
}

/** Square (Chebyshev) dilation of a 0/1 plane by `radius`, separable. */
function dilateSquare(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const rows = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    let last = -Infinity;
    for (let x = 0; x < width; x++) if (mask[y * width + x]) {
      for (let k = Math.max(0, x - radius, last + 1); k <= Math.min(width - 1, x + radius); k++) rows[y * width + k] = 1;
      last = Math.min(width - 1, x + radius);
    }
  }
  const out = new Uint8Array(mask.length);
  for (let x = 0; x < width; x++) {
    let last = -Infinity;
    for (let y = 0; y < height; y++) if (rows[y * width + x]) {
      for (let k = Math.max(0, y - radius, last + 1); k <= Math.min(height - 1, y + radius); k++) out[k * width + x] = 1;
      last = Math.min(height - 1, y + radius);
    }
  }
  return out;
}

/**
 * Shadow candidates within `reach` of the core, grouped into components that touch it and pass the shadow tests
 * (dark enough somewhere, and fading away from the object or ending in a soft edge).
 */
function measureShadow(
  source: Source, core: Uint8Array, admissible: (i: number) => boolean, protectedMask: Uint8Array | null | undefined,
  reach: number,
): ShadowMeasure {
  const { width, height, data } = source;
  const n = width * height;
  const ring = SURROUND_RING;

  // 8-connected distance from the core, out to the surround ring.
  const distance = new Int16Array(n).fill(-1);
  let front: number[] = [];
  for (let i = 0; i < n; i++) if (core[i]! >= 128) { distance[i] = 0; front.push(i); }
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
  const candidate = (i: number) => ratio[i]! <= SHADOW_RATIO && admissible(i);

  // Components of candidates that touch the core.
  const label = new Int32Array(n).fill(-1);
  const components: number[][] = [];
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
    const rings = ringMeans(members, distance, ratio, reach);
    for (const i of members) {
      darkest = Math.min(darkest, ratio[i]!);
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
    const filled = rings.filter(value => value !== null) as number[];
    const fades = filled.length >= 2 && filled[filled.length - 1]! - filled[0]! >= SHADOW_FADE;
    steps.sort((a, b) => a - b);
    const softEdge = steps.length >= 4 && steps[steps.length >> 1]! <= HARD_EDGE_STEP;
    if (!fades && !softEdge) continue;
    components.push(members);
  }
  return { reach, distance, ratio, components };
}

/** Mean light ratio per distance ring (index = distance), null where the ring has under three members. */
function ringMeans(members: readonly number[], distance: Int16Array, ratio: Float32Array, reach: number): (number | null)[] {
  const ringSum = new Float64Array(reach + 1), ringCount = new Uint32Array(reach + 1);
  for (const i of members) {
    ringSum[distance[i]!] += ratio[i]!;
    ringCount[distance[i]!]++;
  }
  const rings: (number | null)[] = [null];
  for (let d = 1; d <= reach; d++) rings.push(ringCount[d]! >= 3 ? ringSum[d]! / ringCount[d]! : null);
  return rings;
}

/**
 * Follows shadows that are still dark at the base reach further out, doubling the reach up to `cap`. The base
 * mask is kept as it is; only pixels beyond the base reach are added, ring by ring while each ring is no darker
 * than the one before and gains no more light than a soft edge does, stopping at a protected part or a texture or
 * product edge. Returns the reach the shadow was followed to.
 */
function extendShadow(
  source: Source, core: Uint8Array, admissible: (i: number) => boolean, protectedMask: Uint8Array | null | undefined,
  base: ShadowMeasure, cap: number, mask: Uint8Array, add: (i: number, ratio: number) => void,
): number {
  const { width, height } = source;
  const baseReach = base.reach;
  const atEdge = (measure: ShadowMeasure, edge: number) => measure.components.some(members => {
    let count = 0;
    for (const i of members) if (measure.distance[i] === edge) count++;
    return count >= 3;
  });
  let reach = baseReach;
  let edge = baseReach;
  if (!atEdge(base, baseReach)) return reach;
  while (reach < cap) {
    const next = Math.min(cap, reach * 2);
    const wide = measureShadow(source, core, admissible, protectedMask, next);
    reach = next;
    // Members of a wide component beyond the base reach that continue a smooth fade.
    const allowed = new Uint8Array(mask.length);
    let furthest = edge;
    for (const members of wide.components) {
      const rings = ringMeans(members, wide.distance, wide.ratio, next);
      let cut = next + 1;
      for (let d = baseReach + 1; d <= next; d++) {
        const before = rings[d - 1], here = rings[d];
        if (before === null || before === undefined || here === null || here === undefined
          || here < before - EXTEND_DARKEN_TOLERANCE || here - before > HARD_EDGE_STEP) { cut = d; break; }
      }
      for (const i of members) {
        const d = wide.distance[i]!;
        if (d <= baseReach || d >= cut) continue;
        const before = rings[d - 1];
        if (before === null || before === undefined || wide.ratio[i]! < before - EXTEND_PIXEL_TOLERANCE) continue;
        allowed[i] = 1;
      }
    }
    // Grow from the base mask through allowed pixels, so only what connects to the measured shadow is added.
    const queue: number[] = [];
    for (let i = 0; i < mask.length; i++) if (mask[i]) queue.push(i);
    for (let head = 0; head < queue.length; head++) {
      const i = queue[head]!;
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (mask[j] || !allowed[j]) continue;
        mask[j] = 255;
        add(j, wide.ratio[j]!);
        furthest = Math.max(furthest, wide.distance[j]!);
        queue.push(j);
      }
    }
    edge = furthest;
    // Keep following only while the shadow still reaches this measure's outer quarter (its far rings compare with a
    // surround that the shadow itself may still darken, so they read lighter than they are).
    if (furthest < next - Math.max(2, next >> 2)) break;
  }
  return Math.max(baseReach, edge);
}

/** Pixels of the object's mirror image, outside the core. */
export interface AttachedReflection {
  readonly mask: Uint8Array;
  readonly pixels: number;
  /** Least-squares fraction of the object's contrast against the surface carried by the reflection. */
  readonly gain: number;
  /** Normalised cross-correlation between the reflection and the mirrored object. */
  readonly correlation: number;
}

/** Strongest and weakest fraction of the object a glossy surface reflects. */
const REFLECTION_GAIN_MIN = 0.05;
const REFLECTION_GAIN_MAX = 0.75;
/** Normalised cross-correlation a reflection must reach against the mirrored object. */
const REFLECTION_MIN_CORRELATION = 0.7;
/** The mirrored object must carry this much spatial structure (rms, 8-bit levels) to be recognised in a reflection. */
const REFLECTION_MIN_STRUCTURE = 10;
const REFLECTION_FLANK = 6;
const REFLECTION_BLURS = [0, 1, 2, 3] as const;

/**
 * The object's mirror image on a glossy surface: below its contact line (the core's lowest row in each column),
 * flipped vertically, attenuated, possibly blurred, fading with distance. The surface under it is estimated per
 * row from the flanks either side of the object (so a gradient floor is not mistaken for a reflection), and the
 * residual must match the mirrored object's contrast against that surface by normalised cross-correlation with a
 * positive gain weaker than the object itself. A different object below, a matte surface, or an object without
 * structure to recognise (a plain white box) yields null. Protected parts and pixels outside `bound` are never
 * taken.
 */
export function detectAttachedReflection(input: Readonly<{
  source: Source;
  core: Uint8Array;
  protectedMask?: Uint8Array | null;
  bound?: Uint8Array | null;
}>): AttachedReflection | null {
  const { source, core, protectedMask, bound } = input;
  const { width, height, data } = source;
  const n = width * height;
  if (core.length !== n || data.length < n * 4) return null;
  const admissible = (i: number) => (!bound || bound[i]! > 0) && !protectedMask?.[i] && core[i]! < 128;
  let x0 = width, x1 = -1;
  const top = new Int32Array(width).fill(-1), bottom = new Int32Array(width).fill(-1);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (core[y * width + x]! < 128) continue;
    if (top[x] === -1) top[x] = y;
    bottom[x] = y;
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
  }
  if (x1 - x0 < 3) return null;
  // Depth in each column: the run of core above the contact, and the room below it.
  const run = new Int32Array(width);
  let depth = 0;
  for (let x = x0; x <= x1; x++) {
    if (bottom[x] === -1) continue;
    let r = 0;
    while (bottom[x]! - r >= 0 && core[(bottom[x]! - r) * width + x]! >= 128) r++;
    run[x] = Math.min(r, height - 1 - bottom[x]!);
    depth = Math.max(depth, run[x]!);
  }
  if (depth < 3) return null;

  // Per image row: the surface either side of the object, interpolated across it; and the flanks' texture noise.
  const rowY0 = Math.min(...Array.from(bottom.subarray(x0, x1 + 1)).filter(v => v >= 0)) + 1;
  const rowY1 = Math.min(height - 1, Math.max(...Array.from(bottom.subarray(x0, x1 + 1))) + depth);
  const rows = rowY1 - rowY0 + 1;
  if (rows < 3) return null;
  const left = new Float64Array(rows * 3).fill(Number.NaN), right = new Float64Array(rows * 3).fill(Number.NaN);
  let noise = 0, noiseCount = 0;
  const flankMean = (y: number, from: number, to: number, out: Float64Array, row: number) => {
    const values: number[][] = [];
    for (let x = Math.max(0, from); x <= Math.min(width - 1, to); x++) {
      const i = y * width + x;
      if (!admissible(i)) continue;
      values.push([data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!]);
    }
    if (values.length < 2) return;
    for (let c = 0; c < 3; c++) {
      const mean = values.reduce((sum, v) => sum + v[c]!, 0) / values.length;
      out[row * 3 + c] = mean;
      for (const v of values) { noise += (v[c]! - mean) ** 2; noiseCount++; }
    }
  };
  for (let row = 0; row < rows; row++) {
    const y = rowY0 + row;
    flankMean(y, x0 - REFLECTION_FLANK, x0 - 1, left, row);
    flankMean(y, x1 + 1, x1 + REFLECTION_FLANK, right, row);
  }
  const noiseVariance = noiseCount ? noise / noiseCount : 0;
  const lx = x0 - (REFLECTION_FLANK + 1) / 2, rx = x1 + (REFLECTION_FLANK + 1) / 2;
  const surface = (x: number, y: number, c: number): number => {
    const row = y - rowY0;
    if (row < 0 || row >= rows) return Number.NaN;
    const a = left[row * 3 + c]!, b = right[row * 3 + c]!;
    if (Number.isNaN(a)) return b;
    if (Number.isNaN(b)) return a;
    return a + (b - a) * (x - lx) / (rx - lx);
  };

  // Mirrored object contrast T and reflection residual R on a (column, depth) grid.
  const cols = x1 - x0 + 1;
  const cells = cols * depth;
  const template = new Float64Array(cells * 3);
  const residual = new Float64Array(cells * 3);
  const valid = new Uint8Array(cells);
  for (let x = x0; x <= x1; x++) for (let k = 0; k < run[x]!; k++) {
    const yo = bottom[x]! - k, yr = bottom[x]! + 1 + k;
    const io = yo * width + x, ir = yr * width + x;
    const cell = k * cols + (x - x0);
    let ok = admissible(ir);
    for (let c = 0; c < 3 && ok; c++) {
      const s = surface(x, yr, c);
      if (Number.isNaN(s)) { ok = false; break; }
      template[cell * 3 + c] = data[io * 4 + c]! - s;
      residual[cell * 3 + c] = data[ir * 4 + c]! - s;
    }
    if (ok) valid[cell] = 1;
  }

  // The reflection's depth: rows from the contact line whose residual stands above the surface's own texture.
  const floor = Math.max(3 * 3 * 3, 4 * 3 * noiseVariance);
  let reflected = 0, misses = 0;
  for (let k = 0; k < depth; k++) {
    let energy = 0, count = 0;
    for (let col = 0; col < cols; col++) {
      const cell = k * cols + col;
      if (!valid[cell]) continue;
      for (let c = 0; c < 3; c++) energy += residual[cell * 3 + c]! ** 2;
      count++;
    }
    if (count >= 3 && energy / count > floor) { reflected = k + 1; misses = 0; }
    else if (k === 0 || ++misses >= 2) break;
  }
  if (reflected < 3) return null;

  // Compare with the mirrored object at a few blur radii (a glossy surface softens its reflection).
  let best: { correlation: number; gain: number; blur: number } | null = null;
  for (const blur of REFLECTION_BLURS) {
    const blurred = blur ? boxBlurGrid(template, cols, depth, blur) : template;
    const samples: [number, number][] = [];
    for (let k = 0; k < reflected; k++) for (let col = 0; col < cols; col++) {
      const cell = k * cols + col;
      if (!valid[cell]) continue;
      for (let c = 0; c < 3; c++) samples.push([blurred[cell * 3 + c]!, residual[cell * 3 + c]!]);
    }
    if (samples.length < 48 * 3) return null;
    // Per-channel means removed: the match must be in the spatial pattern, not in a shared colour cast.
    const means = [0, 1, 2].map(c => {
      let t = 0, r = 0, count = 0;
      for (let s = c; s < samples.length; s += 3) { t += samples[s]![0]; r += samples[s]![1]; count++; }
      return [t / count, r / count] as const;
    });
    let tt = 0, rr = 0, tr = 0;
    for (let s = 0; s < samples.length; s++) {
      const [mt, mr] = means[s % 3]!;
      const t = samples[s]![0] - mt, r = samples[s]![1] - mr;
      tt += t * t; rr += r * r; tr += t * r;
    }
    if (Math.sqrt(tt / samples.length) < REFLECTION_MIN_STRUCTURE || rr <= 0) continue;
    const correlation = tr / Math.sqrt(tt * rr);
    const gain = tr / tt;
    if (!best || correlation > best.correlation) best = { correlation, gain, blur };
  }
  if (!best || best.correlation < REFLECTION_MIN_CORRELATION) return null;
  if (best.gain < REFLECTION_GAIN_MIN || best.gain > REFLECTION_GAIN_MAX) return null;

  // The reflected rows under each column, widened by the blur either side.
  const mask = new Uint8Array(n);
  let pixels = 0;
  const take = (x: number, y: number) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const i = y * width + x;
    if (mask[i] || !admissible(i)) return;
    mask[i] = 255;
    pixels++;
  };
  for (let x = x0; x <= x1; x++) {
    if (bottom[x] === -1) continue;
    const reach = Math.min(reflected, run[x]!);
    for (let k = 0; k < reach; k++) for (let dx: number = -best.blur; dx <= best.blur; dx++) {
      const nx = x + dx;
      if (nx >= x0 && nx <= x1 && bottom[nx] !== -1 && nx !== x) continue;
      take(nx, bottom[x]! + 1 + k);
    }
  }
  if (!pixels) return null;
  return { mask, pixels, gain: Math.round(best.gain * 1000) / 1000, correlation: Math.round(best.correlation * 1000) / 1000 };
}

/** Separable box blur of a 3-channel (column, depth) grid; cells outside the grid count as surface (0). */
function boxBlurGrid(grid: Float64Array, cols: number, rows: number, radius: number): Float64Array {
  const pass = (input: Float64Array, horizontal: boolean) => {
    const out = new Float64Array(input.length);
    const span = 2 * radius + 1;
    for (let r = 0; r < rows; r++) for (let col = 0; col < cols; col++) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let t = -radius; t <= radius; t++) {
        const cc = horizontal ? col + t : col, rr = horizontal ? r : r + t;
        if (cc < 0 || cc >= cols || rr < 0 || rr >= rows) continue;
        sum += input[(rr * cols + cc) * 3 + c]!;
      }
      out[(r * cols + col) * 3 + c] = sum / span;
    }
    return out;
  };
  return pass(pass(grid, true), false);
}
