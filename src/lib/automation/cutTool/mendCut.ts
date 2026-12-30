/** Gives a cut back what its spots say: bites are filled, and holes that show the ground are opened, each with the photo's own edge as its line. */
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { clearSubjectOpenings, type SubjectOpening } from '@/lib/selection/subjectOpenings';

import { grown } from './grown';

/** Half the width of the seam that may stay between a filled bite and the thing, in cells of the copy. */
const SEAM = 2;

/** `fill` and `open` are cells of a copy as large as `small`; `cover` is as large as `photo`. */
export function mendCut(photo: Pixels, cover: Uint8Array, small: Size, { fill, open }: { readonly fill: readonly (readonly number[])[]; readonly open: readonly (readonly number[])[] }): Uint8Array {
  const { width: w } = small, asOpenings = (all: readonly (readonly number[])[]): SubjectOpening[] => all.map((cells) => {
    let x0 = w, x1 = 0, y0 = Infinity, y1 = 0;
    for (const p of cells) { const x = p % w, y = (p - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { cells, box: { x0, y0, x1, y1 }, doubtful: false };
  });
  // To fill a bite is to open the ground there.
  const filled = fill.length ? withoutSeam(clearSubjectOpenings(cover.map((value) => 255 - value), photo, asOpenings(fill), w, small.height).map((value) => 255 - value), cover, photo, small, fill) : cover;
  return open.length ? clearSubjectOpenings(filled, photo, asOpenings(open), w, small.height) : filled;
}

/** Where a filled bite meets the thing there is no edge, and none is to be left. */
function withoutSeam(filled: Uint8Array, before: Uint8Array, { height, width }: Size, { height: h, width: w }: Size, fill: readonly (readonly number[])[]): Uint8Array {
  const at = (p: number): number => Math.min(height - 1, Math.floor((Math.floor(p / w) + 0.5) * height / h)) * width + Math.min(width - 1, Math.floor((p % w + 0.5) * width / w)), mine = new Uint8Array(w * h);
  for (const cells of fill) for (const p of cells) mine[p] = 1;
  const both = mine.map((value, p) => (value || before[at(p)]! >= 128 ? 1 : 0)), shut = grown(Uint8Array.from(grown(both, w, h, SEAM), (value) => 1 - value), w, h, SEAM + 1), near = grown(mine, w, h, SEAM + 1);
  // One cell in from the rim: the rim itself is the photo's.
  return filled.map((value, p) => { const cell = Math.min(h - 1, Math.floor(Math.floor(p / width) * h / height)) * w + Math.min(w - 1, Math.floor(p % width * w / width)); return near[cell] && !shut[cell] ? 255 : value; });
}
