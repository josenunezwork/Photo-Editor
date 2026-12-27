import type { Compositor } from '@/engine/Compositor';
import { asLoadFailure, needsConnection } from '@/lib/segmentation/modelStart';
import type { Point } from '@/model/types';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';
import { readSmall, readWhole, type SeenPhoto } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { readOpenPhoto } from '@/ui/canvas/restore-old-photo-lazy/readOpenPhoto';
import { findSkin } from '@/ui/canvas/smooth-skin-lazy/findSkin';

import type { Spot, SpotMarks } from './portraitSpots';
import type { FoundSkin, PhotoPixels, TonePicture } from './portraitTones';
import type { PortraitReply, PortraitRequest } from './touchUpPortrait.worker';
import TouchUpPortraitWorker from './touchUpPortrait.worker?worker';
import { TOUCH_UP_PORTRAIT_COPY as COPY } from './touchUpPortraitCopy';

/** The size the skin is looked for at, along the photo's long side. */
const LOOK_EDGE = 1600;

export interface Portrait {
  readonly photo: SeenPhoto;
  readonly pixels: PhotoPixels;
  readonly marks: SpotMarks;
  readonly spots: readonly Spot[];
  readonly shine: TonePicture | null;
  /** The light that lines under the eyes give; null when no line lies on skin. */
  readonly eyes: (lines: readonly (readonly Point[])[]) => Promise<TonePicture | null>;
}

/** Looks at the skin in a worker, which lives until `signal` ends. Null when there is no skin to speak of. */
async function lookAside(photo: SeenPhoto, pixels: PhotoPixels & { readonly data: Uint8Array }, skin: FoundSkin, signal: AbortSignal): Promise<Portrait | null> {
  const worker = new TouchUpPortraitWorker();
  signal.addEventListener('abort', () => worker.terminate(), { once: true });
  // It answers in the order it was asked. What was asked when it ends is never needed again.
  const ask = (request: PortraitRequest, transfer: Transferable[] = []) => new Promise<PortraitReply>((resolve, reject) => {
    const settle = (finish: () => void) => { worker.removeEventListener('message', hear); worker.removeEventListener('error', fail); finish(); };
    const hear = ({ data }: MessageEvent<PortraitReply>) => settle(() => { if (data.kind === 'failed') reject(new Error('The skin could not be looked at.')); else resolve(data); });
    const fail = () => settle(() => reject(new Error('The worker that looks at the skin did not run.')));
    worker.addEventListener('message', hear);
    worker.addEventListener('error', fail);
    signal.addEventListener('abort', fail, { once: true });
    worker.postMessage(request, transfer);
  });
  let last: Promise<unknown> = Promise.resolve();
  const read = await ask({ kind: 'read', pixels, skin }, [pixels.data.buffer, skin.coverage.buffer, ...(skin.selected ? [skin.selected.buffer] : [])]);
  if (read.kind !== 'read') { worker.terminate(); return null; }
  const { marks, pixels: given, shine, spots } = read;
  return {
    marks, photo, pixels: given, shine, spots,
    eyes: async (lines) => {
      if (!lines.length) return null;
      const answer = last.then(() => ask({ kind: 'eyes', lines }));
      last = answer.catch(() => undefined);
      const reply = await answer;
      return reply.kind === 'eyes' ? reply.shade : null;
    },
  };
}

/** The skin on the photo with its spots and its shine, only where something is selected; or why there is none. Null when the photo gave no pixels yet. */
async function look(compositor: Compositor, photo: SeenPhoto, signal: AbortSignal): Promise<Portrait | string | null> {
  const { document } = photo, small = await readSmall(compositor, photo, LOOK_EDGE, signal);
  if (!small || signal.aborted) return null;
  const { height, width } = small, selection = document.selection?.bounds ? document.selection : null;
  const skin = await findSkin({ width, height, data: new Uint8Array(small.data) }, document);
  let selected: Float32Array | undefined;
  if (skin && selection) {
    selected = new Float32Array(width * height);
    for (let y = 0, i = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, i += 1) {
      const value = selectionValue(selection, (x + 0.5) * document.width / width, (y + 0.5) * document.height / height);
      selected[i] = value;
      skin.coverage[i]! *= value;
    }
  }
  const whole = skin && !signal.aborted ? await readWhole(compositor, photo, signal) : null;
  if (signal.aborted) return null;
  if (!whole || !skin) return whole || !skin ? COPY.noSkin(selection !== null) : COPY.unread;
  return await lookAside(photo, { width: whole.width, height: whole.height, data: new Uint8Array(whole.data) }, { ...skin, width, height, ...(selected ? { selected } : {}) }, signal) ?? COPY.noSkin(selection !== null);
}

export const readPortrait = (signal: AbortSignal): Promise<Portrait | string> =>
  readOpenPhoto(COPY, signal, (compositor, photo) => look(compositor, photo, signal))
    .catch(async (error: unknown) => (needsConnection(await asLoadFailure(error)) ? COPY.offline : COPY.unread));
