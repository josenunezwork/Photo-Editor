// Openings in a found product that still hold the old backdrop: the triangle under a bracket, the gaps of a ladder, the
// hole of a key, the loop of a cord. The ground in them may lie in the product's shade, so it is compared with the
// backdrop beside the product by hue and not by brightness. A white label looks just the same by colour, so colour is
// never enough: what counts is how the ground lies in the product.

import { fitObjectEdgeToPhoto } from './objectEdgeFit';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Side of the squares the backdrop beside the product is averaged in. */
const TILE = 24;
/** Darkest an opening's ground may be, and how far its hue may lie from the backdrop's, in levels. */
const DARKEST = 0.55, HUE_APART = 7;
/** How far from the backdrop's brightness a place still counts as just as bright. */
const SAME_LIGHT = 0.015;
/** Change between neighbours above which the ground of an opening ends. */
const STEP = 7;
/** Smallest opening, in pixels and as a share of the photo. */
const LEAST_PIXELS = 40, LEAST_SHARE = 6e-5;

/** An opening's ground is flat and as bright as the backdrop on most of itself, or it is a round hole that the product shades. */
const MOST_EXACT = 0.7, LEVEL_OFF = 0.02, SPREAD = 4.2;
/** Greatest distance of its mean hue from the backdrop's: print and paper lie two to five levels off. */
const SAME_HUE = 1.2;
/** Share of its rim with a clear edge, and with backdrop just across a thin part of the product. */
const LEAST_EDGED = 0.7, LEAST_THIN = 0.2;
/** Thinness of what surrounds it and roundness together: a strip on a door has neither, a glint on a ring only the first. */
const THIN_AND_ROUND = 1;
/**
 * Least roundness of any opening. A small one is round, or has a thin rim nearly all the way, as the hole of a letter;
 * the long white glint on a steel ring has that rim too, but is never as round.
 */
const LEAST_ROUND = 0.35, SMALL_SHARE = 3e-4, SMALL_ROUND = 0.8, SMALL_THIN = 0.84, SMALL_LEAST = 0.55;
/** A hole through a solid part is small beside the product; a white sticker is not. */
const SOLID_THIN = 0.45, MOST_OF_PRODUCT = 0.05;
/** A white plate in a dark rim or a round white badge looks just like a ring: a disc from this share of the product up, or any opening that is most of it, is doubted. */
const DISC = 0.88, DISC_SHARE = 0.015, GREAT_SHARE = 0.3;
/** A four-sided patch is a label or a window unless nearly all of its rim is thin, as in a ladder; a small one is a glint. */
const FOUR_SIDED = 0.86, SMALL_FOUR_SIDED = 0.92, UPRIGHT = 0.88, LADDER_THIN = 0.8;
/** Colour distance to the backdrop across the thin part. */
const ACROSS = 9, ACROSS_SHADED = 20;
/** A hole in the product's own shade: as round as a drilled one, and lit up to its rim on one side. A bead is dark all round. */
const SHADED_ROUND = 0.9, SHADED_LEVEL = 0.86, SHADED_EXACT = 0.15, LIT_RIM = 0.2;
/** A loop of cord or a handle, its ground clearly and evenly shaded: thin nearly all round, and of one plain shape. */
const LOOP_THIN = 0.6, LOOP_ROUND = 0.5, LOOP_LEVEL = 0.97, LOOP_ACROSS = 40, PLAIN_SHAPE = 1.15;

export interface SubjectOpening {
  /** Its pixels, as indices into the photo it was found on. */
  readonly cells: readonly number[];
  readonly box: { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number };
  /** It could be a pale part of the product: its ground is in shade, it is four-sided as a blank panel in a frame is, or a large disc as a plate is. */
  readonly doubtful: boolean;
}

/** The share of `cells` that a four-sided shape through their outermost points fills; 0 when a side of it is missing. */
function fourSided(cells: readonly number[], w: number): number {
  const far = (score: (x: number, y: number) => number): readonly [number, number, number] => {
    let best = -Infinity, bx = 0, by = 0;
    for (const i of cells) { const x = i % w, y = (i - x) / w, value = score(x, y); if (value > best) { best = value; bx = x; by = y; } }
    return [bx, by, best];
  };
  const start = cells[0]!, sx = start % w, sy = (start - sx) / w;
  const [px, py] = far((x, y) => Math.hypot(x - sx, y - sy)), [qx, qy, length] = far((x, y) => Math.hypot(x - px, y - py));
  const side = (x: number, y: number): number => ((qx - px) * (y - py) - (qy - py) * (x - px)) / Math.max(1, length);
  const up = far(side)[2] + 0.5, down = far((x, y) => -side(x, y))[2] + 0.5;
  return Math.min(up, down) < Math.max(up, down) * 0.35 ? 0 : (length + 1) * (up + down) / 2 / cells.length;
}

/** The openings of the product in `mask` (0 to 255) that were left filled. */
export function findSubjectOpenings(mask: Uint8Array, { width: w, height: h, data }: Photo): SubjectOpening[] {
  const n = w * h, tw = Math.ceil(w / TILE), th = Math.ceil(h / TILE);
  // Backdrop colour and its spread by tile, from pixels clear of the product.
  const sum = new Float64Array(tw * th * 5);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x;
    if (mask[i]! > 4 || mask[i - 2]! > 4 || mask[i + 2]! > 4 || mask[i - w * 2]! > 4 || mask[i + w * 2]! > 4) continue;
    const t = (Math.floor(y / TILE) * tw + Math.floor(x / TILE)) * 5, r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!, light = (r + g + b) / 3;
    sum[t]! += r; sum[t + 1]! += g; sum[t + 2]! += b; sum[t + 3]! += light * light; sum[t + 4]! += 1;
  }
  const backdrop = (x: number, y: number): readonly [number, number, number, number] | null => {
    const cx = Math.floor(x / TILE), cy = Math.floor(y / TILE);
    for (let radius = 1; radius <= Math.max(tw, th); radius *= 2) {
      let r = 0, g = 0, b = 0, q = 0, c = 0;
      for (let ty = Math.max(0, cy - radius); ty <= Math.min(th - 1, cy + radius); ty += 1) for (let tx = Math.max(0, cx - radius); tx <= Math.min(tw - 1, cx + radius); tx += 1) {
        const t = (ty * tw + tx) * 5;
        r += sum[t]!; g += sum[t + 1]!; b += sum[t + 2]!; q += sum[t + 3]!; c += sum[t + 4]!;
      }
      if (c >= TILE * TILE / 2) { const light = (r + g + b) / c / 3; return [r / c, g / c, b / c, Math.sqrt(Math.max(0, q / c - light * light))]; }
    }
    return null;
  };
  const tiles: ReturnType<typeof backdrop>[] = [];
  for (let ty = 0; ty < th; ty += 1) for (let tx = 0; tx < tw; tx += 1) tiles.push(backdrop(tx * TILE + TILE / 2, ty * TILE + TILE / 2));

  const like = new Uint8Array(n);
  let product = 0;
  for (let i = 0; i < n; i += 1) if (mask[i]! >= 128) product += 1;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const i = y * w + x, near = tiles[Math.floor(y / TILE) * tw + Math.floor(x / TILE)];
    if (mask[i]! < 128 || !near) continue;
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!, [br, bg, bb] = near;
    const level = (r * br + g * bg + b * bb) / Math.max(1, br * br + bg * bg + bb * bb);
    if (level < DARKEST || level > 1.08) continue;
    if (Math.max(Math.abs(r - br * level), Math.abs(g - bg * level), Math.abs(b - bb * level)) <= HUE_APART) like[i] = 1;
  }
  const step = (i: number, j: number): number => Math.max(Math.abs(data[i * 4]! - data[j * 4]!), Math.abs(data[i * 4 + 1]! - data[j * 4 + 1]!), Math.abs(data[i * 4 + 2]! - data[j * 4 + 2]!));
  const label = new Int32Array(n), found: SubjectOpening[] = [], least = Math.max(LEAST_PIXELS, n * LEAST_SHARE), reach = Math.round(Math.max(w, h) * 0.08);
  let id = 0;
  for (let start = 0; start < n; start += 1) {
    if (!like[start] || label[start]) continue;
    id += 1;
    const cells = [start];
    let x0 = w, x1 = 0, y0 = h, y1 = 0, open = false, light = 0, square = 0, exact = 0;
    const mean3 = [0, 0, 0];
    label[start] = id;
    for (let k = 0; k < cells.length; k += 1) {
      const i = cells[k]!, x = i % w, y = (i - x) / w, value = (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]!) / 3;
      light += value; square += value * value;
      const [br, bg, bb] = tiles[Math.floor(y / TILE) * tw + Math.floor(x / TILE)]!;
      if (Math.abs(value * 3 / (br + bg + bb) - 1) <= SAME_LIGHT) exact += 1;
      for (let c = 0; c < 3; c += 1) mean3[c]! += data[i * 4 + c]!;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (mask[j]! < 128) { open = true; continue; }
        if (like[j] && !label[j] && step(i, j) <= STEP) { label[j] = id; cells.push(j); }
      }
    }
    if (open || cells.length < least) continue;
    const near = tiles[Math.floor((y0 + y1) / 2 / TILE) * tw + Math.floor((x0 + x1) / 2 / TILE)];
    if (!near) continue;
    const size = cells.length, mean = light / size, grey = Math.max(1, (near[0] + near[1] + near[2]) / 3), level = mean / grey;
    const spread = Math.sqrt(Math.max(0, square / size - mean * mean));
    const even = spread <= Math.max(SPREAD, near[3] * 1.3), flat = even && exact >= size * MOST_EXACT && Math.abs(level - 1) <= LEVEL_OFF;
    if (!flat && (level < SHADED_LEVEL || level > 1 + LEVEL_OFF)) continue;
    if (mean3.some((v, c) => Math.abs(v / size - near[c]! * level) > SAME_HUE)) continue;
    // Grain leaves pinholes in the ground; their rims are not the opening's.
    for (let k = 0; k < cells.length; k += 1) for (const j of [cells[k]! - 1, cells[k]! + 1, cells[k]! - w, cells[k]! + w]) {
      if (label[j] !== id && Number(label[j - 1] === id) + Number(label[j + 1] === id) + Number(label[j - w] === id) + Number(label[j + w] === id) >= 3) { label[j] = id; cells.push(j); }
    }
    let rim = 0, edged = 0, thin = 0, deepest = 0, lit = 0;
    const apart: number[] = [];
    for (const i of cells) {
      const x = i % w, y = (i - x) / w;
      for (const [d, most, back] of [[-1, x, w - 1 - x], [1, w - 1 - x, x], [-w, y, h - 1 - y], [w, h - 1 - y, y]] as const) {
        if (label[i + d] === id) continue;
        rim += 1;
        if (data[i * 4]! + data[i * 4 + 1]! + data[i * 4 + 2]! >= grey * 3 * (1 - SAME_LIGHT * 2)) lit += 1;
        let sharp = 0;
        for (let k = 1; k <= Math.min(4, most); k += 1) sharp = Math.max(sharp, step(i, i + d * k));
        if (sharp >= 24) edged += 1;
        for (let k = 2; k <= Math.min(reach, most); k += 1) if (mask[i + d * k]! < 128) {
          thin += 1;
          // Past the soft rim of the product, to plain backdrop.
          let j = i + d * k;
          for (let more = 0; more < 3 && k + more < most && mask[j]! > 4; more += 1) j += d;
          apart.push(step(i - d * Math.min(2, back), j + (k + 4 < most ? d * 2 : 0)));
          break;
        }
      }
      if ((x + y) % 3 === 0) {
        let depth = 1;
        while (label[i - depth] === id && label[i + depth] === id && label[i - depth * w] === id && label[i + depth * w] === id) depth += 1;
        if (depth > deepest) deepest = depth;
      }
    }
    const thinness = thin / rim, round = deepest / Math.sqrt(size / Math.PI);
    if (edged < rim * LEAST_EDGED || thinness < LEAST_THIN || round < LEAST_ROUND || thinness + round < THIN_AND_ROUND) continue;
    if ((size < n * SMALL_SHARE && round < SMALL_ROUND && (thinness < SMALL_THIN || round < SMALL_LEAST)) || (thinness < SOLID_THIN && size > product * MOST_OF_PRODUCT)) continue;
    apart.sort((a, b) => a - b);
    const across = apart[apart.length >> 1]!;
    const four = fourSided(cells, w), box = { x0, y0, x1, y1 };
    const loop = even && level <= LOOP_LEVEL && size >= n * SMALL_SHARE && thinness >= LOOP_THIN && round >= LOOP_ROUND && four < PLAIN_SHAPE && across <= LOOP_ACROSS;
    const hole = round >= SHADED_ROUND && exact >= size * SHADED_EXACT && lit >= rim * LIT_RIM && across <= ACROSS_SHADED;
    if (flat ? across > ACROSS : !loop && !hole) continue;
    const panel = (four >= FOUR_SIDED && four < PLAIN_SHAPE) || (size > (x1 - x0 + 1) * (y1 - y0 + 1) * UPRIGHT && size >= n * SMALL_SHARE);
    if (panel && thinness < LADDER_THIN) continue;
    if (size < n * SMALL_SHARE && four >= SMALL_FOUR_SIDED && four < PLAIN_SHAPE) continue;
    found.push({ cells, box, doubtful: !flat || panel || size > product * (round >= DISC ? DISC_SHARE : GREAT_SHARE) });
  }
  return found;
}

/**
 * Takes `openings`, found on a photo `foundWidth` wide, out of `mask` at its own size. The photo itself says how much of
 * each rim pixel is product. Everything away from an opening stays as it was.
 */
export function clearSubjectOpenings(mask: Uint8Array, photo: Photo, openings: readonly SubjectOpening[], foundWidth: number, foundHeight: number): Uint8Array {
  const { width, height, data } = photo, out = mask.slice(), sx = width / foundWidth, sy = height / foundHeight, band = Math.max(2, Math.round(2 * Math.max(sx, sy)));
  for (const { box, cells } of openings) {
    const margin = band * 5, x0 = Math.max(0, Math.floor(box.x0 * sx) - margin), y0 = Math.max(0, Math.floor(box.y0 * sy) - margin);
    const w = Math.min(width, Math.ceil((box.x1 + 1) * sx) + margin) - x0, h = Math.min(height, Math.ceil((box.y1 + 1) * sy) + margin) - y0;
    const bw = box.x1 - box.x0 + 3, bh = box.y1 - box.y0 + 3, hole = new Uint8Array(bw * bh);
    // One pixel wider than its flat ground: the rim's half-covered pixels lie there.
    for (const i of cells) {
      const at = (Math.floor(i / foundWidth) - box.y0 + 1) * bw + i % foundWidth - box.x0 + 1;
      hole[at] = hole[at - 1] = hole[at + 1] = hole[at - bw] = hole[at + bw] = 1;
    }
    let product = new Float32Array(w * h).fill(1);
    const pixels = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      const from = ((y0 + y) * width + x0) * 4;
      pixels.set(data.subarray(from, from + w * 4), y * w * 4);
      const hy = Math.floor((y0 + y + 0.5) / sy) - box.y0 + 1;
      if (hy < 0 || hy >= bh) continue;
      for (let x = 0; x < w; x += 1) {
        const hx = Math.floor((x0 + x + 0.5) / sx) - box.x0 + 1;
        if (hx >= 0 && hx < bw && hole[hy * bw + hx]) product[y * w + x] = 0;
      }
    }
    product = fitObjectEdgeToPhoto(feather(feather(product, w, h, band >> 1), w, h, band >> 1), { width: w, height: h, data: pixels }, band) as typeof product;
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const at = (y0 + y) * width + x0 + x, kept = Math.round(product[y * w + x]! * 255);
      if (kept < out[at]!) out[at] = kept;
    }
  }
  return out;
}

/** Mean over a square of half width `radius`; the frame's border repeats. */
function feather(source: Float32Array<ArrayBuffer>, w: number, h: number, radius: number): Float32Array<ArrayBuffer> {
  let from = source;
  for (const [step, length, next, lines] of [[1, w, w, h], [w, h, 1, w]] as const) {
    const to = new Float32Array(from.length);
    for (let line = 0; line < lines; line += 1) for (let k = 0; k < length; k += 1) {
      let sum = 0;
      for (let d = -radius; d <= radius; d += 1) sum += from[line * next + Math.max(0, Math.min(length - 1, k + d)) * step]!;
      to[line * next + k * step] = sum / (radius * 2 + 1);
    }
    from = to;
  }
  return from;
}
