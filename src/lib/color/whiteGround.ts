/** At least this light in red and green, and in the blue that warm light lacks, a place counts as cut-off white. */
const WHITE = 246, WHITE_BLUE = 222;
/** So much of the photo's border, and of the photo, is a ground; less is a window, a lamp or a piece of sky. */
const LEAST_BORDER = 0.15, LEAST_SHARE = 0.2;

/** True where the photo stands on white that has no drawing left and runs out of the frame: a backdrop, a page, a field of snow, a white sky. */
export function standsOnWhite(rgba: ArrayLike<number>, width: number, height: number): boolean {
  const ground = new Uint8Array(width * height), open = new Int32Array(width * height);
  let found = 0;
  const take = (i: number) => {
    if (ground[i] || rgba[i * 4]! < WHITE || rgba[i * 4 + 1]! < WHITE || rgba[i * 4 + 2]! < WHITE_BLUE || rgba[i * 4 + 3]! < 250) return;
    ground[i] = 1; open[found++] = i;
  };
  for (let x = 0; x < width; x++) { take(x); take((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { take(y * width); take(y * width + width - 1); }
  if (found < 2 * (width + height) * LEAST_BORDER) return false;
  for (let next = 0; next < found; next++) {
    const i = open[next]!, x = i % width;
    if (x > 0) take(i - 1);
    if (x < width - 1) take(i + 1);
    if (i >= width) take(i - width);
    if (i < width * (height - 1)) take(i + width);
  }
  return found >= width * height * LEAST_SHARE;
}
