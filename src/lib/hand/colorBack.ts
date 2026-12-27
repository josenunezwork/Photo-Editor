import { spreadKnown } from './matchLight';
import { cutOut, changedPatch, LINEAR, middleOfList, toByteFast } from './patch';
import type { HandAnswer, HandTask } from './play';
import { coverInside, curveThrough, rectAround } from './shape';
import { OUTSIDE } from './strokeCover';

/** Cells along the longer side of what is read; how far around the outline that is, as a share of its size. */
const CELLS = 220, AROUND = 0.35;
/** A cell with less than this share of the color around it lacks it; a hue farther off than this belongs to another stuff. */
const GRAY = 0.5, OTHER = 0.3;
/** How far the place may go on beyond a rough outline, as a share of its size, and by how much of itself at most. */
const BEYOND = 0.1, MOST_BEYOND = 0.35;
const DARK = 0.004;

/**
 * Gives a place without color the color of what lies around it: from every side its own, so that no single point has to be
 * right for all of it. The light stays, and so does whatever still has color, which makes a rough outline good enough.
 */
export function playColorBack({ photo, stroke, scale }: HandTask): HandAnswer {
  const line = (stroke.corners ? stroke.path : curveThrough(stroke.path, true)).map((p) => ({ x: p.x, y: p.y, press: 1 })), xs = line.map((p) => p.x), ys = line.map((p) => p.y), size = Math.sqrt((Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys)));
  const rect = rectAround(line, AROUND * size + 24 * scale, photo), nothing = (say: string): HandAnswer => ({ say, patch: null, path: line });
  if (!rect) return nothing(OUTSIDE);
  const cell = Math.max(1, Math.max(rect.w, rect.h) / CELLS), w = Math.max(4, Math.round(rect.w / cell)), h = Math.max(4, Math.round(rect.h / cell)), kx = rect.w / w, ky = rect.h / h, n = w * h, step = Math.max(1, Math.floor(cell / 4));
  const warm = new Float32Array(n), cold = new Float32Array(n), opaque = new Uint8Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let r = 0, g = 0, b = 0, m = 0;
    for (let v = Math.floor(rect.y + y * ky); v < Math.min(photo.height, rect.y + (y + 1) * ky); v += step) for (let u = Math.floor(rect.x + x * kx); u < Math.min(photo.width, rect.x + (x + 1) * kx); u += step) {
      const p = (v * photo.width + u) * 4;
      if (!photo.data[p + 3]) continue;
      r += LINEAR[photo.data[p]!]!; g += LINEAR[photo.data[p + 1]!]!; b += LINEAR[photo.data[p + 2]!]!; m += 1;
    }
    if (!m) continue;
    const i = y * w + x, l = Math.log(g / m + DARK);
    warm[i] = Math.log(r / m + DARK) - l; cold[i] = Math.log(b / m + DARK) - l; opaque[i] = 1;
  }
  const drawn = coverInside(line.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky })), 0, { width: w, height: h }), inside = new Uint8Array(n);
  if (!drawn) return nothing(OUTSIDE);
  for (let y = 0; y < drawn.rect.h; y += 1) for (let x = 0; x < drawn.rect.w; x += 1) if (drawn.data[y * drawn.rect.w + x]! > 0.5) inside[(y + drawn.rect.y) * w + x + drawn.rect.x] = 1;
  // The stuff around: the color that most of what touches the outline has, as far as it has any.
  const strong = (i: number) => Math.hypot(warm[i]!, cold[i]!), reach = Math.max(2, Math.round(size * 0.12 / cell)), ring: number[] = [];
  for (let i = 0; i < n; i += 1) {
    if (inside[i] || !opaque[i]) continue;
    const x = i % w, y = (i - x) / w;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) { const u = x + dx * reach, v = y + dy * reach; if (u >= 0 && v >= 0 && u < w && v < h && inside[v * w + u]) { ring.push(i); break; } }
  }
  const colored = ring.filter((i) => strong(i) > 0.06);
  if (colored.length < Math.max(8, ring.length * 0.3)) return nothing('What lies around that place has no color to take. Name the "color" and leave out "even".');
  const usual = [middleOfList(colored.map((i) => warm[i]!)), middleOfList(colored.map((i) => cold[i]!))] as const, full = Math.hypot(...usual);
  const lacks = (i: number) => opaque[i] === 1 && strong(i) < GRAY * full;
  let place = inside.slice();
  const own = inside.reduce((sum, v, i) => sum + (v && lacks(i) ? 1 : 0), 0);
  if (own < 0.08 * inside.reduce((sum, v) => sum + v, 0)) return nothing('The place inside that outline still has its color. Look where it is gone.');
  // Rough outlines cut off a tongue of the place: it goes on as far as the color is missing, if that ends close by.
  let front = [...inside.keys()].filter((i) => inside[i] && lacks(i)), more = 0;
  const wider = inside.slice();
  for (let far = Math.round(BEYOND * size / cell); far > 0 && front.length; far -= 1) {
    const next: number[] = [];
    for (const i of front) { const x = i % w; for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < n && !wider[j] && lacks(j)) { wider[j] = 1; more += 1; next.push(j); } }
    front = next;
  }
  if (!front.length || more < MOST_BEYOND * own) place = wider;
  const known = Float32Array.from({ length: n }, (_, i) => (opaque[i] && !lacks(i) && Math.hypot(warm[i]! - usual[0], cold[i]! - usual[1]) < Math.max(OTHER, 0.6 * full) ? 1 : 0));
  if (!known.some((v) => v)) return nothing('No color was found around that place. Name the "color" and leave out "even".');
  const [toWarm, toCold] = spreadKnown([warm, cold], known, w, h) as [Float32Array, Float32Array], data = cutOut(photo, rect);
  for (let y = 0; y < rect.h; y += 1) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) / ky - 0.5)), y0 = fy | 0, y1 = Math.min(h - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < rect.w; x += 1) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) / kx - 0.5)), x0 = fx | 0, x1 = Math.min(w - 1, x0 + 1), tx = fx - x0;
      const mix = (of: ArrayLike<number>) => (of[y0 * w + x0]! * (1 - tx) + of[y0 * w + x1]! * tx) * (1 - ty) + (of[y1 * w + x0]! * (1 - tx) + of[y1 * w + x1]! * tx) * ty, on = mix(place);
      if (on < 0.02) continue;
      const p = (y * rect.w + x) * 4, r = LINEAR[data[p]!]!, g = LINEAR[data[p + 1]!]!, b = LINEAR[data[p + 2]!]!, l = Math.log(g + DARK), a = mix(toWarm), c = mix(toCold);
      const k = Math.min(1, 2 * on) * stroke.amount * Math.min(1, Math.max(0, 2 * (1 - Math.hypot(Math.log(r + DARK) - l, Math.log(b + DARK) - l) / Math.max(0.02, Math.hypot(a, c)))));
      if (k < 0.004) continue;
      const light = 0.2126 * r + 0.7152 * g + 0.0722 * b, cr = Math.exp(a), cb = Math.exp(c), each = light / (0.2126 * cr + 0.7152 + 0.0722 * cb), top = Math.max(cr, 1, cb) * each, over = top > 1 ? Math.max(0, 1 - light) / Math.max(1e-6, top - light) : 1;
      data[p] = toByteFast(r + (light + (cr * each - light) * over - r) * k); data[p + 1] = toByteFast(g + (light + (each - light) * over - g) * k); data[p + 2] = toByteFast(b + (light + (cb * each - light) * over - b) * k);
    }
  }
  const patch = changedPatch(photo, rect, data, true);
  return { say: patch ? 'Gave back the color, from every side as it is around the place; the light stayed.' : 'Nothing there lacked color.', patch, path: line };
}
