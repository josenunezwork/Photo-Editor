/**
 * A mask of zeros and ones, wider by so many pixels on all sides. Whatever `by` is, each pixel costs the same: along a row the
 * runs are drawn longer, and down the columns each window of rows is the end of one block of rows and the start of the next,
 * four pixels at a time. A broken number counts in full along a row and is cut off down a column, as it always was.
 */
export function grown(one: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const reach = Math.ceil(by), deep = Math.floor(by), stride = Math.ceil(width / 4), row = stride * 4, starts = new Uint8Array(row * height);
  if (by < 0 || one.length === 0) return new Uint8Array(one.length);
  for (let y = 0; y < height; y += 1) {
    const from = y * width, to = y * row;
    // As far as this row is drawn already: runs that grow into each other are drawn once.
    let drawn = 0;
    for (let x = 0; x < width;) {
      while (x < width && !one[from + x]) x += 1;
      if (x === width) break;
      const left = Math.max(drawn, x - reach);
      while (x < width && one[from + x]) x += 1;
      drawn = Math.min(width, x + reach);
      if (left < drawn) starts.fill(1, to + left, to + drawn);
    }
  }
  // In each block of rows: all from its first row down to this one, and all from this one down to its last.
  const ends = starts.slice(), down = new Uint32Array(starts.buffer), up = new Uint32Array(ends.buffer), block = 2 * deep + 1, out = new Uint32Array(down.length);
  for (let y = 1; y < height; y += 1) if (y % block) for (let p = y * stride, end = p + stride; p < end; p += 1) down[p]! |= down[p - stride]!;
  for (let y = height - 2; y >= 0; y -= 1) if ((y + 1) % block) for (let p = y * stride, end = p + stride; p < end; p += 1) up[p]! |= up[p + stride]!;
  for (let y = 0; y < height; y += 1) {
    const at = y * stride, last = Math.min(height - 1, y + deep), first = y - deep, low = last * stride, high = first * stride;
    if (first < 0) for (let x = 0; x < stride; x += 1) out[at + x] = down[low + x]!;
    // At the lower end of the picture both may lie in one block: from its first row down is more than the window then.
    else if (first % block && Math.floor(first / block) === Math.floor(last / block)) for (let x = 0; x < stride; x += 1) out[at + x] = up[high + x]!;
    else for (let x = 0; x < stride; x += 1) out[at + x] = down[low + x]! | up[high + x]!;
  }
  const bytes = new Uint8Array(out.buffer);
  if (row === width) return bytes;
  const tight = new Uint8Array(one.length);
  for (let y = 0; y < height; y += 1) tight.set(bytes.subarray(y * row, y * row + width), y * width);
  return tight;
}
