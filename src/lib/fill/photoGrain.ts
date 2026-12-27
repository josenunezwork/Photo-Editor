/**
 * The photo's own fine detail, laid over a fill that was drawn small and enlarged (largeFill.ts), which would lie in the
 * photo like a patch out of focus.
 *
 * The detail is what a blur as wide as the enlargement takes away. Each piece of it comes from a place beside the hole
 * with the fill's color and also with its coarser texture, which the model does draw: by color alone the weave of a
 * basket would come to lie on a floor of the same color.
 */

/** Less than this and nothing is missing. */
const SOFT_FROM = 1.05;
/** Pieces the detail may be taken from: more bring nothing. */
const PLACES = 3000;
const LEAST_PLACES = 4;
/** A piece with a cell so many times as strong as all of it has an edge in it and is no texture. */
const EDGE = 4;
/** Price of another texture and of a place at the hole's own length away, next to a step of color squared. */
const TEXTURE_PRICE = 500, FAR_PRICE = 60;
/** The nearest pieces, and those of them with the least detail that one is drawn from. */
const NEAREST = 9, DRAWN_FROM = 5;
/** Detail is kept in 16 bits, so many steps to one of the photo's. */
const FINE = 64;

export interface GrainImage { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }

/** Two passes of a mean over 2 r + 1 pixels each way; the border goes on. */
function blurred(from: Float32Array, width: number, height: number, r: number): Float32Array {
  let a = from.slice(), b = new Float32Array(from.length);
  const n = 2 * r + 1, sums = new Float64Array(width);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = 0; y < height; y += 1) {
      const row = y * width, last = row + width - 1;
      let sum = 0;
      for (let k = -r; k <= r; k += 1) sum += a[row + Math.min(width - 1, Math.max(0, k))]!;
      for (let x = 0; x < width; x += 1) {
        b[row + x] = sum / n;
        sum += a[Math.min(last, row + x + r + 1)]! - a[Math.max(row, row + x - r)]!;
      }
    }
    [a, b] = [b, a];
    sums.fill(0);
    for (let k = -r; k <= r; k += 1) { const row = Math.min(height - 1, Math.max(0, k)) * width; for (let x = 0; x < width; x += 1) sums[x]! += a[row + x]!; }
    for (let y = 0; y < height; y += 1) {
      const row = y * width, next = Math.min(height - 1, y + r + 1) * width, gone = Math.max(0, y - r) * width;
      for (let x = 0; x < width; x += 1) { b[row + x] = sums[x]! / n; sums[x]! += a[next + x]! - a[gone + x]!; }
    }
    [a, b] = [b, a];
  }
  return a;
}

/** What a piece looks like: its color, how strong its coarser texture is, its detail, and how much stronger its strongest cell. */
interface Look { readonly r: number; readonly g: number; readonly b: number; readonly texture: number; readonly detail: number; readonly edge: number }

const middle = (values: number[]): number => { values.sort((a, b) => a - b); const n = values.length; return n === 0 ? 0 : (values[(n - 1) >> 1]! + values[n >> 1]!) / 2; };

/** Lays the detail over the hole's pixels of `photo`, which is filled already. `scale`: how much the fill was enlarged. */
export function addPhotoGrain(photo: GrainImage, isHole: (p: number) => boolean, box: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }, scale: number): void {
  if (scale <= SOFT_FROM) return;
  const long = Math.max(box.x1 - box.x0, box.y1 - box.y0), pad = Math.round(Math.min(500, Math.max(80, 0.4 * long)));
  const left = Math.max(0, box.x0 - pad), top = Math.max(0, box.y0 - pad), w = Math.min(photo.width, box.x1 + pad) - left, h = Math.min(photo.height, box.y1 + pad) - top;
  const r = Math.max(1, Math.round(0.8 * scale)), reach = 3 * r + 1;
  // A piece is four cells wide, and pieces in the hole lie two cells apart.
  const cell = Math.max(16, Math.min(64, Math.round(6 * scale))) >> 2, size = 4 * cell, columns = Math.floor(w / cell), rows = Math.floor(h / cell);
  if (columns < 4 || rows < 4) return;
  const fine = new Int16Array(3 * w * h), colors = new Float32Array(3 * columns * rows), textures = new Float32Array(columns * rows), details = new Float32Array(columns * rows);
  for (let c = 0; c < 3; c += 1) {
    const own = new Float32Array(w * h);
    for (let y = 0, p = 0; y < h; y += 1) for (let x = 0, q = ((top + y) * photo.width + left) * 4 + c; x < w; x += 1, p += 1, q += 4) own[p] = photo.data[q]!;
    const soft = blurred(own, w, h, r), wide = blurred(own, w, h, reach);
    for (let y = 0, p = 0; y < h; y += 1) {
      const j = Math.floor(y / cell);
      for (let x = 0; x < w; x += 1, p += 1) {
        const f = own[p]! - soft[p]!, t = soft[p]! - wide[p]!, i = Math.floor(x / cell);
        fine[p * 3 + c] = Math.round(f * FINE);
        if (i >= columns || j >= rows) continue;
        const k = j * columns + i;
        colors[k * 3 + c]! += wide[p]!; textures[k]! += t * t; details[k]! += f * f;
      }
    }
  }
  const area = cell * cell;
  for (let k = 0; k < textures.length; k += 1) { textures[k]! /= area; details[k]! /= area; for (let c = 0; c < 3; c += 1) colors[k * 3 + c]! /= area; }
  /** Cells whose blurs saw the hole or a pixel nobody may take from. */
  const near = new Uint8Array(columns * rows), holes = new Uint8Array(columns * rows), margin = Math.ceil((reach + 1) / cell);
  for (let y = 0; y < rows * cell; y += 1) for (let x = 0, p = (top + y) * photo.width + left; x < columns * cell; x += 1, p += 1) {
    const hole = isHole(p);
    if (!hole && photo.data[p * 4 + 3]! > 0) continue;
    const i = Math.floor(x / cell), j = Math.floor(y / cell);
    if (hole) holes[j * columns + i] = 1;
    if (near[j * columns + i] === 2) continue;
    for (let v = Math.max(0, j - margin); v <= Math.min(rows - 1, j + margin); v += 1) for (let u = Math.max(0, i - margin); u <= Math.min(columns - 1, i + margin); u += 1) near[v * columns + u] ||= 1;
    near[j * columns + i] = 2;
  }
  /** A color or a texture that most of a piece has: an edge that runs through it is neither. */
  const lookAt = (j: number, i: number): Look => {
    const own: number[][] = [[], [], [], []];
    let sum = 0, most = 0, n = 0;
    for (let v = Math.max(0, j); v < Math.min(rows, j + 4); v += 1) for (let u = Math.max(0, i); u < Math.min(columns, i + 4); u += 1) {
      const k = v * columns + u;
      for (let c = 0; c < 3; c += 1) own[c]!.push(colors[k * 3 + c]!);
      own[3]!.push(textures[k]!);
      sum += details[k]!; most = Math.max(most, details[k]!); n += 1;
    }
    const detail = sum / Math.max(1, n);
    return { r: middle(own[0]!), g: middle(own[1]!), b: middle(own[2]!), texture: Math.log2(Math.sqrt(middle(own[3]!)) + 0.7), detail, edge: most / (detail + 1e-6) };
  };
  const any = (cells: Uint8Array, j: number, i: number): boolean => {
    for (let v = Math.max(0, j); v < Math.min(rows, j + 4); v += 1) for (let u = Math.max(0, i); u < Math.min(columns, i + 4); u += 1) if (cells[v * columns + u]) return true;
    return false;
  };
  const step = Math.max(1, Math.round(Math.sqrt((w * h) / PLACES) / cell));
  let places: (Look & { readonly i: number; readonly j: number })[] = [];
  for (let j = 0; j + 4 <= rows; j += step) for (let i = 0; i + 4 <= columns; i += step) if (!any(near, j, i)) places.push({ ...lookAt(j, i), i, j });
  if (places.length < LEAST_PLACES) return;
  const even = places.filter(({ edge }) => edge < EDGE);
  if (even.length >= LEAST_PLACES) places = even;

  // Only what lies over the hole is added up: its box, a piece wider all round.
  const x0 = box.x0 - left - size, y0 = box.y0 - top - size, tw = box.x1 - box.x0 + 2 * size, th = box.y1 - box.y0 + 2 * size;
  const total = new Float32Array(3 * tw * th), weight = new Float32Array(tw * th), window = Float32Array.from({ length: size }, (_, n) => Math.sin((Math.PI * (n + 0.5)) / size));
  const fromRow = Math.floor((box.y0 - top) / cell) - 2, fromColumn = Math.floor((box.x0 - left) / cell) - 2;
  let seed = 7;
  const random = (): number => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  const nearest = new Int32Array(NEAREST), prices = new Float64Array(NEAREST);
  for (let j = fromRow; j * cell < box.y1 - top; j += 2) for (let i = fromColumn; i * cell < box.x1 - left; i += 2) {
    if (!any(holes, j, i)) continue;
    let look = lookAt(j, i);
    // An edge is thin and a texture broad: a piece on an edge of the fill goes by its calmest neighbor.
    const own = look;
    for (const dj of [-4, 0, 4]) for (const di of [-4, 0, 4]) {
      if (j + dj < 0 || i + di < 0 || j + dj + 4 > rows || i + di + 4 > columns) continue;
      const other = lookAt(j + dj, i + di);
      if (other.texture < own.texture - 0.7 && other.texture < look.texture) look = other;
    }
    prices.fill(Infinity);
    places.forEach((place, n) => {
      const dr = place.r - look.r, dg = place.g - look.g, db = place.b - look.b, dt = place.texture - look.texture, dy = ((place.j - j) * cell) / long, dx = ((place.i - i) * cell) / long;
      const price = dr * dr + dg * dg + db * db + TEXTURE_PRICE * dt * dt + FAR_PRICE * (dx * dx + dy * dy);
      let at = NEAREST - 1;
      if (price >= prices[at]!) return;
      for (; at > 0 && prices[at - 1]! > price; at -= 1) { prices[at] = prices[at - 1]!; nearest[at] = nearest[at - 1]!; }
      prices[at] = price; nearest[at] = n;
    });
    const few = Array.from(nearest.subarray(0, Math.min(NEAREST, places.length)), (n) => places[n]!).sort((a, b) => a.detail - b.detail);
    const from = few[Math.floor(random() * Math.min(DRAWN_FROM, few.length))]!;
    for (let v = 0; v < size; v += 1) {
      const y = j * cell + v - y0;
      if (y < 0 || y >= th) continue;
      for (let u = 0, q = ((from.j * cell + v) * w + from.i * cell) * 3; u < size; u += 1, q += 3) {
        const x = i * cell + u - x0;
        if (x < 0 || x >= tw) continue;
        const a = window[u]! * window[v]!, to = y * tw + x;
        weight[to]! += a * a;
        for (let c = 0; c < 3; c += 1) total[to * 3 + c]! += a * fine[q + c]!;
      }
    }
  }
  for (let y = box.y0; y < box.y1; y += 1) for (let x = box.x0; x < box.x1; x += 1) {
    const p = y * photo.width + x, to = (y - top - y0) * tw + x - left - x0;
    if (!isHole(p) || weight[to]! <= 0) continue;
    const by = 1 / Math.sqrt(weight[to]!) / FINE;
    for (let c = 0; c < 3; c += 1) photo.data[p * 4 + c]! += total[to * 3 + c]! * by;
  }
}
