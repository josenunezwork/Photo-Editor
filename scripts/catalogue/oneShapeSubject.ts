// Where the product is on a photo with a plain backdrop, for `catalogue:one-shape`. The backdrop is what can be reached from
// the photo's edge without crossing a sharp change, so a slow fade, a colored wall and a soft shadow all belong to it. What is
// left is the product, its firm shadow and any lettering; only the product decides the middle and the size.
export interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface Pixels { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }

export interface ShapeSubject {
  /** The product by itself: what is centered and sized. */
  readonly box: Box;
  /** The product with its firm shadow and any lettering: all of it stays in the picture. */
  readonly whole: Box;
  /** The product and the lettering, without any shadow. */
  readonly objects: Box;
  /** 1 for every pixel of the product and the lettering; a shadow is backdrop to whoever continues it. */
  readonly mask: Uint8Array;
  readonly lettering: boolean;
  /** Share of the box that the clearly visible part spans, and how far that part sits from the middle, as shares of its longer side. */
  readonly visible: { readonly share: number; readonly offset: number };
  readonly touches: boolean;
  /** How far the backdrop departs from one smooth fade over the whole photo, in sRGB steps. */
  readonly unevenness: number;
  readonly noise: number;
}

/** Below this share of the edge or the photo the backdrop is a scene, or the product runs out of the photo. */
const EDGE_SHARE_MIN = 0.94, AREA_SHARE_MIN = 0.12;
const UNEVEN_MAX = 20;
/** A shadow is evenly darker in every color, never black, smooth inside, and its rim is softer than any product's. */
const SHADOW_SPREAD = 0.075, SHADOW_DARKEST = 0.3, SHADOW_STEP = 18, SHADOW_RIM = 0.72, SHADOW_REACH = 9, SHADOW_DEPTH = 12;

const CHANNELS = [0, 1, 2] as const;

/** Mean of 3 x 3 pixels, so grain and compression do not read as detail. */
function calmed({ width, height, rgba }: Pixels): Uint8Array {
  const out = new Uint8Array(width * height * 3), row = new Uint16Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, l = x ? i - 1 : i, r = x < width - 1 ? i + 1 : i;
    for (const c of CHANNELS) row[i * 3 + c] = rgba[l * 4 + c]! + rgba[i * 4 + c]! + rgba[r * 4 + c]!;
  }
  for (let y = 0; y < height; y++) {
    const up = y ? -width * 3 : 0, down = y < height - 1 ? width * 3 : 0;
    for (let p = y * width * 3, end = p + width * 3; p < end; p++) out[p] = Math.round((row[p + up]! + row[p]! + row[p + down]!) / 9);
  }
  return out;
}

/** The largest change over four pixels, across or down, in any color. */
function steps(calm: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const up = Math.max(0, y - 2) * width, down = Math.min(height - 1, y + 2) * width;
    for (let x = 0; x < width; x++) {
      const l = (y * width + Math.max(0, x - 2)) * 3, r = (y * width + Math.min(width - 1, x + 2)) * 3, u = (up + x) * 3, d = (down + x) * 3;
      let step = 0;
      for (const c of CHANNELS) step = Math.max(step, Math.abs(calm[l + c]! - calm[r + c]!), Math.abs(calm[u + c]! - calm[d + c]!));
      out[y * width + x] = step;
    }
  }
  return out;
}

function ringOf(width: number, height: number): number[] {
  const ring: number[] = [];
  for (let x = 0; x < width; x++) ring.push(x, (height - 1) * width + x);
  for (let y = 1; y < height - 1; y++) ring.push(y * width, y * width + width - 1);
  return ring;
}

/** Marks everything `open` that is connected to a seed. */
function flood(open: (i: number) => boolean, seeds: Iterable<number>, width: number, n: number): { reached: Uint8Array; count: number } {
  const reached = new Uint8Array(n), queue = new Int32Array(n);
  let head = 0, tail = 0;
  const add = (i: number) => { if (!reached[i] && open(i)) { reached[i] = 1; queue[tail++] = i; } };
  for (const seed of seeds) add(seed);
  while (head < tail) {
    const i = queue[head++]!, x = i % width;
    if (x > 0) add(i - 1);
    if (x < width - 1) add(i + 1);
    if (i >= width) add(i - width);
    if (i < n - width) add(i + width);
  }
  return { reached, count: tail };
}

/** One smooth fade (second order) through the backdrop, by reweighted least squares so that a shadow does not bend it. */
function fadeThrough(calm: Uint8Array, backdrop: Uint8Array, width: number, height: number) {
  const at: number[] = [], stride = Math.max(1, Math.floor(Math.sqrt(width * height / 6000)));
  for (let y = stride >> 1; y < height; y += stride) for (let x = stride >> 1; x < width; x += stride) if (backdrop[y * width + x]) at.push(y * width + x);
  const terms = (i: number) => { const u = (i % width) / width * 2 - 1, v = Math.floor(i / width) / height * 2 - 1; return [1, u, v, u * u, u * v, v * v]; };
  // The rim of the photo is surely backdrop; farther in, a product with a faint outline may have been reached.
  const rim = 0.08 * Math.min(width, height), outer = at.map(i => Math.min(i % width, width - 1 - i % width, Math.floor(i / width), height - 1 - Math.floor(i / width)) <= rim);
  const rows = at.map(terms), base = outer.map(value => value ? 4 : 1), weight = Float64Array.from(base);
  let fade: number[][] = [];
  const value = (row: readonly number[], c: number) => row.reduce((sum, term, k) => sum + term * fade[c]![k]!, 0);
  for (let round = 0; round < 6; round++) {
    fade = CHANNELS.map(c => {
      const a = Array.from({ length: 6 }, () => new Float64Array(7));
      rows.forEach((row, s) => { for (let j = 0; j < 6; j++) { for (let k = 0; k < 6; k++) a[j]![k]! += weight[s]! * row[j]! * row[k]!; a[j]![6]! += weight[s]! * row[j]! * calm[at[s]! * 3 + c]!; } });
      for (let j = 0; j < 6; j++) {
        a[j]![j]! += 1e-6;
        for (let k = j + 1; k < 6; k++) { const f = a[k]![j]! / a[j]![j]!; for (let m = j; m < 7; m++) a[k]![m]! -= f * a[j]![m]!; }
      }
      const out = new Array<number>(6).fill(0);
      for (let j = 5; j >= 0; j--) { let sum = a[j]![6]!; for (let k = j + 1; k < 6; k++) sum -= a[j]![k]! * out[k]!; out[j] = sum / a[j]![j]!; }
      return out;
    });
    rows.forEach((row, s) => { const off = Math.max(...CHANNELS.map(c => Math.abs(calm[at[s]! * 3 + c]! - value(row, c)))); weight[s] = base[s]! / (1 + (off / 4) ** 2); });
  }
  const off = rows.flatMap((row, s) => outer[s] ? [Math.max(...CHANNELS.map(c => Math.abs(calm[at[s]! * 3 + c]! - value(row, c))))] : []).sort((a, b) => a - b);
  const level = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const u = x / width * 2 - 1, v = y / height * 2 - 1, p = (y * width + x) * 3;
    for (const c of CHANNELS) { const f = fade[c]!; level[p + c] = Math.max(0, Math.min(255, Math.round(f[0]! + f[1]! * u + f[2]! * v + f[3]! * u * u + f[4]! * u * v + f[5]! * v * v))); }
  }
  return { level, unevenness: off[Math.floor(off.length * 0.9)] ?? 0 };
}

interface Part { readonly pixels: Int32Array; readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

function partsOf(mask: Uint8Array, width: number, height: number): Part[] {
  const n = width * height, seen = new Uint8Array(n), queue = new Int32Array(n), parts: Part[] = [];
  let tail = 0;
  for (let start = 0; start < n; start++) {
    if (!mask[start] || seen[start]) continue;
    const from = tail;
    let head = tail, left = width, right = -1, top = height, bottom = -1;
    seen[start] = 1; queue[tail++] = start;
    while (head < tail) {
      const i = queue[head++]!, x = i % width, y = (i - x) / width;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const j = ny * width + nx;
        if (mask[j] && !seen[j]) { seen[j] = 1; queue[tail++] = j; }
      }
    }
    parts.push({ pixels: queue.slice(from, tail), left, top, right, bottom });
  }
  return parts;
}

const around = (parts: readonly Part[]): Box | null => {
  if (!parts.length) return null;
  const left = Math.min(...parts.map(part => part.left)), top = Math.min(...parts.map(part => part.top));
  return { x: left, y: top, width: Math.max(...parts.map(part => part.right)) - left + 1, height: Math.max(...parts.map(part => part.bottom)) - top + 1 };
};

/** Parts of the mask that are only a cast shadow. */
function shadowOf(mask: Uint8Array, calm: Uint8Array, step: Uint8Array, level: Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height, even = new Uint8Array(n), core = new Uint8Array(n), shadow = new Uint8Array(n);
  const depth = (i: number) => level[i * 3 + 1]! - calm[i * 3 + 1]!;
  for (let i = 0; i < n; i++) {
    if (!mask[i]) continue;
    let low = Infinity, high = -Infinity;
    for (const c of CHANNELS) { const ratio = calm[i * 3 + c]! / Math.max(1, level[i * 3 + c]!); low = Math.min(low, ratio); high = Math.max(high, ratio); }
    if (high > 1.01 || low < SHADOW_DARKEST || high - low > SHADOW_SPREAD) continue;
    even[i] = 1;
    if (step[i]! <= SHADOW_STEP) core[i] = 1;
  }
  for (const part of partsOf(core, width, height)) {
    if (part.pixels.length < 60) continue;
    // A faint outline of a pale product is thin; a shadow has some breadth.
    let broad = 0;
    for (const i of part.pixels) {
      const x = i % width, y = (i - x) / width;
      if (x >= 3 && y >= 3 && x < width - 3 && y < height - 3 && core[i - 3] && core[i + 3] && core[i - 3 * width] && core[i + 3 * width]) broad++;
    }
    if (broad < 0.3 * part.pixels.length) continue;
    const depths = Array.from(part.pixels, depth).sort((x, y) => x - y), deep = depths[Math.floor(depths.length * 0.7)]!;
    if (deep < SHADOW_DEPTH) continue;
    let soft = 0, rim = 0;
    for (const i of part.pixels) for (const go of [-1, 1, -width, width]) {
      if (core[i + go]) continue;
      let hardest = Math.max(step[i]!, step[i - go] ?? 0, step[i - 2 * go] ?? 0);
      for (let k = 1, j = i + go; k <= SHADOW_REACH && j >= 0 && j < n; k++, j += go) {
        if (!mask[j]) { rim++; if (Math.max(hardest, step[j]!, step[j + go] ?? 0) <= SHADOW_RIM * deep) soft++; break; }
        // A rim towards the product says nothing.
        if (!even[j] || depth(j) > deep + 15) break;
        hardest = Math.max(hardest, step[j]!);
      }
    }
    if (rim < 8 || soft < 0.6 * rim) continue;
    let front = Array.from(part.pixels);
    for (const i of front) shadow[i] = 1;
    for (let pass = 0; pass < SHADOW_REACH && front.length; pass++) {
      const next: number[] = [];
      for (const i of front) for (const go of [-1, 1, -width, width]) {
        const j = i + go;
        if (j >= 0 && j < n && even[j] && !shadow[j] && depth(j) <= deep + 8) { shadow[j] = 1; next.push(j); }
      }
      front = next;
    }
  }
  return shadow;
}

/** Captions, watermarks and prices: low, apart from the product, one flat color, and many strokes to a row. */
function isLettering(parts: readonly Part[], calm: Uint8Array, level: Uint8Array, width: number, height: number): boolean {
  const box = around(parts)!;
  if (box.height > 0.12 * height || box.height < 5) return false;
  let strongest = 0;
  const contrast = (i: number) => contrastAt(calm, level, i);
  for (const part of parts) for (const i of part.pixels) strongest = Math.max(strongest, contrast(i));
  const ink: number[][] = [];
  for (const part of parts) for (const i of part.pixels) if (contrast(i) >= 0.8 * strongest) ink.push(CHANNELS.map(c => calm[i * 3 + c]!));
  const spread = Math.max(...CHANNELS.map(c => { const mean = ink.reduce((sum, at) => sum + at[c]!, 0) / ink.length; return Math.sqrt(ink.reduce((sum, at) => sum + (at[c]! - mean) ** 2, 0) / ink.length); }));
  if (spread > 16) return false;
  const rows: number[] = [];
  for (let y = box.y; y < box.y + box.height; y++) {
    let strokes = 0, on = false;
    for (let x = box.x; x < box.x + box.width; x++) { const now = contrast(y * width + x) > 0.5 * strongest; if (now && !on) strokes++; on = now; }
    rows.push(strokes);
  }
  rows.sort((x, y) => y - x);
  return rows[Math.floor(rows.length * 0.4)]! >= 5;
}

function letteringIn(parts: readonly Part[], calm: Uint8Array, level: Uint8Array, width: number, height: number): ReadonlySet<Part> {
  const small = parts.filter(part => part.bottom - part.top < 0.12 * height).sort((x, y) => x.left - y.left);
  const found = new Set<Part>(), used = new Set<Part>();
  for (const seed of small) {
    if (used.has(seed)) continue;
    const line = [seed];
    used.add(seed);
    for (const part of small) {
      if (used.has(part)) continue;
      const box = around(line)!, tall = Math.max(box.height, part.bottom - part.top + 1);
      const shared = Math.min(part.bottom, box.y + box.height - 1) - Math.max(part.top, box.y) + 1;
      if (part.left - (box.x + box.width) <= 1.2 * tall && shared >= 0.5 * Math.min(box.height, part.bottom - part.top + 1)) { line.push(part); used.add(part); }
    }
    if (isLettering(line, calm, level, width, height)) for (const part of line) found.add(part);
  }
  return found;
}

/** The largest difference from the fade, in any color. */
function contrastAt(calm: Uint8Array, level: Uint8Array, i: number): number {
  const p = i * 3;
  return Math.max(Math.abs(calm[p]! - level[p]!), Math.abs(calm[p + 1]! - level[p + 1]!), Math.abs(calm[p + 2]! - level[p + 2]!));
}

/** A faint mark or a pale rest of shadow can widen the box; weighed by contrast, it hardly counts. */
function visiblePart(product: readonly Part[], box: Box, calm: Uint8Array, level: Uint8Array, width: number) {
  const columns = new Float64Array(box.width), rows = new Float64Array(box.height);
  let total = 0;
  for (const part of product) for (const i of part.pixels) {
    const x = i % width, off = contrastAt(calm, level, i);
    columns[x - box.x]! += off; rows[(i - x) / width - box.y]! += off; total += off;
  }
  const span = (sums: Float64Array) => {
    let sum = 0, low = -1, high = -1;
    sums.forEach((value, i) => { sum += value; if (low < 0 && sum >= total * 0.003) low = i; if (high < 0 && sum >= total * 0.997) high = i; });
    return { middle: (low + high + 1) / 2, length: high - low + 1 };
  };
  const across = span(columns), down = span(rows), longer = Math.max(box.width, box.height);
  return { share: Math.max(across.length, down.length) / longer, offset: Math.max(Math.abs(across.middle - box.width / 2), Math.abs(down.middle - box.height / 2)) / longer };
}

/** `null`: the backdrop is a scene, or nothing stands out from it. */
export function findSubject(photo: Pixels): ShapeSubject | null {
  const { width, height } = photo, n = width * height;
  if (width < 8 || height < 8) return null;
  const calm = calmed(photo), step = steps(calm, width, height), ring = ringOf(width, height);
  const quiet = ring.map(i => step[i]!).sort((a, b) => a - b), noise = quiet[quiet.length >> 1]!;
  const limit = Math.max(6, Math.min(12, 2 * noise + 4));
  if (quiet.filter(value => value <= limit).length < EDGE_SHARE_MIN * quiet.length) return null;
  const first = flood(i => step[i]! <= limit, ring, width, n);
  if (first.count < AREA_SHARE_MIN * n) return null;
  const { level, unevenness } = fadeThrough(calm, first.reached, width, height);
  if (unevenness > UNEVEN_MAX) return null;
  // Through a faint stretch of outline the search can run into the product: what is no longer near the fade is not backdrop.
  const allowed = 14 + 1.5 * unevenness;
  // A gray part that runs out of the photo looks like shadow inside: it may be entered over a soft rim, never from the photo's edge.
  const { reached } = flood(i => {
    if (step[i]! > limit) return false;
    const p = i * 3, r = level[p]! - calm[p]!, g = level[p + 1]! - calm[p + 1]!, b = level[p + 2]! - calm[p + 2]!;
    const least = Math.min(r, g, b), most = Math.max(r, g, b);
    return Math.max(most, -least) <= allowed || (least > 0 && most <= 0.4 * level[i * 3 + 1]! && most - least <= 0.06 * level[i * 3 + 1]! + 2);
  }, ring.filter(i => contrastAt(calm, level, i) <= allowed), width, n);

  // The change over four pixels also marks three pixels of backdrop around every object: give those back.
  const near = Math.max(4, Math.min(9, noise + 4));
  const local = calm.slice();
  const beside = (i: number, go: number) => { const j = i + go; return j >= 0 && j < n && (go !== 1 || j % width !== 0) && (go !== -1 || i % width !== 0) ? j : -1; };
  const neighbors = [-1, 1, -width, width];
  let edge: number[] = [];
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) {
    if (!reached[i] && ((x > 0 && reached[i - 1]) || (x < width - 1 && reached[i + 1]) || (y > 0 && reached[i - width]) || (y < height - 1 && reached[i + width]))) edge.push(i);
  }
  for (let pass = 0; pass < 4 && edge.length; pass++) {
    const joined: number[] = [];
    for (const i of edge) {
      if (reached[i]) continue;
      for (const go of neighbors) {
        const j = beside(i, go);
        if (j < 0 || reached[j] !== 1) continue;
        let off = 0;
        for (let c = 0; c < 3; c++) off = Math.max(off, Math.abs(photo.rgba[i * 4 + c]! - local[j * 3 + c]!));
        if (off <= near) { joined.push(i, j); break; }
      }
    }
    edge = [];
    for (let k = 0; k < joined.length; k += 2) { const i = joined[k]!, j = joined[k + 1]!; reached[i] = 1; for (let c = 0; c < 3; c++) local[i * 3 + c] = local[j * 3 + c]!; }
    for (let k = 0; k < joined.length; k += 2) for (const go of neighbors) { const j = beside(joined[k]!, go); if (j >= 0 && !reached[j]) edge.push(j); }
  }
  const rest = new Uint8Array(n), speck = Math.max(6, n * 1.5e-5);
  for (let i = 0; i < n; i++) rest[i] = reached[i] ? 0 : 1;
  const outside = new Uint8Array(n), kept = partsOf(rest, width, height).filter(part => part.pixels.length >= speck);
  for (const part of kept) for (const i of part.pixels) outside[i] = 1;
  const shadow = shadowOf(outside, calm, step, level, width, height);
  const firm = new Uint8Array(n);
  let solid: Part[] = [], cast: Part[] = [], biggest = 0;
  for (;;) {
    for (let i = 0; i < n; i++) firm[i] = outside[i] && !shadow[i] ? 1 : 0;
    solid = partsOf(firm, width, height);
    biggest = Math.max(0, ...solid.map(part => part.pixels.length));
    cast = partsOf(shadow, width, height);
    const upright = around(solid.filter(part => part.pixels.length >= Math.max(speck, biggest * 2e-3)));
    // A shadow falls to the ground: gray that rises above everything else, or ends high up, is a pale part of the product.
    const own = cast.filter(part => !upright || part.top < upright.y || part.bottom < upright.y + 0.7 * upright.height);
    if (!own.length) break;
    for (const part of own) for (const i of part.pixels) shadow[i] = 0;
  }
  const letters = letteringIn(solid, calm, level, width, height);
  const product = solid.filter(part => !letters.has(part) && part.pixels.length >= Math.max(speck, biggest * 2e-3));
  const atEdge = (part: Part) => part.left <= 0 || part.top <= 0 || part.right >= width - 1 || part.bottom >= height - 1;
  // Dust and a fold at the rim are left to the check of the backdrop there; a loose crumb or a small mark is kept in the picture.
  const objects = solid.filter(part => letters.has(part) || part.pixels.length >= (atEdge(part) ? n * 1e-3 : Math.max(speck, n * 5e-5)));
  const box = around(product.filter(part => objects.includes(part)));
  if (!box) return null;
  const mask = new Uint8Array(n);
  for (const part of objects) for (const i of part.pixels) mask[i] = 1;
  const all = around(objects)!, touches = objects.some(atEdge);
  const whole = around([...objects, ...cast.filter(part => part.pixels.length >= Math.max(speck, biggest * 2e-3))])!;
  return { box, whole, objects: all, mask, lettering: letters.size > 0, visible: visiblePart(product, box, calm, level, width), touches, unevenness, noise };
}
