/** Steps to the nearest pixel for which `is` holds, over sides and corners, up to `most`. */
export function stepsTo(is: (p: number) => boolean, width: number, height: number, most: number): Uint16Array {
  const far = new Uint16Array(width * height).fill(most);
  for (let p = 0; p < far.length; p += 1) if (is(p)) far[p] = 0;
  // From the row before, then from the one after; a place at the end of a row asks fewer neighbors.
  for (const way of [1, -1]) for (let k = 0; k < height; k += 1) {
    const start = (way > 0 ? k : height - 1 - k) * width, first = way > 0 ? start : start + width - 1, row = -way * width, hasRow = k > 0;
    for (let n = 0, p = first; n < width; n += 1, p += way) {
      let least = far[p]!;
      if (!least) continue;
      least -= 1;
      if (n > 0 && far[p - way]! < least) least = far[p - way]!;
      if (hasRow) {
        const q = p + row;
        if (far[q]! < least) least = far[q]!;
        if (n > 0 && far[q - way]! < least) least = far[q - way]!;
        if (n < width - 1 && far[q + way]! < least) least = far[q + way]!;
      }
      far[p] = least + 1;
    }
  }
  return far;
}
