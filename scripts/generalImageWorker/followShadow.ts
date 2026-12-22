/**
 * Where a removal reply lifted the target's cast shadow past the write zone, the zone follows that shadow, so the paste
 * never slices it. Stopping at the zone left two marks: a straight or round cut across the shadow, and a dark block inside
 * it, because the edge membrane carries the dark source just outside the cut inward (ADR 0228).
 *
 * The app says where following is allowed (`pasteZone.ts`). This file only decides which of those pixels the reply
 * really lifted as a shadow. It judges each changed region that touches the zone as a whole, never pixel by pixel: a
 * pixel of a repainted object can look like lifted shadow, and a rule per pixel then walks onto the object. A region is
 * followed whole or not at all, so it always ends where the reply agrees with the photo again.
 *
 * Every rule reads the reply with its own colour drift taken out (replyDrift.ts). Judged on raw levels, the same shadow
 * was followed in one reply and refused in the next, because the drift alone is as large as these limits.
 */
import { boxMean, measureReplyDrift, type ReplyDrift } from './replyDrift';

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
/** Share of the region's brightness change that may go darker: a lifted shadow only ever gets lighter. */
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
/**
 * ... or the model drew the ground anew where it lifted the shadow. An erased object looks the same to a pixel
 * comparison, so this needs more: one light twice as exactly, and detail as strong as the untouched ground's right
 * beside it at every scale, in the photo and in the reply (natural log of the ratio). An object has its own detail.
 */
const REDRAWN_LIGHT_REST = MAX_LIGHT_REST / 2;
const REDRAWN_DETAIL = 0.5;
const DETAIL_SCALES = [1, 2, 4, 8] as const;
/**
 * Every spot is lit like the shadow around it. The rules above read the region as a whole, and there a word, a coin or a
 * cable the reply erased is too few pixels to count. At fine scale it stands out: something dark came out brighter than
 * the shadow was deep anywhere, something pale came out darker, or it lags behind the light around it (natural log of the
 * gain). A surface the model drew anew scatters more, so it alone gets the wider limits; never widen the first three to
 * let a shadow through, because then the things beside it go too.
 */
const SPOT_LIMITS = { above: 0.3, darker: 0.08, behind: 0.2 } as const;
const REDRAWN_SPOT_LIMITS = { above: 0.36, darker: 0.11, behind: 0.32 } as const;
/** Box radius of the light around a spot. */
const AROUND_SPOT = 10;
/** Pixels along a followed shadow's edge that have no say in the light further in (per 1024), and where the edge ends. */
const EDGE = 4;
const EDGE_ENDS = 16;
/** The boxes the followed light is averaged over, and how far inside the edge each has taken over. */
const LIGHT_BOXES = [{ from: 10, radius: 10 }, { from: 28, radius: 24 }] as const;
/** The box at the edge, and the shares of the light around it between which the wide boxes take over there. */
const HERE = 4;
const HALF_SHADOW = 0.7;
const FULL_SHADOW = 0.95;
/** A pixel whose gain is this far from the light around it (natural log) is a thing in the shadow. */
const LIGHT_OUTLIER = 0.12;
/** A reply further than this from the photo's levels overall was relit: it has no shadow edge to follow. */
const MAX_DRIFT = 8;

/** Why nothing was followed, as the paid receipt's `followedShadowStop`: the rule that stopped the largest region. */
export const FOLLOW_STOP = {
  noAllowance: 1, relit: 2, nothingChanged: 3, tooSmall: 4, darker: 5, tooFaint: 6, tooDark: 7, tinted: 8, mixedLight: 9, otherSurface: 10,
  /** A spot in the region changed in a way the light on the region does not explain: something small was erased or repainted. */
  changedSpot: 12,
  /** Followed, but a later check refused the result, which was then composed without it. */
  refusedLater: 11,
} as const;
export type FollowStop = typeof FOLLOW_STOP[keyof typeof FOLLOW_STOP];

export interface ShadowFollowing {
  /**
   * One byte per pixel, nonzero = the zone now includes this pixel. Disjoint from the zone and from protected pixels.
   * Null when nothing is followed; `stopped` then says why.
   */
  readonly followed: Uint8Array | null;
  readonly pixels: number;
  /**
   * RGBA, null when nothing is followed: the reply without its drift, except that the followed pixels are the photo's own
   * with the shadow's light given back.
   */
  readonly relit: Uint8Array | null;
  readonly stopped: FollowStop | null;
}
const stop = (stopped: FollowStop): ShadowFollowing => ({ followed: null, pixels: 0, relit: null, stopped });

const quantile = (values: number[], q: number) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * q))] ?? 0;

/** The fine band of log brightness: the surface's detail, whatever light falls on it. */
function fineDetail(data: Uint8Array, width: number, height: number): Float32Array {
  const tone = boxMean(i => (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3, width, height, DETAIL_INNER);
  const log = tone.map(value => Math.log(value + 4)), coarse = boxMean(i => log[i]!, width, height, DETAIL_OUTER);
  return log.map((value, i) => value - coarse[i]!);
}

/**
 * The allowed pixels outside `zone` that belong to a shadow the reply lifted and that touches the zone. `generated` is
 * the reply after registration, on the same grid as `source`.
 */
export function followLiftedShadow(input: Readonly<{
  source: Uint8Array; generated: Uint8Array; zone: Uint8Array; follow: Uint8Array;
  protectedPixels?: Uint8Array | null; width: number; height: number;
  /** Nonzero where the caller has already taken the drift out of `generated`: taking it out again would look like light. */
  corrected?: Uint8Array | null;
}>): ShadowFollowing {
  const { source, generated, zone, follow, protectedPixels, width, height, corrected } = input;
  const pixels = width * height;
  if (source.length !== pixels * 4 || generated.length !== pixels * 4 || zone.length !== pixels || follow.length !== pixels
    || protectedPixels && protectedPixels.length !== pixels || corrected && corrected.length !== pixels) throw new Error('Shadow-follow masks must use the target grid.');
  const open = Uint8Array.from(follow, (value, i) => value && !zone[i] && !protectedPixels?.[i] && source[i * 4 + 3] === 255 ? 1 : 0);
  if (!open.includes(1)) return stop(FOLLOW_STOP.noAllowance);
  const scale = Math.max(width, height) / 1024;
  const means = (value: (i: number, c: number) => number) => [0, 1, 2].map(c => boxMean(i => value(i, c), width, height, MEAN_RADIUS)) as [Float32Array, Float32Array, Float32Array];
  const drift = measureReplyDrift({ source, generated, zone: corrected ? zone.map((value, i) => value || corrected[i] ? 255 : 0) : zone, width, height });
  if (corrected) for (const plane of drift.planes) for (let i = 0; i < pixels; i++) if (corrected[i]) plane[i] = 0;
  if (drift.overall.some(value => Math.abs(value) > MAX_DRIFT)) return stop(FOLLOW_STOP.relit);
  // Out of each pixel, not out of the mean: a box over the edge of the corrected area holds pixels with and without drift.
  const before = means((i, c) => source[i * 4 + c]!), after = means((i, c) => Math.max(0, generated[i * 4 + c]! - drift.planes[c]![i]!));
  const lift = new Float32Array(pixels), change = new Float32Array(pixels);
  for (let i = 0; i < pixels; i++) {
    const r = after[0][i]! - before[0][i]!, g = after[1][i]! - before[1][i]!, b = after[2][i]! - before[2][i]!;
    lift[i] = Math.min(r, g, b);
    change[i] = Math.max(Math.abs(r), Math.abs(g), Math.abs(b));
  }
  // The surround's own agreement with the reply, read outside the zone: its spread is the noise.
  const step = Math.max(1, Math.floor(Math.sqrt(pixels / 65_536)));
  const surround: number[] = [];
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = y * width + x;
    if (!zone[i] && !protectedPixels?.[i] && source[i * 4 + 3] === 255) surround.push(lift[i]!);
  }
  const middle = quantile(surround, 0.5), sigma = 1.4826 * quantile(surround.map(value => Math.abs(value - middle)), 0.5);
  const tail = Math.max(TAIL_LEVELS, TAIL_SIGMA * sigma), level = Math.max(CHANGE_LEVELS, CHANGE_SIGMA * sigma);

  const beside = (i: number, visit: (other: number) => void) => {
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < pixels - width) visit(i + width);
  };
  const region = new Int32Array(pixels), followed = new Uint8Array(pixels);
  let detail: { before: Float32Array; after: Float32Array } | null = null, scales: readonly Detail[] | null = null, spots: Float32Array | null = null;
  const reach = Math.max(1, Math.round(scale));
  let label = 0, largest = 0, stopped: FollowStop = FOLLOW_STOP.nothingChanged;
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
    if (!touches) continue;
    const judge = (): FollowStop | null => {
      if (members.length < minimum) return FOLLOW_STOP.tooSmall;
      const light = fitLight(members, before, after, lift);
      if (light.stopped) return light.stopped;
      detail ??= { before: fineDetail(source, width, height), after: fineDetail(generated, width, height) };
      const inner = awayFromRim(members, region, label, zone, beside, RIM_REACH * reach);
      spots ??= spotGain(source, generated, drift, width, height, reach);
      const spot = spotLight(members, inner === members ? [] : inner, spots, width, height, AROUND_SPOT * reach);
      const evenly = (limits: Readonly<Record<keyof typeof spot, number>>) => spot.above <= limits.above && spot.darker <= limits.darker && spot.behind <= limits.behind;
      if (sameSurface(awayFromRim(members, region, label, zone, beside, rim), detail)) return evenly(SPOT_LIMITS) ? null : FOLLOW_STOP.changedSpot;
      if (!evenly(REDRAWN_SPOT_LIMITS)) return FOLLOW_STOP.changedSpot;
      if (light.rest > REDRAWN_LIGHT_REST) return FOLLOW_STOP.otherSurface;
      const clear = rim + DETAIL_SCALES[3] * reach;
      scales ??= detailScales(source, generated, width, height, reach);
      const ground = groundBeside(members, clear, i => open[i] === 1 && change[i]! < level, beside);
      return likeGround(awayFromRim(members, region, label, zone, beside, clear), ground, scales) ? null : FOLLOW_STOP.otherSurface;
    };
    const refused = judge();
    if (!refused) for (const i of members) followed[i] = 1;
    else if (members.length > largest) { largest = members.length; stopped = refused; }
  }
  let front: number[] = [];
  for (let i = 0; i < pixels; i++) if (followed[i]) front.push(i);
  if (!front.length) return stop(stopped);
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
  return { followed, pixels: count, relit: relight(source, generated, drift, followed, width, height, reach), stopped: null };
}

/**
 * The followed pixels get the light the reply gave back, never the reply's pixels: the photo times the gain averaged over
 * a box. A word, a hair or a crumb in the shadow is not part of the light, so it stays whatever the reply did to it.
 * Pasting the reply even along the shadow's edge cut printed letters off there. The box is wide inside the shadow, where
 * the light is smooth, and narrow at its edge, where a wide one would leave a line.
 */
function relight(source: Uint8Array, generated: Uint8Array, drift: ReplyDrift, followed: Uint8Array, width: number, height: number, reach: number): Uint8Array {
  const pixels = width * height, out = generated.slice(), from = distanceInside(followed, width, height, LIGHT_BOXES.at(-1)!.from * reach);
  for (let i = 0; i < pixels; i++) for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.max(0, Math.min(255, Math.round(generated[i * 4 + c]! - drift.planes[c]![i]!)));
  // The edge has no say in the light further in: its half shadow would leave the middle too dark.
  const inner = (i: number) => from[i]! >= EDGE * reach;
  const gain = spotGain(source, generated, drift, width, height, reach);
  const average = (use: (i: number) => boolean, r: number) => {
    const share = boxMean(i => use(i) ? 1 : 0, width, height, r);
    return { share, mean: (value: (i: number) => number) => boxMean(i => use(i) ? value(i) : 0, width, height, r).map((v, i) => share[i]! > 1e-4 ? v / share[i]! : 0) };
  };
  const ratio = ({ mean }: ReturnType<typeof average>, c: number) => {
    const before = mean(i => source[i * 4 + c]!), after = mean(i => generated[i * 4 + c]! - drift.planes[c]![i]!);
    return before.map((value, i) => (Math.max(0, after[i]!) + 2) / (value + 2));
  };
  const fields = LIGHT_BOXES.map(({ radius }) => {
    const first = average(inner, radius * reach), light = first.mean(i => gain[i]!);
    // Once more without the spots the first average disagrees with: a thing in the shadow has no say in its light.
    const again = average(i => inner(i) && Math.abs(gain[i]! - light[i]!) <= LIGHT_OUTLIER, radius * reach);
    return [0, 1, 2].map(c => {
      const one = ratio(first, c), two = ratio(again, c);
      return one.map((value, i) => again.share[i]! >= first.share[i]! / 4 ? two[i]! : value);
    });
  });
  const [near, far] = LIGHT_BOXES;
  // How much light a place near the edge got back, against the shadow around it: less means half shadow.
  const light = average(inner, near.radius * reach).mean(i => gain[i]!), here = average(i => followed[i] === 1, HERE * reach), lightHere = here.mean(i => gain[i]!);
  const narrow = [0, 1, 2].map(c => ratio(here, c)), ramp = (value: number, low: number, high: number) => Math.max(0, Math.min(1, (value - low) / (high - low)));
  for (let i = 0; i < pixels; i++) {
    if (!followed[i]) continue;
    const d = from[i]! / reach, full = ramp(lightHere[i]! / Math.max(light[i]!, 0.02), HALF_SHADOW, FULL_SHADOW);
    // Past EDGE_ENDS less light is a pale thing, not half shadow: a narrow box there would take it for light.
    const inside = Math.max(full * ramp(d, EDGE, near.from), ramp(d, near.from, EDGE_ENDS)), wide = ramp(d, near.from, far.from);
    for (let c = 0; c < 3; c++) {
      const by = inside * (fields[0]![c]![i]! * (1 - wide) + fields[1]![c]![i]! * wide) + (1 - inside) * narrow[c]![i]!;
      out[i * 4 + c] = Math.max(0, Math.min(255, Math.round((source[i * 4 + c]! + 2) * by - 2)));
    }
  }
  return out;
}

/** City-block distance from outside `mask`, counted up to `limit`. */
function distanceInside(mask: Uint8Array, width: number, height: number, limit: number): Float32Array {
  const d = Float32Array.from(mask, value => value ? limit : 0);
  for (let i = 0; i < d.length; i++) if (d[i]) d[i] = Math.min(d[i]!, i % width ? d[i - 1]! + 1 : limit, i >= width ? d[i - width]! + 1 : limit);
  for (let i = d.length - 1; i >= 0; i--) if (d[i]) d[i] = Math.min(d[i]!, i % width < width - 1 ? d[i + 1]! + 1 : limit, i < d.length - width ? d[i + width]! + 1 : limit);
  return d;
}

/** Whether light alone explains the region's change: only lighter, by one light, and by no more than a shadow takes. */
function fitLight(
  members: readonly number[], before: readonly Float32Array[], after: readonly Float32Array[], lift: Float32Array,
): Readonly<{ stopped: FollowStop; rest?: undefined } | { stopped: null; rest: number }> {
  const sum = (planes: readonly Float32Array[], i: number) => planes[0]![i]! + planes[1]![i]! + planes[2]![i]!;
  const gainAt = (i: number, c: number) => Math.log((after[c]![i]! + 2) / (before[c]![i]! + 2));
  const overall = members.map(i => Math.log((sum(after, i) + 6) / (sum(before, i) + 6)));
  let darker = 0, moved = 0, power = 0;
  members.forEach((i, n) => {
    // Brightness, not the lowest channel: a faint change of colour alone is not darkening, and the light fit judges it.
    const brighter = sum(after, i) - sum(before, i);
    darker += Math.max(0, -brighter);
    moved += Math.abs(brighter);
    power += overall[n]! * overall[n]!;
  });
  if (darker > MAX_DARKER * moved || !(power > 0)) return { stopped: FOLLOW_STOP.darker };
  if (quantile(members.map(i => lift[i]!), 0.9) < MIN_LIFT) return { stopped: FOLLOW_STOP.tooFaint };
  if (quantile(overall.slice(), 0.9) > MAX_GAIN) return { stopped: FOLLOW_STOP.tooDark };
  let rest = 0;
  for (let c = 0; c < 3; c++) {
    let lean = 0;
    members.forEach((i, n) => { lean += (gainAt(i, c) - overall[n]!) * overall[n]!; });
    const tint = lean / power;
    if (Math.abs(tint) > MAX_LIGHT_TINT) return { stopped: FOLLOW_STOP.tinted };
    members.forEach((i, n) => { rest += (gainAt(i, c) - (1 + tint) * overall[n]!) ** 2; });
  }
  rest = Math.sqrt(rest / 3 / power);
  return rest > MAX_LIGHT_REST ? { stopped: FOLLOW_STOP.mixedLight } : { stopped: null, rest };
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

/** How much brighter each spot came out (natural log of the reply over the photo, without the drift), at the finest scale. */
function spotGain(source: Uint8Array, generated: Uint8Array, drift: ReplyDrift, width: number, height: number, reach: number): Float32Array {
  const tone = (data: Uint8Array, i: number) => (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3;
  const before = boxMean(i => tone(source, i), width, height, reach);
  const after = boxMean(i => Math.max(0, tone(generated, i) - (drift.planes[0]![i]! + drift.planes[1]![i]! + drift.planes[2]![i]!) / 3), width, height, reach);
  return after.map((value, i) => Math.log(value + 4) - Math.log(before[i]! + 4));
}

/**
 * The worst spots of a region: `above` the gain its deepest tenth has, `darker` than the photo, and `behind` the region's
 * gain around it. Only `inner` is read for the last, because at the shadow's own rim the light does fall off.
 */
function spotLight(members: readonly number[], inner: readonly number[], gain: Float32Array, width: number, height: number, around: number): { above: number; darker: number; behind: number } {
  const own = new Uint8Array(gain.length);
  for (const i of members) own[i] = 1;
  const sum = boxMean(i => own[i] ? gain[i]! : 0, width, height, around), share = boxMean(i => own[i]!, width, height, around);
  const wide = (i: number) => sum[i]! / Math.max(share[i]!, 1e-6), deepest = quantile(members.map(wide), 0.9);
  let above = 0, darker = 0, behind = 0;
  for (const i of members) { above = Math.max(above, gain[i]! - deepest); darker = Math.max(darker, -gain[i]!); }
  for (const i of inner) behind = Math.max(behind, wide(i) - gain[i]!);
  return { above, darker, behind };
}

interface Detail { readonly photo: Float32Array; readonly reply: Float32Array }

/** Log brightness between neighbouring scales of `DETAIL_SCALES`, in the photo and in the reply. */
function detailScales(source: Uint8Array, generated: Uint8Array, width: number, height: number, reach: number): readonly Detail[] {
  const bands = (data: Uint8Array) => {
    const levels = DETAIL_SCALES.map(r => boxMean(i => (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3, width, height, r * reach).map(value => Math.log(value + 4)));
    return levels.slice(1).map((coarse, n) => levels[n]!.map((value, i) => value - coarse[i]!));
  };
  const photo = bands(source), reply = bands(generated);
  return photo.map((plane, n) => ({ photo: plane, reply: reply[n]! }));
}

/** Untouched ground just past the region's outer edge: from `clear` pixels out, over six times that. */
function groundBeside(members: readonly number[], clear: number, untouched: (i: number) => boolean, beside: (i: number, visit: (other: number) => void) => void): readonly number[] {
  const seen = new Set<number>(members), ground: number[] = [];
  let front: readonly number[] = members;
  for (let ring = 1; ring <= clear * 6 && front.length; ring++) {
    const next: number[] = [];
    for (const i of front) beside(i, other => {
      if (seen.has(other)) return;
      seen.add(other);
      if (!untouched(other) && ring > clear) return;
      next.push(other);
      if (ring > clear) ground.push(other);
    });
    front = next;
  }
  return ground;
}

function likeGround(members: readonly number[], ground: readonly number[], scales: readonly Detail[]): boolean {
  if (members.length < MIN_PIXELS || ground.length < members.length / 4 || ground.length < MIN_PIXELS) return false;
  const spread = (at: readonly number[], plane: Float32Array) => {
    let sum = 0, square = 0;
    for (const i of at) { sum += plane[i]!; square += plane[i]! * plane[i]!; }
    return Math.sqrt(Math.max(0, square / at.length - (sum / at.length) ** 2)) + PLAIN_DETAIL / 4;
  };
  const alike = (a: number, b: number) => Math.abs(Math.log(a / b)) <= REDRAWN_DETAIL;
  // Each against its own ground: a reply is softer than the photo everywhere, which says nothing about this region.
  return scales.every(({ photo, reply }) => [photo, reply].every(plane => alike(spread(members, plane), spread(ground, plane))));
}
