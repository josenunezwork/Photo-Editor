// Its own leaf: the pixel workers read it, and `methodLocalSubject.ts` would bring the whole Look engine into them.

/** Source alpha at or below this is genuinely transparent, not a stray non-255 pixel of an opaque photo. */
export const SOURCE_CUTOUT_TRANSPARENT_ALPHA = 16;
/** At least this fraction of the source frame must be genuinely transparent for its alpha to count as a cut-out. */
export const SOURCE_CUTOUT_MIN_TRANSPARENT = 0.01;

/** Whether an RGBA source is a real cut-out: enough of its frame is genuinely transparent. */
export function sourceHasTransparentExterior(rgba: Uint8Array): boolean {
  const pixels = rgba.length >> 2, need = Math.ceil(pixels * SOURCE_CUTOUT_MIN_TRANSPARENT);
  let clear = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]! <= SOURCE_CUTOUT_TRANSPARENT_ALPHA && ++clear >= need) return true;
  return false;
}
