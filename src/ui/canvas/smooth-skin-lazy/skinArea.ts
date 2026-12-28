import { BLOOD_FLOOR, BLOOD_PIGMENT } from '@/engine/ops/smoothSkin';
import { srgbToLinearChannel } from '@/lib/color/color';
import { srgb8ToLabInto } from '@/lib/marketplace/color';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export interface SkinPhoto { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface PhotoPart { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Shared 8-bit sRGB to linear-light table for skin and portrait passes. */
export const SRGB_TO_LINEAR_U8 = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));

/** How much light blood has swallowed in linear RGB: invariant to pigment depth and shade. */
export function bloodIndex(r: number, g: number, b: number): number {
  const lr = Math.log(Math.max(r, 0) + BLOOD_FLOOR);
  const lg = Math.log(Math.max(g, 0) + BLOOD_FLOOR);
  const lb = Math.log(Math.max(b, 0) + BLOOD_FLOOR);
  return lr - lg - BLOOD_PIGMENT * (lg - lb);
}

/** How far, in Lab, a pixel may lie from the skin round it: shine may be much lighter, brows and lashes are not much darker. */
const DARKER = 26, LIGHTER = 46, REDDER = 26, PALER = 15, YELLOWER = 17;
/**
 * A lip is told from a red cheek, nose or chin by its hue beside the skin close by: it turns from yellow to red at a
 * line, a flush little by little. The turn, in Lab, that may be a lip; the turn that this share of a lip has at least,
 * which no flush has; and how close by, as a share of the face's width.
 */
const TURN = 4.5, LIP_CORE = 7, CORE_SHARE = 0.15, CLOSE_BY = 0.1;
/** A brow, a lash line, a nostril and the line of the lips are narrow, as a share of the face's width, and darker by this share than the skin on both sides; shade is broad. */
const LINE_WIDTH = 0.06, LINE_DARK = 0.2;
/** Skin in shade is as strong in colour as the skin in light or stronger; brows, lashes and hair are weaker. So shade may be this much darker again. */
const SHADE = 1;
/** Skin darker than this counts as dark for that, wholly so a little further down. */
const DEEP = 46;
/** Those distances are for skin this light; on darker or shaded skin a brow or a lip differs by less, in proportion to the lightness above Lab's vanishing point. */
const LIGHT = 62, VANISH = -16;
/** What did not pass still counts this much, so a place where nothing did is compared with itself. */
const LEAST = 0.03;
/** What is not skin by its colour but smaller than this share of the face's width is a mark on it. */
const MARK = 0.05;
/** Unless it is as dark as a nostril. */
const NOSTRIL = 34;
/** Skin in a piece smaller than this many such marks is a crumb. Closed in by what was left out it may be larger: teeth between lips, an eye between its lids. */
const CRUMB = 6, CLOSED_IN = 20;

/** How far a colour is turned to red from the one close by, both seen in the same light; nothing where it is only paler. */
function lipTurn(light: number, a: number, b: number, nearLight: number, nearA: number, nearB: number): number {
  const here = (LIGHT - VANISH) / (light - VANISH), there = (LIGHT - VANISH) / (nearLight - VANISH);
  const red = (a - 128) * here, yellow = (b - 128) * here, nearRed = (nearA - 128) * there, nearYellow = (nearB - 128) * there;
  const reach = Math.hypot(nearRed, nearYellow);
  return red > nearRed && reach > 1 ? Math.max(0, (red * nearYellow - yellow * nearRed) / reach) : 0;
}

/** How far a colour lies off the line from the skin's own to grey, 1 where it may be something else: shine and a cool sky take colour from skin, from dark skin the most. */
function offOwnColour(a: number, b: number, ownA: number, ownB: number): number {
  const red = a - 128, yellow = b - 128, own = Math.max(1, Math.hypot(ownA - 128, ownB - 128));
  const along = (red * (ownA - 128) + yellow * (ownB - 128)) / own, redder = (red * (ownB - 128) - yellow * (ownA - 128)) / own;
  return Math.hypot(redder / (redder > 0 ? REDDER : YELLOWER), Math.max(0, (along - own) / REDDER, -along / PALER));
}

/** Each value becomes the largest (`sign` 1) or the smallest (-1) within `radius` along rows and columns, in place. */
function runningMost(plane: Float32Array, width: number, height: number, radius: number, sign: 1 | -1): void {
  const r = Math.max(1, Math.round(radius)), span = 2 * r + 1, line = new Float32Array(Math.max(width, height) + 2 * r);
  const run = (start: number, step: number, length: number) => {
    const end = length + 2 * r;
    line.fill(-Infinity, 0, end);
    for (let i = 0; i < length; i += 1) line[i + r] = sign * plane[start + i * step]!;
    let seen = 1;
    for (; seen * 2 <= span; seen *= 2) for (let i = 0; i + seen < end; i += 1) line[i] = Math.max(line[i]!, line[i + seen]!);
    for (let i = 0; i < length; i += 1) plane[start + i * step] = sign * Math.max(line[i]!, line[i + span - seen]!);
  };
  for (let y = 0; y < height; y += 1) run(y * width, 1, width);
  for (let x = 0; x < width; x += 1) run(x, width, height);
}

/** By which share each pixel is darker than the skin on both sides of a line as narrow as a brow. */
function darkLines(light: Float32Array, weight: Float32Array, width: number, height: number, faceWidth: number): Float32Array {
  const fine = localMean(light, weight, width, height, faceWidth * 0.004).map((value, i) => weight[i] ? value - VANISH : 0);
  const closed = fine.slice();
  for (const sign of [1, -1] as const) runningMost(closed, width, height, faceWidth * LINE_WIDTH / 2, sign);
  return fine.map((value, i) => weight[i] ? 1 - value / closed[i]! : 0);
}

/** Mean of `values` within `radius`, counting only where `weight` says so. Two passes of a running box. */
function localMean(values: Float32Array, weight: Float32Array, width: number, height: number, radius: number): Float32Array {
  const top = new Float32Array(values.length), under = new Float32Array(values.length);
  for (let i = 0; i < values.length; i += 1) { top[i] = values[i]! * weight[i]!; under[i] = weight[i]!; }
  for (const plane of [top, under]) boxBlur(plane, width, height, radius);
  for (let i = 0; i < values.length; i += 1) top[i] = under[i]! > 1e-4 ? top[i]! / under[i]! : NaN;
  return top;
}

/** A box blur in place; past the photo's edge nothing counts, so divide by a blurred weight where that matters. */
export function boxBlur(plane: Float32Array, width: number, height: number, radius: number, signed = false): void {
  const r = Math.max(1, Math.round(radius)), span = 2 * r + 1;
  const line = new Float32Array(Math.max(width, height));
  const run = (start: number, step: number, length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) line[i] = plane[start + i * step]!;
    for (let i = 0; i < Math.min(r, length); i += 1) sum += line[i]!;
    for (let i = 0; i < length; i += 1) {
      if (i + r < length) sum += line[i + r]!;
      if (i - r - 1 >= 0) sum -= line[i - r - 1]!;
      plane[start + i * step] = (signed ? sum : Math.max(0, sum)) / span;
    }
  };
  for (let y = 0; y < height; y += 1) run(y * width, 1, width);
  for (let x = 0; x < width; x += 1) run(x, width, height);
}

/** Two-pass weighted mean within `radius` (preserving negatives when `signed` is true). 0 where weight is negligible. */
export function weightedMean(
  planes: readonly Float32Array[],
  weight: Float32Array,
  width: number,
  height: number,
  radius: number,
  signed = false,
): Float32Array[] {
  const soften = (plane: Float32Array, isSigned: boolean): Float32Array => {
    for (let twice = 0; twice < 2; twice += 1) boxBlur(plane, width, height, radius, isSigned);
    return plane;
  };
  const under = soften(weight.slice(), false);
  return planes.map((plane) => {
    const top = soften(plane.map((value, i) => value * weight[i]!), signed);
    for (let i = 0; i < top.length; i += 1) top[i] = under[i]! > 1e-4 ? top[i]! / under[i]! : 0;
    return top;
  });
}

/**
 * The skin within what the people model marked roughly (`found`, 0 or 255): its stairs follow the photo's own edges, and
 * eyes, brows, lips, nostrils and hair are left out by how they differ from the skin round them, so one rule serves every
 * skin and a face half in shade. Pimples and other small marks stay in. Coverage 0..1 with a soft edge, or null.
 */
export function refineSkin({ data, height, width }: SkinPhoto, found: Uint8Array, faceWidth: number): Float32Array | null {
  const size = width * height;
  // The model sees 256 pixels along the photo's long side.
  const cell = Math.max(1, Math.ceil(Math.max(width, height) / 256));
  const reach = dilate(found, width, height, cell), sure = erode(found, width, height, cell);
  // Lightness, red and yellow; made positive so that the running sums stay sums of like signs.
  const lab = [new Float32Array(size), new Float32Array(size), new Float32Array(size)] as const;
  const weight = new Float32Array(size), one = new Float64Array(3);
  let seeds = 0;
  for (let i = 0; i < size; i += 1) {
    if (!reach[i]) continue;
    srgb8ToLabInto(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!, one);
    lab[0][i] = one[0]!; lab[1][i] = one[1]! + 128; lab[2][i] = one[2]! + 128;
    if (sure[i]) { weight[i] = 1; seeds += 1; }
  }
  if (seeds < 40) return null;
  const keep = new Float32Array(size), bare = new Float32Array(size), darker = new Float32Array(size), turned = new Float32Array(size);
  const passes = (far: number) => Math.min(1, Math.max(0, (1.15 - far) / 0.3));
  const lines = darkLines(lab[0], weight, width, height, faceWidth);
  // Twice: the first mean still holds eyes and lips, the second only what passed.
  for (let round = 0; round < 2; round += 1) {
    const [l, a, b] = lab.map((plane) => localMean(plane, weight, width, height, faceWidth * (round ? 0.22 : 0.4))) as [Float32Array, Float32Array, Float32Array];
    const [nearL, nearA, nearB] = lab.map((plane) => localMean(plane, weight, width, height, faceWidth * CLOSE_BY)) as [Float32Array, Float32Array, Float32Array];
    for (let i = 0; i < size; i += 1) {
      if (!reach[i] || Number.isNaN(l[i]!)) { keep[i] = turned[i] = 0; continue; }
      const light = lab[0][i]! - l[i]!, red = lab[1][i]! - a[i]!, yellow = lab[2][i]! - b[i]!;
      darker[i] = -light;
      const near = Math.min(1, (l[i]! - VANISH) / (LIGHT - VANISH));
      // Lab's own colour weakens towards black, so on dark skin the shade is held to less of it.
      const deep = Math.min(1, Math.max(0, (DEEP - l[i]!) / 12));
      const fade = Math.min(1, (lab[0][i]! + 16) / (l[i]! + 16)) ** (deep / 2);
      const strength = Math.hypot(lab[1][i]! - 128, lab[2][i]! - 128) / Math.max(1, Math.hypot(a[i]! - 128, b[i]! - 128)) / fade;
      const dark = DARKER * (1 + SHADE * Math.min(1, Math.max(0, (strength - 0.85 - deep * 0.1) / (0.25 - deep * 0.1))));
      darker[i]! /= near;
      // The model is a cell off at its rim, so there colour decides; well inside, paler and lighter skin is still skin.
      const far = sure[i]
        ? Math.hypot(light < 0 ? light / dark / near : light / LIGHTER, offOwnColour(lab[1][i]!, lab[2][i]!, a[i]!, b[i]!), lines[i]! / LINE_DARK)
        : Math.hypot(light < 0 ? light / dark : light / LIGHTER, red > 0 ? red / REDDER : red / PALER, yellow / YELLOWER) / near;
      const turn = lipTurn(lab[0][i]!, lab[1][i]!, lab[2][i]!, nearL[i]!, nearA[i]!, nearB[i]!);
      bare[i] = passes(far);
      keep[i] = passes(Math.hypot(far, turn / TURN));
      turned[i] = turn;
    }
    if (round === 0) for (let i = 0; i < size; i += 1) weight[i] = sure[i] ? Math.max(LEAST, keep[i]!) : 0;
  }
  const small = (MARK * faceWidth) ** 2;
  /** Gives the connected pieces of `plane` that `pick` names, by their pixels and the mean of `value` over them, what `to` says. */
  const settle = (plane: Uint8Array, value: (i: number) => number, pick: (pixels: number, mean: number) => boolean, to: (i: number) => number, joined: 4 | 8 = 4) => {
    const { components, labels } = labelComponents(plane, width, height, joined);
    const sum = new Float32Array(components.length + 1), picked = new Uint8Array(components.length + 1);
    for (let i = 0; i < size; i += 1) if (labels[i]) sum[labels[i]!]! += value(i);
    for (const { id, pixels } of components) if (pick(pixels, sum[id]! / pixels)) picked[id] = 1;
    for (let i = 0; i < size; i += 1) if (picked[labels[i]!]) keep[i] = to(i);
  };
  const where = (test: (i: number) => boolean) => reach.map((value, i) => value && test(i) ? 1 : 0);
  // What is held back for its turn to red is a flush, unless it has the core of a lip. A flush and a mark belong to the skin only where the model saw skin, so no crumb of the rim grows outward.
  const skin = (i: number) => found[i] ? 1 : keep[i]!;
  settle(where((i) => turned[i]! > TURN / 3 && keep[i]! < bare[i]!), (i) => turned[i]! > LIP_CORE ? 1 : 0, (_, core) => core < CORE_SHARE, skin);
  settle(where((i) => keep[i]! < 0.5), (i) => darker[i]!, (pixels, depth) => pixels < small && depth < NOSTRIL, skin, 8);
  settle(where((i) => keep[i]! >= 0.5), (i) => sure[i] ? 0 : 1, (pixels, rim) => pixels < small * (rim ? CRUMB : CLOSED_IN), () => 0);
  let kept = 0;
  for (let i = 0; i < size; i += 1) kept += keep[i]!;
  if (kept < 40) return null;
  const soft = Math.max(1, faceWidth * 0.008);
  boxBlur(keep, width, height, soft);
  // Drawn in by half its softness, so the soft edge lies on the skin and not on the hair beside it.
  for (let i = 0; i < size; i += 1) keep[i] = Math.min(1, Math.max(0, (keep[i]! - 0.35) / 0.65));
  boxBlur(keep, width, height, soft);
  return keep;
}

/** The parts worth a second, closer look: round each large piece of skin, joined where they overlap. None fills the photo. */
export function closerLooks(found: Uint8Array, width: number, height: number): PhotoPart[] {
  const parts: { x0: number; y0: number; x1: number; y1: number }[] = [];
  const { components } = labelComponents(found, width, height);
  for (const { box, pixels } of [...components].sort((a, b) => b.pixels - a.pixels).slice(0, 6)) {
    if (pixels < width * height * 0.0003) continue;
    const pad = Math.max(box.width, box.height);
    let next = { x0: Math.max(0, Math.floor(box.x - pad)), y0: Math.max(0, Math.floor(box.y - pad)),
      x1: Math.min(width, Math.ceil(box.x + box.width + pad)), y1: Math.min(height, Math.ceil(box.y + box.height + pad)) };
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const part = parts[i]!;
      if (part.x0 >= next.x1 || part.x1 <= next.x0 || part.y0 >= next.y1 || part.y1 <= next.y0) continue;
      next = { x0: Math.min(part.x0, next.x0), y0: Math.min(part.y0, next.y0), x1: Math.max(part.x1, next.x1), y1: Math.max(part.y1, next.y1) };
      parts.splice(i, 1);
    }
    parts.push(next);
  }
  return parts.map(({ x0, x1, y0, y1 }) => ({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 }))
    .filter((part) => part.width * part.height < width * height * 0.7);
}

/** Every `step` pixels each way averaged to one: the people model picks single pixels, and grain and pores lead it astray. */
export function shrink({ data, height, width }: SkinPhoto, step: number): SkinPhoto {
  if (step <= 1) return { data, height, width };
  const w = Math.ceil(width / step), h = Math.ceil(height / step), out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x1 = Math.min(width, (x + 1) * step), y1 = Math.min(height, (y + 1) * step);
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let v = y * step; v < y1; v += 1) for (let u = x * step; u < x1; u += 1) sum += data[(v * width + u) * 4 + c]!;
      out[(y * w + x) * 4 + c] = Math.round(sum / ((x1 - x * step) * (y1 - y * step)));
    }
  }
  return { width: w, height: h, data: out };
}

export function cutPart({ data, width }: SkinPhoto, part: PhotoPart): SkinPhoto {
  const out = new Uint8Array(part.width * part.height * 4);
  for (let y = 0; y < part.height; y += 1) {
    const from = ((part.y + y) * width + part.x) * 4;
    out.set(data.subarray(from, from + part.width * 4), y * part.width * 4);
  }
  return { width: part.width, height: part.height, data: out };
}

export function enlarge(plane: Float32Array, width: number, height: number, toWidth: number, toHeight: number): Float32Array {
  if (width === toWidth && height === toHeight) return plane;
  const out = new Float32Array(toWidth * toHeight);
  for (let y = 0; y < toHeight; y += 1) {
    const sy = Math.min(height - 1, Math.max(0, (y + 0.5) * height / toHeight - 0.5)), y0 = Math.floor(sy), fy = sy - y0;
    const upper = y0 * width, lower = Math.min(height - 1, y0 + 1) * width;
    for (let x = 0; x < toWidth; x += 1) {
      const sx = Math.min(width - 1, Math.max(0, (x + 0.5) * width / toWidth - 0.5)), x0 = Math.floor(sx), fx = sx - x0, x1 = Math.min(width - 1, x0 + 1);
      out[y * toWidth + x] = (plane[upper + x0]! * (1 - fx) + plane[upper + x1]! * fx) * (1 - fy) + (plane[lower + x0]! * (1 - fx) + plane[lower + x1]! * fx) * fy;
    }
  }
  return out;
}
