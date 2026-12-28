/** Which parts of a photo say how soft it is, and the way they are read. Ask and Recover Detail share it, so both see the same blur. */
const PART = 256, STRONGEST = 12, SPREAD = 16;
/** Longest side of the small copy in which the strongest edges are looked for. */
export const SMALL_EDGE = 256;
export type Size = Readonly<{ width: number; height: number }>;
export type SmallCopy = Size & Readonly<{ data: Uint8Array | Uint8ClampedArray }>;
type Rect = Readonly<{ x: number; y: number; w: number; h: number }>;

/** The photo in squares: the few with the strongest edges, found in its small copy, strongest first, and some spread evenly over it. */
export function chooseParts(photo: Size, small: SmallCopy): { strongest: Rect[]; spread: Rect[] } {
  const w = Math.min(PART, photo.width), h = Math.min(PART, photo.height);
  const columns = Math.max(1, Math.floor(photo.width / w)), rows = Math.max(1, Math.floor(photo.height / h));
  const strength = new Float64Array(columns * rows);
  for (let y = 0; y + 1 < small.height; y += 1) {
    for (let x = 0; x + 1 < small.width; x += 1) {
      const i = (y * small.width + x) * 4 + 1;
      const step = Math.max(Math.abs(small.data[i + 4]! - small.data[i]!), Math.abs(small.data[i + small.width * 4]! - small.data[i]!));
      const cell = Math.min(rows - 1, Math.floor((y + 0.5) / small.height * photo.height / h)) * columns + Math.min(columns - 1, Math.floor((x + 0.5) / small.width * photo.width / w));
      strength[cell] = strength[cell]! + step * step;
    }
  }
  const at = (cell: number): Rect => ({ x: (cell % columns) * w, y: Math.floor(cell / columns) * h, w, h });
  const count = Math.min(SPREAD, strength.length);
  return {
    strongest: Array.from(strength.keys()).sort((a, b) => strength[b]! - strength[a]!).slice(0, STRONGEST).map(at),
    spread: Array.from({ length: count }, (_, i) => at(Math.floor((i + 0.5) * strength.length / count))),
  };
}
