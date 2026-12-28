import { alphaBoundingBox } from './layout';
import { dilate, labelComponents, squaredDistanceTransform } from './morphology';

export interface OutlinePhoto { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }
type Rgb = readonly [number, number, number];
/** A part of a photo, from 0 to 1 of its sides. */
export interface OutlinePlace { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
/** A pixel on the photo, 0 to 1: old ground inside, no edge where the outline runs, or product left out. */
export interface OutlineDoubt { readonly x: number; readonly y: number; readonly weight: number; readonly kind: 'ground' | 'plain' | 'missing' | 'hanging' }
/** Whether a pixel of the working grid lies in a place a person has looked at and answered for. */
type Answered = ((x: number, y: number) => boolean) | null;

const HALF = 128;
const SAMPLES = 96, GATHER = 6;
const NOISE = 12;

/** A colour counts as a side's own when this share of its samples hold it: a crumb already taken in is rarer. */
const PRODUCT_SHARE = 0.08, BACKDROP_SHARE = 0.03;
const distances = new Float64Array(SAMPLES), nearest = new Float64Array(SAMPLES);
/** The distance that `share` of the first `count` values do not exceed (by insertion: only a few are kept). */
function ranked(values: Float64Array, count: number, share: number): number {
  const keep = Math.max(1, Math.ceil(count * share));
  let held = 0;
  for (let i = 0; i < count; i++) {
    const v = values[i]!;
    if (held === keep && v >= nearest[held - 1]!) continue;
    let j = held < keep ? held++ : keep - 1;
    while (j > 0 && nearest[j - 1]! > v) { nearest[j] = nearest[j - 1]!; j--; }
    nearest[j] = v;
  }
  return nearest[held - 1]!;
}

const length = (x: number, y: number, z: number): number => Math.sqrt(x * x + y * y + z * z);

/** A deep product pixel reads as backdrop past this; at MOST_MISREAD of them the reading is not used at all. */
const MISREAD = 0.2, MOST_MISREAD = 0.12;

/** How a colour reads against the samples of both sides: -1 backdrop to 1 product. */
function compare(r: number, g: number, b: number, product: Float64Array, backdrop: Float64Array): number {
  let count = 0;
  for (let i = 0; i < product.length; i += 3) distances[count++] = length(product[i]! - r, product[i + 1]! - g, product[i + 2]! - b);
  const toProduct = ranked(distances, count, PRODUCT_SHARE);
  count = 0;
  for (let i = 0; i < backdrop.length; i += 3) {
    const br = backdrop[i]!, bg = backdrop[i + 1]!, bb = backdrop[i + 2]!;
    // The backdrop in less light is still backdrop.
    const lit = Math.max(0.5, Math.min(1.03, (br * r + bg * g + bb * b) / Math.max(1, br * br + bg * bg + bb * bb)));
    distances[count++] = length(br * lit - r, bg * lit - g, bb * lit - b) + 8 * Math.max(0, 1 - lit);
  }
  const toBackdrop = ranked(distances, count, BACKDROP_SHARE), reading = (toBackdrop - toProduct) / (toBackdrop + toProduct + NOISE);
  // A colour both sides hold (a grey print on a grey sheet) says nothing.
  return reading * Math.min(1, Math.max(0, ((reading < 0 ? toProduct : toBackdrop) - 12) / 14));
}

interface OutlineReading {
  readonly box: { x: number; y: number; width: number; height: number };
  /** Per box pixel: how the photo reads near the outline, -1 backdrop to 1 product; 0 away from it or undecided. */
  readonly evidence: Float32Array;
  /** Pixels deeper inside than an edge is soft that the outline has half clear although the photo shows product there. */
  readonly faded: number[];
  readonly inDepth: Float64Array; readonly outDepth: Float64Array;
  readonly reach: number; readonly unit: number; readonly contour: number;
}

/** The old backdrop shows on the new background past this many levels; a white sheet on white leaves only its own soft shade. */
const SHOWS = 20;

/** An outline is soft this many working pixels deep. */
const EDGE_DEPTH = 2;

/** The side of a tile the outline is asked about piece by piece. */
const tileOf = (unit: number): number => Math.max(8, Math.round(14 * unit));

function readOutline(photo: OutlinePhoto, alpha: Uint8Array, background: Rgb): OutlineReading | null {
  const { width, height, rgba } = photo;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0, i = y * width; x < width; x++, i++) if (alpha[i]! >= HALF) {
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y;
  }
  if (right < 0) return null;
  const unit = Math.max(right - left + 1, bottom - top + 1) / 850, reach = Math.max(5, Math.ceil(8 * unit)), pad = reach + Math.ceil(18 * unit) + 4;
  left = Math.max(0, left - pad); top = Math.max(0, top - pad); right = Math.min(width - 1, right + pad); bottom = Math.min(height - 1, bottom + pad);
  const w = right - left + 1, h = bottom - top + 1, n = w * h;
  const inside = new Uint8Array(n), outside = new Uint8Array(n);
  let contour = 0;
  for (let y = 0, k = 0; y < h; y++) for (let x = 0, i = (top + y) * width + left; x < w; x++, i++, k++) if (alpha[i]! >= HALF) inside[k] = 1; else outside[k] = 1;
  for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k++) { if (x + 1 < w && inside[k] !== inside[k + 1]) contour++; if (y + 1 < h && inside[k] !== inside[k + w]) contour++; }
  const inDepth = squaredDistanceTransform(outside, w, h), outDepth = squaredDistanceTransform(inside, w, h);
  for (let k = 0; k < n; k++) { inDepth[k] = Math.sqrt(inDepth[k]!); outDepth[k] = Math.sqrt(outDepth[k]!); }

  const evidence = new Float32Array(n), faded: number[] = [], tile = tileOf(unit), far = reach + 14 * unit;
  const colour = (k: number, c: number) => rgba[((top + Math.floor(k / w)) * width + left + k % w) * 4 + c]!;
  /** Colours of the deepest pixels on one side near a tile: the side as it surely is, away from the edge in question. */
  const gather = (tx: number, ty: number, depth: Float64Array, tiles: number): Float64Array => {
    const x0 = Math.max(0, tx - tiles * tile), x1 = Math.min(w, tx + (tiles + 1) * tile), y0 = Math.max(0, ty - tiles * tile), y1 = Math.min(h, ty + (tiles + 1) * tile);
    const step = Math.max(1, Math.floor(Math.sqrt((x1 - x0) * (y1 - y0) / 2500))), deep: number[] = [];
    let most = 0;
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) { const d = depth[y * w + x]!; if (d >= 2 && d <= far) most = Math.max(most, Math.min(d, reach)); }
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) { const d = depth[y * w + x]!; if (d >= 2 && d <= far && d >= most * 0.75) deep.push(y * w + x); }
    const out = new Float64Array(Math.min(SAMPLES, deep.length) * 3), stride = deep.length / Math.min(SAMPLES, deep.length || 1);
    for (let s = 0; s * 3 < out.length; s++) for (let c = 0; c < 3; c++) out[s * 3 + c] = colour(deep[Math.floor(s * stride)]!, c);
    return out;
  };
  for (let ty = 0; ty < h; ty += tile) for (let tx = 0; tx < w; tx += tile) {
    let product: Float64Array | null = null, backdrop: Float64Array | null = null, shows = false, doubted = false;
    const bottomRow = Math.min(h, ty + tile), rightColumn = Math.min(w, tx + tile);
    for (let y = ty; y < bottomRow; y++) for (let x = tx; x < rightColumn; x++) {
      const k = y * w + x;
      if (inDepth[k]! > reach || outDepth[k]! > reach) continue;
      if (!product || !backdrop) {
        product = gather(tx, ty, inDepth, 6); backdrop = gather(tx, ty, outDepth, 2);
        let seen = 0;
        for (let i = 0; i < backdrop.length; i += 3) if (Math.max(Math.abs(backdrop[i]! - background[0]), Math.abs(backdrop[i + 1]! - background[1]), Math.abs(backdrop[i + 2]! - background[2])) >= SHOWS) seen++;
        shows = seen * 2 >= backdrop.length / 3;
      }
      const soft = inDepth[k]! >= EDGE_DEPTH && alpha[(top + y) * width + left + x]! < 255;
      if (product.length < GATHER * 3 || backdrop.length < GATHER * 3 || !shows && inside[k] && !soft) continue;
      const reading = compare(colour(k, 0), colour(k, 1), colour(k, 2), product, backdrop);
      if (soft && reading > 0) faded.push(k);
      if (!shows && inside[k]) continue;
      evidence[k] = reading > 0 || shows ? reading : 0;
      if (evidence[k]! < 0 && inside[k]) doubted = true;
    }
    if (!doubted || !product || !backdrop) continue;
    // The product's own deep pixels, read the same way: where some of them read as backdrop (a print's blended edges, a
    // grey thread), such a reading at the edge proves nothing.
    let misread = 0;
    for (let i = 0; i < product.length; i += 3) if (compare(product[i]!, product[i + 1]!, product[i + 2]!, product, backdrop) < -MISREAD) misread++;
    const trust = Math.max(0, 1 - misread / Math.max(1, product.length / 3 * MOST_MISREAD));
    for (let y = ty; y < bottomRow; y++) for (let x = tx; x < rightColumn; x++) if (evidence[y * w + x]! < 0) evidence[y * w + x]! *= trust;
  }
  return { box: { x: left, y: top, width: w, height: h }, evidence, faded, inDepth, outDepth, reach, unit, contour };
}

/** One 3x3 mean over the pixels the reading covers. */
function even(field: Float32Array, w: number, h: number, covered: Uint8Array): Float32Array {
  const out = new Float32Array(field.length);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const k = y * w + x;
    if (!covered[k]) continue;
    let sum = 0, count = 0;
    for (let j = k - w; j <= k + w; j += w) for (let i = j - 1; i <= j + 1; i++) if (covered[i]) { sum += field[i]!; count++; }
    out[k] = sum / count;
  }
  return out;
}

/** How clearly a pixel itself must read as the other side for it to be a fault. */
const OWN_READING = 0.2;

function judgeOutline(photo: OutlinePhoto, alpha: Uint8Array, background: Rgb, seen: boolean, answered: Answered = null) {
  const read = readOutline(photo, alpha, background);
  if (!read) return null;
  const { box, reach, unit, inDepth, outDepth, contour } = read, { width: w, height: h } = box;
  const covered = new Uint8Array(w * h);
  for (let k = 0; k < covered.length; k++) covered[k] = inDepth[k]! <= reach && outDepth[k]! <= reach ? 1 : 0;
  let score = read.evidence;
  for (let pass = 0; pass < Math.max(1, Math.round(1.5 * unit)); pass++) score = even(score, w, h, covered);
  const fault = new Int8Array(w * h);
  for (let k = 0; k < fault.length; k++) {
    if (!covered[k] || Math.abs(score[k]!) <= 0.3) continue;
    const p = ((box.y + Math.floor(k / w)) * photo.width + box.x + k % w) * 4;
    const seen = Math.max(Math.abs(photo.rgba[p]! - background[0]), Math.abs(photo.rgba[p + 1]! - background[1]), Math.abs(photo.rgba[p + 2]! - background[2]));
    if (seen < SHOWS) continue;
    // The pixel itself must read so too: evened, a rim one pixel off (a model draws on a coarser grid) reaches one pixel deeper.
    if (inDepth[k]! > 1.2 && score[k]! < -0.3 && read.evidence[k]! < -OWN_READING) fault[k] = -1;
    if (outDepth[k]! > 1.2 && score[k]! > 0.3 && read.evidence[k]! > OWN_READING) fault[k] = 1;
  }
  const { label, move } = changesFor(photo, read, score, fault, seen), deep = deepFaults(fault, read);
  dropNibbles(label, move, deep, w, h);
  const per = 1 / contour / unit, all = { tookIn: 0, leftOut: 0, sureIn: 0, sureOut: 0 }, holds = { tookIn: 0, leftOut: 0, sureIn: 0, sureOut: 0 };
  for (let k = 0; k < fault.length; k++) if (fault[k]) {
    const side = fault[k]! < 0 ? 'tookIn' : 'leftOut';
    const counts = deep[k] && !answered?.(box.x + k % w, box.y + Math.floor(k / w));
    all[side] += per; if (counts) holds[side] += per;
    if (move[k]) { all[label[k] ? 'sureIn' : 'sureOut'] += per; if (counts) holds[label[k] ? 'sureIn' : 'sureOut'] += per; }
  }
  const plain = seen ? bareShare(photo, read, background, tileOf(unit), answered) : { share: 0, at: [] };
  return { read, label, move, fault, deep, ...all, holds, bare: plain.share, bareAt: plain.at };
}

/** An edge is itself this many pixels soft: a rim no deeper is the lens, or an outline a pixel off, not old backdrop. */
const SOFT_EDGE = 2.5;

/** Marks the faults whose joined piece reaches past an edge's own softness: only these can hold a photo. */
function deepFaults(fault: Int8Array, { box: { width: w, height: h }, inDepth, outDepth }: OutlineReading): Uint8Array {
  const deep = new Uint8Array(fault.length), stack: number[] = [];
  for (let k = 0; k < fault.length; k++) if (fault[k] && Math.max(inDepth[k]!, outDepth[k]!) > SOFT_EDGE) { deep[k] = 1; stack.push(k); }
  while (stack.length) {
    const k = stack.pop()!, x = k % w;
    for (const j of [x > 0 ? k - 1 : -1, x + 1 < w ? k + 1 : -1, k - w, k + w]) if (j >= 0 && j < w * h && !deep[j] && fault[j] === fault[k]) { deep[j] = 1; stack.push(j); }
  }
  return deep;
}

/**
 * Takes back the shallow changes that make the outline longer. A crumb that goes makes it shorter; an outline drawn evenly a
 * pixel wide, trimmed here and there, only gets notches.
 */
function dropNibbles(label: Uint8Array, move: Uint8Array, deep: Uint8Array, w: number, h: number): void {
  const seen = new Uint8Array(move.length), stack: number[] = [];
  for (let start = 0; start < move.length; start++) {
    if (!move[start] || seen[start]) continue;
    const members: number[] = [];
    let reachesDeep = false, longer = 0;
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const k = stack.pop()!;
      members.push(k); if (deep[k]) reachesDeep = true;
      for (const j of neighbours(k, w, h)) {
        if (label[j] !== label[k]) longer += move[j] ? 0 : -1;
        else if (!move[j]) longer++;
        else if (!seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (!reachesDeep && longer > 0) for (const k of members) move[k] = 0;
  }
}

const CHANGE = 0.12;

/** Levels the photo must step by where a mended outline runs, and how much more than where the old one ran. */
const LEAST_STEP = 16, STEP_GAIN = 1.4;

/** A weaker step is the photo's edge too on calm ground: this many levels, and this many times what the ground steps by itself. */
const CALM_STEP = 8, CALM_GAIN = 2;

/** How far the photo steps from a pixel inside an outline to three pixels outside it, asked at (x, y) towards (dx, dy). */
function stepAcross(photo: OutlinePhoto, { x: left, y: top, width: w, height: h }: OutlineReading['box']) {
  const colour = (x: number, y: number, c: number) => photo.rgba[((top + Math.max(0, Math.min(h - 1, y))) * photo.width + left + Math.max(0, Math.min(w - 1, x))) * 4 + c]!;
  return (x: number, y: number, dx: number, dy: number): number => {
    let most = 0;
    for (let c = 0; c < 3; c++) most = Math.max(most, Math.abs(colour(x - dx, y - dy, c) - colour(x + 3 * dx, y + 3 * dy, c)));
    return most;
  };
}

/** The same step taken on the ground near `k`, well off the outline: a carpet's own is as large as a faint edge. */
function groundStep({ box: { width: w, height: h }, outDepth, reach }: OutlineReading, step: ReturnType<typeof stepAcross>, k: number): number {
  const cx = k % w, cy = Math.floor(k / w), far = 2 * reach;
  let sum = 0, count = 0;
  for (let y = Math.max(0, cy - far); y <= Math.min(h - 1, cy + far); y += 2) for (let x = Math.max(0, cx - far); x <= Math.min(w - 1, cx + far); x += 2) {
    const d = outDepth[y * w + x]!;
    if (d >= 6 && d <= far) { sum += step(x, y, 1, 0) + step(x, y, 0, 1); count += 2; }
  }
  return count ? sum / count : Infinity;
}

/**
 * Share of an outline that runs where the photo has no edge, tile by tile, through ground that shows on the new background.
 * On a product's own edge there is next to none, however much of it has the ground's colour; an outline drawn too wide runs
 * through plain ground, and this sees that at any width, where colours alone see it only within `reach`.
 */
function bareShare(photo: OutlinePhoto, { box, inDepth }: OutlineReading, background: Rgb, tile: number, answered: Answered): { share: number; at: number[] } {
  const { width: w, height: h } = box, across = Math.ceil(w / tile), tiles = across * Math.ceil(h / tile), step = stepAcross(photo, box);
  const sum = new Float64Array(tiles), count = new Int32Array(tiles), shown = new Int32Array(tiles);
  const at: number[] = [], shownAt: number[] = [];
  let all = 0, bare = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inDepth[y * w + x]) continue;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || inDepth[ny * w + nx]) continue;
      const t = Math.floor(y / tile) * across + Math.floor(x / tile), p = ((box.y + ny) * photo.width + box.x + nx) * 4;
      sum[t] += step(x, y, dx, dy); count[t]++; all++;
      if (background.some((v, c) => Math.abs(photo.rgba[p + c]! - v) >= SHOWS) && !answered?.(box.x + nx, box.y + ny)) { shown[t]++; shownAt.push(y * w + x); }
    }
  }
  for (let t = 0; t < tiles; t++) if (sum[t]! < CALM_STEP * count[t]!) bare += shown[t]!;
  for (const k of shownAt) { const t = Math.floor(Math.floor(k / w) / tile) * across + Math.floor(k % w / tile); if (sum[t]! < CALM_STEP * count[t]!) at.push(k); }
  return { share: bare / Math.max(1, all), at };
}

/** Levels within which a colour runs on, and within which it is the backdrop's very colour. */
const RUNS_ON = 20, VERY_COLOUR = 14;
const neighbours = (k: number, w: number, h: number): number[] => { const x = k % w; return [x > 0 ? k - 1 : -1, x + 1 < w ? k + 1 : -1, k - w, k + w].filter(j => j >= 0 && j < w * h); };

/** Marks the patches that would go and are all that joins two real parts of the product there, as a band round a thin ring is. */
function markJoins(label: Uint8Array, move: Uint8Array, w: number, h: number, tile: number): Uint8Array {
  const joins = new Uint8Array(move.length), seen = new Uint8Array(move.length), stack: number[] = [];
  for (let start = 0; start < move.length; start++) {
    if (!move[start] || !label[start] || seen[start]) continue;
    const members: number[] = [], touched = new Set<number>(), top = Math.floor(start / w);
    let left = w, right = 0, bottom = 0;
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const k = stack.pop()!;
      members.push(k); left = Math.min(left, k % w); right = Math.max(right, k % w); bottom = Math.max(bottom, Math.floor(k / w));
      for (const j of neighbours(k, w, h)) if (label[j]) { if (!move[j]) touched.add(j); else if (!seen[j]) { seen[j] = 1; stack.push(j); } }
    }
    // A long rim joins nothing.
    if (right - left > tile * 4 || bottom - top > tile * 4) continue;
    // The parts it touches, as they hang together within a tile of it. A thread left beside a patch is no part.
    let parts = 0;
    while (touched.size) {
      const from = touched.values().next().value!, part = new Set([from]);
      stack.push(from);
      while (stack.length) for (const j of neighbours(stack.pop()!, w, h)) {
        const x = j % w, y = Math.floor(j / w);
        if (label[j] && !move[j] && !part.has(j) && x >= left - tile && x <= right + tile && y >= top - tile && y <= bottom + tile) { part.add(j); stack.push(j); }
      }
      for (const k of part) touched.delete(k);
      if (part.size >= tile * 3) parts++;
    }
    if (parts > 1) for (const k of members) joins[k] = 1;
  }
  return joins;
}

/**
 * Whether a patch that reads as backdrop is a part of the product: a highlight or a stripe that runs on into it in the
 * same colour, or a piece of a thin ring that joins two parts. Neither is ever cut away. 'maybe' when the patch has the
 * backdrop's very colour, for an opening the outline closed over looks the same: that still counts against the outline.
 */
function ownPart(photo: OutlinePhoto, { box, inDepth, outDepth, reach }: OutlineReading, members: number[], joins: Uint8Array, label: Uint8Array, move: Uint8Array): 'surely' | 'maybe' | null {
  const { width: w, height: h } = box, at = (k: number, c: number) => photo.rgba[((box.y + Math.floor(k / w)) * photo.width + box.x + k % w) * 4 + c]!;
  const mean = [0, 1, 2].map(c => members.reduce((sum, k) => sum + at(k, c), 0) / members.length), off = (k: number) => Math.max(...mean.map((v, c) => Math.abs(at(k, c) - v)));
  let own = joins[members[0]!] === 1;
  const seen = new Set(members), stack = [...members];
  while (stack.length && !own) {
    const k = stack.pop()!;
    // Twice the depth that is read: a thick patch of old backdrop has a core just past it.
    if (!move[k] && inDepth[k]! >= 2 * reach) own = true;
    for (const j of neighbours(k, w, h)) if (label[j] && !move[j] && !seen.has(j) && off(j) <= RUNS_ON) { seen.add(j); stack.push(j); }
  }
  if (!own) return null;
  // Against the ground beside the patch, past the edge's own softness.
  const first = members[0]!, fx = first % w, fy = Math.floor(first / w), far = reach * 2;
  let near = 0, same = 0;
  for (let y = Math.max(0, fy - far); y <= Math.min(h - 1, fy + far); y++) for (let x = Math.max(0, fx - far); x <= Math.min(w - 1, fx + far); x++) {
    const k = y * w + x;
    if (outDepth[k]! <= SOFT_EDGE || outDepth[k]! > far) continue;
    near++; if (off(k) <= VERY_COLOUR) same++;
  }
  return same > near * BACKDROP_SHARE ? 'maybe' : 'surely';
}

/**
 * Takes back every change the photo does not bear out. Backdrop the outline took in goes on outside it without a step and
 * steps where the product starts; a grey print at the edge of a cloth on a grey sheet does neither. Asked piece by piece,
 * a piece being the joined changes within one tile.
 *
 * With `seen` (see `mendOutline`) a piece that has the photo's own edge right at the outline is the product's own and no fault:
 * a mug's shaded side on a sheet of its own blue. Old backdrop runs on past the outline without a step, so it still counts.
 */
function dropUnsupported(photo: OutlinePhoto, read: OutlineReading, label: Uint8Array, move: Uint8Array, fault: Int8Array, tile: number, seen: boolean): void {
  const { box } = read, { width: w, height: h } = box, piece = new Int32Array(w * h), stack: number[] = [], step = stepAcross(photo, box);
  /** Per piece: whether the photo has its edge at the outline there. Null for a piece no part of which lies on the outline. */
  const edges: (boolean | null)[] = [null], inner: number[][] = [];
  // Asked of the patches as they came: one taken back early must not look like product to the next.
  const joins = markJoins(label, move, w, h, tile), asked = move.slice();
  for (let start = 0, id = 0; start < move.length; start++) {
    if (!move[start] || piece[start]) continue;
    const members: number[] = [], tx = Math.floor(start % w / tile), ty = Math.floor(Math.floor(start / w) / tile), was = label[start]!;
    let oldSum = 0, oldCount = 0, newSum = 0, newCount = 0;
    piece[start] = ++id; stack.push(start);
    while (stack.length) {
      const k = stack.pop()!, x = k % w, y = (k - x) / w;
      members.push(k);
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = x + dx, ny = y + dy, j = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        if (move[j] && label[j] === was) {
          if (!piece[j] && Math.floor(nx / tile) === tx && Math.floor(ny / tile) === ty) { piece[j] = id; stack.push(j); }
        } else if (label[j] === was) { newSum += step(x, y, dx, dy); newCount++; } else { oldSum += step(x, y, dx, dy); oldCount++; }
      }
    }
    const before = oldCount ? oldSum / oldCount : 0, after = newCount ? newSum / newCount : 0;
    const own = was ? ownPart(photo, read, members, joins, label, asked) : null, stays = Boolean(own) || !oldCount || after < LEAST_STEP || after < STEP_GAIN * before;
    edges[id] = oldCount ? stays && (before >= LEAST_STEP || seen && before >= Math.max(CALM_STEP, CALM_GAIN * groundStep(read, step, start))) : null;
    if (seen && was && !oldCount) inner.push(members);
    if (stays) for (const k of members) { move[k] = 0; if (own === 'surely' || seen && was && edges[id]) fault[k] = 0; }
  }
  // A piece that lies wholly inside goes by the pieces it hangs on. One that hangs on none may be an opening the outline closed over.
  for (const members of inner) {
    const beside = new Set(members.flatMap(k => neighbours(k, w, h).map(j => piece[j]!)).filter(id => id && edges[id] !== null));
    if (beside.size && [...beside].every(id => edges[id])) for (const k of members) fault[k] = 0;
  }
}

/** Every fault with the weaker pixels beside it that read the same way, less what the photo does not bear out. */
function changesFor(photo: OutlinePhoto, { box, inDepth, outDepth, reach, unit, ...rest }: OutlineReading, score: Float32Array, fault: Int8Array, seen: boolean) {
  const { width: w, height: h } = box, n = w * h, label = new Uint8Array(n), move = new Uint8Array(n), stack: number[] = [];
  for (let k = 0; k < n; k++) { label[k] = inDepth[k]! > 0 ? 1 : 0; if (fault[k]) { move[k] = 1; stack.push(k); } }
  while (stack.length) {
    const k = stack.pop()!, x = k % w, was = label[k]!;
    for (const j of [x > 0 ? k - 1 : -1, x + 1 < w ? k + 1 : -1, k - w, k + w]) {
      if (j < 0 || j >= n || move[j] || label[j] !== was || inDepth[j]! > reach || outDepth[j]! > reach) continue;
      if (was ? score[j]! < -CHANGE : score[j]! > CHANGE) { move[j] = 1; stack.push(j); }
    }
  }
  dropUnsupported(photo, { box, inDepth, outDepth, reach, unit, ...rest }, label, move, fault, tileOf(unit), seen);
  return { label, move };
}

/** A piece this small (share of the product), most of its rim beside changes, stood in the middle of what went. */
const LOOSE_PIECE = 0.01, LOOSE_RIM = 0.6;

/** Drops pieces the changes cut loose, or left hanging by a corner; false when a real part of the product would go. */
function dropLoosePieces(label: Uint8Array, next: Uint8Array, w: number): boolean {
  const n = next.length, piece = new Int32Array(n), stack: number[] = [], pieces: { members: number[]; rim: number; changed: number }[] = [];
  const beside = (k: number) => { const x = k % w; return [x > 0 ? k - 1 : -1, x + 1 < w ? k + 1 : -1, k - w, k + w].filter(j => j >= 0 && j < n); };
  const core = next.map((value, k) => value && beside(k).every(j => next[j]) ? 1 : 0);
  let main = 0;
  for (let start = 0; start < n; start++) {
    if (!core[start] || piece[start]) continue;
    const members: number[] = [];
    let rim = 0, changed = 0;
    piece[start] = pieces.length + 1; stack.push(start);
    while (stack.length) {
      const k = stack.pop()!;
      members.push(k);
      for (const j of beside(k)) {
        if (core[j]) { if (!piece[j]) { piece[j] = piece[k]!; stack.push(j); } continue; }
        // `j` is the piece's own rim; what lies past it tells whether the change made that rim.
        rim++;
        if (beside(j).some(i => !next[i] && label[i])) changed++;
      }
    }
    pieces.push({ members, rim, changed });
    main = Math.max(main, members.length);
  }
  for (const { members, rim, changed } of pieces) {
    if (members.length === main || changed < rim * LOOSE_RIM) continue;
    if (members.length > main * LOOSE_PIECE) return false;
    for (const k of members) { next[k] = 0; for (const j of beside(k)) if (!core[j]) next[j] = 0; }
  }
  // Crumbs too thin to have a core of their own, left where a change was.
  const seen = new Uint8Array(n);
  for (let start = 0; start < n; start++) {
    if (!next[start] || seen[start]) continue;
    const members: number[] = [];
    let changed = false;
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const k = stack.pop()!;
      members.push(k);
      for (const j of beside(k)) if (next[j]) { if (!seen[j]) { seen[j] = 1; stack.push(j); } } else if (label[j]) changed = true;
    }
    if (changed && members.length < main * LOOSE_PIECE / 10) for (const k of members) next[k] = 0;
  }
  return true;
}

/** How far the old edge's soft fringe reaches past it, on the working grid. */
const FRINGE = 4;

/** One round: the changes are made and the new edge is drawn one pixel soft. Null when they would take the product apart. */
function mendOnce(photo: OutlinePhoto, alpha: Uint8Array, { read: { box }, label, move }: NonNullable<ReturnType<typeof judgeOutline>>): Uint8Array | null {
  const { width: w, height: h } = box, next = label.map((value, k) => move[k] ? 1 - value : value);
  if (!dropLoosePieces(label, next, w)) return null;
  const out = alpha.slice(), at = (x: number, y: number) => (box.y + y) * photo.width + box.x + x;
  // Beside a change the edge is redrawn; the old edge's own soft fringe goes with the patch it belonged to.
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (next[y * w + x] || !label[y * w + x]) continue;
    for (let ny = Math.max(0, y - FRINGE); ny <= Math.min(h - 1, y + FRINGE); ny++) for (let nx = Math.max(0, x - FRINGE); nx <= Math.min(w - 1, x + FRINGE); nx++) {
      if (label[ny * w + nx] || out[at(nx, ny)] === 0) continue;
      let held = false;
      for (let my = Math.max(0, ny - 2); my <= Math.min(h - 1, ny + 2); my++) for (let mx = Math.max(0, nx - 2); mx <= Math.min(w - 1, nx + 2); mx++) if (next[my * w + mx]) held = true;
      if (!held) out[at(nx, ny)] = 0;
    }
  }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const k = y * w + x;
    let near = false, sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const i = k + dy * w + dx;
      if (next[i] !== label[i]) near = true;
      if (next[i]) sum += (dx ? 1 : 2) * (dy ? 1 : 2);
    }
    if (near) out[at(x, y)] = Math.round(255 * sum / 16);
  }
  return out;
}

/** A hole up to this many working pixels is a pinhole; it is filled when it is this near, in levels, to the product round it. */
const PINHOLE = 9, PINHOLE_LEVELS = 24;
/** Fewer pinholes than this are glints or real holes. Accepted outlines had at most 3, speckled ones 6 to 100. */
const SPECKLED = 6;

/**
 * Fills the pinholes a cut leaves in a product that shares colours with its backdrop (a grey knit on a grey sheet): the
 * photo shows product there, in the product's own colour. A hole that shows something else stays. Null when nothing is filled.
 */
function fillPinholes({ width: w, height: h, rgba }: OutlinePhoto, alpha: Uint8Array, background: Rgb): Uint8Array | null {
  const seen = new Uint8Array(w * h), stack: number[] = [];
  const pinholes: number[][] = [];
  for (let start = 0; start < seen.length; start++) {
    if (seen[start] || alpha[start]! >= HALF) continue;
    const hole: number[] = [], rim = new Set<number>();
    let open = false;
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const k = stack.pop()!, x = k % w, y = (k - x) / w;
      if (hole.length <= PINHOLE) hole.push(k);
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) { open = true; continue; }
      for (const j of [k - 1, k + 1, k - w, k + w]) {
        if (alpha[j]! >= HALF) { if (hole.length <= PINHOLE) rim.add(j); } else if (!seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (open || hole.length > PINHOLE) continue;
    const mean = (pixels: Iterable<number>, c: number) => { let sum = 0, count = 0; for (const k of pixels) { sum += rgba[k * 4 + c]!; count++; } return sum / count; };
    const most = (other: (c: number) => number) => Math.max(...[0, 1, 2].map(c => Math.abs(mean(hole, c) - other(c))));
    if (most(c => mean(rim, c)) > PINHOLE_LEVELS || most(c => background[c]!) < SHOWS) continue;
    pinholes.push([...hole, ...rim]);
  }
  if (pinholes.length < SPECKLED) return null;
  const out = alpha.slice();
  for (const pixels of pinholes) for (const k of pixels) out[k] = 255;
  return out;
}

/** The subject's longer side on the working grid, at most about twice this. */
const WORKING_SIDE = 850;

/** The part of the photo the subject stands on, block-averaged by a whole number, so one photo always reduces to the same bytes. */
export function reduceToSubject(photo: OutlinePhoto, alpha: Uint8Array): { small: OutlinePhoto; smallAlpha: Uint8Array; x0: number; y0: number; by: number } | null {
  const { width, height, rgba } = photo;
  let left = width, right = -1, top = height, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0, i = y * width; x < width; x++, i++) if (alpha[i]! >= HALF) {
    if (x < left) left = x; if (x > right) right = x; if (y < top) top = y; bottom = y;
  }
  if (right < 0) return null;
  const side = Math.max(right - left, bottom - top) + 1, by = Math.max(1, Math.floor(side / WORKING_SIDE)), pad = Math.ceil(side * 0.05) + 8;
  const x0 = Math.max(0, left - pad), y0 = Math.max(0, top - pad);
  const w = Math.floor((Math.min(width, right + 1 + pad) - x0) / by), h = Math.floor((Math.min(height, bottom + 1 + pad) - y0) / by);
  const out = new Uint8Array(w * h * 4), outAlpha = new Uint8Array(w * h), area = by * by;
  for (let y = 0, k = 0; y < h; y++) for (let x = 0; x < w; x++, k++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < by; sy++) for (let sx = 0, i = (y0 + y * by + sy) * width + x0 + x * by; sx < by; sx++, i++) {
      r += rgba[i * 4]!; g += rgba[i * 4 + 1]!; b += rgba[i * 4 + 2]!; a += alpha[i]!;
    }
    out[k * 4] = Math.round(r / area); out[k * 4 + 1] = Math.round(g / area); out[k * 4 + 2] = Math.round(b / area); out[k * 4 + 3] = 255;
    outAlpha[k] = Math.round(a / area);
  }
  return { small: { width: w, height: h, rgba: out }, smallAlpha: outAlpha, x0, y0, by };
}

/** Faults, in units of the outline's own length by a 1/850 of the product, from which it is mended; a round must take off a third. */
const MENDS = 0.004, GAIN = 0.67;
/**
 * Deep faults left after the mend past which nobody should release it unseen: old backdrop inside, product left out. On 97
 * photos accepted outlines measured 0.005 or less, refused ones 0.014 to 0.16.
 */
const HOLDS = 0.01, HOLDS_CUT = 0.02;
/** An outline this wrong before the mend is held with the mended picture: what stays wrong in it (a gap closed over, a bitten strap) is past this reading. */
const FAR_OFF = 0.2;
/**
 * The most of an outline a model drew that may run through plain ground. On ten photos right outlines measured 0.06 or less,
 * and the same ones drawn a hundredth of the product too wide 0.77 to 0.96, where that ground shows. A rim or a strip only a
 * few pixels wide can measure as little as a right outline: the colours see that one.
 */
const BARE = 0.08;

/** Share of the left-out product that may still be missing for what came back to stand. */
const PATCHY = 0.3;

const ROUNDS = 3;

type Judged = NonNullable<ReturnType<typeof judgeOutline>>;
function mendRounds(photo: OutlinePhoto, alpha: Uint8Array, before: Judged, background: Rgb, seen: boolean, giveBack: boolean, answered: Answered) {
  let mended = alpha, judged = before;
  const sure = (j: Judged) => j.sureIn + (giveBack ? j.sureOut : 0), all = (j: Judged) => j.tookIn + (giveBack ? j.leftOut : 0);
  for (let round = 0; round < ROUNDS && sure(judged) > MENDS; round++) {
    const { label } = judged, move = giveBack ? judged.move : judged.move.map((on, k) => on && label[k] ? 1 : 0);
    const next = mendOnce(photo, mended, { ...judged, move }), again = next && judgeOutline(photo, next, background, seen, answered);
    if (!next || !again || sure(again) > sure(judged) * GAIN || all(again) > all(judged)) break;
    mended = next; judged = again;
  }
  return { mended, judged };
}

/** Share of what a gap touches that must be solid product for the gap to be product as well. */
const ENCLOSED = 0.7;

/**
 * A model fades its outline out over many pixels where it is unsure, a dark bottle on its own shadow: the product's foot turns
 * half clear, and a few hundredths of white already show on black. Such pixels are solid as far as the product's own colour
 * runs on from the solid part. Past a step in colour lies its shadow, however tinted by it, and that stays soft. The same
 * array when nothing is made solid.
 */
function firmUp(photo: OutlinePhoto, alpha: Uint8Array, { box, faded }: OutlineReading): Uint8Array {
  if (!faded.length) return alpha;
  const { width: w } = photo, at = (k: number) => (box.y + Math.floor(k / box.width)) * w + box.x + k % box.width;
  const waiting = new Set(faded.map(at)), from = new Map<number, number>();
  const around = (i: number) => [i - 1, i + 1, i - w, i + w];
  const runsOn = (i: number, seed: number) => [0, 1, 2].every(c => Math.abs(photo.rgba[i * 4 + c]! - photo.rgba[seed * 4 + c]!) <= RUNS_ON);
  let front: number[] = [];
  const take = (i: number, seed: number, next: number[]) => { if (waiting.has(i) && !from.has(i) && runsOn(i, seed)) { from.set(i, seed); next.push(i); } };
  for (const i of waiting) for (const j of around(i)) if (alpha[j] === 255) take(i, j, front);
  while (front.length) {
    const next: number[] = [];
    for (const i of front) for (const j of around(i)) take(j, from.get(i)!, next);
    front = next;
  }
  // A gap with solid product nearly all round it is product too: dark glass goes from gray to black within a few pixels.
  // A shadow lies along the outer side instead, so half of what it touches is not product.
  const seen = new Set<number>();
  for (const start of waiting) {
    if (from.has(start) || seen.has(start)) continue;
    const gap = [start];
    let firm = 0, all = 0;
    seen.add(start);
    for (const i of gap) for (const j of around(i)) {
      if (waiting.has(j) && !from.has(j)) { if (!seen.has(j)) { seen.add(j); gap.push(j); } } else { all++; if (alpha[j] === 255 || from.has(j)) firm++; }
    }
    if (firm >= all * ENCLOSED) for (const i of gap) from.set(i, i);
  }
  // Decided evenly: each goes with most of the product round it, or single pixels stand out as specks, light or dark.
  let solid = new Set(from.keys());
  for (let pass = 0; pass < 2; pass++) {
    const now = solid;
    solid = new Set([...waiting].filter(i => {
      let firm = 0, all = 0;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
        const j = i + dy * w + dx, on = alpha[j] === 255 || now.has(j);
        if (on || waiting.has(j)) { all++; if (on) firm++; }
      }
      return firm > all * 0.6;
    }));
  }
  if (!solid.size) return alpha;
  const out = alpha.slice();
  for (const i of solid) out[i] = 255;
  return out;
}

/** How far, as a share of the product's longer side, the edge a person showed may move. */
const BAND = 0.006;

/** `mended` without the changes, piece by piece, that reach farther than the band from the edge of `alpha` or cut a thin part, a stick or a strap, in two. */
function withinBand(alpha: Uint8Array, mended: Uint8Array, w: number, h: number): Uint8Array {
  const { labels } = labelComponents(mended.map((v, i) => Number(Math.abs(v - alpha[i]!) >= 128)), w, h, 8), on = alpha.map(v => Number(v >= 128));
  const box = alphaBoundingBox(on, { width: w, height: h }), most = Math.max(2, Math.max(box?.width ?? 0, box?.height ?? 0) * BAND) ** 2;
  const toOff = squaredDistanceTransform(on.map(v => 1 - v), w, h), toOn = squaredDistanceTransform(on, w, h), far = new Set<number>();
  const parts = labelComponents(mended.map(v => Number(v >= 128)), w, h, 8), large = new Set(parts.components.filter(({ pixels }) => pixels > most).map(({ id }) => id)), beside = new Map<number, number>(), cuts = new Set<number>();
  labels.forEach((id, i) => {
    if (!id) return;
    if ((on[i] ? toOff[i]! : toOn[i]!) > most) far.add(id);
    for (const j of on[i] ? [i - 1, i + 1, i - w, i + w] : []) {
      const part = parts.labels[j]!;
      if (large.has(part) && (beside.get(id) ?? part) !== part) cuts.add(id);
      if (large.has(part)) beside.set(id, part);
    }
  });
  // Where a cut is undone, its soft ends go too.
  const uncut = cuts.size ? dilate(Uint8Array.from(labels, id => Number(cuts.has(id))), w, h, 2) : null;
  return far.size || uncut ? mended.map((v, i) => far.has(labels[i]!) || uncut?.[i] ? alpha[i]! : v) : mended;
}

/**
 * The outline where the photo's own edge runs. Each side of an outline is read by the colours deep on that side near the
 * same spot: a pixel inside that has the old backdrop's colour was taken in with it, a pixel outside that has the
 * product's was left out. Such a piece changes sides only when the photo steps where the new edge would run and not where
 * the old one ran, and nothing else moves. Backdrop the colour of the new background shows nothing and is left alone.
 *
 * `held` names why nobody should release what is left. A right outline comes back as the same array.
 *
 * `seen`: the outline was drawn by a model that finds things, not by these same colours. It is then a second witness: where it
 * and the photo's own edge agree, a product in the backdrop's colour is not counted as backdrop left in.
 *
 * `places`: a person saw this very outline, so whether it is the whole product is answered. Where they were asked to look and
 * kept it, what is doubtful is answered too; all else counts.
 */
export function mendOutline(photo: OutlinePhoto, alpha: Uint8Array, background: Rgb, seen = false, places?: readonly OutlinePlace[]) {
  const grid = reduceToSubject(photo, alpha);
  if (!grid) return null;
  const { small, smallAlpha, x0, y0, by } = grid, { width: w, height: h } = small, whole = fillPinholes(small, smallAlpha, background) ?? smallAlpha;
  const answered: Answered = places?.length ? (x, y) => {
    const px = (x0 + (x + 0.5) * by) / photo.width, py = (y0 + (y + 0.5) * by) / photo.height;
    return places.some(({ left, top, right, bottom }) => px >= left && px <= right && py >= top && py <= bottom);
  } : null;
  const before = judgeOutline(small, whole, background, seen, answered);
  if (!before) return null;
  let { mended, judged } = mendRounds(small, whole, before, background, seen, true, answered);
  // Product given back in patches leaves bumps: all but a little of it comes back, or that side of the outline stays as it was.
  if (before.sureOut > 0 && judged.leftOut > before.leftOut * PATCHY) ({ mended, judged } = mendRounds(small, whole, before, background, seen, false, answered));
  if (seen) mended = firmUp(small, mended, judged.read);
  if (places) {
    // The person's own edge stays where they were asked about it, and a change that reaches farther than a narrow band is not made: it is a doubt.
    const kept = withinBand(whole, mended, w, h).map((v, i) => answered?.(i % w, Math.floor(i / w)) ? smallAlpha[i]! : v);
    if (kept.some((v, i) => v !== mended[i])) { mended = kept; judged = judgeOutline(small, mended, background, seen, answered) ?? judged; }
  }
  const left = judged.holds;
  const held = left.tookIn > HOLDS || judged.bare > BARE || !places && before.sureIn + before.sureOut > FAR_OFF ? 'background-residual' as const : left.sureOut > HOLDS_CUT ? 'edge-disagreement' as const : null;
  /** Each doubtful pixel that is left, on the photo, with its part of what holds a photo (1: enough by itself). */
  const doubts = (): OutlineDoubt[] => {
    const { fault, deep, move, label, bareAt, read: { box, contour, unit } } = judged, at = (k: number, weight: number, kind: OutlineDoubt['kind']): OutlineDoubt => ({ kind, x: (x0 + (box.x + k % box.width + 0.5) * by) / photo.width, y: (y0 + (box.y + Math.floor(k / box.width) + 0.5) * by) / photo.height, weight });
    const out = bareAt.map(k => at(k, 1 / contour / BARE, 'plain'));
    fault.forEach((side, k) => { if (deep[k] && (side < 0 || move[k] && !label[k])) out.push(at(k, 1 / contour / unit / (side < 0 ? HOLDS : HOLDS_CUT), side < 0 ? 'ground' : 'missing')); });
    return out;
  };
  if (mended === smallAlpha) return { mask: alpha, before, after: judged, held, doubts };
  // Only the change goes back to full size: where nothing changed the outline keeps its own values.
  const mask = alpha.slice(), delta = (x: number, y: number) => x < 0 || y < 0 || x >= w || y >= h ? 0 : mended[y * w + x]! - smallAlpha[y * w + x]!;
  for (let y = 0; y < h * by; y++) for (let x = 0; x < w * by; x++) {
    const fx = (x + 0.5) / by - 0.5, fy = (y + 0.5) / by - 0.5, cx = Math.floor(fx), cy = Math.floor(fy);
    const a = delta(cx, cy), b = delta(cx + 1, cy), c = delta(cx, cy + 1), d = delta(cx + 1, cy + 1);
    if (!a && !b && !c && !d) continue;
    const u = fx - cx, v = fy - cy, i = (y0 + y) * photo.width + x0 + x, change = (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
    // Where the mended grid is wholly clear or wholly product around a change, so is the full size: no trace of the old edge stays.
    const all = [[cx, cy], [cx + 1, cy], [cx, cy + 1], [cx + 1, cy + 1]].map(([px, py]) => px! < 0 || py! < 0 || px! >= w || py! >= h ? 0 : mended[py! * w + px!]!);
    mask[i] = Math.max(...all) === 0 ? 0 : Math.min(...all) === 255 ? 255 : Math.max(0, Math.min(255, Math.round(alpha[i]! + change)));
  }
  return { mask, before, after: judged, held, doubts };
}

/** What `mendOutline` said of `alpha` on `background` when the outline was chosen, kept beside it so that the run need not ask again. */
export interface OutlineAnswer {
  readonly alpha: Uint8Array;
  readonly background: Rgb;
  readonly mask: Uint8Array;
  readonly held: NonNullable<ReturnType<typeof mendOutline>>['held'];
}

/**
 * What the run will say of a quick outline on the look's own background; null for one it does not ask about. The quick routes
 * separate by color, so on a graded backdrop they take shadow and backdrop in: a held one waits for the object model to draw
 * the product closer. The check made before a run asks this too, so that both always give a photo the same answer.
 */
export function quickOutlineAnswer(photo: OutlinePhoto, quick: { readonly hasAlpha: boolean; readonly evidence: { readonly route: string; readonly alpha: Uint8Array | null } },
  background: Rgb): OutlineAnswer | null {
  const { route, alpha } = quick.evidence;
  if (!alpha || quick.hasAlpha || (route !== 'plain-background' && route !== 'contrast')) return null;
  const found = mendOutline(photo, alpha, background);
  return found && { alpha, background, mask: found.mask, held: found.held };
}

/** The kept answer when it is one about this very outline and background, else a new one. The caller answers for the photo being the same. */
export function outlineAnswer(photo: OutlinePhoto, alpha: Uint8Array, background: Rgb, seen: boolean, kept: OutlineAnswer | undefined, places?: readonly OutlinePlace[]): Pick<OutlineAnswer, 'mask' | 'held'> | null {
  if (kept && kept.alpha.length === alpha.length && kept.background.every((v, c) => v === background[c])) {
    let i = 0;
    while (i < alpha.length && kept.alpha[i] === alpha[i]) i++;
    if (i === alpha.length) return kept.mask === kept.alpha ? { mask: alpha, held: kept.held } : kept;
  }
  return mendOutline(photo, alpha, background, seen, places);
}
