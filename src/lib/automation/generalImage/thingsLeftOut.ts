import { dilate, erode, labelComponents } from '@/lib/marketplace/morphology';
import { clippedTo, foundIn, frameOf, handFrame, type FindObject, type ShownBox, type ShownPhoto } from './shownOutline';

/** Round what was found, as a share of the photo's longer side, that is painted over with it: its shadow and soft edge. */
const ROUND = 0.008;
/** How often the finder is asked what else is there. */
const LOOKS = 2;
/** A thing left out: its least size as a share of the outline, how sure the finder is of it, and half its least width as a share of the outline's side. */
const LEAST = 0.008, SURE = 225, WIDTH = 0.012;

/** Things in the box that the outline does not hold: their own outline, 0 or 255, and where each lies, the largest first. */
export interface ThingsLeftOut { readonly mask: Uint8Array; readonly places: readonly ShownBox[] }
/** More than this many are drawn but not stepped through. */
const MOST = 3;

/** `photo` with every place of `over` in the colors of the ground beside it, along its row and its column. */
function paintedOver({ width, height, rgba }: ShownPhoto, over: Uint8Array): ShownPhoto {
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

/**
 * What stands out in the box a person drew once the found things are painted over: things of the set the outline does not
 * hold; null where there are none. They are shown to the person and never added unasked, since a box round one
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
  const { components } = labelComponents(left.map(v => Number(v > 0)), width, height, 8);
  return components.length ? { mask: left, places: [...components].sort((a, b) => b.pixels - a.pixels).slice(0, MOST).map(({ box: { x, y, width: w, height: h } }) =>
    ({ left: x / width, top: y / height, right: (x + w) / width, bottom: (y + h) / height })) } : null;
}
