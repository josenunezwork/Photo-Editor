import type { SpotHealImage } from './spotHeal';

/**
 * What a Healing dab was aimed at, measured from the pixels around it.
 *
 * Healing blends to the rim of what it repairs. When that rim lies on the spot
 * itself, because the brush is only as large as the spot or has just reached its
 * side, the spot's colour is spread over the repair as a grey disc. This looks
 * outward for the nearest rim that lies on calm surroundings, and tells apart the
 * spot the dab should cover whole and the shapes it only touches, whose colour
 * must stay out of the repair. It answers `null`, which leaves the dab as the
 * brush painted it, when what is under the brush runs on past the reach (an edge,
 * a line, a texture) or lies well inside it already.
 */
export interface SpotUnderBrush {
  /** Smallest radius around the brush centre that holds the brush and the whole spot. */
  readonly radius: number;
  /** 0-1 share of the repair the spot needs at a point of the searched image. */
  coverageAt(x: number, y: number): number;
  /** True on a shape the brush only touches. */
  touchesAt(x: number, y: number): boolean;
  /** What the surroundings would show at a point, for one colour channel. */
  calmAt(x: number, y: number, channel: number): number;
  /** The brush was aimed at a spot that it has no room to cover whole. */
  readonly aimed: boolean;
  /**
   * `image` with those shapes painted out, and never to be copied from. Its pixel
   * (x, y) covers the searched image from `place` on, `scale` pixels a side.
   */
  withoutTouched(image: SpotHealImage, place: Readonly<{ x: number; y: number; scale: number }>): SpotHealImage;
}

/** How far from the brush centre a shape may end, in brush radii: enough to pass a spot wider than the brush from its side. */
const REACH = 3;
const REACH_EXTRA = 4;
const MAX_REACH_PAST = 96;
/** Less of a shape than this under the brush means the brush only touched its side: a button, a letter. */
const MIN_SHARE = 0.3;
const MIN_DIFFERENCE = 6;
/** How far off the surroundings' tone, on average, the outer part of a soft spot is. */
const MIN_HALO = 4;
const MAX_RIM_SAMPLES = 320;
/** The brush repairs fully up to this share of its radius (`HEAL_HARDNESS_MIN_AUTOMATIC`). */
const FULL_SHARE = 0.8;

/** The share of a rim that must be seen for it to say anything about the surroundings. */
const SEEN_RIM = 0.6;
/** The same for a brush over the photo's border, where at a corner three quarters of every rim lie off the photo. */
const SEEN_RIM_PAST_EDGE = 0.15;

const rimBand = (radius: number) => Math.max(2, Math.min(6, radius * 0.25));
const reachOf = (radius: number) => Math.min(radius * REACH, radius + MAX_REACH_PAST) + REACH_EXTRA;

/** How far around the brush centre the search looks. */
export const spotUnderBrushWindow = (radius: number) => reachOf(radius) + rimBand(radius) * 2 + 1;

type Plane = [number, number, number];

/** The middle of the first `count` values, which it reorders. Runs a dozen times a rim, so it selects instead of sorting. */
function median(values: Float32Array, count: number): number {
  const middle = count >> 1;
  for (let low = 0, high = count - 1; low < high;) {
    const pivot = values[(low + high) >> 1]!;
    let i = low;
    let j = high;
    while (i <= j) {
      while (values[i]! < pivot) i += 1;
      while (values[j]! > pivot) j -= 1;
      if (i > j) break;
      const held = values[i]!;
      values[i++] = values[j]!;
      values[j--] = held;
    }
    if (middle <= j) high = j;
    else if (middle >= i) low = i;
    else break;
  }
  return count === 0 ? 0 : values[middle]!;
}

/**
 * `image` around the brush with its grain averaged away; see-through pixels stay out of the average. The halo of a
 * soft spot is fainter than freckles or a weave, pixel for pixel, but it is still there when they are gone.
 */
function evened(image: SpotHealImage, center: Readonly<{ x: number; y: number }>, half: number, blur: number): SpotHealImage {
  const { data, width, height } = image;
  const x0 = Math.max(0, Math.floor(center.x) - half - blur * 2);
  const y0 = Math.max(0, Math.floor(center.y) - half - blur * 2);
  const w = Math.min(width, Math.floor(center.x) + half + blur * 2 + 1) - x0;
  const h = Math.min(height, Math.floor(center.y) + half + blur * 2 + 1) - y0;
  const out = new Uint8ClampedArray(data);
  if (w <= 0 || h <= 0) return image;
  let from = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const at = ((y0 + y) * width + x0 + x) * 4;
    if (data[at + 3] !== 255) continue;
    const to = (y * w + x) * 4;
    for (let c = 0; c < 3; c += 1) from[to + c] = data[at + c]!;
    from[to + 3] = 1;
  }
  // Two rounds of a box each way come close to a round, soft average.
  for (const [length, lines, step, line] of [[w, h, 4, w * 4], [h, w, w * 4, 4], [w, h, 4, w * 4], [h, w, w * 4, 4]] as const) {
    const to = new Float32Array(from.length);
    for (let n = 0; n < lines; n += 1) for (let c = 0; c < 4; c += 1) {
      const start = n * line + c;
      let sum = 0;
      for (let k = 0; k < Math.min(blur, length); k += 1) sum += from[start + k * step]!;
      for (let k = 0; k < length; k += 1) {
        if (k + blur < length) sum += from[start + (k + blur) * step]!;
        if (k - blur - 1 >= 0) sum -= from[start + (k - blur - 1) * step]!;
        to[start + k * step] = sum;
      }
    }
    from = to;
  }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const at = (y * w + x) * 4;
    const to = ((y0 + y) * width + x0 + x) * 4;
    if (data[to + 3] !== 255) continue;
    for (let c = 0; c < 3; c += 1) out[to + c] = from[at + c]! / from[at + 3]!;
  }
  return { width, height, data: out };
}

/** Evening out widens a sharp spot as well. Only where the photo itself is off its surroundings' tone all the way out is there a halo. */
function isHalo(
  { data, width, height }: SpotHealImage,
  center: Readonly<{ x: number; y: number }>,
  radius: number,
  soft: SpotUnderBrush,
  sharp: SpotUnderBrush | null,
): boolean {
  const sum = [0, 0, 0];
  let count = 0;
  for (let y = Math.max(0, Math.floor(center.y - soft.radius)); y < Math.min(height, center.y + soft.radius); y += 1) {
    for (let x = Math.max(0, Math.floor(center.x - soft.radius)); x < Math.min(width, center.x + soft.radius); x += 1) {
      if (soft.coverageAt(x, y) < 1 || (sharp?.coverageAt(x, y) ?? 0) > 0 || Math.hypot(x + 0.5 - center.x, y + 0.5 - center.y) < radius) continue;
      count += 1;
      for (let c = 0; c < 3; c += 1) sum[c]! += data[(y * width + x) * 4 + c]! - soft.calmAt(x, y, c);
    }
  }
  return count > 0 && Math.max(...sum.map(Math.abs)) / count > MIN_HALO;
}

/**
 * The spot under the brush, with its soft surroundings when they reach further than what stands out by itself.
 * The two looks are separate steps, so that a large dab need not hold up the page for both.
 */
export function* seekSpotUnderBrush(
  image: SpotHealImage,
  center: Readonly<{ x: number; y: number }>,
  radius: number,
  /** Whether a repair of this radius has room here. A spot that would need more is only touched. */
  fits: (radius: number) => boolean,
): Generator<void, SpotUnderBrush | null> {
  const sharp = findStandingOut(image, center, radius, fits);
  const blur = Math.round(Math.min(6, radius * 0.2));
  if (blur < 1) return sharp;
  yield;
  const soft = findStandingOut(evened(image, center, Math.ceil(spotUnderBrushWindow(radius)), blur), center, radius, fits, blur, image);
  return soft && soft.radius > Math.max(radius, sharp?.radius ?? 0) && isHalo(image, center, radius, soft, sharp) ? soft : sharp;
}

/** The spot under the brush that stands out by itself: enough for the later dabs of a stroke, which the person steers. */
export function findStandingOut(
  image: SpotHealImage,
  center: Readonly<{ x: number; y: number }>,
  radius: number,
  /** Whether a repair of this radius has room here. A spot that would need more is only touched. */
  fits: (radius: number) => boolean,
  /** Set when `image` is `photo` evened out by this many pixels. */
  softness = 0,
  photo = image,
): SpotUnderBrush | null {
  const { data, width, height } = image;
  const band = rimBand(radius);
  const reach = reachOf(radius);
  const half = Math.ceil(spotUnderBrushWindow(radius));
  const left = Math.floor(center.x) - half;
  const top = Math.floor(center.y) - half;
  const side = half * 2 + 1;
  const total = side * side;
  const cx = center.x - left;
  const cy = center.y - top;

  /** Distance of each window pixel from the brush centre; Infinity where there is no solid pixel. */
  const distance = new Float32Array(total).fill(Infinity);
  for (let y = Math.max(0, -top); y < side && top + y < height; y += 1) {
    for (let x = Math.max(0, -left); x < side && left + x < width; x += 1) {
      if (data[((top + y) * width + left + x) * 4 + 3] === 255) distance[y * side + x] = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
    }
  }
  // Window pixels in order of whole-pixel distance, so each rim and the brush are read without scanning the window.
  const rings = Math.ceil(half * 1.5) + 2;
  const starts = new Int32Array(rings + 1);
  for (let i = 0; i < total; i += 1) if (distance[i]! < rings - 1) starts[Math.floor(distance[i]!) + 1]! += 1;
  for (let k = 1; k <= rings; k += 1) starts[k]! += starts[k - 1]!;
  const outward = new Int32Array(starts[rings]!);
  const filled = starts.slice();
  for (let i = 0; i < total; i += 1) if (distance[i]! < rings - 1) outward[filled[Math.floor(distance[i]!)]!++] = i;
  const endOf = (to: number) => starts[Math.min(rings, Math.ceil(to))]!;
  // Precompute window-cell coordinates and image byte offsets once so `fitRim` and `difference` avoid millions of divisions.
  const cellX = new Float64Array(total);
  const cellY = new Float64Array(total);
  const cellSrc = new Int32Array(total);
  for (let y = 0, idx = 0; y < side; y += 1) {
    const dy = y - cy;
    const rowBase = (top + y) * width + left;
    for (let x = 0; x < side; x += 1, idx += 1) {
      cellX[idx] = x - cx;
      cellY[idx] = dy;
      cellSrc[idx] = (rowBase + x) * 4;
    }
  }
  const sourceIndex = (i: number) => cellSrc[i]!;

  const pastEdge = center.x < radius || center.y < radius || center.x + radius > width || center.y + radius > height;
  const seenRim = pastEdge ? SEEN_RIM_PAST_EDGE : SEEN_RIM;
  const rim = new Int32Array(MAX_RIM_SAMPLES * 2);
  const scratch = new Float32Array(MAX_RIM_SAMPLES * 2);
  const collect = (from: number, to: number): number => {
    const area = Math.PI * (to * to - from * from);
    const stride = Math.max(1, Math.ceil(area / MAX_RIM_SAMPLES));
    let seen = 0;
    let count = 0;
    for (let k = starts[Math.floor(from)]!; k < endOf(to); k += 1) {
      const d = distance[outward[k]!]!;
      if (d < from || d >= to) continue;
      if (seen++ % stride === 0 && count < rim.length) rim[count++] = outward[k]!;
    }
    return seen < area * seenRim ? 0 : count;
  };

  const planes: [Plane, Plane, Plane] = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const residual = (i: number, c: number, from = data): number => {
    const plane = planes[c]!;
    return (from[cellSrc[i]! + c] ?? 0) - plane[0] - plane[1] * cellX[i]! - plane[2] * cellY[i]!;
  };
  const difference = (i: number): number => {
    const off = cellSrc[i]!;
    const x = cellX[i]!;
    const y = cellY[i]!;
    const p0 = planes[0], p1 = planes[1], p2 = planes[2];
    const d0 = Math.abs((data[off] ?? 0) - p0[0] - p0[1] * x - p0[2] * y);
    const d1 = Math.abs((data[off + 1] ?? 0) - p1[0] - p1[1] * x - p1[2] * y);
    const d2 = Math.abs((data[off + 2] ?? 0) - p2[0] - p2[1] * x - p2[2] * y);
    return d0 >= d1 ? (d0 >= d2 ? d0 : d2) : (d1 >= d2 ? d1 : d2);
  };

  /** Fits the surroundings as a tilted plane that ignores the minority on the rim; returns its noise. */
  const fitRim = (count: number): number => {
    for (let c = 0; c < 3; c += 1) {
      for (let k = 0; k < count; k += 1) scratch[k] = data[sourceIndex(rim[k]!) + c] ?? 0;
      planes[c] = [median(scratch, count), 0, 0];
    }
    let noise = 0;
    for (let pass = 0; ; pass += 1) {
      for (let k = 0; k < count; k += 1) scratch[k] = difference(rim[k]!);
      const weights = scratch.slice(0, count);
      const last = noise;
      noise = median(scratch, count) * 1.2;
      if (pass === 4 || (pass > 1 && Math.abs(last - noise) < noise * 0.03)) break;
      const cut = Math.max(3, noise * 3);
      let s = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0;
      const right = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      for (let k = 0; k < count; k += 1) {
        const u = weights[k]! / cut;
        if (u >= 1) continue;
        const w = (1 - u * u) ** 2;
        const i = rim[k]!;
        const x = (i % side) - cx;
        const y = Math.floor(i / side) - cy;
        s += w; sx += w * x; sy += w * y; sxx += w * x * x; sxy += w * x * y; syy += w * y * y;
        for (let c = 0; c < 3; c += 1) {
          const value = w * (data[sourceIndex(i) + c] ?? 0);
          right[c]![0]! += value; right[c]![1]! += value * x; right[c]![2]! += value * y;
        }
      }
      const a = sxx * syy - sxy * sxy;
      const b = sxy * sy - sx * syy;
      const e = sx * sxy - sxx * sy;
      const det = s * a + sx * b + sy * e;
      if (!(det > 1e-6 * s * sxx * syy)) break;
      for (let c = 0; c < 3; c += 1) {
        const [r0, r1, r2] = right[c] as Plane;
        planes[c] = [
          (a * r0 + b * r1 + e * r2) / det,
          (b * r0 + (s * syy - sy * sy) * r1 + (sx * sy - s * sxy) * r2) / det,
          (e * r0 + (sx * sy - s * sxy) * r1 + (s * sxx - sx * sx) * r2) / det,
        ];
      }
    }
    return noise;
  };

  /** The band just outside the rim must carry on as the rim does; on the slope of a soft spot it does not. */
  const staysCalm = (from: number, noise: number, threshold: number): boolean => {
    const count = collect(from, from + band);
    if (count < 8) return false;
    for (let c = 0; c < 3; c += 1) {
      let inside = 0;
      for (let k = 0; k < count; k += 1) if (difference(rim[k]!) <= threshold) scratch[inside++] = residual(rim[k]!, c);
      if (inside < count * 0.55 || Math.abs(median(scratch, inside)) > Math.max(1.5, noise * 0.5)) return false;
    }
    if (noise < 3) return true;
    // A rim half on the spot and half off it takes a steep slope that fits neither; the band outside it then fits far better by itself.
    const fitted = [...planes] as typeof planes;
    const outside = fitRim(count);
    [planes[0], planes[1], planes[2]] = fitted;
    return outside > noise * 0.6;
  };

  const enum Shape { None, Spot, Touched }
  const shapes = new Uint8Array(total);
  const visited = new Uint8Array(total);
  const stack = new Int32Array(total);
  /**
   * Around the brush a soft spot grows fainter from the start and all the way out. A button or a letter with a speck
   * on it keeps its tone up to its rim.
   */
  const fadesOutward = (size: number, far: number): boolean => {
    const quarter = (far - radius) / 4;
    const sum = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    const count = [0, 0, 0];
    for (let n = 0; n < size; n += 1) {
      const d = distance[stack[n]!]!;
      if (d < radius) continue;
      const part = Math.min(2, Math.floor((d - radius) / quarter));
      for (let c = 0; c < 3; c += 1) sum[part]![c]! += residual(stack[n]!, c, photo.data);
      count[part]! += 1;
    }
    // All the way round, not a shape that leaves the brush on one side.
    const middle = radius + quarter * 2;
    if (count[0]! + count[1]! < Math.PI * (middle * middle - radius * radius) * 0.85 || count.includes(0)) return false;
    const [first, second, outer] = sum.map((off, part) => Math.max(...off.map(Math.abs)) / count[part]!);
    return first! > second! * 1.15 && second! > outer! * 1.4;
  };
  const step = Math.max(1.5, radius * 0.15);
  let spotSize = 0;
  let spotReach = 0;
  let touched = false;
  for (let ring = radius; ring <= reach && spotSize === 0; ring += step) {
    const count = collect(ring, ring + band);
    if (count < 8) continue;
    const noise = fitRim(count);
    const threshold = Math.max(MIN_DIFFERENCE, noise * 3.5);
    // Nothing can stand out from surroundings this rough.
    if (threshold > 180) return null;
    let odd = 0;
    for (let k = 0; k < count; k += 1) if (difference(rim[k]!) > threshold) odd += 1;
    if (odd > count * 0.4 || !staysCalm(ring + band, noise, threshold)) continue;

    visited.fill(0);
    shapes.fill(Shape.None);
    touched = false;
    let runsOn = false;
    for (let k = 0; k < endOf(radius + 1.5); k += 1) {
      const start = outward[k]!;
      if (visited[start] || distance[start]! >= radius + 1.5 || difference(start) <= threshold) continue;
      let size = 0;
      let next = 0;
      let under = 0;
      let peak = 0;
      let far = 0;
      let closed = true;
      stack[size++] = start;
      visited[start] = 1;
      while (next < size) {
        const i = stack[next++]!;
        const d = distance[i]!;
        if (d < radius + 0.5) under += 1;
        if (d >= ring + 1) { closed = false; continue; }
        far = Math.max(far, d);
        peak = Math.max(peak, difference(i));
        const x = i % side;
        const y = Math.floor(i / side);
        for (let oy = -1; oy <= 1; oy += 1) for (let ox = -1; ox <= 1; ox += 1) {
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || ny < 0 || nx >= side || ny >= side) continue;
          const n = ny * side + nx;
          if (visited[n] || distance[n] === Infinity || difference(n) <= threshold) continue;
          visited[n] = 1;
          stack[size++] = n;
        }
      }
      if (!closed) { runsOn = true; continue; }
      if (size < 3 || peak < threshold * 1.4) continue;
      const shape = under >= size * MIN_SHARE || fadesOutward(size, far) ? Shape.Spot : Shape.Touched;
      if (shape === Shape.Spot) {
        spotSize += size;
        spotReach = Math.max(spotReach, far);
      } else touched = true;
      for (let n = 0; n < size; n += 1) shapes[stack[n]!] = shape;
    }
    if (touched && !runsOn) break;
  }
  // A spot well inside the brush is repaired whole without help.
  let grows = spotSize > 0 && spotReach > radius * FULL_SHARE - 0.5;
  if (!grows && !touched) return null;

  // The soft edge of a spot fades below what can be told from its surroundings, so go a little past it.
  const margin = Math.max(2, Math.min(softness ? 9 : 5, Math.sqrt(spotSize / Math.PI) * (softness ? 0.25 : 0.15)));
  let aimed = false;
  if (grows && !fits(Math.max(radius, spotReach + margin + 1))) {
    grows = false;
    aimed = true;
    touched = true;
    for (let i = 0; i < total; i += 1) if (shapes[i] === Shape.Spot) shapes[i] = Shape.Touched;
  }
  const coverage = new Float32Array(total);
  const touches = new Uint8Array(total);
  let outer = radius;
  for (let i = 0; i < total; i += 1) {
    const shape = shapes[i];
    if (!shape || (shape === Shape.Spot && !grows)) continue;
    const x = i % side;
    const y = Math.floor(i / side);
    const pad = shape === Shape.Spot ? Math.ceil(margin) : 2;
    for (let oy = -pad; oy <= pad; oy += 1) for (let ox = -pad; ox <= pad; ox += 1) {
      // What is seen ends here: one column further is the far side of the next row.
      if (x + ox < 0 || x + ox >= side) continue;
      const n = (y + oy) * side + x + ox;
      if (distance[n] === undefined || distance[n] === Infinity) continue;
      if (shape === Shape.Touched) { touches[n] = 1; continue; }
      const weight = Math.min(1, margin + 1 - Math.hypot(ox, oy));
      if (weight <= coverage[n]!) continue;
      coverage[n] = weight;
      outer = Math.max(outer, Math.hypot(x + ox + 0.5 - cx, y + oy + 0.5 - cy) + 0.5);
    }
  }
  const at = (x: number, y: number) => {
    const px = Math.floor(x) - left;
    const py = Math.floor(y) - top;
    return px < 0 || py < 0 || px >= side || py >= side ? -1 : py * side + px;
  };
  return {
    radius: outer,
    coverageAt: (x, y) => coverage[at(x, y)] ?? 0,
    touchesAt: (x, y) => touches[at(x, y)] === 1,
    calmAt: (x, y, channel) => {
      const [level, slopeX, slopeY] = planes[channel]!;
      return level + slopeX * (x - center.x) + slopeY * (y - center.y);
    },
    aimed,
    withoutTouched: (seen, { x: fromX, y: fromY, scale }) => {
      if (!touched) return seen;
      const pixels = new Uint8ClampedArray(seen.data);
      const x1 = Math.min(seen.width, Math.ceil((left + side - fromX) / scale));
      const y1 = Math.min(seen.height, Math.ceil((top + side - fromY) / scale));
      for (let y = Math.max(0, Math.floor((top - fromY) / scale)); y < y1; y += 1) {
        for (let x = Math.max(0, Math.floor((left - fromX) / scale)); x < x1; x += 1) {
          const px = Math.floor(fromX + (x + 0.5) * scale) - left;
          const py = Math.floor(fromY + (y + 0.5) * scale) - top;
          if (px < 0 || py < 0 || px >= side || py >= side || !touches[py * side + px]) continue;
          const to = (y * seen.width + x) * 4;
          for (let c = 0; c < 3; c += 1) {
            const [level, slopeX, slopeY] = planes[c]!;
            pixels[to + c] = level + slopeX * (px - cx) + slopeY * (py - cy);
          }
          // Seen when the brush's own rim is compared, refused as a source: the search copies solid pixels only.
          pixels[to + 3] = 254;
        }
      }
      return { width: seen.width, height: seen.height, data: pixels };
    },
  };
}

/**
 * `destination` with the rim pixels that would tint the repair replaced by what
 * the calm rest of the rim predicts there. Those are the shapes the brush only
 * touches, and a line or crease that crosses the rim where the source has none.
 */
export function calmHealRim(
  source: ArrayLike<number>,
  destination: ArrayLike<number>,
  holes: Uint8Array,
  width: number,
  height: number,
  spot: Pick<SpotUnderBrush, 'touchesAt' | 'calmAt' | 'aimed'>,
  /** A source the person set says by its colour whether they want the shape or its surroundings here. */
  sourceIsChosen = false,
): ArrayLike<number> {
  const { touchesAt } = spot;
  const rim: number[] = [];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x;
    if (holes[i] || (destination[i * 4 + 3] ?? 0) === 0) continue;
    if ((x > 0 && holes[i - 1]) || (x + 1 < width && holes[i + 1]) || (y > 0 && holes[i - width]) || (y + 1 < height && holes[i + width])) rim.push(i);
  }
  if (rim.length < 8) return destination;
  const correction = (i: number, c: number) => (destination[i * 4 + c] ?? 0) - (source[i * 4 + c] ?? 0);
  const known = rim.filter((i) => !touchesAt(i % width, Math.floor(i / width)));
  if (known.length < rim.length * 0.3) {
    // With hardly any calm rim the brush lies on the shape itself. Unless it was aimed at that shape, it may be on a
    // speck on a button: keep the shape's own colour. Else aim at the surroundings' colour, against the source's local
    // average so that its grain is kept.
    let toShape = 0;
    let toSurroundings = 0;
    for (const i of rim) for (let c = 0; c < 3; c += 1) {
      toShape += correction(i, c) / rim.length;
      toSurroundings += (spot.calmAt(i % width, Math.floor(i / width), c) - (source[i * 4 + c] ?? 0)) / rim.length;
    }
    if (!(sourceIsChosen ? Math.abs(toSurroundings) < Math.abs(toShape) : spot.aimed)) return destination;
    const calm = Uint8ClampedArray.from(destination);
    for (const i of rim) {
      const x = i % width;
      const y = Math.floor(i / width);
      if (!touchesAt(x, y)) continue;
      for (let c = 0; c < 3; c += 1) {
        let sum = 0;
        let count = 0;
        for (let sy = Math.max(0, y - 3); sy <= Math.min(height - 1, y + 3); sy += 1) {
          for (let sx = Math.max(0, x - 3); sx <= Math.min(width - 1, x + 3); sx += 1) { sum += source[(sy * width + sx) * 4 + c] ?? 0; count += 1; }
        }
        calm[i * 4 + c] = (source[i * 4 + c] ?? 0) + spot.calmAt(x, y, c) - sum / count;
      }
    }
    return calm;
  }
  const values = new Float32Array(rim.length);
  const middle = [0, 1, 2].map((c) => {
    known.forEach((i, k) => { values[k] = correction(i, c); });
    return median(values, known.length);
  });
  const off = (i: number) => Math.max(...middle.map((value, c) => Math.abs(correction(i, c) - value)));
  known.forEach((i, k) => { values[k] = off(i); });
  const threshold = Math.max(10, median(values, known.length) * 5);
  let bad = rim.filter((i) => off(i) > threshold);
  const crossing = bad.length - (rim.length - known.length);
  if (crossing > known.length * 0.2) bad = [];
  const out = new Set<number>(rim.filter((i) => touchesAt(i % width, Math.floor(i / width))));
  for (const i of bad) for (const n of [i, i - 1, i + 1, i - width, i + width, i - width - 1, i - width + 1, i + width - 1, i + width + 1]) out.add(n);
  if (out.size === 0) return destination;
  const calm = Uint8ClampedArray.from(destination);
  const kept = rim.filter((i) => !out.has(i));
  for (const i of rim) {
    if (!out.has(i)) continue;
    const x = i % width;
    const y = Math.floor(i / width);
    // Nearest calm rim pixels count most, so a slow change of light carries on across the gap.
    const sum = [0, 0, 0];
    let weights = 0;
    for (const k of kept) {
      const w = 1 / ((k % width - x) ** 2 + (Math.floor(k / width) - y) ** 2);
      weights += w;
      for (let c = 0; c < 3; c += 1) sum[c]! += w * correction(k, c);
    }
    if (weights === 0) return destination;
    for (let c = 0; c < 3; c += 1) calm[i * 4 + c] = (source[i * 4 + c] ?? 0) + sum[c]! / weights;
  }
  return calm;
}

/**
 * Keeps a repair within the tones that its source and its surroundings show. Where a dot, a glint or the scratch
 * itself lies on the source's rim, the solve takes its full difference off the repair: dark red blotches on a red dress.
 */
export function keepToSeenTones(healed: Uint8ClampedArray, source: ArrayLike<number>, destination: ArrayLike<number>, holes: Uint8Array): void {
  for (let c = 0; c < 3; c += 1) {
    const seen = new Int32Array(256);
    let count = 0;
    for (let i = 0; i < holes.length; i += 1) {
      if (holes[i] || (destination[i * 4 + 3] ?? 0) === 0) continue;
      seen[destination[i * 4 + c]!]! += 1;
      count += 1;
    }
    if (count < 8) return;
    // The few darkest and lightest pixels are grain, or the flaw where it leaves the brush.
    const few = count * 0.01;
    let low = 0;
    for (let sum = seen[0]!; sum <= few; sum += seen[low]!) low += 1;
    let high = 255;
    for (let sum = seen[255]!; sum <= few; sum += seen[high]!) high -= 1;
    for (let i = 0; i < holes.length; i += 1) {
      if (!holes[i]) continue;
      const own = source[i * 4 + c]!;
      const value = healed[i * 4 + c]!;
      if (value < low && value < own) healed[i * 4 + c] = Math.min(low, own);
      else if (value > high && value > own) healed[i * 4 + c] = Math.max(high, own);
    }
  }
}
