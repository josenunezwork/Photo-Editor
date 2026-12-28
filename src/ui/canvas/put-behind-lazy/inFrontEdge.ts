import { srgbToLinear } from '@/lib/color/color';
import type { HairMap } from '@/lib/selection/hairMap';
import { keepStrands } from '@/lib/selection/softStrands';
import { openGaps } from '@/lib/selection/strandEdge';

/**
 * The outline of the thing that stands in front, read anew from the photo. What finds the thing gives a good shape with a
 * coarse outline: a strip of the old ground shows round it, or the hair is cut off. Here every pixel near the outline is
 * taken as a mix of a colour of the thing and a colour of the ground, both met on straight lines from that pixel, and gets
 * the share of the best pair (after Gastal and Oliveira, "Shared Sampling for Real-Time Alpha Matting", 2010).
 */

export interface EdgePhoto { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
/** Three linear channels, 0 to 1. */
export type LinearColor = readonly [number, number, number];
/** An outline to be read anew. */
export interface EdgeToRead {
  readonly mask: Float32Array;
  readonly photo: EdgePhoto;
  readonly letters: LinearColor | null;
  /** Read twice: the second time from the first answer, which leaves less of the old ground between hairs. */
  readonly twice: boolean;
  /** Where the people model saw hair. */
  readonly hair?: HairMap | null;
}

export const LINEAR = /* @__PURE__ */ Float32Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));
/** How much a neighbour counts whose three channels lie this many levels off, added up. */
const ALIKE = /* @__PURE__ */ Float64Array.from({ length: 766 }, (_, change) => Math.exp(-change / 24));
const GROUND = 0, THING = 1, OPEN = 2;
/** The outline may be off by this share of the photo's long side. */
const REACH = 0.0048;
/** How far past that a strip of ground may lie inside the shape, and a hair outside it, in reaches. */
const STRIP = 4, HAIR = 4;
/** Directions looked in from a pixel, turned from one pixel to the next. */
const RAYS = 4, TURNS = 9;

/** City-block steps to the nearest pixel whose `solid` is `target`, at most `most`. */
export function stepsTo(solid: Uint8Array, target: 0 | 1, width: number, height: number, most: number): Uint8Array {
  const steps = new Uint8Array(solid.length);
  for (let i = 0; i < steps.length; i += 1) steps[i] = solid[i] === target ? 0 : most;
  const pass = (from: number, to: number, by: number) => {
    for (let y = from; y !== to; y += by) {
      const start = by > 0 ? 0 : width - 1, stop = by > 0 ? width : -1;
      for (let x = start; x !== stop; x += by) {
        const i = y * width + x;
        let least = steps[i]!;
        if (least === 0) continue;
        if (y !== from) least = Math.min(least, steps[i - by * width]! + 1);
        if (x !== start) least = Math.min(least, steps[i - by]! + 1);
        steps[i] = least;
      }
    }
  };
  pass(0, height, 1);
  pass(height - 1, -1, -1);
  return steps;
}

/** Mean colour and spread of the pixels `take` names, over the surroundings of each cell: r, g, b, spread, or a weight of 0. */
function surroundings(rgb: Uint8Array | Uint8ClampedArray, width: number, height: number, cell: number, around: number, take: (i: number) => boolean) {
  const gw = Math.ceil(width / cell), gh = Math.ceil(height / cell);
  let sums = new Float64Array(gw * gh * 5);
  for (let y = 0; y < height; y += 2) for (let x = 0; x < width; x += 2) {
    const i = y * width + x;
    if (!take(i)) continue;
    const at = (Math.floor(y / cell) * gw + Math.floor(x / cell)) * 5, r = rgb[i * 4]! / 255, g = rgb[i * 4 + 1]! / 255, b = rgb[i * 4 + 2]! / 255;
    sums[at]! += 1; sums[at + 1]! += r; sums[at + 2]! += g; sums[at + 3]! += b; sums[at + 4]! += r * r + g * g + b * b;
  }
  for (const [lines, length, step, next] of [[gh, gw, 1, gw], [gw, gh, gw, 1]] as const) {
    const out = new Float64Array(sums.length);
    for (let line = 0; line < lines; line += 1) for (let k = 0; k < length; k += 1) for (let n = Math.max(0, k - around); n <= Math.min(length - 1, k + around); n += 1) {
      const to = (line * next + k * step) * 5, from = (line * next + n * step) * 5;
      for (let c = 0; c < 5; c += 1) out[to + c]! += sums[from + c]!;
    }
    sums = out;
  }
  const stats = new Float32Array(gw * gh * 5);
  for (let at = 0; at < sums.length; at += 5) {
    const n = sums[at]!;
    if (n < 6) continue;
    const r = sums[at + 1]! / n, g = sums[at + 2]! / n, b = sums[at + 3]! / n;
    stats.set([n, r, g, b, Math.sqrt(Math.max(0, sums[at + 4]! / n - r * r - g * g - b * b))], at);
  }
  return { stats, at: (x: number, y: number) => (Math.floor(y / cell) * gw + Math.floor(x / cell)) * 5 };
}

const distance = (rgb: Uint8Array | Uint8ClampedArray, i: number, stats: Float32Array, at: number) =>
  Math.hypot(rgb[i * 4]! / 255 - stats[at + 1]!, rgb[i * 4 + 1]! / 255 - stats[at + 2]!, rgb[i * 4 + 2]! / 255 - stats[at + 3]!);

/**
 * Which pixels are surely the thing, surely ground, or open; and for the open ones how much the found shape is held to
 * (`hold`: more, the further from its outline) and how far the two sides' colours can be told apart there (`tells`).
 */
function sortPixels(rgb: Uint8Array | Uint8ClampedArray, solid: Uint8Array, width: number, height: number, reach: number) {
  const far = Math.min(255, reach * 8);
  const inside = stepsTo(solid, 0, width, height, far), outside = stepsTo(solid, 1, width, height, far);
  const ground = surroundings(rgb, width, height, reach, 4, (i) => outside[i]! > reach && outside[i]! < far);
  const thing = surroundings(rgb, width, height, reach, 4, (i) => inside[i]! > reach);
  const kind = new Uint8Array(solid.length), unlike = new Uint8Array(solid.length);
  const hold = new Float32Array(solid.length), tells = new Float32Array(solid.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, depth = inside[i]!, off = outside[i]!;
    if (depth > reach * STRIP) { kind[i] = THING; continue; }
    if (off > reach * HAIR) continue;
    const at = ground.at(x, y), known = ground.stats[at]! > 0, both = known && thing.stats[at]! > 0;
    const toGround = known ? distance(rgb, i, ground.stats, at) : 0, toThing = both ? distance(rgb, i, thing.stats, at) : 0, spread = ground.stats[at + 4]!;
    const thingAt = thing.stats.subarray(at, at + 5), deep = Math.min(1, (solid[i] ? depth : off) / reach);
    const between = both ? Math.hypot(thingAt[1]! - ground.stats[at + 1]!, thingAt[2]! - ground.stats[at + 2]!, thingAt[3]! - ground.stats[at + 3]!) : 1;
    tells[i] = Math.max(0, Math.min(1, (between / (spread + thingAt[4]! + 0.02) - 0.5) / 0.4));
    hold[i] = 0.02 + 0.2 * deep * deep;
    if (solid[i]) {
      const strip = both && toGround < 2 * spread + 0.04 && toThing > 2 * toGround;
      kind[i] = depth <= reach || strip ? OPEN : THING;
      if (strip) hold[i] = 0.02;
    }
    else if (off <= reach) kind[i] = OPEN;
    else if (both && spread < 0.12 && toGround > 4 * spread + 0.06 && toThing < toGround) unlike[i] = 1;
  }
  // Hair is thin; anything broad out there is another thing.
  const margin = 5;
  for (let y = margin; y < height - margin; y += 1) for (let x = margin; x < width - margin; x += 1) {
    const i = y * width + x;
    if (!unlike[i]) continue;
    let near = 0;
    for (let k = -margin; k <= margin; k += 1) near += unlike[i + k]! + unlike[i + k * width]! + unlike[i + k * (width + 1)]! + unlike[i + k * (width - 1)]!;
    if (near > 26) continue;
    for (let yy = -1; yy <= 1; yy += 1) for (let xx = -1; xx <= 1; xx += 1) {
      const p = i + yy * width + xx;
      if (!solid[p]) { kind[p] = OPEN; hold[p] = 0.02; }
    }
  }
  return { kind, hold, tells };
}

/** Clears what is not joined to the thing: a streak of ground that looked like hair. */
function dropLoose(covered: Float32Array, kind: Uint8Array, width: number, height: number): void {
  const joined = new Uint8Array(covered.length), queue: number[] = [];
  for (let i = 0; i < kind.length; i += 1) if (kind[i] === THING) { joined[i] = 1; queue.push(i); }
  for (let k = 0; k < queue.length; k += 1) {
    const i = queue[k]!, x = i % width;
    for (let dy = -width; dy <= width; dy += width) for (let dx = -1; dx <= 1; dx += 1) {
      const p = i + dy + dx;
      if (p < 0 || p >= joined.length || x + dx < 0 || x + dx >= width || joined[p] || covered[p]! < 0.2) continue;
      joined[p] = 1; queue.push(p);
    }
  }
  // The faint rim round what is joined stays.
  for (let i = 0; i < covered.length; i += 1) {
    if (joined[i] || covered[i] === 0) continue;
    const x = i % width, y = (i - x) / width;
    let beside = false;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2) && !beside; yy += 1) for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx += 1) if (joined[yy * width + xx]) { beside = true; break; }
    if (!beside) covered[i] = 0;
  }
}

/**
 * How much of each pixel the thing covers, 0 to 1, as large as the photo. `letters` is the colour that will stand behind:
 * a mask can hide the photo but not change its colour, so an outline pixel is hidden by as much as brings it nearest to
 * the thing's own colour over the letters, and the ground it still carries drops out.
 */
export async function edgeFromPhoto(mask: Float32Array, photo: EdgePhoto, letters: LinearColor | null, signal: AbortSignal, hair: HairMap | null = null): Promise<Float32Array> {
  const { width: fullWidth, height: fullHeight, data: full } = photo;
  if (full.length !== mask.length * 4) return mask;
  const reach = Math.max(3, Math.min(24, Math.round(Math.max(fullWidth, fullHeight) * REACH)));
  let left = fullWidth, right = -1, top = fullHeight, foot = -1;
  for (let y = 0; y < fullHeight; y += 1) for (let x = 0; x < fullWidth; x += 1) if (mask[y * fullWidth + x]! >= 0.5) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  if (right < 0) return mask;
  const pad = reach * 9;
  left = Math.max(0, left - pad); top = Math.max(0, top - pad); right = Math.min(fullWidth - 1, right + pad); foot = Math.min(fullHeight - 1, foot + pad);
  const width = right - left + 1, height = foot - top + 1;
  const solid = new Uint8Array(width * height), rgb = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const from = (y + top) * fullWidth + left;
    rgb.set(full.subarray(from * 4, (from + width) * 4), y * width * 4);
    for (let x = 0; x < width; x += 1) if (mask[from + x]! >= 0.5) solid[y * width + x] = 1;
  }
  const breathe = async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); signal.throwIfAborted(); };
  const { kind, hold, tells } = sortPixels(rgb, solid, width, height, reach);
  await breathe();

  const open: number[] = [];
  for (let i = 0; i < kind.length; i += 1) if (kind[i] === OPEN) open.push(i);
  const slot = new Int32Array(kind.length).fill(-1);
  open.forEach((i, at) => { slot[i] = at; });
  // Per open pixel: the thing's colour, the ground's, linear.
  const pairs = new Float32Array(open.length * 6), share = new Float32Array(open.length), trust = new Float32Array(open.length);
  const longest = reach * 7;
  const found = new Float32Array(RAYS * 2 * 4);
  let r = 0, g = 0, b = 0, rootR = 0, rootG = 0, rootB = 0;
  const lookAt = (i: number) => {
    r = LINEAR[rgb[i * 4]!]!; g = LINEAR[rgb[i * 4 + 1]!]!; b = LINEAR[rgb[i * 4 + 2]!]!;
    rootR = Math.sqrt(r); rootG = Math.sqrt(g); rootB = Math.sqrt(b);
  };
  /** How badly a pair explains the pixel (r, g, b); its share goes to `mixed`. */
  let mixed = 0, apart = 0;
  const misfit = (from: Float32Array, thing: number, ground: number): number => {
    const br = from[ground]!, bg = from[ground + 1]!, bb = from[ground + 2]!;
    const dr = from[thing]! - br, dg = from[thing + 1]! - bg, db = from[thing + 2]! - bb;
    apart = dr * dr + dg * dg + db * db;
    mixed = apart < 1e-5 ? 0.5 : Math.max(0, Math.min(1, ((r - br) * dr + (g - bg) * dg + (b - bb) * db) / apart));
    // Not Math.hypot, which takes many times as long: this runs a hundred million times on a large photo.
    const offR = rootR - Math.sqrt(br + mixed * dr), offG = rootG - Math.sqrt(bg + mixed * dg), offB = rootB - Math.sqrt(bb + mixed * db);
    return Math.sqrt(offR * offR + offG * offG + offB * offB);
  };
  const colorAt = (i: number, side: number, at: number, steps: number) => {
    let n = 0, sr = 0, sg = 0, sb = 0;
    const x = i % width, y = (i - x) / width;
    for (let yy = Math.max(0, y - 1); yy <= Math.min(height - 1, y + 1); yy += 1) for (let xx = Math.max(0, x - 1); xx <= Math.min(width - 1, x + 1); xx += 1) {
      const p = yy * width + xx;
      if (kind[p] !== side) continue;
      n += 1; sr += LINEAR[rgb[p * 4]!]!; sg += LINEAR[rgb[p * 4 + 1]!]!; sb += LINEAR[rgb[p * 4 + 2]!]!;
    }
    found[at] = sr / n; found[at + 1] = sg / n; found[at + 2] = sb / n; found[at + 3] = steps;
  };
  // So far no such pixel can be: a line skips what lies between.
  const toThing = stepsTo(kind, THING, width, height, 255), toGround = stepsTo(kind, GROUND, width, height, 255);
  const ways = Array.from({ length: RAYS * TURNS }, (_, at) => (Math.floor(at / TURNS) + (at % TURNS) / TURNS) * 2 * Math.PI / RAYS);
  const across = ways.map(Math.cos), down = ways.map(Math.sin);
  for (let at = 0; at < open.length; at += 1) {
    if (at % 40_000 === 39_999) await breathe();
    const i = open[at]!, x = i % width, y = (i - x) / width;
    lookAt(i);
    let things = 0, grounds = 0;
    const turn = (x % 3) + (y % 3) * 3;
    for (let ray = 0; ray < RAYS; ray += 1) {
      const dx = across[ray * TURNS + turn]!, dy = down[ray * TURNS + turn]!;
      let wantThing = true, wantGround = true, free = Math.min(toThing[i]!, toGround[i]!);
      // One step goes at most 1.4143 city blocks, and rounding at either end hides up to two.
      for (let step = Math.max(1, Math.ceil((free - 2) / 1.4143)); step <= longest && (wantThing || wantGround); step += Math.max(1, Math.ceil((free - 2) / 1.4143))) {
        const px = Math.round(x + dx * step), py = Math.round(y + dy * step);
        if (px < 0 || py < 0 || px >= width || py >= height) break;
        const p = py * width + px, side = kind[p]!;
        if (side === THING && wantThing) { wantThing = false; colorAt(p, THING, things * 4, step); things += 1; }
        else if (side === GROUND && wantGround) { wantGround = false; colorAt(p, GROUND, (RAYS + grounds) * 4, step); grounds += 1; }
        free = Math.min(wantThing ? toThing[p]! : 255, wantGround ? toGround[p]! : 255);
      }
    }
    let best = Infinity;
    const held = mask[(y + top) * fullWidth + x + left]!;
    share[at] = held;
    for (let f = 0; f < things; f += 1) for (let k = 0; k < grounds; k += 1) {
      const thing = f * 4, ground = (RAYS + k) * 4;
      const cost = misfit(found, thing, ground) + 0.0012 * (found[thing + 3]! + found[ground + 3]!) + hold[i]! * Math.abs(mixed - held);
      if (cost >= best) continue;
      best = cost; share[at] = mixed;
      for (let c = 0; c < 3; c += 1) { pairs[at * 6 + c] = found[thing + c]!; pairs[at * 6 + 3 + c] = found[ground + c]!; }
    }
    if (best < Infinity) trust[at] = 1;
  }
  await breathe();

  // A neighbour's pair may explain a pixel better than its own.
  const settled = new Float32Array(open.length), sure = new Float32Array(open.length), colors = new Float32Array(open.length * 3);
  const near: number[] = [];
  for (const yy of [-6, -3, -1, 0, 1, 3, 6]) for (const xx of [-6, -3, -1, 0, 1, 3, 6]) near.push(xx, yy);
  const own = new Float32Array(6);
  for (let at = 0; at < open.length; at += 1) {
    if (at % 40_000 === 39_999) await breathe();
    const i = open[at]!, x = i % width, y = (i - x) / width;
    lookAt(i);
    const held = mask[(y + top) * fullWidth + x + left]!;
    let c0 = Infinity, c1 = Infinity, c2 = Infinity, a0 = -1, a1 = -1, a2 = -1;
    for (let n = 0; n < near.length; n += 2) {
      const px = x + near[n]!, py = y + near[n + 1]!;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const other = slot[py * width + px]!;
      if (other < 0 || !trust[other]) continue;
      const cost = misfit(pairs, other * 6, other * 6 + 3) + 0.001 * (Math.abs(near[n]!) + Math.abs(near[n + 1]!)) + 0.03 * Math.abs(mixed - share[other]!) + hold[i]! * Math.abs(mixed - held);
      if (cost < c0) { c2 = c1; a2 = a1; c1 = c0; a1 = a0; c0 = cost; a0 = other; }
      else if (cost < c1) { c2 = c1; a2 = a1; c1 = cost; a1 = other; }
      else if (cost < c2) { c2 = cost; a2 = other; }
    }
    settled[at] = held;
    colors.set([r, g, b], at * 3);
    if (a0 < 0) continue;
    own.fill(0);
    const from = [a0, a1, a2].filter((other) => other >= 0);
    for (const other of from) for (let c = 0; c < 6; c += 1) own[c]! += pairs[other * 6 + c]! / from.length;
    const off = misfit(own, 0, 3);
    // Two colours that are nearly one say nothing about the share, nor does a pair that does not explain the pixel: a
    // highlight brighter than the wall behind it.
    const told = tells[i]! * Math.exp(-((off / 0.07) ** 2)) * Math.min(1, Math.max(0, (Math.sqrt(apart) - 0.02) / 0.06));
    settled[at] = held + told * (mixed - held);
    sure[at] = 0.05 + told * Math.exp(-off * 18);
    if (told > 0.5 && mixed < 0.98) colors.set(own.subarray(0, 3), at * 3);
  }
  await breathe();

  const covered = new Float32Array(kind.length);
  for (let i = 0; i < kind.length; i += 1) {
    const at = slot[i]!;
    if (at < 0) { covered[i] = kind[i]!; continue; }
    const x = i % width, y = (i - x) / width;
    // Neighbours of the same colour share their answer, the surer ones count more.
    let sum = 0, weights = 0;
    for (let yy = Math.max(0, y - 2); yy <= Math.min(height - 1, y + 2); yy += 1) for (let xx = Math.max(0, x - 2); xx <= Math.min(width - 1, x + 2); xx += 1) {
      const p = yy * width + xx, other = slot[p]!;
      const change = Math.abs(rgb[p * 4]! - rgb[i * 4]!) + Math.abs(rgb[p * 4 + 1]! - rgb[i * 4 + 1]!) + Math.abs(rgb[p * 4 + 2]! - rgb[i * 4 + 2]!);
      const weight = (p === i ? 2 : 1) * (other < 0 ? 1 : sure[other]!) * ALIKE[change]!;
      sum += weight * (other < 0 ? kind[p]! : settled[other]!); weights += weight;
    }
    const value = weights > 0 ? sum / weights : settled[at]!;
    covered[i] = value < 0.03 ? 0 : value > 0.97 ? 1 : value;
  }
  dropLoose(covered, kind, width, height);
  await breathe();
  // The gaps between strands, and the ground that shows through them.
  const bytes = new Uint8Array(covered.length);
  for (let i = 0; i < covered.length; i += 1) bytes[i] = Math.round(covered[i]! * 255);
  const strands = openGaps(bytes, { width, height, data: rgb });
  for (let i = 0; i < covered.length; i += 1) covered[i] = Math.min(covered[i]!, strands[i]! / 255);
  await breathe();
  // Single hairs, told on the whole photo: how fine a hair is goes by its size.
  const drawn = new Uint8Array(mask.length);
  for (let y = 0, i = 0; y < height; y += 1) for (let x = 0, to = (y + top) * fullWidth + left; x < width; x += 1, i += 1, to += 1) drawn[to] = Math.round(covered[i]! * 255);
  const single = keepStrands(drawn, photo, hair);
  if (single !== drawn) for (let y = 0, i = 0; y < height; y += 1) for (let x = 0, to = (y + top) * fullWidth + left; x < width; x += 1, i += 1, to += 1) if (single[to] !== drawn[to]) covered[i] = single[to]! / 255;
  await breathe();

  const out = new Float32Array(mask.length);
  for (let i = 0; i < kind.length; i += 1) {
    let value = covered[i]!;
    if (value === 0) continue;
    const at = slot[i]!;
    if (letters && value < 1 && at >= 0) {
      let along = 0, whole = 0;
      for (let c = 0; c < 3; c += 1) {
        const step = LINEAR[rgb[i * 4 + c]!]! - letters[c]!;
        along += (colors[at * 3 + c]! - letters[c]!) * step; whole += step * step;
      }
      // Where the photo has the letters' colour the share changes nothing.
      if (whole > 0.002) value = Math.max(value * value, Math.min(Math.sqrt(value), value * along / whole));
    }
    const x = i % width, to = ((i - x) / width + top) * fullWidth + x + left;
    out[to] = value;
  }
  return out;
}
