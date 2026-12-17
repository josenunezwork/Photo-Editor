/**
 * Where a removal reply lifted the target's cast shadow past the write zone, the zone follows that shadow, so the paste
 * never slices it. Stopping at the zone left two marks: a straight or round cut across the shadow, and a dark block inside
 * it, because the edge membrane carries the dark source just outside the cut inward (ADR 0228).
 *
 * The app says where following is allowed (`pasteZone.ts`). This file only decides which of those pixels the reply
 * really lifted as a shadow. It judges each changed region that touches the zone as a whole, never pixel by pixel: a
 * pixel of a repainted object can look like lifted shadow, and a rule per pixel then walks onto the object. A region is
 * followed whole or not at all, so it always ends where the reply agrees with the photo again.
 */

/** Box radius of the colour means, so grain and carrier noise do not read as light. */
const MEAN_RADIUS = 3;
/** A region is joined at this many levels (or noise sigmas) of change; its faint tail runs on at the lower pair. */
const CHANGE_LEVELS = 4;
const CHANGE_SIGMA = 3;
const TAIL_LEVELS = 2.5;
const TAIL_SIGMA = 2;
/** Pixels per 1024 of the window's long side the faint tail may run past the region. */
const TAIL_PER_1024 = 12;
/** Fewer pixels than this (per 1024 squared, never below the same count) are noise at the zone's edge. */
const MIN_PIXELS = 64;
/** The strongest tenth of the region must be lifted at least this much: a fainter change is not worth a wider zone. */
const MIN_LIFT = 7;
/** More than this (natural log, about 2.7 times) is no longer light alone, and so dark a source has no readable colour. */
const MAX_GAIN = 1;
/** Share of the region's change that may go darker: a lifted shadow only ever gets lighter. */
const MAX_DARKER = 0.02;
/**
 * One light: every channel's gain must follow the region's overall gain in one fixed proportion. The proportion itself
 * may lean (sunlight taken away leaves bluer light behind), but only this far, and the rest must be this small a share.
 */
const MAX_LIGHT_TINT = 0.25;
const MAX_LIGHT_REST = 0.12;
/** The surface's own detail, before and after, has to correlate this well away from the shadow's rim ... */
const SAME_SURFACE = 0.65;
/** Pixels of rim left out, per 1024, and never fewer than a hard rim reaches through the colour mean and `fineDetail`. */
const RIM_PER_1024 = 6;
const DETAIL_INNER = 1;
const DETAIL_OUTER = 4;
const RIM_REACH = MEAN_RADIUS + DETAIL_INNER + DETAIL_OUTER;
/** ... or there is no detail in either: a plain wall (fine-band spread in natural log units). */
const PLAIN_DETAIL = 0.012;
const PLAIN_DIFFERENCE = 0.01;

export interface FollowedShadow {
  /** One byte per pixel, nonzero = the zone now includes this pixel. Disjoint from the zone and from protected pixels. */
  readonly followed: Uint8Array;
  readonly pixels: number;
}

/** Box mean of `value(i)` over radius `r`, through an integral image. */
function boxMean(value: (i: number) => number, width: number, height: number, r: number): Float32Array {
  const w1 = width + 1, integral = new Float64Array(w1 * (height + 1)), out = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += value(y * width + x);
      integral[(y + 1) * w1 + x + 1] = integral[y * w1 + x + 1]! + row;
    }
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - r), y0 = Math.max(0, y - r), x1 = Math.min(width, x + r + 1), y1 = Math.min(height, y + r + 1);
    out[y * width + x] = (integral[y1 * w1 + x1]! - integral[y0 * w1 + x1]! - integral[y1 * w1 + x0]! + integral[y0 * w1 + x0]!) / ((x1 - x0) * (y1 - y0));
  }
  return out;
}

const quantile = (values: number[], q: number) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))] ?? 0;

/** The fine band of log brightness: the surface's detail, whatever light falls on it. */
function fineDetail(data: Uint8Array, width: number, height: number): Float32Array {
  const tone = boxMean(i => (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3, width, height, DETAIL_INNER);
  const log = tone.map(value => Math.log(value + 4)), coarse = boxMean(i => log[i]!, width, height, DETAIL_OUTER);
  return log.map((value, i) => value - coarse[i]!);
}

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
  const scale = Math.max(width, height) / 1024;
  const means = (data: Uint8Array) => [0, 1, 2].map(c => boxMean(i => data[i * 4 + c]!, width, height, MEAN_RADIUS)) as [Float32Array, Float32Array, Float32Array];
  const before = means(source), after = means(generated);
  const lift = new Float32Array(pixels), change = new Float32Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const r = after[0][i]! - before[0][i]!, g = after[1][i]! - before[1][i]!, b = after[2][i]! - before[2][i]!;
    lift[i] = Math.min(r, g, b);
    change[i] = Math.max(Math.abs(r), Math.abs(g), Math.abs(b));
  }
  // The surround's own agreement with the reply, read outside the zone: its spread is the noise, its middle is a change of
  // the whole picture's light. A picture that was relit has no shadow edge to follow.
  const step = Math.max(1, Math.floor(Math.sqrt(pixels / 65_536)));
  const surround: number[] = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = y * width + x;
    if (!zone[i] && !protectedPixels?.[i] && source[i * 4 + 3] === 255) surround.push(lift[i]!);
  }
  const middle = quantile(surround, 0.5), sigma = 1.4826 * quantile(surround.map(value => Math.abs(value - middle)), 0.5);
  const tail = Math.max(TAIL_LEVELS, TAIL_SIGMA * sigma), level = Math.max(CHANGE_LEVELS, CHANGE_SIGMA * sigma);
  if (middle > tail) return null;

  const beside = (i: number, visit: (other: number) => void) => {
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < pixels - width) visit(i + width);
  };
  const region = new Int32Array(pixels), followed = new Uint8Array(pixels);
  let detail: { before: Float32Array; after: Float32Array } | null = null, label = 0, found = false;
  const minimum = Math.max(MIN_PIXELS, MIN_PIXELS * scale * scale), rim = Math.max(RIM_REACH, Math.round(RIM_PER_1024 * scale));
  for (let seed = 0; seed < pixels; seed++) {
    if (!open[seed] || region[seed] || change[seed]! < level) continue;
    // The region: every changed pixel joined to this one, whatever the change is. Taking only its shadow-like pixels
    // would hide the part that says it is an object.
    const members = [seed];
    let touches = false;
    region[seed] = ++label;
    for (let at = 0; at < members.length; at++) beside(members[at]!, other => {
      if (zone[other]) touches ||= !protectedPixels?.[other] && lift[other]! >= level;
      else if (open[other] && !region[other] && change[other]! >= level) { region[other] = label; members.push(other); }
    });
    if (!touches || members.length < minimum || !onlyLight(members, before, after, lift)) continue;
    detail ??= { before: fineDetail(source, width, height), after: fineDetail(generated, width, height) };
    if (!sameSurface(awayFromRim(members, region, label, zone, beside, rim), detail)) continue;
    for (const i of members) followed[i] = 1;
    found = true;
  }
  if (!found) return null;
  let front: number[] = [];
  for (let i = 0; i < pixels; i++) if (followed[i]) front.push(i);
  let count = front.length;
  for (let ring = Math.max(4, Math.round(TAIL_PER_1024 * scale)); ring > 0 && front.length; ring--) {
    const next: number[] = [];
    for (const i of front) beside(i, other => {
      // A pixel of a region that was judged and refused stays out: the tail only runs into the faint end of the light.
      if (open[other] && !followed[other] && !region[other] && lift[other]! >= tail) { followed[other] = 1; next.push(other); }
    });
    count += next.length;
    front = next;
  }
  return { followed, pixels: count };
}

/** Whether light alone explains the region's change: only lighter, by one light, and by no more than a shadow takes. */
function onlyLight(members: readonly number[], before: readonly Float32Array[], after: readonly Float32Array[], lift: Float32Array): boolean {
  const gainAt = (i: number, c: number) => Math.log((after[c]![i]! + 2) / (before[c]![i]! + 2));
  const overall = members.map(i => Math.log((after[0]![i]! + after[1]![i]! + after[2]![i]! + 6) / (before[0]![i]! + before[1]![i]! + before[2]![i]! + 6)));
  let darker = 0, moved = 0, power = 0;
  members.forEach((i, n) => {
    darker += Math.max(0, -lift[i]!);
    moved += Math.abs(lift[i]!);
    power += overall[n]! * overall[n]!;
  });
  if (darker > MAX_DARKER * moved || !(power > 0)) return false;
  if (quantile(members.map(i => lift[i]!), 0.9) < MIN_LIFT || quantile(overall.slice(), 0.9) > MAX_GAIN) return false;
  let rest = 0;
  for (let c = 0; c < 3; c++) {
    let lean = 0;
    members.forEach((i, n) => { lean += (gainAt(i, c) - overall[n]!) * overall[n]!; });
    const tint = lean / power;
    if (Math.abs(tint) > MAX_LIGHT_TINT) return false;
    members.forEach((i, n) => { rest += (gainAt(i, c) - (1 + tint) * overall[n]!) ** 2; });
  }
  return Math.sqrt(rest / 3 / power) <= MAX_LIGHT_REST;
}

/** The members further than `rim` from where the region ends: the shadow's own edge is detail only the photo has. */
function awayFromRim(
  members: readonly number[], region: Int32Array, label: number, zone: Uint8Array,
  beside: (i: number, visit: (other: number) => void) => void, rim: number,
): readonly number[] {
  const near = new Set<number>();
  let front = members.filter(i => { let edge = false; beside(i, other => { edge ||= region[other] !== label && !zone[other]; }); return edge; });
  for (const i of front) near.add(i);
  for (let ring = 1; ring < rim && front.length; ring++) {
    const next: number[] = [];
    for (const i of front) beside(i, other => { if (region[other] === label && !near.has(other)) { near.add(other); next.push(other); } });
    front = next;
  }
  const inner = members.filter(i => !near.has(i));
  return inner.length >= MIN_PIXELS ? inner : members;
}

function sameSurface(members: readonly number[], detail: Readonly<{ before: Float32Array; after: Float32Array }>): boolean {
  let both = 0, own = 0, reply = 0, difference = 0;
  for (const i of members) {
    const a = detail.before[i]!, b = detail.after[i]!;
    both += a * b; own += a * a; reply += b * b; difference += (a - b) ** 2;
  }
  const spread = (sum: number) => Math.sqrt(sum / members.length);
  return both >= SAME_SURFACE * Math.sqrt(own * reply) && own > 0 || spread(own) <= PLAIN_DETAIL && spread(difference) <= PLAIN_DIFFERENCE;
}
