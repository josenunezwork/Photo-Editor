/**
 * Ask's spark as a path string, and the construction constants every drawing on the 16-unit glyph grid shares (the
 * action glyphs in `askGlyphs.tsx` and the status rings in `askStatusGlyphs.tsx`). Strings and numbers only (no
 * React, no imports) so boot chrome may use it without pulling either glyph set into its chunk.
 */

export type AskGlyphSize = 12 | 14 | 16 | 20 | 24 | 32;

/**
 * Stroke weight in screen px for each size; the attribute is this times 16 / size. Stroke centres stay within
 * 2.25..13.75 at every size, so at 12 px (1.67 units) the ring's and the frame's ink reaches 1.42..14.58, 0.08 units
 * past the 1.5..14.5 ink box: a sixteenth of a screen pixel, kept so the shared shapes are one geometry at every size.
 */
export const ASK_GLYPH_STROKE_PX: Readonly<Record<AskGlyphSize, number>> = { 12: 1.25, 14: 1.5, 16: 1.5, 20: 1.5, 24: 1.75, 32: 2 };

/** The stroke attribute for a size, in grid units. */
export function askGlyphStrokeWidth(size: AskGlyphSize): number {
  return ASK_GLYPH_STROKE_PX[size] * 16 / size;
}

/** The one ring: `<circle cx="8" cy="8" r="5.75"/>`, shared by every status state and the `tone` glyph. */
export const ASK_RING_RADIUS = 5.75;
/** The one tick for the whole app. */
export const ASK_TICK_PATH = 'M5.2 8.3l2 2 3.6-4';
/** The cross inside the ring. */
export const ASK_CROSS_PATH = 'M5.75 5.75L10.25 10.25M10.25 5.75L5.75 10.25';
/**
 * The tick and the cross drawn bare, with no ring round them: they fill the glyph's own box (the ring's inside
 * drawings are a third of it and turn to a blob when used alone). Same stroke as the rest of the family. They live
 * here, not in askGlyphs, so a boot or project screen can draw them without pulling the lazy Ask glyph chunk.
 */
export const ASK_BARE_TICK_PATH = 'M3.25 8.5l3 3 6.5-7';
export const ASK_BARE_CROSS_PATH = 'M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5';

/** The photo's frame with its top-right corner open: something leaves the photo there. */
export const ASK_FRAME_OPEN_PATH = 'M8 2.25H5A2.75 2.75 0 0 0 2.25 5V11A2.75 2.75 0 0 0 5 13.75H11A2.75 2.75 0 0 0 13.75 11V8';
/** The slanted bar inside the ring: discarded. */
export const ASK_DISCARD_BAR_PATH = 'M5.75 10.25L10.25 5.75';
/** The level bar inside the ring: refused. The image engine's own refusal draws the same one. */
export const ASK_REFUSED_BAR_PATH = 'M5.5 8H10.5';
/** The open ring that goes round again; the corner spark is its head. */
export const ASK_AGAIN_ARC_PATH = 'M7.25 4.25A4.75 4.75 0 1 0 11.98 9.41';
/** The way back: undone, bring back, back to the project. */
export const ASK_RETURN_ARROW_PATH = 'M4.2 6.2H9.6a3.4 3.4 0 0 1 0 6.8H6.4';
export const ASK_RETURN_HEAD_PATH = 'M6.6 3.8L4.2 6.2L6.6 8.6';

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

/** The full-size spark, `AskMark`'s own body. */
export const ASK_SPARK_PATH = askSparkPath(8, 8, ASK_RING_RADIUS);

/** The spark in a glyph's top-right corner: where Ask acts. Tips at 1.5 and 14.5, the edge of the ink box. */
export const ASK_CORNER_SPARK = askSparkPath(12, 4, 2.5);

/** The small spark beside another mark: a draft is waiting. */
export const ASK_SATELLITE_SPARK = askSparkPath(13, 3, 1.5);
