/** Gives a cut back what its spots say: bites are filled, and holes that show the ground are opened, each with the photo's own edge as its line. */
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { clearSubjectOpenings, type SubjectOpening } from '@/lib/selection/subjectOpenings';

/** `fill` and `open` are cells of a copy as large as `small`; `cover` is as large as `photo`. */
export function mendCut(photo: Pixels, cover: Uint8Array, small: Size, { fill, open }: { readonly fill: readonly (readonly number[])[]; readonly open: readonly (readonly number[])[] }): Uint8Array {
  const { width: w } = small, asOpenings = (all: readonly (readonly number[])[]): SubjectOpening[] => all.map((cells) => {
    let x0 = w, x1 = 0, y0 = Infinity, y1 = 0;
    for (const p of cells) { const x = p % w, y = (p - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    return { cells, box: { x0, y0, x1, y1 }, doubtful: false };
  });
  // To fill a bite is to open the ground there.
  const filled = fill.length ? clearSubjectOpenings(cover.map((value) => 255 - value), photo, asOpenings(fill), w, small.height).map((value) => 255 - value) : cover;
  return open.length ? clearSubjectOpenings(filled, photo, asOpenings(open), w, small.height) : filled;
}
