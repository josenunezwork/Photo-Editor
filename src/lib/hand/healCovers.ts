import type { HealPlace } from './leftBeside';
import type { HandPatch } from './patch';
import { cornersOf, rectAround, type HandCover, type HandRect } from './shape';
import { rectsOverlap } from './readPlaces';
import type { HandPhoto } from './snapPath';

/** So many places that lie apart are filled at the same time: each fill has a worker of its own. */
const AT_ONCE = 4;
/** Places whose common box holds no more pixels than this are filled in one go. */
const TOGETHER = 360_000;
/** How far around a small place its texture is looked for, in pixels of the photo. */
const LEAST = 60;

export type Filled = HandPatch | null | 'too-large';
type Fill = (cover: HandCover, others?: readonly HandCover[], margin?: number) => Promise<Filled>;

const marginOf = ({ w, h }: HandRect, share: number, most: number): number => Math.max(LEAST, Math.min(most, Math.round(Math.min(w, h) * share)));
const boxOf = (parts: readonly { readonly rect: HandRect }[], photo: HandPhoto): HandRect | null => rectAround(parts.flatMap(({ rect }) => cornersOf(rect)), 0, photo);

/** What lies under `covers` in `around` is neither filled nor copied from. */
export function leaveOut(state: Uint8Array, around: HandRect, covers: readonly HandCover[], mark: number): void {
  for (const { rect, data } of covers) if (rectsOverlap(rect, around)) {
    for (let y = Math.max(around.y, rect.y); y < Math.min(around.y + around.h, rect.y + rect.h); y += 1) for (let x = Math.max(around.x, rect.x); x < Math.min(around.x + around.w, rect.x + rect.w); x += 1) {
      if (data[(y - rect.y) * rect.w + x - rect.x]! > 0) state[(y - around.y) * around.w + x - around.x] = mark;
    }
  }
}

/** Fills several places as one patch: those that lie close together in one go, those far apart each in its own small window. */
export async function fillCovers(photo: HandPhoto, covers: readonly HealPlace[], signal: AbortSignal, fill: Fill): Promise<Filled> {
  if (covers.length === 1) return fill(covers[0]!, covers[0]!.aside && [covers[0]!.aside]);
  const box = boxOf(covers, photo);
  if (!box) return null;
  if (box.w * box.h <= TOGETHER) {
    const data = new Float32Array(box.w * box.h);
    for (const { rect, data: own } of covers) for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
      const to = (y + rect.y - box.y) * box.w + x + rect.x - box.x;
      data[to] = Math.max(data[to]!, own[y * rect.w + x]!);
    }
    return fill({ rect: box, data }, [], Math.max(...covers.map(({ rect }) => marginOf(rect, 0.75, 180))));
  }
  const patches: HandPatch[] = [];
  // The largest first, so that none is left to wait for at the end.
  const waiting = [...covers].sort((a, b) => b.rect.w * b.rect.h - a.rect.w * a.rect.h);
  let tooLarge = false;
  const work = async () => {
    for (let cover = waiting.shift(); cover && !tooLarge; cover = waiting.shift()) {
      const own = cover, filled = await fill(own, covers.filter((other) => other !== own), marginOf(own.rect, 0.6, 140));
      signal.throwIfAborted();
      if (filled === 'too-large') tooLarge = true; else if (filled) patches.push(filled);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  if (tooLarge) return 'too-large';
  const all = patches.length ? boxOf(patches, photo) : null;
  if (!all) return null;
  const data = new Uint8ClampedArray(all.w * all.h * 4);
  for (const { rect, data: own } of patches) for (let y = 0; y < rect.h; y += 1) for (let x = 0; x < rect.w; x += 1) {
    const from = (y * rect.w + x) * 4, to = ((y + rect.y - all.y) * all.w + x + rect.x - all.x) * 4, a = own[from + 3]!;
    // Covers keep a gap between them; where two still meet, the denser one counts.
    if (a > data[to + 3]!) data.set(own.subarray(from, from + 4), to);
  }
  return { rect: all, data };
}
