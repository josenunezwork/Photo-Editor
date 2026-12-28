import type { ReadbackPixels } from '@/engine/Compositor';
import { softFade } from '@/lib/fill/softFade';
import { growSelectionRound } from '@/lib/selection/roundSelectionResize';
import { combineSelectionsOwned, createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';

/** Cells along the photo's longer side: enough for a fade, and done in a few milliseconds. */
export const FADE_EDGE = 512;

/** The soft rim of a thing goes with it: this share of the photo's longer side. */
const RIM = 1 / 300;
export const withSoftRim = (thing: Selection): Selection => growSelectionRound(thing, Math.max(2, Math.round(Math.max(thing.width, thing.height) * RIM)));

/** The thing with the soft fade that lies around it in the small `picture` of the photo; the thing alone where none is seen. */
export function withFadeAround(thing: Selection, picture: ReadbackPixels): Selection {
  const { data, height, width } = thing, { height: h, width: w } = picture;
  const mark = new Uint8Array(w * h);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor(y * h / height)) * w;
    for (let x = 0; x < width; x += 1) if (data[y * width + x]! >= 0.5) mark[row + Math.min(w - 1, Math.floor(x * w / width))] = 1;
  }
  const fade = softFade(picture.data, w, h, mark);
  if (!fade) return thing;
  // Between the cells it is evened out, so that no stairs are seen in what is filled; the thing's own soft rim is covered whole.
  const wide = new Float32Array(width * height), at = (x: number, y: number): number => Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x));
  for (let y = 0; y < height; y += 1) {
    const v = (y + 0.5) * h / height - 0.5, y0 = Math.floor(v), t = v - y0;
    for (let x = 0; x < width; x += 1) {
      const u = (x + 0.5) * w / width - 0.5, x0 = Math.floor(u), s = u - x0, a = at(x0, y0), b = at(x0 + 1, y0), c = at(x0, y0 + 1), d = at(x0 + 1, y0 + 1);
      if (!fade[a] && !fade[b] && !fade[c] && !fade[d]) continue;
      const on = (p: number): number => fade[p]! || mark[p]!;
      if ((on(a) * (1 - s) + on(b) * s) * (1 - t) + (on(c) * (1 - s) + on(d) * s) * t >= 0.5) wide[y * width + x] = 1;
    }
  }
  return combineSelectionsOwned(thing, createSelectionFromNormalizedMask(width, height, wide), 'add', width, height) ?? thing;
}
