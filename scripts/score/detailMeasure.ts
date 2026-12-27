/** Compares a mended photo with the photo as it was: fine detail, flat areas, halos and color, each apart. */
import type { Pixels } from './detailDamage';

export interface Reading {
  /** Share of the true fine detail that is there, on edges and on texture: 1 is all of it, above 1 is drawn stronger than it was. */
  readonly edges: number;
  readonly texture: number;
  /** What is there in texture and on edges but was not in the photo, in steps of 255. */
  readonly invented: number;
  /** Grain left in the flat areas beyond the photo's own, in steps of 255; and color blotches there. */
  readonly grain: number;
  readonly blotches: number;
  /** Dots of another color or tone left standing in calm places, per ten thousand pixels. */
  readonly specks: number;
  /** Rims beside strong edges past the tones of the photo there (the worst fiftieth), in steps of 255. */
  readonly halo: number;
  /** Change of color and of light over larger areas, in steps of 255. */
  readonly color: number;
  /** How different it looks from the photo as it was: 0 is the same. */
  readonly apart: number;
}

type Plane = Float32Array;

/** A Gaussian of `sigma`, sides held at the edge. */
function soft(plane: Plane, width: number, height: number, sigma: number): Plane {
  const reach = Math.ceil(sigma * 3), weights = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)));
  const total = weights.reduce((a, b) => a + b, 0);
  const across = new Float32Array(plane.length), out = new Float32Array(plane.length);
  for (let k = -reach; k <= reach; k += 1) {
    const share = weights[k + reach]! / total;
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) across[row + x]! += share * plane[row + Math.min(width - 1, Math.max(0, x + k))]!;
    }
  }
  for (let k = -reach; k <= reach; k += 1) {
    const share = weights[k + reach]! / total;
    for (let y = 0; y < height; y += 1) {
      const row = y * width, from = Math.min(height - 1, Math.max(0, y + k)) * width;
      for (let x = 0; x < width; x += 1) out[row + x]! += share * across[from + x]!;
    }
  }
  return out;
}
const less = (a: Plane, b: Plane): Plane => a.map((value, i) => value - b[i]!);

function planesOf({ data }: Pixels): readonly [tone: Plane, warm: Plane, green: Plane] {
  const n = data.length / 4, tone = new Float32Array(n), warm = new Float32Array(n), green = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
    tone[i] = 0.299 * r + 0.587 * g + 0.114 * b; warm[i] = (r - b) / 2; green[i] = (2 * g - r - b) / 4;
  }
  return [tone, warm, green];
}

/** What the comparison needs of the photo as it was, worked out once. */
export interface Known { readonly width: number; readonly height: number; readonly tone: Plane; readonly fine: Plane; readonly colors: readonly Plane[]; readonly place: Uint8Array; readonly steep: Plane }
const FLAT = 1, TEXTURE = 2, EDGE = 3, BESIDE = 4;

function steepness(tone: Plane, width: number, height: number): Plane {
  const out = new Float32Array(tone.length);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x, u = i - width, d = i + width;
      const across = (tone[u + 1]! + tone[i + 1]! + tone[d + 1]! - tone[u - 1]! - tone[i - 1]! - tone[d - 1]!) / 3;
      const down = (tone[d - 1]! + tone[d]! + tone[d + 1]! - tone[u - 1]! - tone[u]! - tone[u + 1]!) / 3;
      out[i] = Math.sqrt(across * across + down * down);
    }
  }
  return out;
}

export function know(photo: Pixels): Known {
  const { width, height } = photo, [tone, ...colors] = planesOf(photo);
  const fine = less(tone, soft(tone, width, height, 1.6));
  const spreadOf = soft(less(tone, soft(tone, width, height, 5)).map((value) => value * value), width, height, 5).map(Math.sqrt);
  const steep = steepness(tone, width, height);
  const strong = soft(steep.map((value) => (value > 45 ? 1 : 0)), width, height, 3);
  const place = new Uint8Array(tone.length);
  for (let y = 16; y < height - 16; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const i = y * width + x;
      place[i] = steep[i]! > 45 ? EDGE : strong[i]! > 0.02 ? BESIDE : spreadOf[i]! < 1.8 ? FLAT : spreadOf[i]! > 3.5 && spreadOf[i]! < 22 ? TEXTURE : 0;
    }
  }
  return { width, height, tone, fine, colors, place, steep };
}

/** Two pictures are alike where their steepness is: the mean and the spread of that likeness (Xue and others, 2014) become one number. */
function unlike(known: Known, tone: Plane): number {
  const steep = steepness(tone, known.width, known.height), calm = 170;
  let sum = 0, squares = 0, n = 0;
  for (let i = 0; i < steep.length; i += 1) {
    const a = known.steep[i]!, b = steep[i]!, alike = (2 * a * b + calm) / (a * a + b * b + calm);
    sum += alike; squares += alike * alike; n += 1;
  }
  const mean = sum / n;
  return 100 * Math.sqrt(Math.max(0, squares / n - mean * mean) + (1 - mean) ** 2);
}

export function compare(known: Known, now: Pixels): Reading {
  const { width, height, place } = known, [tone, ...colors] = planesOf(now);
  const fine = less(tone, soft(tone, width, height, 1.6));
  const sums = Array.from({ length: 5 }, () => ({ cross: 0, own: 0, now: 0, n: 0 }));
  for (let i = 0; i < fine.length; i += 1) {
    const at = place[i]!, sum = sums[at]!, a = known.fine[i]!, b = fine[i]!;
    sum.cross += a * b; sum.own += a * a; sum.now += b * b; sum.n += 1;
  }
  const share = (at: number) => (sums[at]!.n > 500 ? sums[at]!.cross / sums[at]!.own : 1);
  const extra = (at: number) => { const { cross, own, now: all, n } = sums[at]!; return n > 500 ? Math.sqrt(Math.max(0, all - cross * cross / own) / n) : 0; };
  const flat = sums[FLAT]!;
  const grain = flat.n > 500 ? Math.sqrt(Math.max(0, flat.now - 2 * flat.cross + flat.own) / flat.n) : 0;
  // Blotches are color that changes over a few pixels; what changes over many is a cast.
  let blotch = 0, blotchCount = 0, cast = 0, castCount = 0;
  const drifts = [less(tone, known.tone), ...colors.map((plane, c) => less(plane, known.colors[c]!))].map((plane, c) => {
    const wide = soft(plane, width, height, 12);
    return { wide, near: c ? less(soft(plane, width, height, 1), wide) : null };
  });
  for (let i = 0; i < place.length; i += 1) {
    if (place[i] === FLAT) { blotch += drifts[1]!.near![i]! ** 2 + drifts[2]!.near![i]! ** 2; blotchCount += 1; }
    if (i % 7 === 0) { cast += Math.sqrt(drifts.reduce((sum, { wide }) => sum + wide[i]! ** 2, 0)); castCount += 1; }
  }
  // A dot is what a small blur leaves of a pixel far from its photo, where that photo is calm.
  const dots = [less(tone, known.tone), ...colors.map((plane, c) => less(plane, known.colors[c]!))].map((plane, c) => { const wide = drifts[c]!.wide; return soft(plane, width, height, 0.7).map((value, i) => value - wide[i]!); });
  let speck = 0, calm = 0;
  for (let i = 0; i < place.length; i += 1) {
    if (place[i] !== FLAT && place[i] !== 0) continue;
    calm += 1;
    if (dots[0]![i]! ** 2 + 2 * (dots[1]![i]! ** 2 + dots[2]![i]! ** 2) > 144) speck += 1;
  }
  const past: number[] = [], rim = soft(tone, width, height, 1);
  for (let y = 16; y < height - 16; y += 1) {
    for (let x = 16; x < width - 16; x += 1) {
      const i = y * width + x;
      if (place[i] !== BESIDE && place[i] !== EDGE) continue;
      let low = 255, high = 0;
      for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) { const v = known.tone[i + dy * width + dx]!; if (v < low) low = v; if (v > high) high = v; }
      past.push(Math.max(0, rim[i]! - high, low - rim[i]!));
    }
  }
  past.sort((a, b) => a - b);
  return {
    edges: share(EDGE), texture: share(TEXTURE), invented: Math.max(extra(EDGE) / 3, extra(TEXTURE)), grain, blotches: blotchCount > 500 ? Math.sqrt(blotch / blotchCount) : 0,
    specks: calm > 500 ? 10_000 * speck / calm : 0,
    halo: past.length > 500 ? past[Math.floor(past.length * 0.98)]! : 0, color: cast / castCount, apart: unlike(known, tone),
  };
}
