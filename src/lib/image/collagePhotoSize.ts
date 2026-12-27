/** Width and height in pixels, structurally matching `Size` without pulling editor-core into pixels. */
export interface BoxSize {
  readonly w: number;
  readonly h: number;
}

/** What a photo keeps beyond what its frame shows, so it can still be moved or enlarged a little in its frame later. */
export const COLLAGE_HEADROOM = 1.25;

/** The size a photo of `natural` size needs to cover `frame` with room to spare, never larger than it is or `maxEdge`. */
export function collagePhotoSize(natural: BoxSize, frame: BoxSize, maxEdge = Infinity): BoxSize {
  const fit = Math.min(1, COLLAGE_HEADROOM * Math.max(frame.w / natural.w, frame.h / natural.h));
  const cap = Number.isFinite(maxEdge) && maxEdge > 0 ? Math.min(1, maxEdge / Math.max(natural.w, natural.h)) : 1;
  const scale = Math.min(fit, cap);
  return { w: Math.max(1, Math.round(natural.w * scale)), h: Math.max(1, Math.round(natural.h * scale)) };
}
