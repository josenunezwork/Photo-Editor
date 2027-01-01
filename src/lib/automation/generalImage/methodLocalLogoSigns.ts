import { checkSourceCornerZonesEmpty } from '@/lib/marketplace/brandMarks';
import { dilate, erode, labelComponents } from '@/lib/marketplace/morphology';
import { AT_OUTLINE, DIRECTIONS, hasLetteringOverEdge, largest, middle, STROKE_REACH, type LogoRaster } from './methodLocalLettering';
import { localMethodWorkingSource, resampleAlphaArea } from './methodLocalSubject';

/** The photo is read at this size, so a letter's stroke is two to ten pixels wide whatever the camera. */
const LOGO_SIGN_EDGE = 1000;
/** A pixel this near the outline is the product's soft edge, not the ground. */
const HALO = 4;
/** Strokes closer than twice this are one mark. */
const JOIN = 4;
/** Signs mostly within this many pixels of the product are usually its contact shadow, so they must be plainer. */
const NEAR = 24;
/** A sign on the ground that comes this near the product may go on over it: nobody can say that it left with the ground. */
const REACHES = 40;
/** The two places on each side of an edge that are compared, and how much of the step either side may change between them. */
const EDGE_NEAR = 3, EDGE_FAR = 7, EDGE_EVEN = 0.35;
/** Times the ground's own grain a stroke must stand out, and the least in levels. */
const GRAIN = 5, FAINTEST = 4;
/** A drawn edge steps this share of its height within two pixels. A cast shadow, also a tight one, stays below. */
const DRAWN = 0.85;
/** A sign no higher than this is a line, not lettering: on the photo itself, and once its grain is smoothed away. */
const LINE = 8, SMOOTH_LINE = 11;
/** Shade goes on in the same direction well beyond a step in it: this far out it has changed this many times the step. At this share of a sign's edge it is shade. */
const SHADE_FAR = 13, SHADE_ON = 1.5, SHADE = 0.8;
/** A part of the outline narrower than twice one of these may be a mark it took in, small or large, and a mark fills this share of its place. */
const NARROW = [16, 30, 45] as const, FILLED = 0.42;
/** Where a shadow is let go, this much of one flat ink at the outline is enough to keep the photo held. The product's rim is this wide. A color this far from that of most of it is foreign to it, and this many pixels of it are more than a zip or a tag. */
const LITTLE_INK = 300, RIM = 16, FOREIGN = 45, FOREIGN_LEAST = 500;
/** The product's own flat strokes: contrast, spread within one stroke, and spread around the one ink color. */
const INK_CONTRAST = 30, INK_FLAT = 10, INK_SAME = 8;

/** A plate: this even in color, of this share of the photo and at most this share of the product, hard-edged nearly all round, and partly against the ground. */
const PLATE_EVEN = 4, PLATE_LEAST = 0.0012, PLATE_MOST = 0.25, PLATE_STEP = 14, PLATE_EDGED = 0.9, PLATE_OUT = 0.2;
/** A label the outline took in, read with its grain smoothed: this even, out beyond the outline beside it by this much, this near the ground, and at an end of the product at most this share of it. */
const LABEL_SAME = 9, LABEL_OUT_BY = 8, LABEL_BESIDE = 6, LABEL_AT_END = 0.08;

export type LogoSign = 'on-the-ground' | 'at-the-frame' | 'across-the-product';
export type LogoSeen = LogoSign | 'none' | 'unsure' | 'filled-corner';
interface Sign { id: number; x0: number; y0: number; x1: number; y1: number; count: number; near: number; drawn: number }

/** How far each pixel stands above, or below, the ground on both of its sides. 0 where `skip` lies at the pixel or beside it. */
function strokeHeights({ width: w, height: h, data }: LogoRaster, skip: Uint8Array | null, only: Uint8Array | null): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (skip?.[i] || only && !only[i]) continue;
    let best = 0;
    for (const reach of STROKE_REACH) for (const [dx, dy] of DIRECTIONS) {
      const sx = dx * reach, sy = dy * reach;
      if (x < sx || x + sx >= w || y < Math.abs(sy) || y + Math.abs(sy) >= h) continue;
      const a = i + sy * w + sx, b = i - sy * w - sx;
      if (skip && (skip[a] || skip[b])) continue;
      for (let c = 0; c < 3; c++) {
        const v = data[i * 4 + c]!, p = v - data[a * 4 + c]!, q = v - data[b * 4 + c]!;
        if (p * q > 0) best = Math.max(best, Math.min(Math.abs(p), Math.abs(q)));
      }
    }
    out[i] = best;
  }
  return out;
}

/** Mean of the nine pixels around each: the grain goes, a stroke of three pixels and every badge stay. */
function smoothed({ width: w, height: h, data }: LogoRaster): LogoRaster {
  const out = new Uint8ClampedArray(data);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) for (let p = (y * w + x) * 4, c = 0; c < 3; c++, p++) {
    let sum = 0;
    for (let q = p - w * 4; q <= p + w * 4; q += w * 4) sum += data[q - 4]! + data[q]! + data[q + 4]!;
    out[p] = sum / 9;
  }
  return { width: w, height: h, data: out };
}

/** The step at a drawn edge: the ground differs from one side to the other and is even on each. A shadow goes on changing. */
function edgeHeights({ width: w, height: h, data }: LogoRaster, halo: Uint8Array): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (halo[i]) continue;
    for (const [d, room] of [[1, Math.min(x, w - 1 - x)], [w, Math.min(y, h - 1 - y)]] as const) {
      if (room < EDGE_FAR || halo[i - EDGE_FAR * d] || halo[i + EDGE_FAR * d]) continue;
      for (let c = 0; c < 3; c++) {
        const at = (k: number) => data[(i + k * d) * 4 + c]!, a = at(-EDGE_NEAR), b = at(EDGE_NEAR), step = Math.abs(a - b);
        if (step > out[i]! && Math.max(Math.abs(at(-EDGE_FAR) - a), Math.abs(at(EDGE_FAR) - b)) <= step * EDGE_EVEN) out[i] = step;
      }
    }
  }
  return out;
}

function groundMedian(heights: Uint8Array, halo: Uint8Array): number {
  const counts = new Uint32Array(256);
  let total = 0, seen = 0;
  for (let i = 0; i < heights.length; i++) if (!halo[i]) { counts[heights[i]!]!++; total++; }
  for (let v = 0; v < 256; v++) { seen += counts[v]!; if (seen * 2 >= total) return v; }
  return 0;
}

/** The largest step between neighbors within two pixels. */
function stepNear({ width: w, height: h, data }: LogoRaster, i: number): number {
  const x = i % w, y = (i - x) / w;
  let step = 0;
  for (let ny = Math.max(1, y - 2); ny <= Math.min(h - 2, y + 2); ny++) for (let nx = Math.max(1, x - 2); nx <= Math.min(w - 2, x + 2); nx++) {
    const p = (ny * w + nx) * 4;
    for (let c = 0; c < 3; c++) step = Math.max(step, Math.abs(data[p - 4 + c]! - data[p + 4 + c]!), Math.abs(data[p - w * 4 + c]! - data[p + w * 4 + c]!));
  }
  return step;
}

interface Read { signs: Sign[]; hits: Uint8Array; labels: Int32Array }

function readSigns(raster: LogoRaster, heights: Uint8Array, least: number, near: Uint8Array, leaveOut: Uint8Array | null): Read {
  const { width: w, height: h } = raster;
  const hits = new Uint8Array(w * h);
  for (let i = 0; i < hits.length; i++) if (heights[i]! > least && !leaveOut?.[i]) hits[i] = 1;
  const { labels, components } = labelComponents(dilate(hits, w, h, JOIN), w, h, 8);
  const signs = new Map<number, Sign>(components.map(c => [c.id, { id: c.id, x0: w, y0: h, x1: 0, y1: 0, count: 0, near: 0, drawn: 0 }]));
  for (let i = 0; i < hits.length; i++) {
    if (!hits[i]) continue;
    const sign = signs.get(labels[i]!)!, x = i % w, y = (i - x) / w;
    sign.x0 = Math.min(sign.x0, x); sign.x1 = Math.max(sign.x1, x); sign.y0 = Math.min(sign.y0, y); sign.y1 = Math.max(sign.y1, y);
    sign.count++; sign.near += near[i]!; sign.drawn += stepNear(raster, i) / heights[i]!;
  }
  return { signs: [...signs.values()].filter(sign => sign.count >= 100), hits, labels };
}

/** The signs that `isSign` lets through. One that is shade nearly all along is read once more without its shade, so that a mark lying in it is still seen. */
function readMarks(raster: LogoRaster, heights: Uint8Array, least: number, near: Uint8Array, leaveOut: Uint8Array | null, isSign: (sign: Sign, read: Read) => boolean): { marks: Sign[]; read: Read; letGo: boolean } {
  const read = readSigns(raster, heights, least, near, leaveOut), marks: Sign[] = [];
  let rest: Uint8Array | null = null;
  for (const sign of read.signs) {
    if (!isSign(sign, read)) continue;
    const shade: number[] = [];
    for (let y = sign.y0; y <= sign.y1; y++) for (let x = sign.x0; x <= sign.x1; x++) { const i = y * raster.width + x; if (read.hits[i] && read.labels[i] === sign.id && isShadeAt(raster, i)) shade.push(i); }
    if (shade.length < sign.count * SHADE) { marks.push(sign); continue; }
    rest ??= heights.slice();
    for (const i of shade) rest[i] = 0;
  }
  if (marks.length || !rest) return { marks, read, letGo: !!rest };
  const again = readSigns(raster, rest, least, near, leaveOut);
  return { marks: again.signs.filter(sign => isSign(sign, again)), read: again, letGo: true };
}

/** Where the ground goes on changing beyond a step as it does at the step: a fall of light or a soft shadow in bands. Beside a mark it is on both sides what it was. */
function isShadeAt({ width: w, height: h, data }: LogoRaster, i: number): boolean {
  const x = i % w, y = (i - x) / w, room = SHADE_FAR + 4;
  if (x < room || y < room || x >= w - room || y >= h - room) return false;
  let most = 0, goesOn = false;
  for (const d of [1, w]) for (let j = i - 3 * d; j <= i + 3 * d; j += d) {
    const over = (near: number, far: number) => [0, 1, 2].map(c => (data[(j + near * d) * 4 + c]! + data[(j + far * d) * 4 + c]! - data[(j - near * d) * 4 + c]! - data[(j - far * d) * 4 + c]!) / 2);
    const step = over(1, 2), size = largest(step);
    if (size <= most) continue;
    most = size;
    const beyond = over(SHADE_FAR - 1, SHADE_FAR + 1);
    goesOn = step.reduce((sum, v, c) => sum + v * beyond[c]!, 0) > SHADE_ON * step.reduce((sum, v) => sum + v * v, 0);
  }
  return goesOn;
}

/** The share of the directions out of its middle in which a sign has an edge well away from the middle: a badge is closed, a crease is not. */
function goesRound(sign: Sign, hits: Uint8Array, labels: Int32Array, near: Uint8Array, w: number, h: number): number {
  const cx = (sign.x0 + sign.x1) / 2, cy = (sign.y0 + sign.y1) / 2, rx = (sign.x1 - sign.x0 + 1) / 2, ry = (sign.y1 - sign.y0 + 1) / 2, met = new Set<number>();
  for (let y = sign.y0; y <= sign.y1; y++) for (let x = sign.x0; x <= sign.x1; x++) {
    const i = y * w + x, dx = (x - cx) / rx, dy = (y - cy) / ry;
    if (hits[i] && labels[i] === sign.id && Math.hypot(dx, dy) >= 0.6) met.add(Math.floor((Math.atan2(dy, dx) / Math.PI + 1) * 11.9999));
  }
  // Where the product's own surround hides the edge, nothing speaks against a badge. That alone makes none.
  if (met.size >= 12) for (let k = 0; k < 24; k++) {
    const turn = ((k + 0.5) / 12 - 1) * Math.PI, x = Math.round(cx + rx * 1.1 * Math.cos(turn)), y = Math.round(cy + ry * 1.1 * Math.sin(turn));
    if (x >= 0 && y >= 0 && x < w && y < h && near[y * w + x]) met.add(k);
  }
  return met.size / 24;
}

function boxOf(inside: Uint8Array, w: number): { width: number; height: number } {
  let x0 = w, x1 = -1, y0 = -1, y1 = -1;
  for (let i = 0; i < inside.length; i++) if (inside[i]) { const x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); if (y0 < 0) y0 = y; y1 = y; }
  return { width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** What lies on a level or upright line this long: a gap between doors, slats or tiles. No stroke of a letter runs over half the product. */
function straightRuns(on: Uint8Array, w: number, h: number, across: number, down: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (const [lines, length, line, step, least] of [[h, w, w, 1, across], [w, h, 1, w, down]] as const) for (let k = 0; k < lines; k++) for (let at = 0, from = 0; at <= length; at++) {
    if (at < length && on[k * line + at * step]) continue;
    if (at - from >= least) for (let q = from; q < at; q++) out[k * line + q * step] = 1;
    from = at + 1;
  }
  return out;
}

/** One flat ink in thin strokes on the matte: lettering or a ring that the outline took in with the product. */
function hasDrawnInk(raster: LogoRaster, inside: Uint8Array, little = false): boolean {
  const { width: w, height: h, data } = raster, heights = strokeHeights(raster, null, inside), ink: number[] = [], bins = new Map<number, number[]>();
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (heights[i]! < INK_CONTRAST) continue;
    let flat = true;
    for (let c = 0; c < 3 && flat; c++) {
      let low = 255, high = 0;
      for (let dy = -w; dy <= w; dy += w) for (let dx = -1; dx <= 1; dx++) { const v = data[(i + dy + dx) * 4 + c]!; low = Math.min(low, v); high = Math.max(high, v); }
      flat = high - low <= INK_FLAT;
    }
    if (!flat) continue;
    const key = data[i * 4]! >> 3 << 10 | data[i * 4 + 1]! >> 3 << 5 | data[i * 4 + 2]! >> 3, bin = bins.get(key);
    ink.push(i);
    if (bin) bin.push(i); else bins.set(key, [i]);
  }
  let lead: number[] = [];
  for (const bin of bins.values()) if (bin.length > lead.length) lead = bin;
  if (lead.length < 100) return false;
  const tone = [0, 1, 2].map(c => lead.map(i => data[i * 4 + c]!).sort((a, b) => a - b)[lead.length >> 1]!);
  const alike = new Uint8Array(w * h), product = boxOf(inside, w);
  for (const i of ink) if (tone.every((v, c) => Math.abs(data[i * 4 + c]! - v) <= INK_SAME)) alike[i] = 1;
  const gaps = hasForeignRim(raster, inside) ? null : straightRuns(dilate(alike, w, h, 1), w, h, product.width / 2, product.height / 2);
  const mark = ink.filter(i => alike[i] && !gaps?.[i]), same = mark.length;
  // Burned-out white is flat by itself, as on a sole or a glaze.
  if (same < (little ? LITTLE_INK : Math.min(...tone) >= 235 ? 1500 : 900) || same < ink.length / 2) return false;
  // A number on a door or a name on a mug lies well inside: that is the product's own. A mark drawn over the outline is also at it.
  const deep = erode(inside, w, h, AT_OUTLINE);
  return mark.filter(i => !deep[i]).length >= same * 0.15;
}

/**
 * A plate from one side of the product to the other, with the outline going straight on above or below it, is a stripe or
 * panel of the product. A badge over the edge ends on the product, and one wider than the product makes the outline step out.
 */
function isOwnBand(plate: readonly number[], inside: Uint8Array, w: number, h: number): boolean {
  for (const down of [false, true]) {
    const lines = down ? w : h, length = down ? h : w, spans = new Map<number, [number, number]>();
    for (const i of plate) {
      const x = i % w, y = (i - x) / w, line = down ? x : y, at = down ? y : x, span = spans.get(line);
      if (span) { span[0] = Math.min(span[0], at); span[1] = Math.max(span[1], at); } else spans.set(line, [at, at]);
    }
    const product = (line: number): [number, number] | null => {
      if (line < 0 || line >= lines) return null;
      let from = 0, to = length - 1;
      const has = (at: number) => inside[down ? at * w + line : line * w + at];
      while (from < length && !has(from)) from++;
      while (to > from && !has(to)) to--;
      return from < length ? [from, to] : null;
    };
    const same = (a: readonly [number, number] | null | undefined, b: readonly [number, number] | null | undefined) => !!a && !!b
      && Math.abs(a[0] - b[0]) <= HALO && Math.abs(a[1] - b[1]) <= HALO;
    const across = [...spans].filter(([line, span]) => same(span, product(line))).length;
    const first = Math.min(...spans.keys()), last = Math.max(...spans.keys());
    if (across >= spans.size * PLATE_EDGED
      && (same(product(first), product(first - AT_OUTLINE)) || same(product(last), product(last + AT_OUTLINE)))) return true;
  }
  return false;
}

/**
 * A door, drawer or face of the product: on each side where it meets the ground, the outline runs on in line beyond one of its
 * ends at least, and nowhere else. Nobody lays a badge down in line with the outline to the pixel.
 */
function isFlush(plate: readonly number[], inside: Uint8Array, w: number, h: number): boolean {
  let x0 = w, x1 = 0, y0 = h, y1 = 0, sides = 0;
  for (const i of plate) { const x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const has = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !!inside[y * w + x];
  // A point `at` along a side and `out` beyond it, for the left, right, upper and lower side.
  for (const [from, to, point] of [
    [y0, y1, (at: number, out: number) => has(x0 - out, at)], [y0, y1, (at: number, out: number) => has(x1 + out, at)],
    [x0, x1, (at: number, out: number) => has(at, y0 - out)], [x0, x1, (at: number, out: number) => has(at, y1 + out)],
  ] as const) {
    let open = 0;
    for (let at = from; at <= to; at++) if (!point(at, AT_OUTLINE)) open++;
    if (open * 2 < to - from + 1) continue;
    sides++;
    const outline = (at: number) => { let out = -HALO; while (out < AT_OUTLINE && point(at, out)) out++; return out; }, middle = outline((from + to) >> 1);
    const ends = [from - AT_OUTLINE, to + AT_OUTLINE].map(at => !point(at, -AT_OUTLINE) ? 'nothing' : Math.abs(outline(at) - middle) <= 2 ? 'in line' : 'elsewhere');
    if (ends.includes('elsewhere') || !ends.includes('in line')) return false;
  }
  return sides > 0;
}

/** The gaps of a cabinet or a shelf as one plate: thin but for the crossings, and nearly all of it on straight lines over half the product. */
function isGaps(plate: readonly number[], inside: Uint8Array, w: number, h: number): boolean {
  const on = new Uint8Array(w * h), product = boxOf(inside, w);
  for (const i of plate) on[i] = 1;
  const lines = straightRuns(on, w, h, product.width / 2, product.height / 2);
  return plate.filter(i => lines[i]).length >= plate.length * PLATE_EDGED && erode(on, w, h, HALO).reduce((sum, v) => sum + v, 0) <= plate.length * 0.01;
}

/** A badge without fine strokes that the outline took in with the product: a flat plate over the product's edge. A real surface shades off somewhere. */
function hasPlate(raster: LogoRaster, inside: Uint8Array): boolean {
  const { width: w, height: h, data } = raster;
  const owner = new Int32Array(w * h), product = inside.reduce((sum, v) => sum + v, 0);
  const apart = (i: number, j: number) => Math.max(Math.abs(data[i * 4]! - data[j * 4]!), Math.abs(data[i * 4 + 1]! - data[j * 4 + 1]!), Math.abs(data[i * 4 + 2]! - data[j * 4 + 2]!));
  for (let seed = 0; seed < owner.length; seed++) {
    if (!inside[seed] || owner[seed]) continue;
    const plate = [seed], rim: number[] = [];
    owner[seed] = seed + 1;
    for (let head = 0; head < plate.length; head++) {
      const i = plate[head]!, x = i % w, y = (i - x) / w;
      let edge = false;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy, j = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || !inside[j] || apart(j, seed) > PLATE_EVEN || owner[j] && owner[j] !== seed + 1) { edge = true; continue; }
        if (!owner[j]) { owner[j] = seed + 1; plate.push(j); }
      }
      if (edge) rim.push(i);
    }
    // Burned-out white and drowned black are even by themselves.
    const low = Math.min(data[seed * 4]!, data[seed * 4 + 1]!, data[seed * 4 + 2]!), high = Math.max(data[seed * 4]!, data[seed * 4 + 1]!, data[seed * 4 + 2]!);
    if (plate.length < w * h * PLATE_LEAST || plate.length > product * PLATE_MOST || low >= 240 || high <= 16) continue;
    let edged = 0, out = 0;
    for (const i of rim) {
      const x = i % w, y = (i - x) / w;
      let step = 0, ground = false;
      for (let ny = Math.max(0, y - 3); ny <= Math.min(h - 1, y + 3); ny++) for (let nx = Math.max(0, x - 3); nx <= Math.min(w - 1, x + 3); nx++) {
        const j = ny * w + nx;
        step = Math.max(step, apart(j, seed));
        if (!inside[j]) ground = true;
      }
      if (step >= PLATE_STEP) edged++;
      if (ground) out++;
    }
    if (edged >= rim.length * PLATE_EDGED && out >= rim.length * PLATE_OUT && !isOwnBand(plate, inside, w, h) && (hasForeignRim(raster, inside) || !isFlush(plate, inside, w, h) && !isGaps(plate, inside, w, h))) return true;
  }
  return false;
}

/** Labels are laid straight: a box, perhaps with round corners, or a disc. A seat or a shelf is seen at a slant. */
const isLabelShaped = (area: number, wide: number, high: number): boolean => area >= wide * high * 0.9
  || Math.max(wide, high) <= Math.min(wide, high) * 1.12 && area >= wide * high * 0.74;

/**
 * Whether a plate stands out beyond the product's own outline. A label laid over the edge does on one side, with the product
 * beside it on the other and going on past both its ends. A door, panel, stripe or patch ends where the outline goes on, and a
 * cap, lid or seat has ground on both sides. At an end of the product only a small plate is a label.
 */
function standsOut(inside: Uint8Array, w: number, h: number, left: number, right: number, top: number, bottom: number, small: boolean): boolean {
  for (const [along, from, to, first, last, length, lines] of [[1, left, right, top, bottom, w, h], [w, top, bottom, left, right, h, w]] as const) for (const back of [false, true]) {
    const held = (line: number, at: number) => line >= 0 && line < lines && at >= 0 && at < length && !!inside[at * along + line * (along === 1 ? w : 1)];
    // How far in from the plate's outer end the product begins on the line beside it. Null where there is none.
    const begins = (line: number): number | null => {
      for (let k = -LABEL_OUT_BY; k <= to - from; k++) if (held(line, back ? to - k : from + k)) return k;
      return null;
    };
    const beside = [begins(first - AT_OUTLINE), begins(last + AT_OUTLINE)].filter(k => k !== null);
    if (!beside.every(k => k >= LABEL_OUT_BY)) continue;
    let joined = 0;
    for (let line = first; line <= last; line++) if (held(line, back ? from - AT_OUTLINE : to + AT_OUTLINE)) joined++;
    if ((beside.length === 2 || beside.length === 1 && small) && joined * 4 >= last - first + 1) return true;
  }
  return false;
}

/**
 * A label or badge over the product's edge that the outline took in: a flat plate, whatever is written on it, hard-edged all
 * round and partly against the ground. A real surface shades off somewhere.
 */
function hasLabel(raster: LogoRaster, inside: Uint8Array): boolean {
  const { width: w, height: h } = raster, { data } = smoothed(raster);
  const owner = new Int32Array(w * h), product = inside.reduce((sum, v) => sum + v, 0), beside = dilate(inside.map(v => 1 - v), w, h, LABEL_BESIDE);
  const apart = (i: number, j: number) => Math.max(Math.abs(data[i * 4]! - data[j * 4]!), Math.abs(data[i * 4 + 1]! - data[j * 4 + 1]!), Math.abs(data[i * 4 + 2]! - data[j * 4 + 2]!));
  for (let seed = 0; seed < owner.length; seed++) {
    if (!inside[seed] || owner[seed]) continue;
    const x0 = seed % w, y0 = (seed - x0) / w;
    // A seed on an edge is of no color that the plate has.
    if (x0 < 2 || y0 < 2 || x0 >= w - 2 || y0 >= h - 2 || [2, -2, 2 * w, -2 * w].some(d => apart(seed, seed + d) > PLATE_EVEN)) continue;
    const plate = [seed];
    let left = x0, right = x0, top = y0, bottom = y0;
    owner[seed] = seed + 1;
    for (let head = 0; head < plate.length; head++) {
      const i = plate[head]!, x = i % w, y = (i - x) / w;
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy, j = ny * w + nx;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || !inside[j] || owner[j] === seed + 1 || apart(j, seed) > LABEL_SAME) continue;
        if (!owner[j]) { owner[j] = seed + 1; plate.push(j); }
      }
    }
    // Burned-out white and drowned black are even by themselves.
    const color = [data[seed * 4]!, data[seed * 4 + 1]!, data[seed * 4 + 2]!];
    if (plate.length < w * h * PLATE_LEAST || plate.length > product * PLATE_MOST || Math.min(...color) >= 240 || Math.max(...color) <= 16) continue;
    // Its outer edge only: what is written on a label is no edge of it.
    const bw = right - left + 3, bh = bottom - top + 3, open = new Uint8Array(bw * bh), stack = [0];
    for (const i of plate) open[(((i - i % w) / w) - top + 1) * bw + i % w - left + 1] = 2;
    const rim: number[] = [];
    open[0] = 1;
    while (stack.length) {
      const i = stack.pop()!, x = i % bw, y = (i - x) / bw;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nx = x + dx, ny = y + dy, j = ny * bw + nx;
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh || open[j] === 1) continue;
        if (open[j] === 2) { rim.push((ny + top - 1) * w + nx + left - 1); open[j] = 3; } else if (!open[j]) { open[j] = 1; stack.push(j); }
      }
    }
    let edged = 0, out = 0;
    for (const i of rim) {
      const x = i % w, y = (i - x) / w;
      let step = 0;
      for (let ny = Math.max(0, y - 4); ny <= Math.min(h - 1, y + 4); ny++) for (let nx = Math.max(0, x - 4); nx <= Math.min(w - 1, x + 4); nx++) step = Math.max(step, apart(ny * w + nx, seed));
      // Where the photo ends, so does the plate.
      const ends = x < 3 || y < 3 || x >= w - 3 || y >= h - 3;
      if (ends || step >= PLATE_STEP) edged++;
      if (ends || beside[i]) out++;
    }
    let solid = 0;
    for (const v of open) if (v !== 1) solid++;
    // An outline that took a margin of ground in has a ring of it. A label is filled, but for what is written on it.
    const wide = right - left + 1, high = bottom - top + 1;
    if (plate.length * 2 >= solid && edged >= rim.length * PLATE_EDGED && out >= rim.length * PLATE_OUT && isLabelShaped(solid, wide, high)
      && standsOut(inside, w, h, left, right, top, bottom, solid <= product * LABEL_AT_END)) return true;
  }
  return false;
}

/**
 * Looks in one photo for a logo, caption or badge nobody taught the run: on the ground, cut by the frame, or drawn across
 * the product's edge. Of several, the one that reaches the product is named, as only that one can stay in a cut-out. Null
 * says none was seen there. Print lying wholly on the product is taken for the product's own: a
 * photo alone cannot tell the two apart. A pale plain disc on rough plaster can also stay unseen.
 */
export function findLogoSign(raster: LogoRaster, alpha: Uint8Array): LogoSign | null {
  const inside = alpha.map(v => v >= 16 ? 1 : 0), { seen, letGo } = signsOnGround(raster, inside);
  if (seen === 'across-the-product' || hasDrawnInk(raster, inside) || hasPlate(raster, inside) || hasLabel(raster, inside) || hasLetteringOverEdge(raster, inside, letGo)) return 'across-the-product';
  return letGo && hasMarkTakenIn(raster, inside) ? 'across-the-product' : seen;
}

/** Whether a piece of the product's rim is of a color that the rest has not, as a badge over the edge is. Lighter and darker is the same color. */
function hasForeignRim({ width: w, height: h, data }: LogoRaster, inside: Uint8Array): boolean {
  const from = erode(inside, w, h, 3), to = erode(inside, w, h, RIM), rim: number[] = [];
  for (let i = 0; i < from.length; i++) if (from[i] && !to[i]) rim.push(i);
  if (!rim.length) return true;
  const red = (i: number) => data[i * 4]! - data[i * 4 + 1]!, blue = (i: number) => data[i * 4 + 2]! - data[i * 4 + 1]!;
  const ownRed = middle(rim.map(red)), ownBlue = middle(rim.map(blue));
  return rim.filter(i => Math.max(Math.abs(red(i) - ownRed), Math.abs(blue(i) - ownBlue)) > FOREIGN).length >= FOREIGN_LEAST;
}

/**
 * A shadow is no reason to hold a photo, but the outline may have taken a mark in beside it. So before a sign is let go as
 * shade, the narrow parts of the outline are read as ground: letters and badges fill their place, straps and stitches do not.
 */
function hasMarkTakenIn(raster: LogoRaster, inside: Uint8Array): boolean {
  const { width: w, height: h } = raster;
  return hasForeignRim(raster, inside) || hasDrawnInk(raster, inside, true) || NARROW.some(wide => {
    const core = dilate(erode(inside, w, h, wide), w, h, wide + 2);
    return signsOnGround(raster, inside.map((v, i) => v && core[i] ? 1 : 0), inside).seen !== null;
  });
}

/** The signs round an outline. `takenIn`: only those that fill their place and lie in there at least in part, where `inside` is that outline without its narrow parts. */
function signsOnGround(raster: LogoRaster, inside: Uint8Array, takenIn?: Uint8Array): { seen: LogoSign | null; letGo: boolean } {
  const { width: w, height: h } = raster;
  let letGo = false;
  const filled = takenIn ? FILLED : 0, counts = (s: Sign, { hits, labels }: Read) => {
    if (!takenIn) return true;
    let there = 0;
    for (let y = s.y0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++) { const i = y * w + x; if (takenIn[i] && hits[i] && labels[i] === s.id) there++; }
    return there * 10 >= s.count;
  };
  const halo = dilate(inside, w, h, HALO), near = dilate(inside, w, h, NEAR);
  const share = (s: Sign) => s.count / ((s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1)), smooth = smoothed(raster);
  const strokes = strokeHeights(raster, halo, null), grain = groundMedian(strokes, halo);
  const smoothStrokes = strokeHeights(smooth, halo, null);
  let seen: LogoSign | null = null;
  const reach = dilate(inside, w, h, REACHES);
  const reaches = (s: Sign, { hits, labels }: { hits: Uint8Array; labels: Int32Array }) => {
    for (let y = s.y0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++) if (reach[y * w + x] && hits[y * w + x] && labels[y * w + x] === s.id) return true;
    return false;
  };
  // Rough plaster is as strong as pale lettering once the grain is gone, but never as dense. A line one stroke high is the edge of a table.
  for (const [heights, dense, line] of [[strokes, 0.08, LINE], [smoothStrokes, 0.16, SMOOTH_LINE]] as const) {
    const least = Math.max(FAINTEST, GRAIN * groundMedian(heights, halo));
    const { marks: drawn, read, letGo: shade } = readMarks(raster, heights, least, near, near, (s, found) => s.drawn / s.count >= DRAWN && share(s) >= Math.max(dense, filled)
      && Math.min(s.x1 - s.x0, s.y1 - s.y0) >= line && counts(s, found));
    letGo ||= shade;
    if (drawn.some(s => reaches(s, read))) return { seen: 'across-the-product', letGo };
    if (drawn.length) seen = 'on-the-ground';
  }
  const beside = readMarks(raster, strokes, Math.max(FAINTEST, GRAIN * grain), near, null,
    (s, found) => s.near >= s.count * 0.3 && s.drawn / s.count >= 1.1 && share(s) >= Math.max(0.2, filled) && s.count >= 300 && counts(s, found));
  letGo ||= beside.letGo;
  if (beside.marks.length) return { seen: 'across-the-product', letGo };
  // A strap is as closed an edge as a badge. A badge in the outline is known by its color.
  if (takenIn) return { seen, letGo };
  // A strong badge on uneven ground is joined to the ground's own faint edges, so each round asks for stronger ones.
  const edges = edgeHeights(smooth, halo);
  for (let least = Math.max(FAINTEST, 2.5 + 1.5 * grain); least < 128; least *= 2) {
    const atFrame = (s: Sign) => s.x0 < 12 || s.y0 < 12 || s.x1 > w - 13 || s.y1 > h - 13;
    const { marks, read, letGo: shade } = readMarks(raster, edges, least, near, near, (s, { hits, labels }) => Math.min(s.x1 - s.x0, s.y1 - s.y0) + 1 >= w * 0.03
      && s.drawn / s.count >= 0.9 && share(s) >= 0.05 && goesRound(s, hits, labels, near, w, h) >= (atFrame(s) ? 0.6 : 0.8));
    letGo ||= shade;
    if (marks.some(s => reaches(s, read))) return { seen: 'across-the-product', letGo };
    if (marks.length) seen ??= atFrame(marks[0]!) ? 'at-the-frame' : 'on-the-ground';
  }
  return { seen, letGo };
}

/** What a photo that no learned logo matched shows, and whether that holds it. `shared`: its folder did share a logo. */
export function seeLogo(photo: { width: number; height: number; rgba: Uint8Array }, matte: Uint8Array, shared: boolean): { logoSeen: LogoSeen; holds: boolean } {
  const grid = localMethodWorkingSource(photo, LOGO_SIGN_EDGE);
  const sign = findLogoSign(grid, resampleAlphaArea(matte, photo.width, photo.height, grid.width, grid.height));
  const corners = checkSourceCornerZonesEmpty(photo, matte);
  // The corner reading takes any shade for ink, which holds most photos with a fall of light. Only what it says of the
  // outline is news here: a badge the product's own outline took in.
  const inOutline = corners.reason === 'detached-matte' || corners.reason === 'thinly-attached-matte';
  // A folder that shares a logo explains its photos by it: there a filled corner holds as ever, and `logoSeen` says what else was seen.
  return { logoSeen: sign ?? (inOutline ? 'unsure' : shared && !corners.empty ? 'filled-corner' : 'none'), holds: shared ? !corners.empty : sign !== null || inOutline };
}
