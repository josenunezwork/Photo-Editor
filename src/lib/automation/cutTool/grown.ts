/** A mask of zeros and ones, wider by so many pixels on all sides. */
export function grown(one: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const wide = new Uint8Array(one.length), out = new Uint8Array(one.length), left = new Int32Array(width);
  const across = (from: number, end: number, step: number): void => { let near = 0; for (let p = from; p !== end; p += step) { near = one[p] ? by + 1 : near - 1; if (near > 0) wide[p] = 1; } };
  for (let row = 0; row < one.length; row += width) { across(row, row + width, 1); across(row + width - 1, row - 1, -1); }
  // Up and down goes row by row, too: a walk along the columns of a large photo is several times as slow.
  const down = (row: number): void => { for (let x = 0, p = row; x < width; x += 1, p += 1) { const near = left[x] = wide[p] ? by + 1 : left[x]! - 1; if (near > 0) out[p] = 1; } };
  for (let y = 0; y < height; y += 1) down(y * width);
  left.fill(0);
  for (let y = height - 1; y >= 0; y -= 1) down(y * width);
  return out;
}
