import type { Point } from '@/model/types';

import type { RestoreImage } from './restoreTypes';

/** How far to each side the shade of a fold reaches, and the ground behind it that tells the picture's own light, in rings. */
const REACH = 2.1;
const GROUND = 0.5;
/** The least length of a fold, in rings, and how far the strength of its shade may be from the usual one. */
const STRETCH = 3;
const WEAKEST = 0.2;
const STRONGEST = 1.8;
/** How much the strength changes on the length of a ring, and how far the picture itself may be off the shade before a place is trusted less, as a share of light. */
const CHANGE = 0.12;
const CALM = 0.015;
/** How much of the slope beside the shade goes on under it. */
const BENT = 0.6;
/** A share of light that nobody sees. */
const LEAST = 0.03;
/** Tones from here on may be cut off: how light they were is not known. */
const WHITE = 249;
const NEARLY = 20;

const middleOf = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1] ?? 0;
/** The slowly changing row of values nearest to `values`, each of which counts by its weight. `stiff` is what a change from one to the next costs. */
function slowly(values: Float64Array, weights: Float64Array, stiff: number): Float64Array {
  const n = values.length, up = new Float64Array(n), out = new Float64Array(n);
  for (let i = 0; i < n; i += 1) {
    const before = i ? stiff : 0, after = i < n - 1 ? stiff : 0, own = weights[i]! + before + after - before * (i ? up[i - 1]! : 0);
    up[i] = after / own;
    out[i] = (weights[i]! * values[i]! + before * (i ? out[i - 1]! : 0)) / own;
  }
  for (let i = n - 2; i >= 0; i -= 1) out[i]! += up[i]! * out[i + 1]!;
  return out;
}

/**
 * The photo with the light and the shade beside a fold evened out. One profile across the fold holds for its whole way: the
 * middle of what all its places show, so that whatever the picture has there cancels out. How strong it is changes slowly
 * along the way, and is read most from where the picture is calm. `crack` is half the width of the white line itself, which is filled afterwards. Null when there is no shade.
 */
export function evenFold({ width, height, data }: RestoreImage, points: readonly Point[], radius: number, crack: number): Uint8Array | null {
  const reach = Math.round(radius * REACH), ground = Math.round(radius * GROUND), out = reach + ground, inner = Math.ceil(crack) + 1, across = 2 * reach + 1;
  const way: { x: number; y: number }[] = [];
  points.slice(1).forEach((to, i) => { const from = points[i]!, far = Math.max(1, Math.round(Math.hypot(to.x - from.x, to.y - from.y))); for (let d = 0; d < far; d += 1) way.push({ x: from.x + ((to.x - from.x) * d) / far, y: from.y + ((to.y - from.y) * d) / far }); });
  const rows = way.length, near = Math.max(4, Math.round(radius / 2));
  if (rows < radius * STRETCH) return null;
  const side = way.map((_, i) => { const a = way[Math.max(0, i - near)]!, b = way[Math.min(rows - 1, i + near)]!, far = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (a.y - b.y) / far, y: (b.x - a.x) / far }; });
  const lightOf = (at: number): number => Math.log(0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]! + 6);
  const lightOn = (row: number, t: number, c: number): number => { const x = Math.round(way[row]!.x + side[row]!.x * t), y = Math.round(way[row]!.y + side[row]!.y * t); return x < 0 || y < 0 || x >= width || y >= height ? NaN : data[(y * width + x) * 4 + c]!; };
  const lightAt = (row: number, t: number): number => {
    const x = Math.round(way[row]!.x + side[row]!.x * t), y = Math.round(way[row]!.y + side[row]!.y * t);
    return x < 0 || y < 0 || x >= width || y >= height ? NaN : lightOf((y * width + x) * 4);
  };
  /** What the ground is on each side behind the shade, and how it slopes there, over a stretch of the way. */
  const behind = [-1, 1].map((to) => {
    const light = new Float64Array(rows).fill(NaN), slope = new Float64Array(rows), middle = (reach + out - 1) / 2;
    for (let row = 0; row < rows; row += 1) {
      let sum = 0, lean = 0, square = 0, count = 0;
      for (let t = reach; t < out; t += 1) { const value = lightAt(row, to * t); if (Number.isNaN(value)) continue; sum += value; lean += value * (t - middle); square += (t - middle) ** 2; count += 1; }
      if (count === out - reach) { light[row] = sum / count; slope[row] = to * lean / square; }
    }
    const calm = slope.map((_, row) => { let sum = 0, count = 0; for (let near = Math.max(0, row - radius | 0); near <= Math.min(rows - 1, row + radius); near += 3) if (!Number.isNaN(light[near]!)) { sum += slope[near]!; count += 1; } return count ? sum / count : 0; });
    return { light, slope: calm };
  });
  /** The ground under the shade: from what lies on both sides of it, bent as it is there. */
  const groundAt = (row: number, t: number): number => {
    const left = behind[0]!.light[row]!, right = behind[1]!.light[row]!;
    if (Number.isNaN(left) || Number.isNaN(right)) return Number.isNaN(left) ? right : left;
    const wide = reach + out, share = t / wide + 0.5, rest = 1 - share, bent = wide * BENT;
    return left * rest * rest * (1 + 2 * share) + right * share * share * (1 + 2 * rest) + (Math.abs(right - left) < 1 ? bent * share * rest * (behind[0]!.slope[row]! * rest - behind[1]!.slope[row]! * share) : 0);
  };
  const colors = new Float32Array(rows * 6).fill(-1);
  const colorBehind = (row: number, s: 0 | 1, c: number): number => {
    const to = row * 6 + s * 3 + c;
    if (colors[to]! < 0) { let sum = 0, count = 0; for (let t = reach; t < out; t += 2) { const light = lightOn(row, (s ? 1 : -1) * t, c); if (!Number.isNaN(light)) { sum += light; count += 1; } } colors[to] = count ? sum / count : 255; }
    return colors[to]!;
  };
  const off = new Float32Array(rows * across);
  for (let row = 0; row < rows; row += 1) for (let t = -reach; t <= reach; t += 1) off[row * across + t + reach] = lightAt(row, t) - groundAt(row, t);

  /** The shade across the fold, from what is seen at each distance: a little smoothed, more so farther out, and at its end where the ground begins. */
  const profileOf = (raw: readonly number[]): number[] => raw.map((_, k) => {
    const t = k - reach, to = Math.sign(t) || 1, from = Math.max(inner, Math.abs(t)), room = Math.max(2, Math.round((from - inner) / 3));
    let sum = 0, count = 0;
    for (let u = Math.max(inner, from - room); u <= Math.min(reach, from + room); u += 1) { sum += raw[reach + to * u]!; count += 1; }
    return sum / count * Math.min(1, (reach - Math.abs(t)) / (reach * 0.25));
  });
  /**
   * The shade read another way: how the light changes from each distance to the next, in the middle of all places, added up from the ground inwards. What the
   * picture has in one place cancels out there without the ground under the shade being known. Tones that are cut off tell nothing.
   */
  const fromChanges = (): number[] => {
    const shade = new Array<number>(across).fill(0), cutOff = Math.log(WHITE + 6);
    for (const to of [-1, 1] as const) {
      const changes = Array.from({ length: out - 1 }, (_, u) => {
        const from = Math.max(inner, u - 1), some: number[] = [];
        for (let row = 0; u >= inner && row < rows; row += 1) { const a = lightAt(row, to * from), b = lightAt(row, to * (u + 1)); if (a < cutOff && b < cutOff) some.push((b - a) / (u + 1 - from)); }
        return some.length > rows / 8 ? middleOf(some) : 0;
      });
      // The picture's own slope, as it is on the ground, is not shade.
      const own = changes.slice(reach).reduce((sum, value) => sum + value, 0) / Math.max(1, changes.length - reach);
      for (let u = reach, sum = 0; u >= inner; u -= 1) { sum -= changes[u]! - own; shade[reach + to * u] = sum; }
    }
    return shade;
  };
  /** How strong the shade is at each place on one side, one number for all it covers, by how well it explains what lies there, and how sure that is. */
  const strengthOf = (profile: readonly number[], to: 1 | -1): { readonly found: Float64Array; readonly sure: Float64Array } => {
    const found = new Float64Array(rows), sure = new Float64Array(rows), usual = Array.from({ length: reach - inner }, (_, i) => profile[reach + to * (inner + i)]!), all = usual.reduce((sum, value) => sum + value * value, 0);
    for (let row = 0; row < rows && all; row += 1) {
      let own = 0, rest = 0, count = 0;
      const start = row * across + reach;
      for (let i = 0; i < usual.length; i += 1) { const value = off[start + to * (inner + i)]!; if (Number.isNaN(value)) { count = 0; break; } own += value * usual[i]!; count += 1; }
      if (!count) continue;
      const strength = own / all;
      for (let i = 0; i < usual.length; i += 1) rest += (off[start + to * (inner + i)]! - strength * usual[i]!) ** 2;
      found[row] = Math.max(WEAKEST, Math.min(STRONGEST, strength));
      // What the picture has in one place it has in the next as well, so that a place off the shade counts for little.
      sure[row] = all / (CALM ** 2 + rest / count) / count;
    }
    return { found, sure };
  };
  let profile = profileOf(Array.from({ length: across }, (_, k) => { const some: number[] = []; for (let row = 0; row < rows; row += 2) { const value = off[row * across + k]!; if (!Number.isNaN(value)) some.push(value); } return middleOf(some); }));
  // Where the picture is calm the shade shows as it is. After the first look those places count most.
  for (let turn = 0; turn < 3; turn += 1) {
    const raw = profile.slice();
    for (const to of [-1, 1] as const) {
      const { found, sure } = strengthOf(profile, to);
      for (let u = inner; u <= reach; u += 1) {
        let sum = 0, all = 0;
        for (let row = 0; row < rows; row += 1) { const value = off[row * across + reach + to * u]!, weight = (sure[row]! * found[row]!) ** 2; if (weight && !Number.isNaN(value)) { sum += (weight * value) / found[row]!; all += weight; } }
        if (all) raw[reach + to * u] = sum / all;
      }
    }
    profile = profileOf(raw);
  }
  // Both readings are wrong in different places, so that their mean is nearer to the shade.
  profile = profileOf(fromChanges()).map((value, k) => (value + profile[k]!) / 2);
  const depth = [-1, 1].map((to) => Math.max(...Array.from({ length: reach - inner }, (_, i) => Math.abs(profile[reach + to * (inner + i)]!))));
  if (Math.max(...depth) < LEAST) return null;

  const strengths = ([-1, 1] as const).map((to, s): Float64Array => {
    if (depth[s]! < LEAST) return new Float64Array(rows);
    const { found, sure } = strengthOf(profile, to), stiff = radius / CHANGE ** 2;
    let calm = slowly(found, sure, stiff);
    // Twice more without the places that say something else than those around them.
    for (let turn = 0; turn < 2; turn += 1) calm = slowly(found, sure.map((weight, row) => weight / (1 + ((found[row]! - calm[row]!) / 0.25) ** 2)), stiff);
    return calm.map((value) => (Number.isFinite(value) ? value : 1));
  });

  // Each pixel takes its place from the nearest point of the way.
  const nearest = new Float32Array(width * height).fill(Infinity), place = new Int32Array(width * height), even = new Uint8Array(data);
  for (let row = 0; row < rows; row += 1) for (let half = -2 * reach; half <= 2 * reach; half += 1) {
    const t = half / 2, x = Math.floor(way[row]!.x + side[row]!.x * t), y = Math.floor(way[row]!.y + side[row]!.y * t);
    if (x < 0 || y < 0 || x >= width || y >= height) continue;
    const at = y * width + x;
    if (Math.abs(t) < nearest[at]!) { nearest[at] = Math.abs(t); place[at] = row * across + Math.round(t) + reach; }
  }
  // Where the way turns, single pixels lie between two of its places: they go with the one beside them.
  for (let at = 1; at < nearest.length - 1; at += 1) if (nearest[at] === Infinity) for (const by of [-1, 1, -width, width]) if ((nearest[at + by] ?? Infinity) < reach - 1) { nearest[at] = reach; place[at] = place[at + by]!; break; }
  for (let at = 0; at < nearest.length; at += 1) {
    if (nearest[at] === Infinity) continue;
    const k = place[at]! % across, row = (place[at]! - k) / across, t = k - reach, on = strengths[t < 0 ? 0 : 1]!;
    const shade = profile[k]! * on[row]!, factor = Math.exp(-shade);
    for (let c = 0; c < 3; c += 1) {
      const value = data[at * 4 + c]!, now = (value + 6) * factor - 6;
      // Light on white paper is cut off: it is as white as the ground behind it, each color for itself. On darker ground it is a white thing.
      const behindIt = shade > 0 && value >= WHITE ? colorBehind(row, t < 0 ? 0 : 1, c) : 0;
      even[at * 4 + c] = Math.max(0, Math.min(255, Math.round(!behindIt || behindIt < now - NEARLY ? (behindIt ? value : now) : Math.max(now, Math.min(value, behindIt)))));
    }
  }
  return even;
}
