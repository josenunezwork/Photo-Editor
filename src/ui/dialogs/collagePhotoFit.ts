import type { Size } from '@/model/types';

/** What a photo keeps beyond what its frame shows, so it can still be moved or enlarged a little in its frame later. */
const HEADROOM = 1.25;

/** The size a photo of `natural` size needs to cover `frame` with room to spare, never larger than it is. */
export function collagePhotoSize(natural: Size, frame: Size): Size {
  const scale = Math.min(1, HEADROOM * Math.max(frame.w / natural.w, frame.h / natural.h));
  return { w: Math.max(1, Math.round(natural.w * scale)), h: Math.max(1, Math.round(natural.h * scale)) };
}
