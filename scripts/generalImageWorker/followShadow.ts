/**
 * Where a removal reply lifted the target's cast shadow past the write zone, the zone follows that shadow, so the paste
 * never slices it. Stopping at the zone left two marks: a straight or round cut across the shadow, and a dark block inside
 * it, because the edge membrane carries the dark source just outside the cut inward (ADR 0228).
 *
 * The app says where following is allowed (`follow`, see `removalFollowPlane`): never a protected part, never past a
 * containment fence, at most a bounded reach from the zone. This file only decides which of those pixels the reply
 * really lifted as a shadow. It never widens the allowance.
 */

/** Box radius of the colour means, so grain and carrier noise do not read as light. */
const MEAN_RADIUS = 3;
/** A lift starts a followed shadow at this many levels (or noise sigmas) and fades out along its tail at the lower one. */
const LIFT_LEVELS = 7;
const LIFT_SIGMA = 4;
const TAIL_LEVELS = 2.5;
const TAIL_SIGMA = 2;
/** Pixels per 1024 of the window's long side the faint tail may run past the shadow proper. */
const TAIL_PER_1024 = 24;
/** A shadow keeps the surface's colour: channel shares within this distance, and no more than this brightness gain. */
const SAME_CHROMA = 0.04;
const MAX_GAIN = 4;
/** Darker than this (mean of the channels) a pixel has no readable colour, so it is never called a shadow. */
const READABLE = 12;
/**
 * A cast shadow is deepest at the object that casts it, so away from the zone the reply's gain only falls. Where it rises
 * by more than this (natural log, about 40%) over the gain at the zone's edge, the growth has walked off the shadow onto
 * something the reply repainted: a dark object beside the target, grey on grey, passes every colour test above and only
 * this tells it apart. Read against the edge it entered by, never a running mean: growth can creep sideways along the
 * object's blurred rim until a mean catches up.
 */
const GAIN_RISE = 0.35;
/** Fewer followed pixels than this are noise at the zone's edge. */
const MIN_PIXELS = 64;

export interface FollowedShadow {
  /** One byte per pixel, nonzero = the zone now includes this pixel. Disjoint from the zone and from protected pixels. */
  readonly followed: Uint8Array;
  readonly pixels: number;
}

/** Box mean over radius `r` of one RGBA channel's difference-ready values, through an integral image. */
function channelMean(data: Uint8Array, channel: number, width: number, height: number, r: number): Float32Array {
  const w1 = width + 1, integral = new Float64Array(w1 * (height + 1)), out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += data[(y * width + x) * 4 + channel]!;
      integral[(y + 1) * w1 + x + 1] = integral[y * w1 + x + 1]! + row;
    }
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(width, x + r + 1), y1 = Math.min(height, y + r + 1);
    out[y * width + x] = (integral[y1 * w1 + x1]! - integral[y0 * w1 + x1]! - integral[y1 * w1 + x0]! + integral[y0 * w1 + x0]!) / ((x1 - x0) * (y1 - y0));
  }
  return out;
}

const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;

/**
 * The allowed pixels outside `zone` that belong to a shadow the reply lifted and that touches the zone, or null when
 * there is none. `generated` is the reply after registration and drift correction, on the same grid as `source`.
 */
export function followLiftedShadow(input: Readonly<{
  source: Uint8Array; generated: Uint8Array; zone: Uint8Array; follow: Uint8Array;
  protectedPixels?: Uint8Array | null; width: number; height: number;
}>): FollowedShadow | null {
  const { source, generated, zone, follow, protectedPixels, width, height } = input;
  const pixels = width * height;
  if (source.length !== pixels * 4 || generated.length !== pixels * 4 || zone.length !== pixels || follow.length !== pixels
    || protectedPixels && protectedPixels.length !== pixels) throw new Error('Shadow-follow masks must use the target grid.');
  const open = Uint8Array.from(follow, (value, i) => value && !zone[i] && !protectedPixels?.[i] && source[i * 4 + 3] === 255 ? 1 : 0);
  if (!open.includes(1)) return null;
  const before = [0, 1, 2].map(c => channelMean(source, c, width, height, MEAN_RADIUS));
  const after = [0, 1, 2].map(c => channelMean(generated, c, width, height, MEAN_RADIUS));
  const liftAt = (i: number) => Math.min(after[0]![i]! - before[0]![i]!, after[1]![i]! - before[1]![i]!, after[2]![i]! - before[2]![i]!);
  // The surround's own agreement with the reply, read outside the zone: its spread is the noise, its middle is a change of
  // the whole picture's light. A picture that was relit has no shadow edge to follow.
  const step = Math.max(1, Math.floor(Math.sqrt(pixels / 65_536)));
  const surround: number[] = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = y * width + x;
    if (!zone[i] && !protectedPixels?.[i] && source[i * 4 + 3] === 255) surround.push(liftAt(i));
  }
  const middle = median(surround.slice());
  const sigma = 1.4826 * median(surround.map(value => Math.abs(value - middle)));
  const tail = Math.max(TAIL_LEVELS, TAIL_SIGMA * sigma), lifted = Math.max(LIFT_LEVELS, LIFT_SIGMA * sigma);
  if (middle > tail) return null;
  const shadowAt = (i: number, level: number) => {
    if (liftAt(i) < level) return false;
    const s0 = before[0]![i]!, s1 = before[1]![i]!, s2 = before[2]![i]!, g0 = after[0]![i]!, g1 = after[1]![i]!, g2 = after[2]![i]!;
    const s = s0 + s1 + s2, g = g0 + g1 + g2;
    return s >= 3 * READABLE && g <= MAX_GAIN * s
      && Math.abs(s0 / s - g0 / g) <= SAME_CHROMA && Math.abs(s1 / s - g1 / g) <= SAME_CHROMA && Math.abs(s2 / s - g2 / g) <= SAME_CHROMA;
  };
  const followed = new Uint8Array(pixels), entry = new Float32Array(pixels);
  const gainAt = (i: number) => Math.log((after[0]![i]! + after[1]![i]! + after[2]![i]! + 1) / (before[0]![i]! + before[1]![i]! + before[2]![i]! + 1));
  /** Takes `to` unless its gain rose above `edge`, the gain where this growth left the zone. */
  const take = (to: number, edge: number) => {
    if (gainAt(to) > edge + GAIN_RISE) return false;
    followed[to] = 1;
    entry[to] = edge;
    return true;
  };
  const beside = (i: number, visit: (other: number) => void) => {
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < pixels - width) visit(i + width);
  };
  let front: number[] = [];
  for (let i = 0; i < pixels; i++) {
    if (!open[i] || !shadowAt(i, lifted)) continue;
    beside(i, other => {
      if (!followed[i] && zone[other] && !protectedPixels?.[other] && shadowAt(other, lifted) && take(i, gainAt(other))) front.push(i);
    });
  }
  const grow = (level: number, limit: number) => {
    for (let ring = 0; front.length && ring < limit; ring++) {
      const next: number[] = [];
      for (const i of front) beside(i, other => {
        if (open[other] && !followed[other] && shadowAt(other, level) && take(other, entry[i]!)) next.push(other);
      });
      front = next;
    }
  };
  grow(lifted, pixels);
  let count = 0;
  for (let i = 0; i < pixels; i++) if (followed[i]) { count++; front.push(i); }
  if (count < MIN_PIXELS) return null;
  grow(tail, Math.max(8, Math.round(TAIL_PER_1024 * Math.max(width, height) / 1024)));
  count = 0;
  for (let i = 0; i < pixels; i++) if (followed[i]) count++;
  return { followed, pixels: count };
}
