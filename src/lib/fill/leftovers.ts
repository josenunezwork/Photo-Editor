/**
 * What a thing leaves along its outline when it is taken off: the shadow it threw, dark where it stood, and the rim an
 * outline missed. A fill that starts beside them carries them into the hole, so they go along with the thing.
 *
 * Read on a small copy, outwards from the hole: the ground is what lies further out in the same direction. A shadow is
 * that ground with less light. What goes on past the band is a surface of its own, and what only touches the hole with
 * its tip is another thing: both stay.
 */
import { holesOf } from './contentAwareFill';
import { FILL_HOLE, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** Cells along the longer side of the hole. */
const CELLS = 160;
/** How far out a shadow is followed, as a share of the hole's shorter side, and how far out the ground is read. */
const BAND = 0.65;
const GROUND = 1.1;
/** Of the colors further out the one that is lighter than this share of them is the ground: a long shadow has more of itself there. */
const LIT = 0.7;
/** The most a rim that was missed reaches out, as a share of the shorter side. */
const RIM = 0.09;
/** Share of the ground's light below which a cell is in shadow, on ground that is even. */
const SHADE = 0.82;
/** On wood or cloth: as much darker than its darkest fifth. */
const DARKEST = 0.2;
const DARKER = 0.85;
/** The soft end of a shadow reaches this far on, as a share of the shorter side. */
const END = 0.1;
/** Not the ground, only darker or lighter. */
const ELSE = 9;
/** A shadow begins at the lower part of a thing: below this share of its height. */
const FOOT = 0.45;
/** How far a shadow's color may lie off the darkened ground, in linear light, and as a share of it. */
const TINT = 0.006;
const TINT_SHARE = 0.14;
/** So many cells left out inside a shadow are a speck. */
const SPECK = 12;
/** Another thing begins where neighboring cells are this many bytes apart in light. */
const HARD = 24;
/** A rim differs from the ground by this much in some channel, in bytes. */
const OTHER = 26;
/** Pixels all around that always go along, and over which the edge fades, at the size a program sees a photo. */
const FRINGE = 4;
const SOFT = 4;

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
const light = (r: number, g: number, b: number): number => r * 0.2126 + g * 0.7152 + b * 0.0722;

/** Mean over a square of a 0..1 plane, running sums along the rows and then down all columns at once. */
function blurred(plane: Float32Array, w: number, h: number, radius: number): Float32Array {
  const across = new Float32Array(plane.length), out = new Float32Array(plane.length), sums = new Float64Array(w), n = 2 * radius + 1;
  for (let y = 0; y < h; y += 1) {
    const row = y * w, end = row + w - 1;
    let sum = plane[row]! * radius;
    for (let i = 0; i <= radius; i += 1) sum += plane[Math.min(end, row + i)]!;
    for (let p = row; p <= end; p += 1) { across[p] = sum / n; sum += plane[Math.min(end, p + radius + 1)]! - plane[Math.max(row, p - radius)]!; }
  }
  for (let i = -radius; i <= radius; i += 1) { const row = Math.min(h - 1, Math.max(0, i)) * w; for (let x = 0; x < w; x += 1) sums[x]! += across[row + x]!; }
  for (let y = 0; y < h; y += 1) {
    const row = y * w, next = Math.min(h - 1, y + radius + 1) * w, last = Math.max(0, y - radius) * w;
    for (let x = 0; x < w; x += 1) { out[row + x] = sums[x]! / n; sums[x]! += across[next + x]! - across[last + x]!; }
  }
  return out;
}

/**
 * Adds the leftovers to the hole in `roles`, in place. Returns how much of the fill shows at each pixel, 1 in the hole and
 * fading out around it; null without a hole. `fine`: pixels of the photo to one that a program saw.
 */
export function takeLeftovers({ width, height, data }: TextureFillImage, roles: Uint8Array, fine: number): Float32Array | null {
  const box = holesOf(roles, null, width).get(0);
  if (!box) return null;
  const short = Math.min(box.x1 - box.x0, box.y1 - box.y0), f = Math.max(1, Math.ceil(Math.max(box.x1 - box.x0, box.y1 - box.y0) / CELLS));
  const w = Math.ceil(width / f), h = Math.ceil(height / f), n = w * h, rgb = new Float32Array(n * 3), known = new Uint16Array(n), hole = new Uint8Array(n);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    const q = ((y / f) | 0) * w + ((x / f) | 0);
    if (roles[p] === FILL_HOLE) hole[q] = 1;
    else if (roles[p] === FILL_KNOWN) { known[q]! += 1; for (let c = 0; c < 3; c += 1) rgb[q * 3 + c]! += LINEAR[data[p * 4 + c]!]!; }
  }
  for (let q = 0; q < n; q += 1) for (let c = 0; c < 3; c += 1) rgb[q * 3 + c]! /= known[q] || 1;

  const band = Math.max(4, Math.round(BAND * short / f)), beyond = band + Math.max(4, Math.round((GROUND - BAND) * short / f)), rim = Math.max(2, Math.round(RIM * short / f));
  const root = new Int32Array(n).fill(-1), far = new Float32Array(n), order: number[] = [];
  for (let q = 0; q < n; q += 1) if (hole[q]) { root[q] = q; order.push(q); }
  const around = (q: number, visit: (cell: number) => void): void => {
    const x = q % w, y = (q / w) | 0;
    for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j += 1) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i += 1) if (i !== x || j !== y) visit(j * w + i);
  };
  for (let k = 0; k < order.length; k += 1) around(order[k]!, (cell) => {
    if (root[cell]! >= 0) return;
    const from = root[order[k]!]!, away = Math.hypot(cell % w - from % w, ((cell / w) | 0) - ((from / w) | 0));
    if (away > beyond) return;
    root[cell] = from; far[cell] = away; order.push(cell);
  });

  // The grain of wood or cloth evens out.
  const calm = new Float32Array(n * 3);
  for (const q of order) if (!hole[q] && known[q]) {
    let count = 1;
    for (let c = 0; c < 3; c += 1) calm[q * 3 + c] = rgb[q * 3 + c]!;
    around(q, (cell) => { if (hole[cell] || !known[cell]) return; count += 1; for (let c = 0; c < 3; c += 1) calm[q * 3 + c]! += rgb[cell * 3 + c]!; });
    for (let c = 0; c < 3; c += 1) calm[q * 3 + c]! /= count;
  }
  /** How much of the ground's light is left, `ELSE` where it is not ground; `other` marks what is not the ground at all. */
  const share = new Float32Array(n).fill(ELSE), others: number[] = [], other = new Uint8Array(n), bright = Float32Array.from({ length: n }, (_, q) => light(calm[q * 3]!, calm[q * 3 + 1]!, calm[q * 3 + 2]!));
  // Light and place in one number: sorted by light without asking back for each pair.
  const out = new Float64Array(beyond + 1), PLACES = 2 ** 24;
  for (const q of order) {
    if (hole[q] || !known[q]) continue;
    let count = 0;
    const x = q % w, y = (q / w) | 0, from = root[q]!, dx = (x - from % w) / far[q]!, dy = (y - ((from / w) | 0)) / far[q]!;
    for (let s = 3; s <= beyond - far[q]!; s += 1) {
      const u = Math.round(x + dx * s), v = Math.round(y + dy * s), cell = v * w + u;
      if (u < 0 || v < 0 || u >= w || v >= h) break;
      if (!hole[cell] && known[cell]) out[count++] = Math.round(bright[cell]! * 1e6) * PLACES + cell;
    }
    if (count < 4) continue;
    const ground = out.subarray(0, count).sort()[Math.floor(count * LIT)]! % PLACES, left = bright[q]! / Math.max(1e-4, bright[ground]!);
    let isGround = true, differs = false;
    for (let c = 0; c < 3; c += 1) {
      const own = calm[q * 3 + c]!, lit = calm[ground * 3 + c]!;
      if (Math.abs(own - left * lit) > TINT + TINT_SHARE * left * lit) isGround = false;
      if (Math.abs(Math.sqrt(own) - Math.sqrt(lit)) * 255 > OTHER) differs = true;
    }
    if (isGround) share[q] = left;
    if (far[q]! > band / 2) others.push(left);
    if (differs) other[q] = 1;
  }

  const usual = others.sort((a, b) => a - b)[Math.floor(others.length * DARKEST)] ?? 1, least = Math.min(SHADE, usual * DARKER), end = (1 + least) / 2;
  // Outwards from the hole: past the edge of another thing nothing is followed.
  const behind = new Uint8Array(n), tone = (q: number): number => Math.sqrt(light(rgb[q * 3]!, rgb[q * 3 + 1]!, rgb[q * 3 + 2]!)) * 255;
  for (const q of order) if (!hole[q] && far[q]! > 2) {
    const x = q % w, y = (q / w) | 0, from = root[q]!, one = (k: number) => Math.round(y - (y - ((from / w) | 0)) * k / far[q]!) * w + Math.round(x - (x - from % w) * k / far[q]!), before = one(1), last = one(2);
    if (behind[before] || (!hole[before] && !hole[last] && known[last]! > 0 && (tone(q) - tone(last) > HARD || (far[q]! > rim && tone(last) - tone(q) > HARD)))) behind[q] = 1;
  }
  const goes = new Uint8Array(n), foot = (box.y0 + (box.y1 - box.y0) * FOOT) / f;
  /** Takes the parts of `marks` that hang on the hole, stay within `reach`, and lie along it rather than touch it. */
  const take = (marks: (q: number) => boolean, reach: number, isShadow: boolean): void => {
    const seen = new Uint8Array(n);
    for (const start of order) {
      if (seen[start] || hole[start] || far[start]! > 2 || !marks(start)) continue;
      const cells = [start];
      seen[start] = 1;
      let touching = 0, out = 0, low = 0;
      for (let k = 0; k < cells.length; k += 1) {
        const q = cells[k]!;
        if (far[q]! <= 2) { touching += 1; if (q >= foot * w) low += 1; }
        if (far[q]! > reach) out += 1;
        around(q, (cell) => { if (!seen[cell] && !hole[cell] && root[cell]! >= 0 && marks(cell)) { seen[cell] = 1; cells.push(cell); } });
      }
      if (out > cells.length * 0.04 || (isShadow && (low < touching * 0.7 || touching < 0.8 * Math.sqrt(cells.length)))) continue;
      for (const q of cells) goes[q] = 1;
    }
  };
  take((q) => share[q]! < least && !behind[q], band, true);
  // A shadow ends softly: a little further on, as long as it gets no darker again.
  let edge = order.filter((q) => goes[q]);
  for (let k = Math.round(END * short / f); k > 0 && edge.length; k -= 1) {
    const next: number[] = [];
    for (const q of edge) around(q, (cell) => { if (!goes[cell] && !hole[cell] && share[cell]! < end && !behind[cell] && share[cell]! >= share[q]! - 0.02) { goes[cell] = 1; next.push(cell); } });
    edge = next;
  }
  for (const q of order.filter((cell) => goes[cell])) around(q, (cell) => { if (!hole[cell] && share[cell]! < ELSE) goes[cell] = 1; });
  take((q) => other[q] === 1, rim, false);
  // Spots left out inside a shadow go along: tinted by the thing right beside it, or a speck. A spoon that lies in it stays.
  const free = new Uint8Array(n);
  for (const start of order) {
    if (free[start] || goes[start] || hole[start]) continue;
    const cells = [start];
    free[start] = 1;
    let touches = false, ends = false;
    for (let k = 0; k < cells.length; k += 1) {
      const q = cells[k]!, x = q % w;
      if (far[q]! <= 2) touches = true;
      if (x === 0 || x === w - 1 || q < w || q >= n - w || far[q]! > band) ends = true;
      around(q, (cell) => { if (!free[cell] && !goes[cell] && !hole[cell] && root[cell]! >= 0) { free[cell] = 1; cells.push(cell); } });
    }
    if (!ends && (touches || cells.length <= SPECK)) for (const q of cells) goes[q] = 1;
  }

  // Pixel by pixel only around what goes: on a large photo that is a small part of what is read.
  const ring = Math.max(1, Math.round(FRINGE * fine)), soft = Math.max(1, Math.round(SOFT * fine / 2)), margin = ring + 2 * soft + 1;
  let { x0, y0, x1, y1 } = box;
  for (const q of order) if (goes[q]) { const x = q % w * f, y = ((q / w) | 0) * f; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + f); y1 = Math.max(y1, y + f); }
  x0 = Math.max(0, x0 - margin); y0 = Math.max(0, y0 - margin); x1 = Math.min(width, x1 + margin); y1 = Math.min(height, y1 + margin);
  const across = x1 - x0, down = y1 - y0, own = new Float32Array(across * down), stays = new Uint8Array(across * down);
  for (let y = 0, i = 0; y < down; y += 1) for (let x = 0, p = (y + y0) * width + x0; x < across; x += 1, i += 1, p += 1) if (roles[p] === FILL_HOLE) own[i] = 1;
  const wide = blurred(own, across, down, ring);
  for (let y = 0, i = 0; y < down; y += 1) for (let x = 0, row = (((y + y0) / f) | 0) * w; x < across; x += 1, i += 1) {
    const q = row + (((x + x0) / f) | 0), near = wide[i]! > 1e-4;
    if (!near && !goes[q] && behind[q] && share[q] === ELSE) stays[i] = 1;
    wide[i] = near || goes[q] ? 1 : 0;
  }
  const faded = blurred(blurred(wide, across, down, soft), across, down, soft), shown = new Float32Array(width * height);
  for (let y = 0, i = 0; y < down; y += 1) for (let x = 0, p = (y + y0) * width + x0; x < across; x += 1, i += 1, p += 1) {
    if (roles[p] === FILL_HOLE) shown[p] = 1;
    else if (roles[p] === FILL_KNOWN && !stays[i] && faded[i]! >= 0.004) { shown[p] = faded[i]!; roles[p] = FILL_HOLE; }
  }
  return shown;
}

/** Lets the photo through again where the fill fades out: `shown` is what `takeLeftovers` gave. */
export function fadeOut({ data }: TextureFillImage, filled: Uint8ClampedArray, shown: Float32Array): void {
  for (let p = 0; p < shown.length; p += 1) if (shown[p]! < 1) for (let i = p * 4; i < p * 4 + 3; i += 1) filled[i] = data[i]! + (filled[i]! - data[i]!) * shown[p]!;
}

/** So much of a model's picture may be darker than nearly all that lies around the hole. */
const DARK_IDEA = 0.08;
const NEARLY_ALL = 0.05;

/** Whether a model drew the rest of a shadow on into the hole of `view`: the place would look burnt, and the surround alone does better. */
export function isDarkIdea(view: Uint8Array, picture: Uint8ClampedArray): boolean {
  const around: number[] = [], drawn: number[] = [];
  for (let i = 0; i < view.length; i += 4) { const known = view[i + 3]! > 0, from = known ? view : picture; (known ? around : drawn).push(from[i]! + 2 * from[i + 1]! + from[i + 2]!); }
  const darkest = around.sort((a, b) => a - b)[Math.floor(around.length * NEARLY_ALL)] ?? 0;
  return drawn.filter((v) => v < darkest).length > drawn.length * DARK_IDEA;
}
