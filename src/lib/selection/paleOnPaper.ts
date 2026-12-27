// A pale product on pale paper: a white shoe on a white sweep. Along much of its outline one pixel says nothing, and a
// cut-out told by color is torn there. A run of pixels does say something, and where even that is silent the outline is
// closed by the cheapest smooth line: the least cut between what is surely product and what is surely paper.

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Darkest channel of the paper, most its channels differ, and how far the middle of the product's colors may lie from it, in levels. */
const PALE = 150, NEUTRAL = 15, ALIKE = 75;
/** The rim of the photo that is looked at first, as a share of its shorter side; how far from every edge the paper's light is measured, as a share of the longer; and how much of the photo must be such paper. */
const RIM = 0.06, CLEAR = 0.015, LEAST_PAPER = 0.15;
/** Most the paper may stray from its own light, as a share of its brightness: more is a wall with a pattern, or a room. */
const MOST_STRAY = 0.02;
/** Least noise, as a share of brightness: of brightness, of hue, of a step; and of the grain, in levels. */
const QUIET = 0.0012, QUIET_HUE = 0.0026, QUIET_STEP = 0.0012, QUIET_GRAIN = 1.5;
/** Half the length a step is meaned along, how far a ramp is told from it, and the times a step must outdo the slope of the light round it. */
const ALONG = 4, FAR = 3, OVER_SLOPE = 1.5;
/** A step of so many noises, or grain so many times the paper's, stops the paper; a line of fewer cells does not. Half the widest gap in a line that is still held shut, at first and at the second try. */
const WALL = 4, WOVEN = 2.6, SPECK = 24, SEAL = 4, WIDE_SEAL = 9;
/** Shade: so many noises below the paper's light, its hue off by no more than this share of that depth. */
const SHADE = 10, DRIFT = 0.6;
/** An edge in shade has this share of the strongest step within so many cells. Below the product means under every grain of `FIRM`, and under every edge where the light rises by `RISE` noises on the way up. */
const ECHO = 0.22, BESIDE = 7, FIRM = 4, RISE = 4;
/** The dark line under a product: most of the longer side it is high, its least depth in noises, the share of that depth by which the light rises where the product begins, how many columns on either side have a say, and the least depth of its faint end. */
const CONTACT = 0.035, DEEP = 40, RISES = 0.45, COLUMNS = 14, FAINT = 6;
/** A drip of shade under the product is at most this many cells wide. */
const DRIP = 4;
/** How hard a place is held to be paper (reached from the frame, or shade below the product), how gently what lies closed in is held to be product, and what a cell weighs against a cell's length of outline. */
const REACHED = 0.12, SHADY = 0.05, CLOSED_IN = 0.05, WEIGHT = 0.35;
/** The least cut: price of an outline along the best edge, the noises that halve the price, its rounds, and their pace. */
const LEAST_PRICE = 0.03, HALF_PRICE = 5, ROUNDS = 120, SETTLED = 12, PACE = 0.35;
/** What the new outline must have on an edge; what the old one must have lost of the product or kept of the paper, and the new one may lack, as shares of the product; least and largest product, and least piece of it. */
const ON_EDGE = 0.87, WRONG = 0.003, MAY_LACK = 0.05, LEAST_AREA = 0.01, MOST_AREA = 0.75, LEAST_PIECE = 0.02;
/** Least share of the photo an opening takes, how near its light is to the paper's, in noises, how much of its box a square label fills, and the most sign of product in one that was open before. */
const OPENING = 0.0004, SAME_LIGHT = 1.5, SQUARE = 0.88, EMPTY = 0.3;

/** Longest side of the grid the outline is found on. */
const GRID = 512;

/** The photo's mean colors under each cell of the grid. */
function toGrid({ width, height, data }: Photo): { w: number; h: number; n: number; rgb: Float32Array } {
  const scale = Math.min(1, GRID / Math.max(width, height)), w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale)), n = w * h, rgb = new Float32Array(n * 3), count = new Uint32Array(n);
  for (let y = 0, p = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1, p += 4) {
      const cell = row + Math.min(w - 1, Math.floor((x + 0.5) * w / width));
      rgb[cell * 3]! += data[p]!; rgb[cell * 3 + 1]! += data[p + 1]!; rgb[cell * 3 + 2]! += data[p + 2]!; count[cell]! += 1;
    }
  }
  for (let i = 0; i < n; i += 1) for (let c = 0; c < 3; c += 1) rgb[i * 3 + c]! /= count[i]!;
  return { w, h, n, rgb };
}

/** The connected pieces of what is `on`, corners counting as touching when `corners`. */
function piecesOf(on: (i: number) => boolean, w: number, n: number, corners: boolean): number[][] {
  const seen = new Uint8Array(n), found: number[][] = [];
  for (let i = 0; i < n; i += 1) {
    if (seen[i] || !on(i)) continue;
    const cells = [i];
    seen[i] = 1;
    for (let k = 0; k < cells.length; k += 1) {
      const at = cells[k]!, x = at % w;
      for (let dy = -w; dy <= w; dy += w) for (let dx = x ? -1 : 0; dx <= (x < w - 1 ? 1 : 0); dx += 1) {
        const j = at + dy + dx;
        if (j < 0 || j >= n || seen[j] || !corners && dx && dy || !on(j)) continue;
        seen[j] = 1; cells.push(j);
      }
    }
    found.push(cells);
  }
  return found;
}

/** Mean over a square of `2 * r + 1`, stopping at the frame. */
function boxMean(from: Float32Array, w: number, h: number, r: number): Float32Array {
  let plane = from;
  for (const [length, lines, step, next] of [[w, h, 1, w], [h, w, w, 1]] as const) {
    const out = new Float32Array(plane.length);
    for (let line = 0; line < lines; line += 1) {
      const start = line * next;
      let sum = 0, count = Math.min(r, length);
      for (let k = 0; k < count; k += 1) sum += plane[start + k * step]!;
      for (let k = 0; k < length; k += 1) {
        if (k + r < length) { sum += plane[start + (k + r) * step]!; count += 1; }
        if (k > r) { sum -= plane[start + (k - r - 1) * step]!; count -= 1; }
        out[start + k * step] = sum / count;
      }
    }
    plane = out;
  }
  return plane;
}

/** The middle of what `read` gives for every fifth cell of the paper. */
function middleOfPaper(paper: Uint8Array, read: (i: number) => number): number {
  const values: number[] = [];
  for (let i = 0; i < paper.length; i += 5) if (paper[i]) values.push(read(i));
  return Float64Array.from(values).sort()[values.length >> 1] ?? 0;
}

/** The largest value within `r` cells along rows and columns. */
function mostNear(from: Float32Array, w: number, h: number, r: number): Float32Array {
  let plane = from;
  for (const [length, lines, step, next] of [[w, h, 1, w], [h, w, w, 1]] as const) {
    const out = plane.slice();
    for (let line = 0; line < lines; line += 1) for (let k = 0; k < length; k += 1) {
      const i = line * next + k * step;
      for (let d = Math.max(-r, -k); d <= Math.min(r, length - 1 - k); d += 1) if (plane[i + d * step]! > out[i]!) out[i] = plane[i + d * step]!;
    }
    plane = out;
  }
  return plane;
}

const TERMS = 10;
function cubic(x: number, y: number, out: Float64Array): void {
  out[0] = 1; out[1] = x; out[2] = y; out[3] = x * x; out[4] = x * y; out[5] = y * y;
  out[6] = x * x * x; out[7] = x * x * y; out[8] = x * y * y; out[9] = y * y * y;
}

/** The smooth surface through `plane` where `paper` is. */
function lightOf(plane: Float32Array, paper: Uint8Array, w: number, h: number): Float32Array {
  const a = new Float64Array(TERMS * TERMS), b = new Float64Array(TERMS), t = new Float64Array(TERMS), at = (x: number, y: number) => cubic(x / w * 2 - 1, y / h * 2 - 1, t);
  for (let y = 1; y < h; y += 3) for (let x = 1; x < w; x += 3) {
    if (!paper[y * w + x]) continue;
    at(x, y);
    for (let r = 0; r < TERMS; r += 1) { b[r]! += t[r]! * plane[y * w + x]!; for (let c = 0; c < TERMS; c += 1) a[r * TERMS + c]! += t[r]! * t[c]!; }
  }
  // The normal equations, by elimination; a term the paper cannot tell stays out.
  for (let c = 0; c < TERMS; c += 1) {
    const pivot = a[c * TERMS + c]!;
    if (pivot < 1e-6) { b[c] = 0; continue; }
    for (let r = 0; r < TERMS; r += 1) if (r !== c) {
      const f = a[r * TERMS + c]! / pivot;
      for (let k = c; k < TERMS; k += 1) a[r * TERMS + k]! -= f * a[c * TERMS + k]!;
      b[r]! -= f * b[c]!;
    }
  }
  for (let c = 0; c < TERMS; c += 1) if (a[c * TERMS + c]! >= 1e-6) b[c]! /= a[c * TERMS + c]!;
  const out = new Float32Array(plane.length);
  for (let y = 0, i = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, i += 1) {
    at(x, y);
    let sum = 0;
    for (let r = 0; r < TERMS; r += 1) sum += t[r]! * b[r]!;
    out[i] = sum;
  }
  return out;
}

/** How sharply each place changes across the way it runs, meaned along it; 0 on a ramp, such as a shadow's rim. `way` is told in eighths of a half turn. */
function sharpSteps(planes: readonly Float32Array[], w: number, h: number): { step: Float32Array; way: Uint8Array } {
  const n = w * h, step = new Float32Array(n), most = new Float32Array(n), way = new Uint8Array(n), slope = new Float32Array(n), margin = ALONG + FAR;
  for (let d = 0; d < 8; d += 1) {
    const nx = Math.cos(d * Math.PI / 8), ny = Math.sin(d * Math.PI / 8), near = new Float32Array(n), far = new Float32Array(n), line = new Float32Array(n);
    // The four cells to each side along the edge, named one by one: this is the innermost loop of all.
    const [a1, a2, a3, a4] = [1, 2, 3, ALONG].map(k => Math.round(nx * k) * w - Math.round(ny * k)) as [number, number, number, number];
    const [b1, b2, b3, b4] = [1, 2, 3, ALONG].map(k => Math.round(-nx * k) * w - Math.round(-ny * k)) as [number, number, number, number];
    const by = Math.round(ny) * w + Math.round(nx), wide = Math.round(ny * FAR) * w + Math.round(nx * FAR);
    for (const plane of planes) {
      for (let y = ALONG; y < h - ALONG; y += 1) for (let i = y * w + ALONG, last = y * w + w - ALONG; i < last; i += 1) {
        line[i] = (plane[i + b4]! + plane[i + b3]! + plane[i + b2]! + plane[i + b1]! + plane[i]! + plane[i + a1]! + plane[i + a2]! + plane[i + a3]! + plane[i + a4]!) / 9;
      }
      for (let y = margin; y < h - margin; y += 1) for (let i = y * w + margin, last = y * w + w - margin; i < last; i += 1) {
        const a = line[i + by]! - line[i - by]!, b = line[i + wide]! - line[i - wide]!;
        near[i]! += a * a; far[i]! += b * b;
      }
    }
    for (let i = 0; i < n; i += 1) if (near[i]! > most[i]!) {
      const a = Math.sqrt(near[i]!), ratio = Math.sqrt(far[i]!) / a;
      most[i] = near[i]!; way[i] = d;
      step[i] = a * Math.max(0, Math.min(1, 1 - (ratio - 1.5) / 0.8));
    }
  }
  for (const plane of planes) {
    const wide = boxMean(boxMean(plane, w, h, 5), w, h, 5);
    for (let y = 1; y < h - 1; y += 1) for (let i = y * w + 1, last = y * w + w - 1; i < last; i += 1) slope[i]! += (wide[i + 1]! - wide[i - 1]!) ** 2 + (wide[i + w]! - wide[i - w]!) ** 2;
  }
  for (let i = 0; i < n; i += 1) step[i] = Math.max(0, step[i]! - OVER_SLOPE * Math.sqrt(slope[i]!));
  return { step, way };
}

/** Mean curvature of the photo inside each cell, in levels: weave and grain have it, light and shade do not. */
function grainOf({ width, height, data }: Photo, w: number, h: number): Float32Array {
  const sum = new Float32Array(w * h), count = new Uint32Array(w * h), down = width * 4;
  for (let y = 1; y < height - 1; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 1, p = y * down + 5; x < width - 1; x += 1, p += 4) {
      const cell = row + Math.min(w - 1, Math.floor((x + 0.5) * w / width)), twice = 2 * data[p]!;
      sum[cell]! += Math.abs(twice - data[p + 4]! - data[p - 4]!) + Math.abs(twice - data[p + down]! - data[p - down]!);
      count[cell]! += 1;
    }
  }
  for (let i = 0; i < sum.length; i += 1) sum[i]! /= Math.max(1, count[i]!);
  return sum;
}

/**
 * The outline of least price: `price` is what a cell's length of it costs there, `force` what a cell gains as product
 * (above 0) or as paper. Solved as the least weighted variation, by turns on the outline and on the flow across it.
 */
function leastCut(price: Float32Array, force: Float32Array, start: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h, share = Float32Array.from(start), ahead = share.slice(), across = new Float32Array(n), down = new Float32Array(n);
  let left = w, right = 0, top = h, foot = 0;
  for (let i = 0; i < n; i += 1) if (force[i]! > -1) { const x = i % w, y = (i - x) / w; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y); }
  left = Math.max(1, left - 1); top = Math.max(1, top - 1); right = Math.min(w - 2, right + 1); foot = Math.min(h - 2, foot + 1);
  const side = start.slice();
  for (let round = 0; round < ROUNDS; round += 1) {
    // Settled: in ten rounds hardly a cell has changed sides.
    if (round > 30 && round % 10 === 0) {
      let turned = 0;
      for (let y = top; y <= foot; y += 1) for (let i = y * w + left, last = y * w + right; i <= last; i += 1) { const now = share[i]! > 0.5 ? 1 : 0; if (now !== side[i]) { side[i] = now; turned += 1; } }
      if (turned < SETTLED) break;
    }
    for (let y = top - 1; y <= foot; y += 1) for (let i = y * w + left - 1, last = y * w + right; i <= last; i += 1) {
      const a = across[i]! + PACE * (ahead[i + 1]! - ahead[i]!), b = down[i]! + PACE * (ahead[i + w]! - ahead[i]!), flow = Math.sqrt(a * a + b * b), most = price[i]!, k = flow > most ? most / flow : 1;
      across[i] = a * k; down[i] = b * k;
    }
    for (let y = top; y <= foot; y += 1) for (let i = y * w + left, last = y * w + right; i <= last; i += 1) {
      const old = share[i]!, moved = old + PACE * (across[i]! - across[i - 1]! + down[i]! - down[i - w]! + WEIGHT * force[i]!), now = moved < 0 ? 0 : moved > 1 ? 1 : moved;
      share[i] = now; ahead[i] = 2 * now - old;
    }
  }
  const seed = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (share[i]! > 0.5) seed[i] = 255;
  return seed;
}

/** Marks what the `seeds` reach side by side through cells that are not `closed`, in at most `most` steps. */
function reach(seeds: (i: number) => boolean, closed: (i: number) => boolean, w: number, n: number, most = Infinity): Uint8Array {
  const reached = new Uint8Array(n), queue = new Int32Array(n);
  let tail = 0, round = 0, last = 0;
  for (let i = 0; i < n; i += 1) if (seeds(i)) { reached[i] = 1; queue[tail] = i; tail += 1; }
  last = tail;
  for (let k = 0; k < tail; k += 1) {
    if (k === last) { round += 1; last = tail; }
    if (round >= most) break;
    const i = queue[k]!, x = i % w;
    for (const j of [x > 0 ? i - 1 : i, x < w - 1 ? i + 1 : i, i >= w ? i - w : i, i < n - w ? i + w : i]) if (!reached[j] && !closed(j)) { reached[j] = 1; queue[tail] = j; tail += 1; }
  }
  return reached;
}

/**
 * Takes away the dark line where the product touches the ground: going up from the foot of `seed` the ground only grows
 * darker, until the product begins with a sharp rise in light. What lies under that rise is ground.
 */
function clearContactShade(seed: Uint8Array, bright: Float32Array, reached: Uint8Array, w: number, h: number): void {
  const most = Math.round(Math.max(w, h) * CONTACT), feet = new Int32Array(w).fill(-1), begins = new Int32Array(w);
  for (let x = 1; x < w - 1; x += 1) {
    let foot = h - 2;
    while (foot > most && !seed[foot * w + x]) foot -= 1;
    if (foot <= most) continue;
    let low = 0, rise = 0, top = 0;
    for (let k = 0; k < most && seed[(foot - k) * w + x]; k += 1) {
      const i = (foot - k) * w + x, here = bright[i]!, up = bright[i - w * 2]! - here;
      low = Math.min(low, here);
      if (low < -DEEP && up > rise && up > -low * RISES) { rise = up; top = k + 1; }
      // Light again: this is the product, whatever comes above it.
      else if (top && here > low * (1 - RISES)) break;
    }
    feet[x] = foot; begins[x] = foot - top;
  }
  // Where the shade grows faint its end shows no rise: it stands on the same ground as the cleared line beside it, and stops where that does.
  const cleared = begins.map((y, x) => Number(y < feet[x]!));
  for (let x = 1; x < w - 1; x += 1) {
    if (feet[x]! < 0 || cleared[x] || bright[feet[x]! * w + x]! > -FAINT) continue;
    for (let k = -COLUMNS; k <= COLUMNS; k += 1) if (cleared[x + k] && Math.abs(feet[x + k]! - feet[x]!) <= 4) begins[x] = Math.min(begins[x]!, begins[x + k]!);
  }
  // One column may be misled by a tread; the middle one of the cleared columns beside it is not.
  const ends = feet.slice();
  for (let x = 1; x < w - 1; x += 1) {
    if (begins[x]! >= feet[x]!) continue;
    const beside: number[] = [];
    for (let k = Math.max(1, x - COLUMNS); k <= Math.min(w - 2, x + COLUMNS); k += 1) if (cleared[k]) beside.push(begins[k]!);
    const middle = beside.sort((p, q) => p - q)[beside.length >> 1]!, begin = Math.abs(begins[x]! - middle) <= 2 ? begins[x]! : middle;
    let end = Math.max(begin, feet[x]! - most);
    // The line's upper rim is half line, half product; kept, it stays as dark dashes.
    for (let k = 0; k < 2 && bright[end * w + x]! < bright[(end - 2) * w + x]! - DEEP * 2; k += 1) end -= 1;
    ends[x] = end;
  }
  // A narrow drip left between cleared columns that stood on the same ground is the rest of their shade.
  const level = (from: number, to: number, x: number): number => {
    let end = -1;
    for (let k = Math.max(1, from); k <= Math.min(w - 2, to); k += 1) if (ends[k]! < feet[k]! && Math.abs(feet[k]! - feet[x]!) <= DRIP * 3) end = Math.max(end, ends[k]!);
    return end;
  };
  const drips = ends.map((end, x) => {
    if (feet[x]! < 0 || end < feet[x]!) return end;
    const left = level(x - DRIP, x - 1, x), right = level(x + 1, x + DRIP, x);
    return left < 0 || right < 0 ? end : Math.min(end, Math.max(left, right));
  });
  for (let x = 1; x < w - 1; x += 1) for (let y = feet[x]!; y > drips[x]!; y -= 1) { seed[y * w + x] = 0; reached[y * w + x] = 1; }
}

/** The share of a mask's outline that has a sharp step within two cells. */
function onEdge(mask: Uint8Array, edge: Float32Array, w: number, h: number): number {
  let outline = 0, held = 0;
  for (let y = 1; y < h - 1; y += 1) for (let i = y * w + 1, last = y * w + w - 1; i < last; i += 1) {
    if (!mask[i] || (mask[i - 1] && mask[i + 1] && mask[i - w] && mask[i + w])) continue;
    outline += 1;
    if (edge[i]! > 0) held += 1;
  }
  return outline ? held / outline : 0;
}

export interface PaleOutline { readonly width: number; readonly height: number; /** 255 inside the product, 0 outside. */ readonly seed: Uint8Array; readonly onEdge: number }

/**
 * The whole outline of a pale product on pale paper, of which `found` (0 to 255, `width` by `height`) is an earlier
 * answer; null when the photo shows something else, or when this outline is not surely the better one.
 */
export function outlinePaleOnPaper(photo: Photo, found: Uint8Array | null, width: number, height: number): PaleOutline | null {
  // Where a shadow fades out along the foot, its light is the product's own for a while, and the gap in the edge is wide.
  const first = outlineSealed(photo, found, width, height, SEAL);
  return first === 'leaks' ? outlineHeld(outlineSealed(photo, found, width, height, WIDE_SEAL)) : outlineHeld(first);
}

const outlineHeld = (outline: PaleOutline | 'leaks' | null): PaleOutline | null => outline === 'leaks' ? null : outline;

function outlineSealed(photo: Photo, found: Uint8Array | null, width: number, height: number, seal: number): PaleOutline | 'leaks' | null {
  const { w, h, n, rgb } = toGrid(photo);
  if (w < 64 || h < 64) return null;
  const old = new Uint8Array(n), byFrame = (i: number): boolean => i < w || i >= n - w || i % w === 0 || i % w === w - 1;
  if (found) for (let i = 0; i < n; i += 1) { const x = i % w; if (found[Math.floor(((i - x) / w + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w)]! >= 128) old[i] = 1; }
  // The paper as the photo's rim shows it, for a first word on whether this is a pale photo at all.
  const rim = new Uint8Array(n), band = Math.round(Math.min(w, h) * RIM);
  for (let i = 0; i < n; i += 1) { const x = i % w, y = (i - x) / w; if (!old[i] && (x < band || y < band || x >= w - band || y >= h - band)) rim[i] = 1; }
  const [red, green, blue] = [0, 1, 2].map(c => middleOfPaper(rim, i => rgb[i * 3 + c]!)) as [number, number, number], apart: number[] = [];
  if (Math.min(red, green, blue) < PALE || Math.max(red, green, blue) - Math.min(red, green, blue) > NEUTRAL) return null;
  for (let i = 0; i < n; i += 7) if (old[i]) apart.push(Math.max(Math.abs(rgb[i * 3]! - red), Math.abs(rgb[i * 3 + 1]! - green), Math.abs(rgb[i * 3 + 2]! - blue)));
  if (apart.length && apart.sort((a, b) => a - b)[apart.length >> 1]! > ALIKE) return null;

  // Brightness and two hues, as logarithms: light and shade multiply all three channels alike, and so move only the first.
  const light = new Float32Array(n), warm = new Float32Array(n), cold = new Float32Array(n), planes = [light, warm, cold];
  for (let i = 0; i < n; i += 1) {
    const r = Math.log(rgb[i * 3]! + 4), g = Math.log(rgb[i * 3 + 1]! + 4), b = Math.log(rgb[i * 3 + 2]! + 4);
    light[i] = (r + g + b) / 3; warm[i] = r - g; cold[i] = b - g;
  }
  const { step, way } = sharpSteps(planes, w, h), grain = grainOf(photo, w, h);
  const stepNoise = Math.max(QUIET_STEP, middleOfPaper(rim, i => step[i]!)), grainNoise = Math.max(QUIET_GRAIN, middleOfPaper(rim, i => grain[i]!));
  for (let i = 0; i < n; i += 1) { grain[i]! /= grainNoise; step[i]! /= stepNoise; }
  const g3 = boxMean(grain, w, h, 1);
  // What the frame reaches without crossing an edge is paper, whatever was found; well clear of every edge its light is measured.
  const walls = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (step[i]! > WALL || g3[i]! > WOVEN) walls[i] = 1;
  const flood = () => {
    // A speck that is part of no line is grain, or one of the squares a photo is stored in.
    for (const cells of piecesOf(i => walls[i]! > 0, w, n, true)) if (cells.length < SPECK) for (const i of cells) walls[i] = 0;
    // A wide body that no gap lets through, which then creeps back up to the walls but not across them.
    const sealed = boxMean(walls, w, h, seal), body = reach(i => byFrame(i) && !(sealed[i]! > 0), i => sealed[i]! > 0, w, n);
    return reach(i => body[i] === 1, i => walls[i]! > 0, w, n, seal + 1);
  };
  const first = flood(), shut = boxMean(Float32Array.from(first, v => 1 - v), w, h, Math.round(Math.max(w, h) * CLEAR)), paper = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (shut[i]! < 0.02) paper[i] = 1;
  let surface = lightOf(light, paper, w, h);
  for (let turn = 0; turn < 3; turn += 1) {
    const stray = Math.max(QUIET, 1.48 * middleOfPaper(paper, i => Math.abs(light[i]! - surface[i]!)));
    // A shadow is no paper to measure the light by.
    for (let i = 0; i < n; i += 1) if (paper[i] && Math.abs(light[i]! - surface[i]!) > 3.5 * stray) paper[i] = 0;
    surface = lightOf(light, paper, w, h);
  }
  let clear = 0;
  for (let i = 0; i < n; i += 1) clear += paper[i]!;
  if (clear < n * LEAST_PAPER) return null;
  // What a smooth surface leaves over is taken from the paper near by.
  const near = Math.round(Math.max(w, h) * 0.05), weight = boxMean(boxMean(Float32Array.from(paper), w, h, near), w, h, near);
  const [bright, off, tint] = planes.map((plane, k) => {
    const fitted = k ? lightOf(plane, paper, w, h) : surface, left = new Float32Array(n);
    for (let i = 0; i < n; i += 1) if (paper[i]) left[i] = plane[i]! - fitted[i]!;
    const rest = boxMean(boxMean(left, w, h, near), w, h, near);
    for (let i = 0; i < n; i += 1) left[i] = plane[i]! - fitted[i]! - rest[i]! / (weight[i]! + 0.02);
    return left;
  }) as [Float32Array, Float32Array, Float32Array];
  const noise = [bright, off, tint].map((plane, k) => Math.max(k ? QUIET_HUE : QUIET, 1.48 * middleOfPaper(paper, i => Math.abs(plane[i]!))));
  if (noise[0]! > MOST_STRAY) return null;
  const hue = new Float32Array(n);
  for (let i = 0; i < n; i += 1) { bright[i]! /= noise[0]!; hue[i] = Math.hypot(off[i]! / noise[1]!, tint[i]! / noise[2]!); }
  const b3 = boxMean(bright, w, h, 1), h3 = boxMean(hue, w, h, 1);

  // Below the product the light falls off steeply; only a step that holds its own beside the strongest near by is an edge there.
  // A smooth sole is shade by its light as well, but has its own edge under it.
  const drift = DRIFT * noise[0]! / noise[1]!, strongest = mostNear(step, w, h, BESIDE), shaded = new Uint8Array(n);
  for (let x = 0; x < w; x += 1) for (let i = n - w + x; i >= 0 && g3[i]! < FIRM; i -= w) {
    const weak = step[i]! < strongest[i]! * ECHO;
    // Going up, the ground grows darker towards the product, and light again where that begins.
    if (!weak && step[i]! > WALL && i >= w * 2 && i < n - w * 2 && b3[i - w * 2]! > b3[i + w * 2]! + RISE) break;
    if (weak && b3[i]! < -SHADE && h3[i]! < 4 - b3[i]! * drift) { step[i] = 0; shaded[i] = 1; }
  }
  for (let i = 0; i < n; i += 1) walls[i] = step[i]! > WALL || g3[i]! > (shaded[i] ? FIRM : WOVEN) ? 1 : 0;
  // Brighter than the paper, of another hue than its shade, or woven: product. Darker alone may be a shadow, and is one where it runs out into the paper.
  const own = (b: number, c: number, g: number): number => Math.max(0, b - 2.5) * 0.25 + Math.max(0, c - 4 - Math.max(0, -b) * drift) * 0.12 + Math.max(0, g - 2) * 0.6;
  const reached = flood(), force = new Float32Array(n), price = new Float32Array(n), edge = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const e = Math.min(1, own(b3[i]!, h3[i]!, g3[i]!), 0.15 + 2 * own(bright[i]!, hue[i]!, grain[i]!));
    force[i] = paper[i] ? -1 : reached[i] ? -REACHED : shaded[i] ? -SHADY : e > 0.05 ? e : Math.abs(b3[i]!) < 3 ? 0 : CLOSED_IN;
    if (step[i]! > WALL) edge[i] = 1;
    const turn = way[i]! * Math.PI / 8, by = Math.round(Math.sin(turn)) * w + Math.round(Math.cos(turn)), sharpest = step[i]! >= (step[i + by] ?? 0) && step[i]! >= (step[i - by] ?? 0);
    price[i] = LEAST_PRICE + 1 / (1 + (Math.max(0, step[i]! - 2) * (sharpest ? 1 : 0.5) / HALF_PRICE) ** 2);
  }
  const start = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (!reached[i] && !paper[i] && !shaded[i]) start[i] = 1;
  const seed = leastCut(price, force, start, w, h);
  clearContactShade(seed, bright, reached, w, h);
  // Only what the frame reaches is paper, and closed in, what has just the paper's light, and is no label: those are square.
  const outside = reach(i => !seed[i] && byFrame(i), i => seed[i] !== 0, w, n), nearEdge = boxMean(edge, w, h, 2);
  for (const cells of piecesOf(i => seed[i]! > 0 && !walls[i] && Math.abs(b3[i]!) <= 4 && h3[i]! <= 5, w, n, false)) {
    let sum = 0, left = w, right = 0;
    for (const i of cells) { sum += b3[i]!; left = Math.min(left, i % w); right = Math.max(right, i % w); }
    const box = (right - left + 1) * (Math.floor(cells.reduce((most, i) => Math.max(most, i), 0) / w) - Math.floor(cells[0]! / w) + 1);
    if (cells.length < n * OPENING || Math.abs(sum) > cells.length * SAME_LIGHT || cells.length > box * SQUARE) continue;
    for (const i of cells) for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx += 1) { outside[i + dy + dx] = 1; reached[i + dy + dx] = 1; }
  }
  // What was open before stays open unless it is woven or lit like the product.
  const around = reach(i => !old[i] && byFrame(i), i => old[i] !== 0, w, n);
  for (const cells of piecesOf(i => !old[i] && !around[i], w, n, false)) {
    let sign = 0;
    for (const i of cells) sign += Math.max(0, force[i]!);
    if (cells.length >= n * OPENING && sign < cells.length * EMPTY) for (const i of cells) { outside[i] = 1; reached[i] = 1; }
  }
  const pieces = piecesOf(i => !outside[i], w, n, true), largest = pieces.reduce((most, cells) => Math.max(most, cells.length), 0);
  for (const cells of pieces) if (cells.length < largest * LEAST_PIECE) for (const i of cells) outside[i] = 1;
  const differs = new Float32Array(n);
  let area = 0, lacks = 0, wrong = 0;
  for (let i = 0; i < n; i += 1) {
    seed[i] = outside[i] ? 0 : 255;
    if (seed[i]) area += 1;
    // Shade the old outline had taken along is no loss.
    if (old[i] && !seed[i]) { if (reached[i] || shaded[i]) differs[i] = 1; else lacks += 1; } else if (!old[i] && seed[i] && !reached[i]) differs[i] = 1;
  }
  // Pieces count, not a line drawn one cell further out.
  for (const v of boxMean(differs, w, h, 1)) if (v > 0.99) wrong += 1;
  const held = onEdge(seed, nearEdge, w, h);
  if (area < n * LEAST_AREA || lacks > area * MAY_LACK || held < ON_EDGE) return 'leaks';
  if (area > n * MOST_AREA || wrong < area * WRONG) return null;
  return { width: w, height: h, seed, onEdge: held };
}
