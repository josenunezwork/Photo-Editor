import { srgb8ToLabInto } from '@/lib/marketplace/color';
import { dilate, erode } from '@/lib/marketplace/morphology';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

export interface SkinPhoto { readonly width: number; readonly height: number; readonly data: Uint8Array }
export interface PhotoPart { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** How far, in Lab, a pixel may lie from the skin round it: shine may be much lighter, brows and lashes are not much darker. */
const DARKER = 26, LIGHTER = 46, REDDER = 26, PALER = 15, YELLOWER = 17;
/**
 * A lip is told from a red cheek, nose or chin by its hue beside the skin close by: it turns from yellow to red at a
 * line, a flush little by little. The turn, in Lab, that may be a lip; the turn that a tenth of a lip has at least, which
 * no flush has; and how close by, as a share of the face's width.
 */
const TURN = 4.5, LIP_CORE = 9.5, CORE_SHARE = 0.1, CLOSE_BY = 0.13;
/** Skin in shade is as strong in colour as the skin in light or stronger; brows, lashes and hair are weaker. So shade may be this much darker again. */
const SHADE = 1;
/** Skin darker than this counts as dark for that, wholly so a little further down. */
const DEEP = 46;
/** Those distances are for skin this light; on darker or shaded skin a brow or a lip differs by less, in proportion. */
const LIGHT = 62;
/** What did not pass still counts this much, so a place where nothing did is compared with itself. */
const LEAST = 0.03;
/** What is not skin by its colour but smaller than this share of the face's width is a mark on it. */
const MARK = 0.05;
/** Unless it is as dark as a nostril. */
const NOSTRIL = 34;

/** How far a colour is turned to red from the one close by, across the line from grey; nothing where it is only paler. */
function lipTurn(a: number, b: number, nearA: number, nearB: number): number {
  const red = a - nearA, yellow = b - nearB, reach = Math.hypot(nearA - 128, nearB - 128);
  return red > 0 && reach > 1 ? Math.max(0, (red * (nearB - 128) - yellow * (nearA - 128)) / reach) : 0;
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
export function boxBlur(plane: Float32Array, width: number, height: number, radius: number): void {
  const r = Math.max(1, Math.round(radius)), span = 2 * r + 1;
  const line = new Float32Array(Math.max(width, height));
  const run = (start: number, step: number, length: number) => {
    let sum = 0;
    for (let i = 0; i < length; i += 1) line[i] = plane[start + i * step]!;
    for (let i = 0; i < Math.min(r, length); i += 1) sum += line[i]!;
    for (let i = 0; i < length; i += 1) {
      if (i + r < length) sum += line[i + r]!;
      if (i - r - 1 >= 0) sum -= line[i - r - 1]!;
      plane[start + i * step] = Math.max(0, sum) / span;
    }
  };
  for (let y = 0; y < height; y += 1) run(y * width, 1, width);
  for (let x = 0; x < width; x += 1) run(x, width, height);
}

/**
 * The skin within what the people model marked roughly (`found`, 0 or 255): its stairs follow the photo's own edges, and
 * eyes, brows, lips, nostrils and hair are left out by their colour beside the skin round them, so one rule serves every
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
  const keep = new Float32Array(size), darker = new Float32Array(size), turned = new Float32Array(size);
  // Twice: the first mean still holds eyes and lips, the second only what passed.
  for (let round = 0; round < 2; round += 1) {
    const [l, a, b] = lab.map((plane) => localMean(plane, weight, width, height, faceWidth * (round ? 0.22 : 0.4))) as [Float32Array, Float32Array, Float32Array];
    const [nearA, nearB] = [lab[1], lab[2]].map((plane) => localMean(plane, weight, width, height, faceWidth * CLOSE_BY)) as [Float32Array, Float32Array];
    for (let i = 0; i < size; i += 1) {
      if (!reach[i] || Number.isNaN(l[i]!)) { keep[i] = 0; continue; }
      const light = lab[0][i]! - l[i]!, red = lab[1][i]! - a[i]!, yellow = lab[2][i]! - b[i]!;
      darker[i] = -light;
      const near = Math.min(1, Math.max(0.3, l[i]! / LIGHT));
      // Lab's own colour weakens towards black, so on dark skin the shade is held to less of it.
      const deep = Math.min(1, Math.max(0, (DEEP - l[i]!) / 12));
      const fade = Math.min(1, (lab[0][i]! + 16) / (l[i]! + 16)) ** (deep / 2);
      const strength = Math.hypot(lab[1][i]! - 128, lab[2][i]! - 128) / Math.max(1, Math.hypot(a[i]! - 128, b[i]! - 128)) / fade;
      const dark = DARKER * (1 + SHADE * Math.min(1, Math.max(0, (strength - 0.85 - deep * 0.1) / (0.25 - deep * 0.1))));
      const far = Math.hypot(light < 0 ? light / dark : light / LIGHTER, red > 0 ? red / REDDER : red / PALER, yellow / YELLOWER) / near;
      const turn = lipTurn(lab[1][i]!, lab[2][i]!, nearA[i]!, nearB[i]!) / near;
      darker[i]! /= near;
      // Below zero: left out for its turn alone.
      turned[i] = far < 1 ? -turn : turn;
      keep[i] = Math.min(1, Math.max(0, (1.15 - Math.hypot(far, turn / TURN)) / 0.3));
    }
    if (round === 0) for (let i = 0; i < size; i += 1) weight[i] = sure[i] ? Math.max(LEAST, keep[i]!) : 0;
  }
  const small = (MARK * faceWidth) ** 2;
  const settle = (inside: 0 | 1) => {
    const plane = new Uint8Array(size);
    for (let i = 0; i < size; i += 1) if (reach[i] && (keep[i]! >= 0.5) === (inside === 1)) plane[i] = 1;
    const { components, labels } = labelComponents(plane, width, height, inside ? 4 : 8);
    const depth = new Float32Array(components.length + 1), core = new Float32Array(components.length + 1), alone = new Float32Array(components.length + 1);
    if (!inside) for (let i = 0; i < size; i += 1) {
      const id = labels[i]!;
      depth[id]! += darker[i]!;
      if (Math.abs(turned[i]!) > LIP_CORE) core[id]! += 1;
      if (turned[i]! < 0) alone[id]! += 1;
    }
    const turn = new Uint8Array(components.length + 1);
    for (const { id, pixels } of components) {
      const flush = alone[id]! > pixels / 2 && core[id]! < pixels * CORE_SHARE;
      if (inside ? pixels < small * 6 : flush || (pixels < small && depth[id]! < pixels * NOSTRIL)) turn[id] = 1;
    }
    // A mark belongs to the skin only where the model saw skin, so no crumb of the rim grows outward.
    for (let i = 0; i < size; i += 1) if (turn[labels[i]!]) keep[i] = inside ? 0 : found[i] ? 1 : keep[i]!;
  };
  settle(0);
  settle(1);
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
