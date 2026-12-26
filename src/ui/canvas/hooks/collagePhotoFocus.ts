import type { RectShape } from '@/model/Selection';
import type { Point } from '@/model/types';

/**
 * Where each photo of a collage being made sits in its frame, 0 to 1 across and down, by the frame's box. New Collage
 * from Photos holds these only while it places its photos, so that a later drop into a frame of the same box is centred.
 */
const pending = new Map<string, Point>();
const boxKey = ({ h, w, x, y }: RectShape): string => [x, y, w, h].map(Math.round).join();

/** Holds the places until the returned function lets them go. */
export function holdCollagePhotoFocus(entries: readonly (readonly [box: RectShape, focus: Point])[]): () => void {
  pending.clear();
  for (const [box, focus] of entries) pending.set(boxKey(box), focus);
  return () => pending.clear();
}

export const collagePhotoFocusFor = (box: RectShape): Point | undefined => pending.get(boxKey(box));
