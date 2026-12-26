import type { Compositor } from '@/engine/Compositor';
import { asLoadFailure, needsConnection } from '@/lib/segmentation/modelStart';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';
import { readSmall, readWhole, type SeenPhoto } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { readOpenPhoto } from '@/ui/canvas/restore-old-photo-lazy/readOpenPhoto';
import { findSkin } from '@/ui/canvas/smooth-skin-lazy/findSkin';

import { findSpots, readMarks, type SkinMarks, type Spot } from './portraitSpots';
import { lookAtSkin, shineOf, type PhotoPixels, type TonePicture } from './portraitTones';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

/** The size the skin is looked for at, along the photo's long side. */
const LOOK_EDGE = 1600;
/** Shine that takes less light than this, at its brightest, is none. */
const LEAST_SHINE = 0.05;

export interface Portrait {
  readonly photo: SeenPhoto;
  readonly pixels: PhotoPixels;
  readonly marks: SkinMarks;
  readonly spots: readonly Spot[];
  readonly shine: TonePicture | null;
}

/** So that the window can draw between two pieces of work. */
const breathe = () => new Promise((next) => { window.setTimeout(next); });

/** The skin on the photo with its spots and its shine, only where something is selected; or why there is none. Null when the photo gave no pixels yet. */
async function look(compositor: Compositor, photo: SeenPhoto, signal: AbortSignal): Promise<Portrait | string | null> {
  const { document } = photo, small = await readSmall(compositor, photo, LOOK_EDGE, signal);
  if (!small || signal.aborted) return null;
  const { height, width } = small, selection = document.selection?.bounds ? document.selection : null;
  const skin = await findSkin({ width, height, data: new Uint8Array(small.data) }, document);
  if (skin && selection) for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
    skin.coverage[i]! *= selectionValue(selection, (x + 0.5) * document.width / width, (y + 0.5) * document.height / height);
  }
  const whole = skin && !signal.aborted ? await readWhole(compositor, photo, signal) : null;
  await breathe();
  const pixels = whole && { width: whole.width, height: whole.height, data: new Uint8Array(whole.data) }, seen = skin && pixels && lookAtSkin(pixels, { ...skin, width, height });
  if (!seen || !pixels) return whole || !skin ? COPY.noSkin(selection !== null) : COPY.unread;
  await breathe();
  const { most, picture } = shineOf(seen);
  await breathe();
  const marks = readMarks(seen);
  return { marks, photo, pixels, shine: most < LEAST_SHINE ? null : picture, spots: findSpots(marks) };
}

export const readPortrait = (signal: AbortSignal): Promise<Portrait | string> =>
  readOpenPhoto(COPY, signal, (compositor, photo) => look(compositor, photo, signal))
    .catch(async (error: unknown) => (needsConnection(await asLoadFailure(error)) ? COPY.offline : COPY.unread));
