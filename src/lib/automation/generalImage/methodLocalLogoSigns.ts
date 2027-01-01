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
/**
 * One ink laid over a photo steps the same everywhere along its edge, by at least this many levels, from an even ground.
 * Shade that bands, a contact shadow between two feet, fur and knit have edges as sharp as these, but no two steps alike.
 */
const INK_STEP = 9, INK_ALIKE = 0.3, ONE_INK = 0.68, INK_AND_GROUND = 1.3, INK_ROOM = 8;
/** So many strokes side by side are writing; a strap, a wire or a crack has one or two. */
const WRITTEN = 5;
/** The product's own flat strokes: contrast, spread within one stroke, and spread around the one ink color. */
const INK_CONTRAST = 30, INK_FLAT = 10, INK_SAME = 8;

/** A plate: this even in color, of this share of the photo and at most this share of the product, hard-edged nearly all round, and this much of it within so many pixels of the ground. */
const PLATE_EVEN = 4, PLATE_SAME = 9, PLATE_LEAST = 0.0012, PLATE_MOST = 0.25, PLATE_STEP = 14, PLATE_EDGED = 0.9, PLATE_OUT = 0.2, PLATE_BESIDE = 6, PLATE_SOLID = 0.7, PLATE_WRITTEN = 1.05, PLATE_AT_END = 0.08, PLATE_OUT_BY = 8;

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

function readSigns(raster: LogoRaster, heights: Uint8Array, least: number, near: Uint8Array, leaveOut: Uint8Array | null): { signs: Sign[]; hits: Uint8Array; labels: Int32Array } {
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

/** Whether the edge of a sign is that of one ink: the steps across it agree with the middle one, and the ground beside them is even. */
function isOneInk({ width: w, height: h, data }: LogoRaster, { hits, labels }: ReturnType<typeof readSigns>, sign: Sign): boolean {
  const steps: [number, number, number][] = [];
  let even = 0;
  for (let y = Math.max(INK_ROOM, sign.y0); y <= Math.min(h - 1 - INK_ROOM, sign.y1); y++) for (let x = Math.max(INK_ROOM, sign.x0); x <= Math.min(w - 1 - INK_ROOM, sign.x1); x++) {
    const i = y * w + x;
    if (!hits[i] || labels[i] !== sign.id) continue;
    let most = 0, step: [number, number, number] = [0, 0, 0], ground = 0;
    for (const d of [1, w]) for (let j = i - 3 * d; j <= i + 3 * d; j += d) {
      const at = (k: number, c: number) => data[(j + k * d) * 4 + c]!;
      const over = [0, 1, 2].map(c => (at(1, c) + at(2, c) - at(-1, c) - at(-2, c)) / 2) as [number, number, number], size = largest(over);
      if (size <= most) continue;
      most = size; step = over;
      ground = largest([0, 1, 2].map(c => Math.min(Math.abs(at(4, c) - at(2, c)), Math.abs(at(-4, c) - at(-2, c)))));
    }
    steps.push(step);
    if (ground < most * 0.2) even++;
  }
  if (!steps.length) return false;
  // Into the ink and out of it are the same step with the sign turned, so all are turned the way of a strong one.
  const strong = steps.slice().sort((a, b) => largest(b) - largest(a))[Math.floor(steps.length * 0.3)]!;
  const turned = steps.map(s => s[0] * strong[0] + s[1] * strong[1] + s[2] * strong[2] < 0 ? s.map(v => -v) : s);
  const ink = [0, 1, 2].map(c => middle(turned.map(s => s[c]!))), size = largest(ink);
  const alike = turned.filter(s => s.every((v, c) => Math.abs(v - ink[c]!) <= Math.max(3, size * INK_ALIKE))).length / turned.length;
  return size >= INK_STEP && alike >= ONE_INK && alike + even / steps.length >= INK_AND_GROUND;
}

/** Whether a line along a sign, through its middle, crosses stroke after stroke. */
function isWritten({ hits, labels }: ReturnType<typeof readSigns>, sign: Sign, w: number): boolean {
  let n = 0, mx = 0, my = 0, xx = 0, yy = 0, xy = 0;
  const own = (x: number, y: number) => x >= sign.x0 && x <= sign.x1 && y >= sign.y0 && y <= sign.y1 && !!hits[y * w + x] && labels[y * w + x] === sign.id;
  for (let y = sign.y0; y <= sign.y1; y++) for (let x = sign.x0; x <= sign.x1; x++) if (own(x, y)) { n++; mx += x; my += y; xx += x * x; yy += y * y; xy += x * y; }
  mx /= n; my /= n;
  const turn = Math.atan2(2 * (xy / n - mx * my), xx / n - mx * mx - yy / n + my * my) / 2, cos = Math.cos(turn), sin = Math.sin(turn);
  const reach = Math.hypot(sign.x1 - sign.x0, sign.y1 - sign.y0) / 2, off = Math.sqrt(Math.max(0, (xx / n - mx * mx) * sin * sin + (yy / n - my * my) * cos * cos - 2 * (xy / n - mx * my) * sin * cos));
  const crossed = [-0.6, -0.3, 0, 0.3, 0.6].map(k => {
    let strokes = 0, before = false;
    for (let s = -reach; s <= reach; s++) { const on = own(Math.round(mx + s * cos - k * off * sin), Math.round(my + s * sin + k * off * cos)); if (on && !before) strokes++; before = on; }
    return strokes;
  });
  return middle(crossed) >= WRITTEN;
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

/** One flat ink in thin strokes on the matte: lettering or a ring that the outline took in with the product. */
function hasDrawnInk(raster: LogoRaster, inside: Uint8Array): boolean {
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
  // The gaps between doors, slats and tiles are one flat ink too, and go on over half the product. A letter does not.
  const { labels, components } = labelComponents(dilate(alike, w, h, 1), w, h, 8);
  const spans = new Set(components.filter(c => c.box.width * 2 >= product.width || c.box.height * 2 >= product.height).map(c => c.id));
  const mark = ink.filter(i => alike[i] && !spans.has(labels[i]!)), same = mark.length;
  // Burned-out white is flat by itself, as on a sole or a glaze.
  if (same < (Math.min(...tone) >= 235 ? 1500 : 900) || same < ink.length / 2) return false;
  // A number on a door or a name on a mug lies well inside: that is the product's own. A mark drawn over the outline is also at it.
  const deep = erode(inside, w, h, AT_OUTLINE);
  return mark.filter(i => !deep[i]).length >= same * 0.15;
}

/** Labels are laid straight: a box, perhaps with round corners, or a disc. A seat or a shelf is seen at a slant. */
const isLabelShaped = (area: number, wide: number, high: number): boolean => area >= wide * high * 0.9
  || Math.max(wide, high) <= Math.min(wide, high) * 1.12 && area >= wide * high * 0.74;

/**
 * Whether a plate stands out beyond the product's own outline. A label laid over the edge does on one side, with the product
 * beside it on the other and going on past both its ends. A door, panel, stripe or patch ends where the outline goes on, and a
 * cap, lid or seat has ground on both sides. At an end of the product only a small plate is a label; a large one there, or
 * one that hangs from the product with writing on it, may be either.
 */
function standsOut(inside: Uint8Array, w: number, h: number, left: number, right: number, top: number, bottom: number, written: boolean, small: boolean): 'label' | 'plate' | null {
  let place: 'plate' | null = null;
  for (const [along, from, to, first, last, length, lines] of [[1, left, right, top, bottom, w, h], [w, top, bottom, left, right, h, w]] as const) for (const back of [false, true]) {
    const held = (line: number, at: number) => line >= 0 && line < lines && at >= 0 && at < length && !!inside[at * along + line * (along === 1 ? w : 1)];
    // How far in from the plate's outer end the product begins on the line beside it. Null where there is none.
    const begins = (line: number): number | null => {
      for (let k = -PLATE_OUT_BY; k <= to - from; k++) if (held(line, back ? to - k : from + k)) return k;
      return null;
    };
    const beside = [begins(first - AT_OUTLINE), begins(last + AT_OUTLINE)].filter(k => k !== null);
    if (!beside.every(k => k >= PLATE_OUT_BY)) continue;
    let joined = 0;
    for (let line = first; line <= last; line++) if (held(line, back ? from - AT_OUTLINE : to + AT_OUTLINE)) joined++;
    const joins = joined * 4 >= last - first + 1;
    if ((beside.length === 2 || beside.length === 1 && small) && joins) return 'label';
    if (beside.length ? joins || written && beside.length === 2 : written) place = 'plate';
  }
  return place;
}

/**
 * A label or badge over the product's edge that the outline took in: a flat plate, whatever is written on it, hard-edged all
 * round and partly against the ground. A real surface shades off somewhere.
 */
function plateSeen(raster: LogoRaster, inside: Uint8Array): 'label' | 'plate' | null {
  let found: 'plate' | null = null;
  const { width: w, height: h } = raster, { data } = smoothed(raster);
  const owner = new Int32Array(w * h), product = inside.reduce((sum, v) => sum + v, 0), beside = dilate(inside.map(v => 1 - v), w, h, PLATE_BESIDE);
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
        if (nx < 0 || ny < 0 || nx >= w || ny >= h || !inside[j] || owner[j] === seed + 1 || apart(j, seed) > PLATE_SAME) continue;
        if (!owner[j]) { owner[j] = seed + 1; plate.push(j); }
      }
    }
    // Burned-out white and drowned black are even by themselves.
    const low = Math.min(data[seed * 4]!, data[seed * 4 + 1]!, data[seed * 4 + 2]!), high = Math.max(data[seed * 4]!, data[seed * 4 + 1]!, data[seed * 4 + 2]!);
    if (plate.length < w * h * PLATE_LEAST || plate.length > product * PLATE_MOST || low >= 240 || high <= 16) continue;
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
    // An outline that took a margin of ground in has a ring of it. A plate is filled, but for what is written on it.
    if (plate.length * 2 >= solid && edged >= rim.length * PLATE_EDGED && out >= rim.length * PLATE_OUT && solid >= (right - left + 1) * (bottom - top + 1) * PLATE_SOLID) {
      const place = standsOut(inside, w, h, left, right, top, bottom, solid >= plate.length * PLATE_WRITTEN, solid <= product * PLATE_AT_END);
      if (place === 'label' && isLabelShaped(solid, right - left + 1, bottom - top + 1)) return 'label';
      if (place) found = 'plate';
    }
  }
  return found;
}

/**
 * Looks in one photo for a logo, caption or badge nobody taught the run: on the ground, cut by the frame, or drawn across
 * the product's edge. Of several, the one that reaches the product is named, as only that one can stay in a cut-out.
 * A flat ink or plate at the outline that has not the shape and place of a label is as often a chair's leg, a seat or a
 * guard: that is `unsure`. Null says nothing was seen. Print lying wholly on the product is taken for the product's own: a
 * photo alone cannot tell the two apart.
 */
export function findLogoSign(raster: LogoRaster, alpha: Uint8Array, onlyWriting = false): LogoSign | 'unsure' | null {
  const { width: w, height: h } = raster, inside = new Uint8Array(w * h);
  for (let i = 0; i < inside.length; i++) if (alpha[i]! >= 16) inside[i] = 1;
  const halo = dilate(inside, w, h, HALO), near = dilate(inside, w, h, NEAR);
  const share = (s: Sign) => s.count / ((s.x1 - s.x0 + 1) * (s.y1 - s.y0 + 1)), smooth = smoothed(raster);
  const strokes = strokeHeights(raster, halo, null), grain = groundMedian(strokes, halo);
  const smoothStrokes = strokeHeights(smooth, halo, null);
  let seen: LogoSign | null = null;
  const isMark = (read: ReturnType<typeof readSigns>, s: Sign) => isOneInk(raster, read, s) && (!onlyWriting || isWritten(read, s, w));
  const reach = dilate(inside, w, h, REACHES);
  const reaches = (s: Sign, { hits, labels }: { hits: Uint8Array; labels: Int32Array }) => {
    for (let y = s.y0; y <= s.y1; y++) for (let x = s.x0; x <= s.x1; x++) if (reach[y * w + x] && hits[y * w + x] && labels[y * w + x] === s.id) return true;
    return false;
  };
  // Rough plaster is as strong as pale lettering once the grain is gone, but never as dense. A line one stroke high is the edge of a table.
  for (const [heights, dense, line] of [[strokes, 0.08, LINE], [smoothStrokes, 0.16, SMOOTH_LINE]] as const) {
    const least = Math.max(FAINTEST, GRAIN * groundMedian(heights, halo));
    const read = readSigns(raster, heights, least, near, near), drawn = read.signs.filter(s => s.drawn / s.count >= DRAWN && share(s) >= dense
      && Math.min(s.x1 - s.x0, s.y1 - s.y0) >= line && isMark(read, s));
    if (drawn.some(s => reaches(s, read))) return 'across-the-product';
    if (drawn.length) seen = 'on-the-ground';
  }
  const beside = readSigns(raster, strokes, Math.max(FAINTEST, GRAIN * grain), near, null);
  if (beside.signs.some(s => s.near >= s.count * 0.3 && s.drawn / s.count >= 1.1 && share(s) >= 0.2 && s.count >= 300 && isMark(beside, s))) return 'across-the-product';
  if (onlyWriting) return seen;
  // A strong badge on uneven ground is joined to the ground's own faint edges, so each round asks for stronger ones.
  const edges = edgeHeights(smooth, halo);
  for (let least = Math.max(FAINTEST, 2.5 + 1.5 * grain); least < 128; least *= 2) {
    const read = readSigns(raster, edges, least, near, near), { signs, hits, labels } = read;
    for (const s of signs) {
      const across = s.x1 - s.x0 + 1, down = s.y1 - s.y0 + 1, atFrame = s.x0 < 12 || s.y0 < 12 || s.x1 > w - 13 || s.y1 > h - 13;
      if (Math.min(across, down) >= w * 0.03 && s.drawn / s.count >= 0.9 && share(s) >= 0.05 && goesRound(s, hits, labels, near, w, h) >= (atFrame ? 0.6 : 0.8)
        && isMark(read, s)) {
        if (reaches(s, { hits, labels })) return 'across-the-product';
        seen ??= atFrame ? 'at-the-frame' : 'on-the-ground';
      }
    }
  }
  const plate = plateSeen(raster, inside);
  if (plate === 'label' || hasLetteringOverEdge(raster, inside)) return 'across-the-product';
  return seen ?? (plate || hasDrawnInk(raster, inside) ? 'unsure' : null);
}

/** A part of the outline narrower than twice this may be a badge or letters it took in, or a strap, handle or cable. */
const NARROW = 16;
/** A piece of the outline this much smaller than the largest is looked at for itself. */
const LOOSE = 0.08;

/** The outline without its loose small pieces, without its narrow parts as well, and the share of it that is left then. */
function readAgain(alpha: Uint8Array, w: number, h: number): { loose: Uint8Array; narrow: Uint8Array; body: number } {
  const inside = alpha.map(v => v >= 16 ? 1 : 0), { labels, components } = labelComponents(inside, w, h, 8), most = components.reduce((m, c) => Math.max(m, c.pixels), 0);
  const large = new Set(components.filter(c => c.pixels >= most * LOOSE).map(c => c.id)), body = dilate(erode(inside, w, h, NARROW), w, h, NARROW + 2);
  const loose = alpha.map((v, i) => inside[i] && !large.has(labels[i]!) ? 0 : v), narrow = loose.map((v, i) => body[i] ? v : 0), filled = (a: Uint8Array) => a.reduce((n, v) => n + (v >= 16 ? 1 : 0), 0);
  return { loose, narrow, body: filled(narrow) / Math.max(1, filled(loose)) };
}

/** What a photo without a learned logo shows on the raster the finder reads, also where the outline took a part of it in. */
export function readLogo(grid: LogoRaster, alpha: Uint8Array, corners: Pick<ReturnType<typeof checkSourceCornerZonesEmpty>, 'reason'>): LogoSign | 'unsure' | null {
  const { loose, narrow, body } = readAgain(alpha, grid.width, grid.height), sign = findLogoSign(grid, loose);
  if (sign && sign !== 'unsure') return loose.some((v, i) => v !== alpha[i]) ? 'across-the-product' : sign;
  const odd = corners.reason === 'detached-matte' || corners.reason === 'thinly-attached-matte';
  // What the outline took in stays in the cut-out, wherever it stands. A strap is drawn as evenly as a badge, so away from an
  // odd corner only writing counts, and a wire chair, which is narrow all over, is not read again.
  const again = body >= (odd ? 0.5 : 0.85) ? findLogoSign(grid, narrow, !odd) : null;
  return again && again !== 'unsure' ? 'across-the-product' : sign ?? (odd ? 'unsure' : null);
}

/** What a photo that no learned logo matched shows, and whether that holds it. `shared`: its folder did share a logo. */
export function seeLogo(photo: { width: number; height: number; rgba: Uint8Array }, matte: Uint8Array, shared: boolean): { logoSeen: LogoSeen; holds: boolean } {
  const grid = localMethodWorkingSource(photo, LOGO_SIGN_EDGE);
  // The corner reading takes any shade for ink, which holds most photos with a fall of light. Only what it says of the
  // outline is news here: a badge the product's own outline took in.
  const corners = checkSourceCornerZonesEmpty(photo, matte);
  const seen = readLogo(grid, resampleAlphaArea(matte, photo.width, photo.height, grid.width, grid.height), corners);
  // A folder that shares a logo explains its photos by it: there a filled corner holds as ever, and `logoSeen` says what else was seen.
  // What is unsure is told to the person and stops nothing.
  return { logoSeen: seen ?? (shared && !corners.empty ? 'filled-corner' : 'none'), holds: shared ? !corners.empty : seen !== null && seen !== 'unsure' };
}
