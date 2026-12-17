/**
 * Ask's spark as a path string, for any drawing on the 16-unit glyph grid. Strings only (no React, no imports) so
 * boot chrome may use it without pulling the glyph set into its chunk.
 */

/** Two decimals: enough for a 16-unit grid at 32 px, and it keeps binary float noise out of the path. */
function unit(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/**
 * A four-point spark centred on (cx, cy) with tips `r` units out. Each side is one quadratic whose control point
 * sits `k` from the centre, and `k` scales with `r`, so every size is the same drawing: at (8, 8, 5.75) this is
 * `AskMark`'s path, character for character. Draw it filled, with a same-colour round-joined stroke so the tips
 * keep their body: at most 0.75 units, except the full-size mark, which keeps `AskMark`'s 1.5.
 */
export function askSparkPath(cx: number, cy: number, r: number): string {
  const k = r * 0.9 / 5.75;
  const [e, w, n, s] = [unit(cx + r), unit(cx - r), unit(cy - r), unit(cy + r)];
  const [kr, kl, ku, kd] = [unit(cx + k), unit(cx - k), unit(cy - k), unit(cy + k)];
  const [x, y] = [unit(cx), unit(cy)];
  return `M${x} ${n}Q${kr} ${ku} ${e} ${y}Q${kr} ${kd} ${x} ${s}Q${kl} ${kd} ${w} ${y}Q${kl} ${ku} ${x} ${n}Z`;
}

/** The spark in a glyph's top-right corner: where Ask acts. Tips at 1.5 and 14.5, the edge of the ink box. */
export const ASK_CORNER_SPARK = askSparkPath(12, 4, 2.5);

/** The small spark beside another mark: a draft is waiting. */
export const ASK_SATELLITE_SPARK = askSparkPath(13, 3, 1.5);
