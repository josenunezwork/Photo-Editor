/** Tells a page of text (a stock list, a size chart) from a photo of things: rows of small marks, and nothing large. */
type Pixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };
type Rgb = readonly [number, number, number];

/** How far ink stands off its paper, and the tallest a letter may be, as a share of the page's longer side. */
const INK = 48, LETTER = 0.05;
/** Print stands this far off its paper; the stitches of a pale knitted shoe lie in rows as well, but are fainter. */
const PRINT = 130;
/** A row is so many marks side by side; a page has so many rows, and most of its ink is in them. */
const ROW_MARKS = 5, ROWS = 4, INK_IN_ROWS = 0.6;

interface Mark { top: number; bottom: number; left: number; right: number; ink: number; strongest: number }

function marksOf({ width, height, data }: Pixels, paper: Rgb): Mark[] {
  const off = new Uint8Array(width * height), seen = new Uint8Array(width * height), marks: Mark[] = [], stack: number[] = [];
  for (let i = 0, p = 0; i < seen.length; i++, p += 4) {
    off[i] = Math.max(Math.abs(data[p]! - paper[0]), Math.abs(data[p + 1]! - paper[1]), Math.abs(data[p + 2]! - paper[2]));
    if (off[i]! <= INK) seen[i] = 1;
  }
  for (let start = 0; start < seen.length; start++) {
    if (seen[start]) continue;
    const mark: Mark = { top: height, bottom: 0, left: width, right: 0, ink: 0, strongest: 0 };
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const at = stack.pop()!, x = at % width, y = (at - x) / width;
      mark.ink++; mark.strongest = Math.max(mark.strongest, off[at]!); mark.top = Math.min(mark.top, y); mark.bottom = Math.max(mark.bottom, y); mark.left = Math.min(mark.left, x); mark.right = Math.max(mark.right, x);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy, next = ny * width + nx;
        if (nx >= 0 && ny >= 0 && nx < width && ny < height && !seen[next]) { seen[next] = 1; stack.push(next); }
      }
    }
    if (mark.ink > 2) marks.push(mark);
  }
  return marks;
}

/** `photo` at screen size, on a plain backdrop of the color `paper`. */
export function isTextPage(photo: Pixels, paper: Rgb): boolean {
  const tallest = Math.max(photo.width, photo.height) * LETTER;
  // The lines of a table are neither text nor a thing.
  const marks = marksOf(photo, paper).filter(({ top, bottom, left, right, ink }) => Math.min(bottom - top, right - left) >= 2 && ink >= (bottom - top + 1) * (right - left + 1) * 0.25);
  let letters = marks.filter(({ top, bottom, strongest }) => bottom - top < tallest && strongest >= PRINT).sort((a, b) => a.bottom - b.bottom), rows = 0, inRows = 0;
  while (letters.length) {
    const { top, bottom } = letters[0]!, foot = bottom + Math.max(4, bottom - top) * 0.5, row = letters.filter(mark => mark.bottom <= foot);
    letters = letters.slice(row.length);
    if (row.length >= ROW_MARKS) { rows++; inRows += row.reduce((sum, { ink }) => sum + ink, 0); }
  }
  return rows >= ROWS && inRows >= INK_IN_ROWS * marks.reduce((sum, { ink }) => sum + ink, 0);
}
