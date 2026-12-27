// A second, closer look at a thing that was found on the coarse grid of the whole photo. There its ground is the whole
// photo's rim, so the lit side of a mug goes to the window behind it, and a spoon's handle to the shade of the table.
// Here only the ground right round the thing counts: both sides are described by their own colors, those of the ground
// with the place they were seen at, and the photo's edges settle where one ends and the other begins.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }
/** What was found, 255 inside and 0 outside, on a grid laid over the whole photo. */
export interface CoarseThing { readonly width: number; readonly height: number; readonly seed: Uint8Array }

/** Longest side of the closer grid, and the ground kept round the thing, as a share of its size and at least of the photo's. */
const GRID = 400, ROOM = 0.35, LEAST_ROOM = 0.04;
/** Colors each side is described by, rounds of sorting them, and the least spread of one, in steps of lightness. */
const COLORS = 12, SORTS = 8, SPREAD = 3;
/** How much the width of the window counts beside a step of lightness when the ground's colors are told by their place. */
const PLACE = 45;
/** Times both sides are described anew, rounds of settling each time, a cell's own word beside its neighbors', and the most it may say. */
const LOOKS = 2, ROUNDS = 90, OWN_WORD = 0.09, MOST_TOLD = 6;
/** What the coarse look says of a cell well inside or well outside it, and how far off that is, as a share of the thing's size. */
const BEFORE = 4, WELL = 0.15;
/** The darkest shade a ground takes, how far its hue may drift in it, and the least word against such a cell. */
const DARKEST = 0.15, SAME_HUE = 5, SHADE = 3;
/** How evenly colored a patch is, its least size in cells. */
const EVEN = 120, CRUMB = 40;
/** A patch joins the thing when its line to it is at most this share of its line to the rest, which is a plain edge, when they touch along this many cells, and when it is no more than this share of the thing. */
const PART_LINE = 0.78, PLAIN_EDGE = 10, LEAST_HELD = 5, MOST_PART = 0.6;
/** Depth inside the coarse thing, as a share of its size, from which a cell is surely the thing's. */
const SURE = 0.12;
/** The closer look is taken when it keeps this share of the coarse thing, and is no more than this many times as large. */
const KEEPS = 0.8, GROWS = 2.2;
/** How much more room is taken where a part of the thing runs out of the window. */
const WIDER = 3.5;
/** In a ring: times both sides are described anew, the least share of the largest piece that a piece of the thing has, and the least share of a patch that lies in the ring. */
const RING_LOOKS = 4, PIECE = 0.05, IN_RING = 0.9;
/** How unlike the ground outside the ring a patch of the thing is at least. */
const UNLIKE = 6;
/** The thing falls short of its ring where this share of the ring is left free; a patch with at least this plain an edge fills it when it brings the thing this much nearer. */
const SHORT = 0.1, CLEAR_EDGE = 15, NEARER = 0.05;

/** Lightness and the two hues of a color, in steps that look alike. */
function lab(r: number, g: number, b: number, out: Float32Array, at: number): void {
  const line = (v: number): number => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const lr = line(r), lg = line(g), lb = line(b), root = (t: number): number => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
  const x = root((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047), y = root(0.2126 * lr + 0.7152 * lg + 0.0722 * lb), z = root((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883);
  out[at] = 116 * y - 16; out[at + 1] = 500 * (x - y); out[at + 2] = 200 * (y - z);
}

/** The colors of some cells as a few means with one over their spread. `dims` is 5 where the place counts as well. */
interface Palette { readonly dims: number; readonly mean: Float32Array; readonly spread: Float32Array; readonly weight: Float32Array; /** What a cell is from each color at the least: rare and wide ones are further off. */ readonly base: Float32Array }
function paletteOf(cells: readonly number[], look: Float32Array, dims: number): Palette {
  const mean = new Float32Array(COLORS * dims), spread = new Float32Array(COLORS * dims).fill(SPREAD * SPREAD), weight = new Float32Array(COLORS), step = Math.max(1, Math.floor(cells.length / 6000));
  const some = cells.filter((_, k) => k % step === 0), own = new Uint8Array(some.length);
  // Started from evenly spaced cells in the order of their lightness, so that the answer is the same every time.
  const order = some.slice().sort((a, b) => look[a * 5]! - look[b * 5]!);
  for (let c = 0; c < COLORS; c += 1) for (let d = 0; d < dims; d += 1) mean[c * dims + d] = look[order[Math.floor((c + 0.5) / COLORS * order.length)]! * 5 + d]!;
  for (let round = 0; round < SORTS; round += 1) {
    const sum = new Float64Array(COLORS * dims), count = new Float64Array(COLORS);
    some.forEach((i, k) => {
      let best = Infinity, at = 0;
      for (let c = 0; c < COLORS; c += 1) { let far = 0; for (let d = 0; d < dims; d += 1) far += (look[i * 5 + d]! - mean[c * dims + d]!) ** 2; if (far < best) { best = far; at = c; } }
      own[k] = at; count[at]! += 1;
      for (let d = 0; d < dims; d += 1) sum[at * dims + d]! += look[i * 5 + d]!;
    });
    for (let c = 0; c < COLORS; c += 1) if (count[c]) for (let d = 0; d < dims; d += 1) mean[c * dims + d] = sum[c * dims + d]! / count[c]!;
  }
  const count = new Float64Array(COLORS), square = new Float64Array(COLORS * dims);
  some.forEach((i, k) => { const c = own[k]!; count[c]! += 1; for (let d = 0; d < dims; d += 1) square[c * dims + d]! += (look[i * 5 + d]! - mean[c * dims + d]!) ** 2; });
  for (let c = 0; c < COLORS; c += 1) { weight[c] = count[c]! / Math.max(1, some.length); for (let d = 0; d < dims; d += 1) spread[c * dims + d]! += square[c * dims + d]! / Math.max(1, count[c]!); }
  // The place says which colors are near, but is no color itself: its own spread costs nothing.
  const base = weight.map((share, c) => { let far = share ? -2 * Math.log(share) : Infinity; for (let d = 0; d < 3; d += 1) far += Math.log(spread[c * dims + d]!); return far; });
  return { dims, mean, spread: spread.map(v => 1 / v), weight, base };
}
/** How unlike a palette a cell is: 0 and less where it is one of its colors, more the further it lies from all of them. */
function unlike({ base, dims, mean, spread }: Palette, look: Float32Array, i: number): number {
  let best = Infinity;
  for (let c = 0; c < COLORS; c += 1) {
    let far = base[c]!;
    for (let d = 0; d < dims && far < best; d += 1) { const off = look[i * 5 + d]! - mean[c * dims + d]!; far += off * off * spread[c * dims + d]!; }
    if (far < best) best = far;
  }
  return best / 2;
}

/** Whether a cell is one of the ground's colors in less light: darker, and of its hue, which pales as the light goes. */
function isShade({ dims, mean, weight }: Palette, look: Float32Array, i: number): boolean {
  for (let c = 0; c < COLORS; c += 1) {
    const at = c * dims, light = (look[i * 5]! + 6) / (mean[at]! + 6);
    if (weight[c]! < 0.02 || light > 1.02 || light < DARKEST || Math.hypot(look[i * 5 + 3]! - mean[at + 3]!, look[i * 5 + 4]! - mean[at + 4]!) > PLACE * 0.5) continue;
    // Shade may keep the whole of its hue or lose some of it with the light.
    const a = mean[at + 1]!, b = mean[at + 2]!, k = Math.max(light * 0.7, Math.min(1.15, (look[i * 5 + 1]! * a + look[i * 5 + 2]! * b) / Math.max(1, a * a + b * b)));
    if (Math.hypot(look[i * 5 + 1]! - a * k, look[i * 5 + 2]! - b * k) <= SAME_HUE) return true;
  }
  return false;
}

/** How many cells each cell of `on` lies inside it, up to `most`; the window's rim is no outside. */
function depthIn(on: Uint8Array, w: number, h: number, most: number): Uint16Array {
  const deep = Uint16Array.from(on, v => v ? most : 0);
  for (let i = 0; i < w * h; i += 1) if (deep[i]) deep[i] = Math.min(deep[i]!, 1 + Math.min(i % w ? deep[i - 1]! : most, i >= w ? deep[i - w]! : most));
  for (let i = w * h - 1; i >= 0; i -= 1) if (deep[i]) deep[i] = Math.min(deep[i]!, 1 + Math.min(i % w < w - 1 ? deep[i + 1]! : most, i < w * (h - 1) ? deep[i + w]! : most));
  return deep;
}

/** The cells joined to `start` where `on` is set. */
function joinedTo(starts: readonly number[], on: (i: number) => boolean, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h), cells = starts.filter(on);
  for (const i of cells) out[i] = 1;
  for (let k = 0; k < cells.length; k += 1) {
    const i = cells[k]!, x = i % w;
    for (const [j, inside] of [[i - 1, x > 0], [i + 1, x < w - 1], [i - w, i >= w], [i + w, i < w * (h - 1)]] as const) if (inside && !out[j] && on(j)) { out[j] = 1; cells.push(j); }
  }
  return out;
}

/** The pieces of `on` that are at least a small share of the largest. */
function largeParts(on: (i: number) => boolean, w: number, h: number): Uint8Array {
  const seen = new Uint8Array(w * h), parts: number[][] = [];
  for (let i = 0; i < w * h; i += 1) if (!seen[i] && on(i)) {
    const part: number[] = [];
    joinedTo([i], j => !seen[j] && on(j), w, h).forEach((v, j) => { if (v) part.push(j); });
    for (const j of part) seen[j] = 1;
    parts.push(part);
  }
  const least = parts.reduce((most, part) => Math.max(most, part.length), 0) * PIECE, out = new Uint8Array(w * h);
  for (const part of parts) if (part.length >= least) for (const i of part) out[i] = 1;
  return out;
}

/** The even patches of the window: neighbors joined while they differ no more than each patch does inside, given its size. */
function patchesOf(look: Float32Array, w: number, h: number): Int32Array {
  const n = w * h, root = Int32Array.from({ length: n }, (_, i) => i), size = new Int32Array(n).fill(1), inner = new Float32Array(n);
  const find = (i: number): number => { let r = i; while (root[r] !== r) r = root[r]!; while (root[i] !== r) { const next = root[i]!; root[i] = r; i = next; } return r; };
  const step = (i: number, j: number): number => Math.hypot(look[i * 5]! - look[j * 5]!, look[i * 5 + 1]! - look[j * 5 + 1]!, look[i * 5 + 2]! - look[j * 5 + 2]!);
  const buckets: number[][] = Array.from({ length: 1024 }, () => []);
  for (let i = 0; i < n; i += 1) { if (i % w < w - 1) buckets[Math.min(1023, Math.floor(step(i, i + 1) * 16))]!.push(i * 2); if (i < n - w) buckets[Math.min(1023, Math.floor(step(i, i + w) * 16))]!.push(i * 2 + 1); }
  const join = (a: number, b: number, d: number): void => { const [to, from] = size[a]! >= size[b]! ? [a, b] : [b, a]; root[from] = to; size[to]! += size[from]!; inner[to] = d; };
  buckets.forEach((edges, k) => { for (const e of edges) {
    const i = e >> 1, a = find(i), b = find(e & 1 ? i + w : i + 1), d = k / 16;
    if (a !== b && d <= Math.min(inner[a]! + EVEN / size[a]!, inner[b]! + EVEN / size[b]!)) join(a, b, d);
  } });
  // Crumbs go to the neighbor they differ least from.
  buckets.forEach((edges, k) => { for (const e of edges) { const i = e >> 1, a = find(i), b = find(e & 1 ? i + w : i + 1); if (a !== b && Math.min(size[a]!, size[b]!) < CRUMB) join(a, b, Math.max(inner[a]!, inner[b]!, k / 16)); } });
  return root.map((_, i) => find(i));
}

/**
 * `now` with the patches beside it that a plain edge parts from the ground and only a weaker one, or none, from the
 * thing: its own side in the sun, or the handle of a spoon. `cut` says that such a one runs out of the window.
 */
function withParts(now: Uint8Array, look: Float32Array, w: number, h: number, click: number, isRim: (i: number) => boolean): { readonly on: Uint8Array; readonly cut: boolean } {
  const n = w * h, patch = patchesOf(look, w, h), out = now.slice(), size = new Int32Array(n), mine = new Int32Array(n), free = new Uint8Array(n).fill(1), border: number[] = [];
  let area = 0, cut = false;
  for (let i = 0; i < n; i += 1) {
    const at = patch[i]!, x = i % w;
    size[at]! += 1; mine[at]! += now[i]!; area += now[i]!;
    if (isRim(i)) free[at] = 0;
    if (x >= 2 && x < w - 2 && i >= w * 2 && i < n - w * 2) for (const by of [1, -1, w, -w]) if (!now[i] && (patch[i + by] !== at || now[i + by])) border.push(i, by);
  }
  const apart = (a: number, b: number): number => Math.hypot(look[a * 5]! - look[b * 5]!, look[a * 5 + 1]! - look[b * 5 + 1]!, look[a * 5 + 2]! - look[b * 5 + 2]!);
  const steps = new Float32Array(border.length / 2);
  for (let k = 0; k < border.length; k += 2) { const i = border[k]!, by = border[k + 1]!; steps[k / 2] = apart(i - by, Math.max(0, Math.min(n - 1, i + by * 2))); }
  for (let again = 0; again < 40; again += 1) {
    // Along each patch: the steps to the thing and to the rest, and how many of each.
    const sums = new Map<number, [number, number, number, number]>();
    for (let k = 0; k < border.length; k += 2) {
      const i = border[k]!, at = patch[i]!, d = steps[k / 2]!;
      if (out[i]) continue;
      let sum = sums.get(at); if (!sum) { sum = [0, 0, 0, 0]; sums.set(at, sum); }
      if (out[i + border[k + 1]!]) { sum[0] += d; sum[1] += 1; } else { sum[2] += d; sum[3] += 1; }
    }
    let best = -1, weakest = PART_LINE;
    for (const [at, [toThing, held, toGround, open]] of sums) {
      const left = size[at]! - mine[at]!, inner = toThing / Math.max(1, held), outer = open ? toGround / open : Infinity;
      if (held < LEAST_HELD || left < CRUMB || left > area * MOST_PART || outer < PLAIN_EDGE || inner / outer >= weakest) continue;
      if (!free[at]) { cut = true; continue; }
      weakest = inner / outer; best = at;
    }
    if (best < 0) break;
    for (let i = 0; i < n; i += 1) if (patch[i] === best && !out[i]) { out[i] = 1; area += 1; }
    mine[best] = size[best]!;
  }
  return { on: joinedTo([click], i => out[i]! > 0, w, h), cut };
}

/** `now` with the patches a plain edge parts from everything round them, as long as each brings it nearer to the ring's bounds: the handle a spoon lost. */
function filling(now: Uint8Array, look: Float32Array, w: number, h: number, isRim: (i: number) => boolean): Uint8Array {
  const n = w * h, patch = patchesOf(look, w, h), out = now.slice(), size = new Int32Array(n), step = new Float32Array(n), line = new Float32Array(n), held = new Int32Array(n);
  const none = (): [number, number, number, number] => [w, h, -1, -1], bounds = new Map<number, [number, number, number, number]>(), grow = (box: [number, number, number, number], i: number): void => { const x = i % w, y = (i - x) / w; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); };
  const all = none(), mine = none();
  for (let i = 0; i < n; i += 1) {
    const at = patch[i]!, x = i % w;
    size[at]! += 1; held[at]! += Number(!isRim(i));
    if (now[i]) grow(mine, i);
    if (!isRim(i)) grow(all, i);
    let box = bounds.get(at); if (!box) { box = none(); bounds.set(at, box); } grow(box, i);
    if (x >= 2 && x < w - 2 && i >= w * 2 && i < n - w * 2) for (const by of [1, -1, w, -w]) if (patch[i + by] !== at) {
      const a = (i - by) * 5, b = (i + by * 2) * 5;
      step[at]! += Math.hypot(look[a]! - look[b]!, look[a + 1]! - look[b + 1]!, look[a + 2]! - look[b + 2]!); line[at]! += 1;
    }
  }
  const across = all[2] - all[0] + 1, down = all[3] - all[1] + 1;
  for (let again = 0; again < 6; again += 1) {
    let best = -1, most = NEARER;
    for (const [at, box] of bounds) {
      if (size[at]! < CRUMB || held[at]! < size[at]! * IN_RING || step[at]! < line[at]! * CLEAR_EDGE) continue;
      const gain = [0, 1, 2, 3].reduce((sum, side) => { const whole = side % 2 ? down : across, gap = Math.abs(all[side]! - mine[side]!) / whole; return sum + (gap > SHORT ? Math.max(0, gap - Math.abs(all[side]! - box[side]!) / whole) : 0); }, 0);
      if (gain > most) { most = gain; best = at; }
    }
    if (best < 0) break;
    for (let i = 0; i < n; i += 1) if (patch[i] === best) { out[i] = 1; grow(mine, i); }
  }
  return out;
}

/** The window of the photo as cells: the lightness and hues of each with its place, five numbers a cell. */
function gridOf(photo: Photo, x0: number, y0: number, across: number, down: number): { readonly w: number; readonly h: number; readonly look: Float32Array } {
  const cell = Math.max(1, Math.max(across, down) / GRID), w = Math.max(8, Math.floor(across / cell)), h = Math.max(8, Math.floor(down / cell)), look = new Float32Array(w * h * 5), sum = new Float32Array(w * h * 4), scale = PLACE / Math.max(w, h);
  for (let v = 0; v < down; v += 1) for (let u = 0; u < across; u += 1) {
    const g = (Math.min(h - 1, Math.floor((v + 0.5) * h / down)) * w + Math.min(w - 1, Math.floor((u + 0.5) * w / across))) * 4, p = ((v + y0) * photo.width + u + x0) * 4;
    sum[g]! += photo.data[p]!; sum[g + 1]! += photo.data[p + 1]!; sum[g + 2]! += photo.data[p + 2]!; sum[g + 3]! += 1;
  }
  for (let i = 0; i < w * h; i += 1) {
    const many = Math.max(1, sum[i * 4 + 3]!), gx = i % w;
    lab(sum[i * 4]! / many, sum[i * 4 + 1]! / many, sum[i * 4 + 2]! / many, look, i * 5);
    look[i * 5 + 3] = gx * scale; look[i * 5 + 4] = (i - gx) / w * scale;
  }
  return { w, h, look };
}

/** The thing of `found` read again from close by, clicked at `x`, `y` (0 to 1), at `photo`'s size, or null where that tells nothing better. With a `ring` the whole photo is looked at, and only what lies in the ring can be the thing. */
export function lookCloser(photo: Photo, found: CoarseThing, x: number, y: number, wide = 1, ring: Uint8Array | null = null): Uint8Array | null {
  let left = found.width, top = found.height, right = -1, bottom = -1;
  found.seed.forEach((v, i) => { if (v) { const gx = i % found.width, gy = (i - gx) / found.width; left = Math.min(left, gx); right = Math.max(right, gx); top = Math.min(top, gy); bottom = gy; } });
  if (right < 0) return null;
  const sx = photo.width / found.width, sy = photo.height / found.height, room = ring ? Infinity : wide * Math.max(ROOM * Math.max((right - left + 1) * sx, (bottom - top + 1) * sy), LEAST_ROOM * Math.max(photo.width, photo.height));
  const x0 = Math.max(0, Math.floor(left * sx - room)), y0 = Math.max(0, Math.floor(top * sy - room)), x1 = Math.min(photo.width, Math.ceil((right + 1) * sx + room)), y1 = Math.min(photo.height, Math.ceil((bottom + 1) * sy + room));
  const across = x1 - x0, down = y1 - y0, { h, look, w } = gridOf(photo, x0, y0, across, down), n = w * h;
  const on = new Uint8Array(n), out = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const gx = i % w, gy = (i - gx) / w;
    out[i] = Number(ring !== null && !ring[(y0 + Math.floor((gy + 0.5) * down / h)) * photo.width + x0 + Math.floor((gx + 0.5) * across / w)]);
    on[i] = Number(found.seed[Math.min(found.height - 1, Math.floor((y0 + (gy + 0.5) * down / h) / sy)) * found.width + Math.min(found.width - 1, Math.floor((x0 + (gx + 0.5) * across / w) / sx))]! > 0);
  }
  const click = Math.max(0, Math.min(h - 1, Math.floor((y * photo.height - y0) * h / down))) * w + Math.max(0, Math.min(w - 1, Math.floor((x * photo.width - x0) * w / across)));
  // The more two neighbors differ, beside what is usual here, the less they have to say to each other.
  const apart = (i: number, j: number): number => (look[i * 5]! - look[j * 5]!) ** 2 + (look[i * 5 + 1]! - look[j * 5 + 1]!) ** 2 + (look[i * 5 + 2]! - look[j * 5 + 2]!) ** 2;
  let usual = 0;
  for (let i = 0; i < n - w; i += 1) usual += i % w < w - 1 ? apart(i, i + 1) + apart(i, i + w) : 0;
  const soft = 1 / Math.max(2, usual / n), side = new Float32Array(n), below = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { side[i] = i % w < w - 1 ? Math.exp(-apart(i, i + 1) * soft) + 0.004 : 0; below[i] = i < n - w ? Math.exp(-apart(i, i + w) * soft) + 0.004 : 0; }
  const size = on.reduce((all, v) => all + v, 0), deep = depthIn(on, w, h, 60000), off = depthIn(on.map(v => 1 - v), w, h, 60000), well = WELL * Math.sqrt(size), sure = Math.max(2, SURE * Math.sqrt(size)), rim = (i: number): boolean => { const gx = i % w; return (gx === 0 && x0 > 0) || (gx === w - 1 && x1 < photo.width) || (i < w && y0 > 0) || (i >= n - w && y1 < photo.height) || out[i] === 1; };
  let now: Uint8Array = on;
  const share = Float32Array.from(on), told = new Float32Array(n), weigh = new Float32Array(n);
  for (let round = 0; round < (ring ? RING_LOOKS : LOOKS); round += 1) {
    const mine: number[] = [], ground: number[] = [], near = depthIn(now.map(v => 1 - v), w, h, 4), inner = depthIn(now, w, h, 3);
    for (let i = 0; i < n; i += 1) if (inner[i]! >= 2) mine.push(i); else if (near[i]! >= 3) ground.push(i);
    if (mine.length < COLORS * 4 || ground.length < COLORS * 4) return null;
    const own = paletteOf(mine, look, 3), other = paletteOf(ground, look, 5);
    for (let i = 0; i < n; i += 1) told[i] = (!ring && deep[i]! >= sure) || i === click ? 5 : rim(i) ? -5 : (Math.max(-MOST_TOLD, Math.min(MOST_TOLD, !on[i] && isShade(other, look, i) ? Math.min(-SHADE, unlike(other, look, i) - unlike(own, look, i)) : unlike(other, look, i) - unlike(own, look, i))) + (ring ? 0 : BEFORE) * (Math.min(1, deep[i]! / well) - Math.min(1, off[i]! / well))) * OWN_WORD;
    // Each cell's own word and what all that speaks to it weighs stay the same from round to round.
    for (let i = 0; i < n; i += 1) { const all = (i % w ? side[i - 1]! : 0) + side[i]! + (i >= w ? below[i - w]! : 0) + below[i]! + Math.abs(told[i]!); weigh[i] = all > 0 ? 1.7 / all : 0; told[i] = Math.max(0, told[i]!); }
    for (let pass = 0; pass < ROUNDS; pass += 1) for (let half = 0; half < 2; half += 1) for (let gy = 0; gy < h; gy += 1) for (let i = gy * w + ((gy + half) & 1), end = gy * w + w; i < end; i += 2) {
      const all = weigh[i]!, had = share[i]!;
      if (all) share[i] = had - 1.7 * had + all * ((i > end - w ? side[i - 1]! * share[i - 1]! : 0) + (i < end - 1 ? side[i]! * share[i + 1]! : 0) + (gy ? below[i - w]! * share[i - w]! : 0) + (gy < h - 1 ? below[i]! * share[i + w]! : 0) + told[i]!);
    }
    now = ring ? largeParts(i => share[i]! >= 0.5, w, h) : joinedTo([click], i => share[i]! >= 0.5, w, h);
  }
  const whole = withParts(now, look, w, h, click, rim);
  if (whole.cut && wide === 1 && !ring) { const wider = lookCloser(photo, found, x, y, WIDER); if (wider) return wider; }
  now = ring ? filling(whole.on, look, w, h, rim) : whole.on;
  let kept = 0, area = 0;
  for (let i = 0; i < n; i += 1) { area += now[i]!; kept += now[i]! & on[i]!; }
  if (!ring && (kept < size * KEEPS || area > size * GROWS)) return null;
  // Between cells the line runs where the shares cross a half, so it needs no fitting to be even.
  for (let i = 0; i < n; i += 1) share[i] = now[i] ? (share[i]! >= 0.5 ? share[i]! : 1) : Math.min(share[i]!, 0.49);
  const mask = new Uint8Array(photo.width * photo.height);
  for (let v = 0; v < down; v += 1) for (let u = 0; u < across; u += 1) {
    const gx = Math.max(0, Math.min(w - 1.001, (u + 0.5) * w / across - 0.5)), gy = Math.max(0, Math.min(h - 1.001, (v + 0.5) * h / down - 0.5)), ix = Math.floor(gx), iy = Math.floor(gy), a = gx - ix, b = gy - iy, i = iy * w + ix;
    const s = (share[i]! * (1 - a) + share[i + 1]! * a) * (1 - b) + (share[i + w]! * (1 - a) + share[i + w + 1]! * a) * b;
    mask[(v + y0) * photo.width + u + x0] = Math.round(255 * Math.max(0, Math.min(1, (s - 0.5) * 3 + 0.5)));
  }
  return mask;
}

/**
 * The thing a ring was drawn round, at `photo`'s size: what is unlike the ground outside the ring, or a patch that lies
 * inside it. `ring` is 1 inside, at the photo's size.
 */
export function lookInRing(photo: Photo, ring: Uint8Array): Uint8Array | null {
  const { h, look, w } = gridOf(photo, 0, 0, photo.width, photo.height), n = w * h, inside = new Uint8Array(n), ground: number[] = [];
  for (let i = 0; i < n; i += 1) { inside[i] = ring[Math.floor((Math.floor(i / w) + 0.5) * photo.height / h) * photo.width + Math.floor((i % w + 0.5) * photo.width / w)]!; if (!inside[i]) ground.push(i); }
  if (ground.length < COLORS * 4) return null;
  const other = paletteOf(ground, look, 5), patch = patchesOf(look, w, h), size = new Float32Array(n), held = new Float32Array(n), far = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { const at = patch[i]!; size[at]! += 1; held[at]! += inside[i]!; far[at]! += isShade(other, look, i) ? 0 : Math.min(20, unlike(other, look, i)); }
  const seed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) { const at = patch[i]!; seed[i] = Number(inside[i] && held[at]! >= size[at]! * IN_RING && far[at]! >= size[at]! * UNLIKE) * 255; }
  const best = largeParts(i => seed[i]! > 0, w, h), most = best.reduce((all, v) => all + v, 0);
  if (most < CRUMB) return null;
  const deep = depthIn(best, w, h, 60000), at = deep.reduce((top, v, i) => v > deep[top]! ? i : top, 0);
  return lookCloser(photo, { width: w, height: h, seed: best }, (at % w + 0.5) / w, (Math.floor(at / w) + 0.5) / h, 1, ring);
}
