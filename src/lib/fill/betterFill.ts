/**
 * Which of two fills of one hole a person would keep, told without knowing what stood behind it: the one of the large
 * model (largeFill.ts), unless it drew something in. The other fill copies from the photo, and fails with lines and
 * patterns; the model fails where a careless mark left a handle or a shadow standing, which it goes on with. What it
 * then draws has a color that only a small piece around the hole has, and lies off the light that spans the hole. On calm
 * ground a small piece of such a color is enough.
 *
 * Learned on 284 marked things whose ground is known (scripts/score/remove.ts and 236 more on the same photos): the seam,
 * broken lines, lines from nowhere and the grain were read too, and told nothing more.
 */
import type { Box } from './edgeRays';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** So many times as rare as the other fill's a color has to be, and at least so far from what is common around. */
const RARER = 2, LEAST_RARE = 8;
/** At least so far off the light it lies, and as far as the other fill. */
const LEAST_OFF = 4;
/** The ground is calm when most of it beside the hole is less rare than `CALM`. There no fill has more than `FEW` cells rarer than `STRANGE`, if the other has not a quarter as many. */
const CALM = 6, MOST = 0.8, STRANGE = 12, FEW = 30;
/** The fills are held against each other where they differ by more than this. */
const DIFFERS = 14;
/** A color is common when so many of so many places around have it. */
const COMMON = 20, PLACES = 500;
/** So many cells are looked at for strange ones. */
const LOOKED = 3000;
/** The hole is so many cells long, with so many around it, and so many pixels each way stand for a cell. */
const CELLS = 128, BAND = 30, SAMPLES = 4;
/** Within so many cells of the hole it is seen how much the ground varies by itself. */
const BESIDE = 16;

interface Cells { readonly w: number; readonly h: number; readonly role: Uint8Array; readonly look: (data: Uint8ClampedArray) => Float32Array }

/** A coarse grid over the hole and what lies around it. `look` gives the mean colors of a picture in it. */
function cellsOver({ width, height }: TextureFillImage, roles: Uint8Array, box: Box): Cells {
  const f = Math.max(1, Math.max(box.x1 - box.x0, box.y1 - box.y0) / CELLS), x0 = Math.max(0, box.x0 - BAND * f), y0 = Math.max(0, box.y0 - BAND * f);
  const w = Math.max(1, Math.floor((Math.min(width, box.x1 + BAND * f) - x0) / f)), h = Math.max(1, Math.floor((Math.min(height, box.y1 + BAND * f) - y0) / f)), n = Math.min(SAMPLES, Math.ceil(f));
  const role = new Uint8Array(w * h), across = Int32Array.from({ length: w * n }, (_, k) => Math.floor(x0 + ((k + 0.5) * f) / n)), down = Int32Array.from({ length: h * n }, (_, k) => Math.floor(y0 + ((k + 0.5) * f) / n) * width);
  const each = (take: (cell: number, p: number) => void): void => { for (let j = 0; j < down.length; j += 1) for (let i = 0, row = Math.floor(j / n) * w; i < across.length; i += 1) take(row + Math.floor(i / n), down[j]! + across[i]!); };
  each((cell, p) => { if (roles[p] === FILL_HOLE) role[cell] = FILL_HOLE; else if (roles[p] !== FILL_KNOWN && role[cell] === FILL_KNOWN) role[cell] = FILL_IGNORED; });
  return { w, h, role, look: (data) => {
    const rgb = new Float32Array(w * h * 3);
    each((cell, p) => { rgb[cell * 3]! += data[p * 4]!; rgb[cell * 3 + 1]! += data[p * 4 + 1]!; rgb[cell * 3 + 2]! += data[p * 4 + 2]!; });
    return rgb.map((sum) => sum / (n * n));
  } };
}

const at = (list: number[], share: number): number => (list.length ? list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(share * list.length))]! : 0);
const some = (list: readonly number[], most: number): number[] => Array.from({ length: Math.min(most, list.length) }, (_, n) => list[Math.floor((n * list.length) / Math.min(most, list.length))]!);
const apart = (a: Float32Array, p: number, b: Float32Array, q: number): number => Math.hypot(a[p * 3]! - b[q * 3]!, a[p * 3 + 1]! - b[q * 3 + 1]!, a[p * 3 + 2]! - b[q * 3 + 2]!);

/** The mean over `r` cells each way of the cells with `role`, or of all; a cell with none near keeps its own color. */
function softened({ w, h, role }: Cells, rgb: Float32Array, r: number, only?: number): Float32Array {
  const sums = new Float64Array((w + 1) * (h + 1) * 4), out = rgb.slice();
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const q = y * w + x, to = ((y + 1) * (w + 1) + x + 1) * 4, counts = only === undefined || role[q] === only;
    for (let c = 0; c < 4; c += 1) sums[to + c] = (counts ? (c < 3 ? rgb[q * 3 + c]! : 1) : 0) + sums[to + c - 4]! + sums[to + c - (w + 1) * 4]! - sums[to + c - (w + 2) * 4]!;
  }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r) * (w + 1), y1 = Math.min(h, y + r + 1) * (w + 1);
    const over = (c: number): number => sums[(y1 + x1) * 4 + c]! - sums[(y0 + x1) * 4 + c]! - sums[(y1 + x0) * 4 + c]! + sums[(y0 + x0) * 4 + c]!, n = over(3);
    if (n > 0) for (let c = 0; c < 3; c += 1) out[(y * w + x) * 3 + c] = over(c) / n;
  }
  return out;
}

/** `ground` with the hole spanned smoothly from rim to rim. */
function spanned({ w, h, role }: Cells, ground: Float32Array): Float32Array {
  const out = ground.slice(), sum = [0, 0, 0];
  let n = 0;
  for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_KNOWN) { for (let c = 0; c < 3; c += 1) sum[c]! += out[q * 3 + c]!; n += 1; }
  const open: number[] = [];
  for (let q = 0; q < role.length; q += 1) if (role[q] !== FILL_KNOWN) { open.push(q); for (let c = 0; c < 3; c += 1) out[q * 3 + c] = sum[c]! / Math.max(1, n); }
  for (let step = 16; step >= 1; step >>= 1) for (let pass = 0; pass < 12; pass += 1) for (const q of open) {
    const x = q % w, y = (q - x) / w, l = q - x + Math.max(0, x - step), r = q - x + Math.min(w - 1, x + step), u = Math.max(0, y - step) * w + x, d = Math.min(h - 1, y + step) * w + x;
    for (let c = 0; c < 3; c += 1) out[q * 3 + c] = (out[l * 3 + c]! + out[r * 3 + c]! + out[u * 3 + c]! + out[d * 3 + c]!) / 4;
  }
  return out;
}

/** Whether a cell lies within `reach` cells of the hole, for all cells. */
function nearHole({ w, h, role }: Cells, reach: number): Uint8Array {
  const far = new Float32Array(w * h).fill(Infinity), pass = (q: number, other: number, cost: number): void => { far[q] = Math.min(far[q]!, far[other]! + cost); };
  for (let q = 0; q < far.length; q += 1) { const x = q % w; if (role[q] === FILL_HOLE) far[q] = 0; if (x > 0) pass(q, q - 1, 1); if (q >= w) { pass(q, q - w, 1); if (x > 0) pass(q, q - w - 1, Math.SQRT2); if (x < w - 1) pass(q, q - w + 1, Math.SQRT2); } }
  for (let q = far.length - 1; q >= 0; q -= 1) { const x = q % w; if (x < w - 1) pass(q, q + 1, 1); if (q + w < far.length) { pass(q, q + w, 1); if (x < w - 1) pass(q, q + w + 1, Math.SQRT2); if (x > 0) pass(q, q + w - 1, Math.SQRT2); } }
  return Uint8Array.from(far, (cells) => Number(cells <= reach));
}

interface FillReading { readonly rare: number; readonly off: number; /** Cells of a color that is strange on this calm ground, where the other fill has none; 0 on any other ground. */ readonly strange: number }

/** How rare the colors of each fill are where the two differ, and how far each lies off the light that spans the hole. */
export function readFills(image: TextureFillImage, roles: Uint8Array, box: Box, fills: readonly [Uint8ClampedArray, Uint8ClampedArray]): readonly FillReading[] {
  const before = cellsOver(image, roles, box), { w, role } = before, photo = before.look(image.data), hole: number[] = [], around: number[] = [];
  const isBeside = nearHole(before, BESIDE), isRim = nearHole(before, 2);
  for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_HOLE) hole.push(q); else if (role[q] === FILL_KNOWN && !isRim[q]) around.push(q);
  const wide = Math.max(2, Math.round(Math.sqrt(hole.length) / 14)), fine = Math.max(1, Math.round(wide / 2)), step = 2 * wide + 1;
  const ground = softened(before, photo, wide, FILL_KNOWN), light = spanned(before, ground), colors = softened(before, photo, fine, FILL_KNOWN), places = some(around, PLACES);
  const varies: number[] = [];
  for (let q = 0; q < role.length; q += 1) if (isBeside[q] && role[q] === FILL_KNOWN && q % w >= step && role[q - step] === FILL_KNOWN) varies.push(apart(ground, q, ground, q - step));
  const own = at(varies, 0.7), seen = fills.map((data) => before.look(data)), soft = seen.map((rgb) => softened(before, rgb, fine));
  const differ = some(hole.filter((q) => apart(soft[0]!, q, soft[1]!, q) > DIFFERS), 600), nearest = new Float64Array(COMMON);
  const rarity = (rgb: Float32Array, q: number, common = colors): number => {
    nearest.fill(Infinity);
    for (const place of places) {
      const d = apart(rgb, q, common, place);
      let k = COMMON - 1;
      if (d >= nearest[k]!) continue;
      for (; k > 0 && nearest[k - 1]! > d; k -= 1) nearest[k] = nearest[k - 1]!;
      nearest[k] = d;
    }
    return nearest[COMMON - 1]!;
  };
  const close = softened(before, photo, 1, FILL_KNOWN), beside = some(around.filter((q) => isBeside[q]), PLACES);
  const isCalm = places.length >= COMMON && at(beside.map((q) => rarity(photo, q, close)), MOST) < CALM;
  const unlike = isCalm ? hole.filter((q) => apart(seen[0]!, q, seen[1]!, q) > 0.6 * STRANGE) : [], looked = some(unlike, LOOKED), each = unlike.length / Math.max(1, looked.length), strange = [0, 0];
  for (const q of looked) { const own = rarity(seen[0]!, q, close), larger = rarity(seen[1]!, q, close); if (own > STRANGE && larger < 0.6 * STRANGE) strange[0]! += each; if (larger > STRANGE && own < 0.6 * STRANGE) strange[1]! += each; }
  return seen.map((rgb, n) => {
    const whole = softened(before, rgb, wide);
    return { rare: places.length < COMMON ? 0 : at(differ.map((q) => rarity(soft[n]!, q)), 0.9), off: Math.max(0, at(hole.map((q) => apart(whole, q, light, q)), 0.6) - own), strange: strange[n]! };
  });
}

/** Whether the large model's fill is to be kept, and not the one made without it. */
export function isLargerBetter(image: TextureFillImage, roles: Uint8Array, box: Box, own: Uint8ClampedArray, larger: Uint8ClampedArray): boolean {
  const [plain, drawn] = readFills(image, roles, box, [own, larger]) as [FillReading, FillReading];
  if (drawn.strange >= FEW && drawn.strange > 4 * plain.strange) return false;
  return !(drawn.rare > LEAST_RARE && drawn.rare + 1 > RARER * (plain.rare + 1) && drawn.off > LEAST_OFF && drawn.off > plain.off);
}
