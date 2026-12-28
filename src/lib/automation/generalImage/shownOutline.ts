import { assessSubjectMatte, CAPABILITY_MAX_PRODUCT_SET_PIECES, consolidateCapabilitySubjectMatte, consolidateSubjectMatte, localMethodWorkingSource, resampleAlphaArea } from './methodLocalSubject';
import { dilate, erode, labelComponents } from '@/lib/marketplace/morphology';
import { upsampleAlpha8Bilinear } from '@/lib/selection/subjectMattePreparation';
import { withFourSides } from './fourSides';
import { hangingPieces, partByNeck, withoutFalseHoles, withoutScraps } from './shownOutlineTidy';
import { thingUnderClick } from '@/lib/selection/thingUnderClick';

/**
 * The outline of a product a person shows in a photo: by a box round it, or by a touch on a part. A person's box says two
 * things no finder knows: what lies outside it is not the product, and the product reaches all four of its sides.
 */
export interface ShownPhoto { readonly width: number; readonly height: number; readonly rgba: Uint8Array }
/** From 0 to 1 of the photo's sides. */
export interface ShownBox { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
/** The object finder: how surely each place of a picture belongs to its main thing, 0 to 255. */
export type FindObject = (photo: ShownPhoto) => Promise<{ readonly width: number; readonly height: number; readonly alpha: Uint8Array }>;
/** The finder, or null where this device does not have it: then colors and edges alone answer. */
type Finder = FindObject | null;

/** Air round the box in the finder's picture, as a share of the box's longer side: what stands alone in it is found best. */
const AIR = [0.06, 0.2, 0.5, 0] as const;
/** A hand draws a box this much too tight or too wide, as a share of the photo and of the box. */
const HAND = 0.01, LOOSE = 0.05;
/** An outline that fills the box this well, and lies on the photo's edges this well, needs no second try. */
const FILLS = 0.93, ON_EDGES = 0.95;
/** Lying on the photo's edges says more of an outline than filling the box: a wrong one fills it with ground. */
const EDGES_COUNT = 2.5;
const SETTLE_SIDE = 420, BINS = 16, ROUNDS = 5, PASSES = 40;
/** Half the width of a strand, in places of that small copy. */
const STRAND = 4;
/** Halves of the square round a touch, as shares of the photo's longer side. */
const TOUCH_REACH = [0.12, 0.25] as const;
/** Most of the photo that one touched part takes. */
const MOST_OF_PHOTO = 0.5;
/** Share of the square's sides that a part may touch and still count as whole. */
const CUT = 0.02;

interface Frame { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

const clamp = (value: number, most: number): number => Math.max(0, Math.min(most, Math.round(value)));

export function frameOf({ width, height }: ShownPhoto, box: ShownBox, air: number): Frame {
  const by = air * Math.max((box.right - box.left) * width, (box.bottom - box.top) * height);
  return { x0: clamp(box.left * width - by, width), y0: clamp(box.top * height - by, height), x1: clamp(box.right * width + by, width), y1: clamp(box.bottom * height + by, height) };
}

export function cropped(photo: ShownPhoto, { x0, y0, x1, y1 }: Frame): ShownPhoto {
  const width = x1 - x0, height = y1 - y0, rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) rgba.set(photo.rgba.subarray(((y + y0) * photo.width + x0) * 4, ((y + y0) * photo.width + x1) * 4), y * width * 4);
  return { width, height, rgba };
}

/** The finder's last answers for a photo: the outline, what it lacks and a second box ask for the same pieces. */
const known = new WeakMap<ShownPhoto, Map<string, Uint8Array>>();
const KEPT = 6, keyOf = ({ x0, y0, x1, y1 }: Frame): string => `${x0} ${y0} ${x1} ${y1}`;
/** Those of them for this box, without asking again. */
export const answersFor = (photo: ShownPhoto, box: ShownBox): Uint8Array[] => AIR.flatMap(air => known.get(photo)?.get(keyOf(frameOf(photo, box, air))) ?? []);

/** The finder's answer for a piece of the photo, laid on the whole photo. */
export async function foundIn(photo: ShownPhoto, frame: Frame, find: FindObject): Promise<Uint8Array> {
  const before = known.get(photo) ?? new Map<string, Uint8Array>(), had = before.get(keyOf(frame));
  if (had) return had;
  const piece = cropped(photo, frame), out = new Uint8Array(photo.width * photo.height);
  if (piece.width < 8 || piece.height < 8) return out;
  const { width, height, alpha } = await find(piece), w = Math.min(width, piece.width), h = Math.min(height, piece.height);
  const fitted = upsampleAlpha8Bilinear(resampleAlphaArea(alpha, width, height, w, h), w, h, piece.width, piece.height);
  for (let y = 0; y < piece.height; y += 1) out.set(fitted.subarray(y * piece.width, (y + 1) * piece.width), (y + frame.y0) * photo.width + frame.x0);
  before.set(keyOf(frame), out);
  if (before.size > KEPT) before.delete(before.keys().next().value!);
  known.set(photo, before);
  return out;
}

/** How well `mask` fills the box (1: it reaches all four sides), less what runs on outside it. */
function boxFit(mask: Uint8Array, { width, height }: ShownPhoto, { x0, y0, x1, y1 }: Frame): number {
  let left = width, top = height, right = 0, bottom = 0, inside = 0, outside = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (mask[y * width + x]! >= 128) {
    if (x < x0 || x >= x1 || y < y0 || y >= y1) { outside += 1; continue; }
    inside += 1;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  if (!inside) return 0;
  const gap = (by: number, side: number): number => Math.max(0, by / side - LOOSE);
  return 1 - gap(left - x0, x1 - x0) - gap(x1 - right, x1 - x0) - gap(top - y0, y1 - y0) - gap(y1 - bottom, y1 - y0) - Math.min(1, outside / inside * 3);
}

/**
 * The product by its colors against those round the box, where the finder names only its most striking part: a pale cross on
 * pale boards, a white frame with a small figure in it. Everything outside the box is ground.
 */
function settledByColor(photo: ShownPhoto, frame: Frame, hint: Uint8Array): Uint8Array {
  const scale = Math.min(1, SETTLE_SIDE / Math.max(photo.width, photo.height)), w = Math.max(8, Math.round(photo.width * scale)), h = Math.max(8, Math.round(photo.height * scale)), n = w * h;
  const look = new Float32Array(n * 3), prior = resampleAlphaArea(hint, photo.width, photo.height, w, h), within = new Uint8Array(n), near = new Uint8Array(n);
  const bx = (frame.x1 - frame.x0) * 0.35, by = (frame.y1 - frame.y0) * 0.35;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const X0 = Math.floor(x * photo.width / w), X1 = Math.max(X0 + 1, Math.floor((x + 1) * photo.width / w)), Y0 = Math.floor(y * photo.height / h), Y1 = Math.max(Y0 + 1, Math.floor((y + 1) * photo.height / h));
    const i = y * w + x, many = (X1 - X0) * (Y1 - Y0);
    for (let Y = Y0; Y < Y1; Y += 1) for (let X = X0; X < X1; X += 1) for (let c = 0; c < 3; c += 1) look[i * 3 + c]! += photo.rgba[(Y * photo.width + X) * 4 + c]! / many;
    const cx = (X0 + X1) / 2, cy = (Y0 + Y1) / 2;
    within[i] = Number(cx >= frame.x0 && cx < frame.x1 && cy >= frame.y0 && cy < frame.y1);
    near[i] = Number(!within[i] && cx >= frame.x0 - bx && cx < frame.x1 + bx && cy >= frame.y0 - by && cy < frame.y1 + by);
  }
  const step = (i: number, j: number): number => Math.hypot(look[i * 3]! - look[j * 3]!, look[i * 3 + 1]! - look[j * 3 + 1]!, look[i * 3 + 2]! - look[j * 3 + 2]!);
  const across = new Float32Array(n), down = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i += 1) { if (i % w < w - 1) sum += across[i] = step(i, i + 1); if (i < n - w) sum += down[i] = step(i, i + w); }
  const quiet = Math.max(3, sum / n), bond = (d: number): number => Math.exp(-((d / quiet) ** 2) / 2) + 0.02;
  for (let i = 0; i < n; i += 1) { across[i] = i % w < w - 1 ? bond(across[i]!) : 0; down[i] = i < n - w ? bond(down[i]!) : 0; }
  const bin = (i: number, c: number): number => Math.min(BINS - 1, look[i * 3 + c]! * BINS / 256 | 0);
  const share = Float32Array.from(within);
  for (let round = 0; round < ROUNDS; round += 1) {
    const tables = [new Float32Array(BINS ** 3), new Float32Array(BINS ** 3)], sums = [0, 0];
    for (let i = 0; i < n; i += 1) {
      const thing = within[i] && share[i]! >= 0.5;
      if (!thing && !within[i] && !near[i]) continue;
      const weight = thing && prior[i]! >= 128 ? 2 : 1, r = bin(i, 0), g = bin(i, 1), b = bin(i, 2), table = tables[Number(Boolean(thing))]!;
      for (let dr = -1; dr <= 1; dr += 1) for (let dg = -1; dg <= 1; dg += 1) for (let db = -1; db <= 1; db += 1) {
        const R = r + dr, G = g + dg, B = b + db;
        if (R < 0 || G < 0 || B < 0 || R >= BINS || G >= BINS || B >= BINS) continue;
        table[(R * BINS + G) * BINS + B]! += weight * 0.4 ** (Math.abs(dr) + Math.abs(dg) + Math.abs(db));
      }
      sums[Number(Boolean(thing))]! += weight;
    }
    const told = new Float32Array(n);
    for (let i = 0; i < n; i += 1) if (within[i]) {
      const at = (bin(i, 0) * BINS + bin(i, 1)) * BINS + bin(i, 2);
      const byColor = Math.log((tables[1]![at]! / Math.max(1, sums[1]!) + 1e-4) / (tables[0]![at]! / Math.max(1, sums[0]!) + 1e-4));
      told[i] = Math.max(-3, Math.min(3, byColor)) * 0.12 + (prior[i]! >= 200 ? 0.6 : 0);
    } else told[i] = -50;
    for (let pass = 0; pass < PASSES; pass += 1) for (let half = 0; half < 2; half += 1) for (let y = 1; y < h - 1; y += 1) for (let x = 1 + ((y + half) & 1); x < w - 1; x += 2) {
      const i = y * w + x, l = across[i - 1]!, r = across[i]!, u = down[i - w]!, d = down[i]!, word = Math.abs(told[i]!);
      share[i] = share[i]! + 1.7 * ((l * share[i - 1]! + r * share[i + 1]! + u * share[i - w]! + d * share[i + w]! + (told[i]! > 0 ? word : 0)) / (l + r + u + d + word) - share[i]!);
    }
  }
  const settled = Uint8Array.from(share, v => Math.max(0, Math.min(255, Math.round((v - 0.25) * 510))));
  // A long thin strand that the finder does not know is a gap or a shadow line of the ground, not the product.
  const solid = settled.map(v => Number(v >= 128)), broad = dilate(erode(solid, w, h, STRAND), w, h, STRAND);
  const { labels, components } = labelComponents(solid.map((v, i) => Number(v && !broad[i])), w, h, 8), known = new Float64Array(components.length + 1);
  for (let i = 0; i < n; i += 1) if (labels[i]) known[labels[i]!]! += prior[i]!;
  const strands = new Set(components.filter(c => c.pixels > 4 * (2 * STRAND + 1) && known[c.id]! < 128 * c.pixels).map(c => c.id));
  for (let i = 0; i < n; i += 1) if (strands.has(labels[i]!)) settled[i] = 0;
  return upsampleAlpha8Bilinear(settled, w, h, photo.width, photo.height);
}

/** Of three or more pieces, those at least this share of the largest are a set even where nobody pointed at it. */
const OF_A_SET = 0.25;
/** The main thing of a photo nobody pointed at, in one or two pieces, or a set of things about as large; pinholes closed. */
function wholePieces(mask: Uint8Array, { width, height }: ShownPhoto): Uint8Array {
  const { labels, components } = labelComponents(mask.map(v => Number(v >= 128)), width, height, 8), most = Math.max(0, ...components.map(c => c.pixels));
  const set = new Set(components.filter(c => c.pixels >= most * OF_A_SET).map(c => c.id));
  return set.size > 2 && set.size <= CAPABILITY_MAX_PRODUCT_SET_PIECES ? consolidateCapabilitySubjectMatte(mask.map((v, i) => set.has(labels[i]!) ? v : 0), width, height).mask : consolidateSubjectMatte(mask, width, height, true).mask;
}
/** Every thing in a box a person drew: three bowls are three pieces. */
const everyPiece = (mask: Uint8Array, photo: ShownPhoto): Uint8Array => {
  const { mask: all, pieces } = consolidateCapabilitySubjectMatte(mask, photo.width, photo.height);
  return pieces > 0 && all.some(v => v > 0) ? all : wholePieces(mask, photo);
};

export function clippedTo(mask: Uint8Array, { width }: ShownPhoto, { x0, y0, x1, y1 }: Frame): Uint8Array {
  return mask.map((v, i) => { const x = i % width, y = (i - x) / width; return x >= x0 && x < x1 && y >= y0 && y < y1 ? v : 0; });
}

/** The box with the little that a hand draws it too tight. */
export const handFrame = (photo: ShownPhoto, box: ShownBox): Frame => frameOf(photo, { left: box.left - HAND, top: box.top - HAND, right: box.right + HAND, bottom: box.bottom + HAND }, 0);

/** The share of an outline that lies on edges of the photo. */
function onEdges(photo: ShownPhoto, mask: Uint8Array): number {
  const small = localMethodWorkingSource(photo);
  return assessSubjectMatte(small, resampleAlphaArea(mask, photo.width, photo.height, small.width, small.height), { pieces: 1 }).measures.edgeAgreement;
}

/** An outline with a flat thing's four sides in `region` whole and with no hole where the product goes on. */
const whole = (photo: ShownPhoto, mask: Uint8Array, region: Frame, wide?: Uint8Array): Uint8Array => withoutFalseHoles(photo, withFourSides(photo, region, mask) ?? mask, wide);

/** Air round an outline in which its four sides are looked for, as a share of its box. */
const ROUND_FLAT = 0.12;
/** An outline with the flat thing it is a part of whole, where that holds the place `at` too. */
function withFlat(photo: ShownPhoto, mask: Uint8Array, box: ShownBox | null, at: number): Uint8Array {
  const { width, height } = photo, boxes = labelComponents(mask.map(v => Number(v >= 128)), width, height, 8).components.map(c => c.box);
  const left = Math.min(...boxes.map(b => b.x)), top = Math.min(...boxes.map(b => b.y)), right = Math.max(...boxes.map(b => b.x + b.width)), bottom = Math.max(...boxes.map(b => b.y + b.height));
  const flat = withFourSides(photo, box ? handFrame(photo, box) : frameOf(photo, { left: left / width, top: top / height, right: right / width, bottom: bottom / height }, ROUND_FLAT), mask);
  return flat?.[at] ? withoutFalseHoles(photo, flat) : mask;
}

/** The product in the box, 0 or 255 at the photo's size; null where nothing stands out in it. */
export async function outlineInBox(photo: ShownPhoto, box: ShownBox, find: Finder, signal?: AbortSignal): Promise<Uint8Array | null> {
  const hand = handFrame(photo, box);
  const tries: { mask: Uint8Array; fit: number; good: number }[] = [];
  // A small thing that stands apart counts where the finder saw it; by its colors alone it may be a stain of the ground.
  const add = (found: Uint8Array, seen: boolean): boolean => {
    const mask = withoutScraps(photo, everyPiece(clippedTo(found, photo, hand), photo), seen), fit = Math.min(boxFit(found, photo, hand), boxFit(mask, photo, hand)), edges = onEdges(photo, mask);
    tries.push({ mask, fit, good: fit + EDGES_COUNT * edges });
    return fit >= FILLS && edges >= ON_EDGES;
  };
  const answers: Uint8Array[] = [];
  for (const air of find ? AIR : []) {
    const found = await foundIn(photo, frameOf(photo, box, air), find!);
    signal?.throwIfAborted();
    answers.push(found);
    if (add(found, true)) break;
  }
  // Where the answers differ, what most of them hold is one more.
  if (answers.length === AIR.length) add(answers[0]!.map((_, i) => answers.reduce((sum, one) => sum + one[i]!, 0) / answers.length), true);
  if (tries.every(one => one.fit < FILLS)) add(settledByColor(photo, hand, answers[0] ?? new Uint8Array(photo.width * photo.height)), false);
  const best = tries.reduce((a, b) => b.good > a.good + 0.02 ? b : a);
  return best.mask.some(v => v > 0) ? whole(photo, best.mask, hand, answers[2]) : null;
}

/** `mask` with the left-out thing under a click, or null where the click is beside them all. */
export function withThingAt(photo: ShownPhoto, mask: Uint8Array, leftOut: Uint8Array, x: number, y: number): Uint8Array | null {
  const { width, height } = photo, thing = pieceAt(leftOut, photo, Math.min(width - 1, Math.floor(x * width)), Math.min(height - 1, Math.floor(y * height)));
  return thing && mask.map((v, i) => thing[i] ? 255 : v);
}

/** What is joined to a place in `mask`, or null where the place lies beside it. */
function pieceAt(mask: Uint8Array, { width, height }: ShownPhoto, x: number, y: number): Uint8Array | null {
  const { labels } = labelComponents(mask.map(v => Number(v >= 128)), width, height, 8), at = labels[y * width + x]!;
  return mask[y * width + x]! >= 128 ? Uint8Array.from(labels, v => v === at ? 255 : 0) : null;
}

/** Whether a part ends in a straight cut where the square it was looked for in ends, and the photo does not. */
function isCutOff(part: Uint8Array, { width, height }: ShownPhoto, { x0, y0, x1, y1 }: Frame): boolean {
  let cut = 0;
  for (let y = y0; y < y1; y += 1) cut += Number(x0 > 0 && part[y * width + x0]! > 0) + Number(x1 < width && part[y * width + x1 - 1]! > 0);
  for (let x = x0; x < x1; x += 1) cut += Number(y0 > 0 && part[y0 * width + x]! > 0) + Number(y1 < height && part[(y1 - 1) * width + x]! > 0);
  return cut > (x1 - x0 + y1 - y0) * CUT;
}

/**
 * The part under a touch at `x`, `y` (0 to 1), by the finder in a square round it and by its colors: the largest that stands
 * in its square whole. `most` is the most of the photo it may take. Null where no part stands out.
 */
export async function partUnderTouch(photo: ShownPhoto, x: number, y: number, find: Finder, most = MOST_OF_PHOTO, signal?: AbortSignal): Promise<Uint8Array | null> {
  const { width, height } = photo, px = Math.min(width - 1, Math.floor(x * width)), py = Math.min(height - 1, Math.floor(y * height));
  let best: Uint8Array | null = null, bestSize = 0;
  for (const reach of TOUCH_REACH) {
    const by = reach * Math.max(width, height), frame = { x0: clamp(px - by, width), y0: clamp(py - by, height), x1: clamp(px + by, width), y1: clamp(py + by, height) };
    const take = (found: Uint8Array): void => {
      const part = pieceAt(found, photo, px, py), size = part?.reduce((sum, v) => sum + Number(v > 0), 0) ?? 0;
      if (part && size > bestSize && size <= most * width * height && !isCutOff(part, photo, frame)) { best = part; bestSize = size; }
    };
    const piece = cropped(photo, frame), thing = thingUnderClick({ width: piece.width, height: piece.height, data: piece.rgba }, (px - frame.x0) / piece.width, (py - frame.y0) / piece.height);
    if (thing) {
      const fitted = upsampleAlpha8Bilinear(thing.seed, thing.width, thing.height, piece.width, piece.height), out = new Uint8Array(width * height);
      for (let row = 0; row < piece.height; row += 1) out.set(fitted.subarray(row * piece.width, (row + 1) * piece.width), (row + frame.y0) * width + frame.x0);
      take(out);
    }
    if (find) take(await foundIn(photo, frame, find));
    signal?.throwIfAborted();
  }
  return best;
}

/** The outline to begin with: the main thing of the whole photo, by the finder. */
export async function outlineOfPhoto(photo: ShownPhoto, find: FindObject): Promise<Uint8Array | null> {
  const mask = withoutScraps(photo, wholePieces(await foundIn(photo, { x0: 0, y0: 0, x1: photo.width, y1: photo.height }, find), photo));
  return mask.some(v => v > 0) ? mask : null;
}

/** The most of an outline that one touch takes away where no neck parts it: more is the product itself, not a scrap on it. */
const MOST_AWAY = 0.35;

/**
 * The outline after a touch: a part beside it is added, a part of it goes. What lies mostly
 * outside the box a person drew is the ground or a neighbor, and only its share of the box is added. Null where the touch
 * found no part.
 */
export async function outlineAfterTouch(photo: ShownPhoto, mask: Uint8Array, x: number, y: number, find: Finder, box: ShownBox | null, signal?: AbortSignal): Promise<Uint8Array | null> {
  const { width, height } = photo, px = Math.min(width - 1, Math.floor(x * width)), py = Math.min(height - 1, Math.floor(y * height));
  const size = mask.reduce((sum, v) => sum + Number(v >= 128), 0), away = mask[py * width + px]! >= 128;
  if (away) {
    // A piece that stands apart goes whole, unless it is the product itself.
    const piece = pieceAt(mask, photo, px, py)!, many = piece.reduce((sum, v) => sum + Number(v > 0), 0);
    if (many < size * 0.5) return mask.map((v, i) => piece[i] ? 0 : v);
    // So does a small part that hangs on by a narrow place.
    const hangs = hangingPieces(photo, mask).pieces.find(({ pixels }) => pixels.includes(py * width + px));
    if (hangs) { const next = mask.slice(); for (const i of hangs.pixels) next[i] = 0; return next; }
    // A larger one that touches the product, a neighbor or its shadow, is parted from it at the narrowest place.
    const parted = partByNeck(photo, piece, py * width + px);
    if (parted) return mask.map((v, i) => parted[i] ? 0 : v);
  }
  let part = await partUnderTouch(photo, x, y, find, away ? MOST_AWAY * size / (width * height) : MOST_OF_PHOTO, signal);
  if (!part) return null;
  if (!away && box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
    const within = clippedTo(part, photo, frameOf(photo, box, HAND)), count = (alpha: Uint8Array) => alpha.reduce((sum, v) => sum + Number(v >= 128), 0);
    if (count(within) * 2 < count(part)) part = within;
  }
  let next: Uint8Array = mask.map((v, i) => part[i]! >= 128 ? away ? 0 : 255 : v);
  // A click on a corner or side that a flat thing lacks gives all of it.
  if (!away) next = withFlat(photo, next, box, py * width + px);
  return next.some((v, i) => v !== mask[i]) ? next : null;
}
