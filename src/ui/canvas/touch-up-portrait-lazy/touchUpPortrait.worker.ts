/** Looks at the skin beside the page, and remembers it for the lines drawn under the eyes. */
import type { Point } from '@/model/types';

import { findSpots, readMarks, type Spot, type SpotMarks } from './portraitSpots';
import { lookAtSkin, shineOf, tiredEyes, type FoundSkin, type PhotoPixels, type SkinLook, type TonePicture } from './portraitTones';

export type PortraitRequest =
  | { readonly kind: 'read'; readonly pixels: PhotoPixels & { readonly data: Uint8Array }; readonly skin: FoundSkin }
  | { readonly kind: 'eyes'; readonly lines: readonly (readonly Point[])[] };
export type PortraitReply =
  | { readonly kind: 'read'; /** The photo, given back. */ readonly pixels: PhotoPixels; readonly marks: SpotMarks; readonly spots: readonly Spot[]; readonly shine: TonePicture | null }
  | { readonly kind: 'eyes'; readonly shade: TonePicture | null }
  | { readonly kind: 'none' | 'failed' };

/** Shine that takes less light than this, at its brightest, is none. */
const LEAST_SHINE = 0.05;

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<PortraitRequest>) => void) | null;
  postMessage: (message: PortraitReply, transfer?: Transferable[]) => void;
};
let look: SkinLook | null = null;

function answer(request: PortraitRequest): void {
  if (request.kind === 'eyes') {
    const shade = look && tiredEyes(look, request.lines);
    scope.postMessage({ kind: 'eyes', shade }, shade ? [shade.data.buffer] : []);
    return;
  }
  look = lookAtSkin(request.pixels, request.skin);
  if (!look) { scope.postMessage({ kind: 'none' }); return; }
  const { face, height, step, width, x, y } = look, shine = shineOf(look), marks = readMarks(look), spots = findSpots(marks), { darker, redder } = marks;
  scope.postMessage({
    kind: 'read', pixels: request.pixels, marks: { darker, look: { face, height, step, width, x, y }, redder }, spots, shine: shine.most < LEAST_SHINE ? null : shine.picture,
  }, [request.pixels.data.buffer, darker.buffer, redder.buffer, shine.picture.data.buffer]);
}

scope.onmessage = ({ data }) => {
  try { answer(data); } catch { scope.postMessage({ kind: 'failed' }); }
};
