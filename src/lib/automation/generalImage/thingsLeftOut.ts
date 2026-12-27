import { dilate, erode, labelComponents } from '@/lib/marketplace/morphology';
import { answersFor, clippedTo, foundIn, frameOf, handFrame, type FindObject, type ShownBox, type ShownPhoto } from './shownOutline';
import { colorsOf, holesIn } from './shownOutlineTidy';

/** Round what was found, as a share of the photo's longer side, that is painted over with it: its shadow and soft edge. */
const ROUND = 0.008;
/** How often the finder is asked what else is there. */
const LOOKS = 2;
/** A thing left out: its least size as a share of the outline, how sure the finder is of it, and half its least width as a share of the outline's side. */
const LEAST = 0.008, SURE = 225, WIDTH = 0.012;

/** A color this rare round the box is not the ground's, and colors in these shares of the ground's own, all three alike, are its shadow; the least size of such a place as a share of the outline. */
const RARE = 0.002, SHADOW = [0.25, 1.04] as const, ALIKE = 0.24, ODD = 0.02;
/** What the finder saw this faintly, 0 to 255, is worth a look, and so is a hole of this size that is so on the whole. */
const FAINT = 40, HOLE = 0.008;

/** Things in the box that the outline does not hold: their own outline, 0 or 255, and where each lies, the largest first. */
export interface ThingsLeftOut { readonly mask: Uint8Array; readonly places: readonly ShownBox[] }
/** More than this many are drawn but not stepped through. */
const MOST = 3;

/** `photo` with every place of `over` in the colors of the ground beside it, along its row and its column. */
export function paintedOver({ width, height, rgba }: ShownPhoto, over: Uint8Array): ShownPhoto {
  const out = rgba.slice(), sum = new Float32Array(over.length * 3), weight = new Float32Array(over.length);
  for (const [lines, length, step, next] of [[height, width, 1, width], [width, height, width, 1]] as const) {
    for (let line = 0; line < lines; line += 1) for (let k = 0; k < length; k += 1) {
      const start = k, at = (n: number) => line * next + n * step;
      while (k < length && over[at(k)]) k += 1;
      if (k === start || start === 0 && k === length) continue;
      for (let n = start; n < k; n += 1) for (const [from, far] of [[start - 1, n - start + 1], [k, k - n]] as const) {
        if (from < 0 || from >= length) continue;
        weight[at(n)]! += 1 / far;
        for (let c = 0; c < 3; c += 1) sum[at(n) * 3 + c]! += rgba[at(from) * 4 + c]! / far;
      }
    }
  }
  weight.forEach((all, i) => { if (all) for (let c = 0; c < 3; c += 1) out[i * 4 + c] = sum[i * 3 + c]! / all; });
  return { width, height, rgba: out };
}

/** 1 in the box where neither the outline nor the colors round the box are, nor a shadow on them. */
function unlikeGround(photo: ShownPhoto, box: ShownBox, over: Uint8Array): Uint8Array {
  const { width, height, rgba } = photo, hand = handFrame(photo, box), wide = frameOf(photo, box, 0.2), mean = [0, 0, 0];
  const within = (i: number, { x0, y0, x1, y1 }: typeof hand) => { const x = i % width, y = (i - x) / width; return x >= x0 && x < x1 && y >= y0 && y < y1; };
  const ring = over.map((_, i) => Number(within(i, wide) && !within(i, hand) && !over[i])), many = ring.reduce((sum, v) => sum + v, 0), out = new Uint8Array(width * height);
  if (many < (wide.x1 - wide.x0) * (wide.y1 - wide.y0) * 0.05) return out;
  ring.forEach((v, i) => { if (v) for (let c = 0; c < 3; c += 1) mean[c]! += rgba[i * 4 + c]! / many; });
  const like = colorsOf(photo, i => (ring[i] ? 0 : -1));
  for (let i = 0; i < out.length; i += 1) if (!over[i] && within(i, hand) && like(0, i) < RARE) {
    const by = [0, 1, 2].map(c => rgba[i * 4 + c]! / Math.max(1, mean[c]!)), least = Math.min(...by), most = Math.max(...by);
    out[i] = Number(least < SHADOW[0] || most > SHADOW[1] || most - least > ALIKE * most);
  }
  return out;
}

/**
 * What stands out in the box a person drew once the found things are painted over, what has another color than the ground,
 * and holes the finder doubts: all that the outline may lack; null where there are none. They are shown to the person and never added unasked, since a box round one
 * product may hold its neighbor too.
 */
export async function thingsLeftOut(photo: ShownPhoto, box: ShownBox, mask: Uint8Array, find: FindObject, signal?: AbortSignal): Promise<ThingsLeftOut | null> {
  const { width, height } = photo, area = mask.reduce((sum, v) => sum + Number(v >= 128), 0), by = Math.round(Math.max(width, height) * ROUND), r = Math.max(2, Math.round(Math.sqrt(area) * WIDTH));
  const left = new Uint8Array(mask.length), known = mask.map(v => Number(v >= 128));
  for (let look = 0; look < LOOKS; look += 1) {
    const over = dilate(known, width, height, by), found = clippedTo(await foundIn(paintedOver(photo, over), frameOf(photo, box, 0.06), find), photo, handFrame(photo, box));
    signal?.throwIfAborted();
    const { labels, components } = labelComponents(dilate(erode(found.map((v, i) => Number(v >= 128 && !over[i])), width, height, r), width, height, r), width, height, 8);
    const sure = new Float64Array(components.length + 1);
    labels.forEach((id, i) => { if (id) sure[id]! += found[i]!; });
    const things = new Set(components.filter(({ id, pixels }) => pixels >= area * LEAST && sure[id]! >= SURE * pixels).map(({ id }) => id));
    if (!things.size) break;
    labels.forEach((id, i) => { if (things.has(id) && !known[i]) { left[i] = 255; known[i] = 1; } });
  }
  // The finder names what strikes it; what it saw faintly, what has another color than the ground and a hole it doubts are drawn too.
  const broad = 2 * r, over = dilate(known, width, height, by), odd = unlikeGround(photo, box, over), hand = handFrame(photo, box);
  for (const answer of answersFor(photo, box)) clippedTo(answer, photo, hand).forEach((v, i) => { if (v >= FAINT && !over[i]) odd[i] = 1; });
  const seen = labelComponents(dilate(erode(odd, width, height, broad), width, height, broad), width, height, 8);
  const odds = new Set(seen.components.filter(({ pixels }) => pixels >= area * ODD).map(({ id }) => id));
  seen.labels.forEach((id, i) => { if (odds.has(id) && !known[i]) { left[i] = 255; known[i] = 1; } });
  const { labels: hole, holes } = holesIn(photo, mask, HOLE);
  if (holes.length) {
    const found = await foundIn(photo, frameOf(photo, box, 0.06), find), sure = new Map(holes.map(({ id }) => [id, 0]));
    signal?.throwIfAborted();
    found.forEach((v, i) => { const sum = sure.get(hole[i]!); if (sum !== undefined) sure.set(hole[i]!, sum + v); });
    const doubted = new Set(holes.filter(({ id, pixels }) => sure.get(id)! >= FAINT * pixels).map(({ id }) => id));
    left.forEach((_, i) => { if (doubted.has(hole[i]!)) left[i] = 255; });
  }
  const { components } = labelComponents(left.map(v => Number(v > 0)), width, height, 8);
  return components.length ? { mask: left, places: [...components].sort((a, b) => b.pixels - a.pixels).slice(0, MOST).map(({ box: { x, y, width: w, height: h } }) =>
    ({ left: x / width, top: y / height, right: (x + w) / width, bottom: (y + h) / height })) } : null;
}
