/**
 * From this many of 255 levels a change of the photo is told after a merge or a grouping. Below it lie rounding and the
 * soft rims of clipped layers, which nobody sees: a word there would make the word worthless where it counts.
 */
export const LOOKS_DIFFERENT_FROM = 16;

/** Whether any pixel of two pictures of one size, RGBA, differs so much that a person may see it. */
export function looksDifferent(before: ArrayLike<number>, after: ArrayLike<number>): boolean {
  for (let at = 0; at < before.length; at += 4) {
    const a = before[at + 3]!, b = after[at + 3]!;
    if (Math.abs(a - b) >= LOOKS_DIFFERENT_FROM) return true;
    // By what shows: a clear pixel's color says nothing.
    for (let channel = at; channel < at + 3; channel += 1) {
      if (Math.abs(before[channel]! * a - after[channel]! * b) >= LOOKS_DIFFERENT_FROM * 255) return true;
    }
  }
  return false;
}
