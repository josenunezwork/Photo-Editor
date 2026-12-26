import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { asLoadFailure, needsConnection } from '@/lib/segmentation/modelStart';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import { flushPendingRasterCommit, hasPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { graphicsCaughtUp } from '@/ui/canvas/hooks/graphicsCaughtUp';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';
import { photoAsSeen, readSmall, readWhole, type SeenPhoto } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { findSkin } from '@/ui/canvas/smooth-skin-lazy/findSkin';

import { findSpots, readMarks, type SkinMarks, type Spot } from './portraitSpots';
import { lookAtSkin, shineOf, type PhotoPixels, type TonePicture } from './portraitTones';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

/** The size the skin is looked for at, along the photo's long side. */
const LOOK_EDGE = 1600;
/** A photo whose tab has just come to the front cannot be read at once. */
const TRIES = 40, AGAIN_MS = 250;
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

/** The skin on the open photo with its spots and its shine, only where something is selected; or why there is none. */
async function read(signal: AbortSignal): Promise<Portrait | string> {
  const port = shopReadyPort(), opened = useEditorStore.getState().document;
  if (!port || !opened) return COPY.noPhoto;
  flushPendingRasterCommit();
  const { automationDocumentIsolationActive, automationIsolationQuarantine } = useEditorStore.getState();
  if (port.editIsActive() || hasPendingRasterCommit() || automationDocumentIsolationActive || automationIsolationQuarantine) return COPY.busy;
  await awaitPendingFullResolutionUpgrade(opened.id);
  for (let tries = 0; tries < TRIES && !signal.aborted; tries += 1) {
    const { document } = useEditorStore.getState(), compositor = port.renderer(), photo = document && photoAsSeen(document);
    if (document && !photo) return COPY.noPhoto;
    if (document && photo && compositor && !compositor.isContextLost()) {
      await graphicsCaughtUp(compositor, signal);
      const small = await readSmall(compositor, photo, LOOK_EDGE, signal);
      if (small && !signal.aborted) {
        const { height, width } = small, selection = document.selection?.bounds ? document.selection : null;
        const skin = await findSkin({ width, height, data: new Uint8Array(small.data) }, document);
        if (skin && selection) for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
          skin.coverage[i]! *= selectionValue(selection, (x + 0.5) * document.width / width, (y + 0.5) * document.height / height);
        }
        const whole = skin && !signal.aborted ? await readWhole(compositor, photo, signal) : null;
        await breathe();
        const pixels = whole && { width: whole.width, height: whole.height, data: new Uint8Array(whole.data) }, look = skin && pixels && lookAtSkin(pixels, { ...skin, width, height });
        if (!look || !pixels) return whole || !skin ? COPY.noSkin(selection !== null) : COPY.unread;
        await breathe();
        const { most, picture } = shineOf(look);
        await breathe();
        const marks = readMarks(look);
        return { marks, photo, pixels, shine: most < LEAST_SHINE ? null : picture, spots: findSpots(marks) };
      }
    }
    await new Promise((again) => { window.setTimeout(again, AGAIN_MS); });
  }
  return COPY.unread;
}

export const readPortrait = (signal: AbortSignal): Promise<Portrait | string> =>
  read(signal).catch(async (error: unknown) => (needsConnection(await asLoadFailure(error)) ? COPY.offline : COPY.unread));
