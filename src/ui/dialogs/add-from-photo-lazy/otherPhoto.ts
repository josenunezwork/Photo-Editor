import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { aiMadeIn } from '@/lib/layer/aiMade';
import type { Layer } from '@/model/Layer';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { FilledPlace, LiftedThing, PlaceToFill } from '@/ui/canvas/move-thing-lazy/liftWork';
import type { PressedPicture } from '@/ui/canvas/put-behind-lazy/thingInPicture';

import OtherPhotoWorker from './otherPhoto.worker?worker';
import type { CutThing, OtherPhotoAnswer, OtherPhotoRequest, PhotoPixels, PixelBox } from './otherPhoto.worker';

/** Long side of the copy that the window shows and looks for things in. */
const LOOK_EDGE = 2048;

/** The photo a thing is taken from. As a picture to look in it is its small copy; the photo itself stays in a worker. */
export interface OtherPhoto extends PressedPicture {
  readonly name: string;
  /** What a layer made from it has to keep. */
  readonly origin: Pick<Layer, 'aiMade' | 'sourceProvenance'>;
  /** The photo's full width and height before preview scaling. */
  readonly fullWidth: number;
  readonly fullHeight: number;
  /** The small copy. */
  readonly look: PhotoPixels;
  /** Reads a region of the full-resolution photo, scaled to `width × height`. */
  readonly readPart: (from: PixelBox, width: number, height: number) => Promise<PhotoPixels>;
  /** Reads the full-resolution photo back from the worker. */
  readonly readFull: () => Promise<PhotoPixels>;
  /** Marks here are as large as the small copy, 0 to 1. This one takes the ground out of a found thing's mark and adds the pieces it lacks; `mark` is given away, `first` is what it was before the closer look. */
  readonly settle: (mark: Float32Array, first: Float32Array) => Promise<Float32Array>;
  /** Cuts out what `mark` covers. Null when it covers nothing. */
  readonly cut: (mark: Float32Array) => Promise<CutThing | null>;
  /** Takes what `mark` covers off the photo, completed where it was `guessed` without the object finder; `fill` draws what stood behind it. Null when it cannot be done. */
  readonly lift: (mark: Float32Array, guessed: boolean, fill: (place: PlaceToFill) => Promise<FilledPlace | null>) => Promise<LiftedThing | null>;
  readonly close: () => void;
}

type OtherPhotoWork = OtherPhotoRequest extends infer R ? R extends { id: number } ? Omit<R, 'id'> : never : never;

let photos = 0;

/** Holds a photo until `signal` ends; its pixels are given away. */
export async function holdPhoto(given: ImageBitmap | PhotoPixels, facts: Pick<OtherPhoto, 'name' | 'origin'>, signal: AbortSignal): Promise<OtherPhoto> {
  const worker = new OtherPhotoWorker(), waiting = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let asked = 0;
  const close = () => {
    signal.removeEventListener('abort', close);
    worker.terminate();
    for (const { reject } of waiting.values()) reject(new DOMException('Closed', 'AbortError'));
    waiting.clear();
  };
  worker.onmessage = ({ data }: MessageEvent<OtherPhotoAnswer>) => {
    const call = waiting.get(data.id);
    waiting.delete(data.id);
    if ('error' in data) call?.reject(new Error(data.error));
    else call?.resolve(data.value);
  };
  worker.onerror = () => { for (const { reject } of waiting.values()) reject(new Error('The photo could not be read.')); waiting.clear(); };
  const ask = <T>(work: OtherPhotoWork, transfer: Transferable[] = []) => new Promise<T>((resolve, reject) => {
    const id = asked += 1;
    waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
    worker.postMessage({ ...work, id } as OtherPhotoRequest, transfer);
  });
  signal.addEventListener('abort', close);
  if (signal.aborted) close();
  signal.throwIfAborted();

  const fullWidth = given.width, fullHeight = given.height;
  const smaller = Math.min(1, LOOK_EDGE / Math.max(fullWidth, fullHeight));
  const width = Math.max(1, Math.round(fullWidth * smaller)), height = Math.max(1, Math.round(fullHeight * smaller));
  try {
    try {
      await ask({ kind: 'open', photo: given }, ['data' in given ? given.data.buffer as ArrayBuffer : given]);
    } finally {
      // Keeps decodeWorkerClient's hold alive until the worker finishes copying pixels, then releases it at once.
      if ('close' in given) given.close();
    }
    const look = await ask<PhotoPixels>({ kind: 'read', width, height });
    const id = `other-photo-${photos += 1}`;
    const read = (longest: number): PhotoPixels => {
      const scale = longest / Math.max(width, height);
      // A copy each time: the finders' workers take the pixels away.
      return scale >= 1 ? { ...look, data: look.data.slice() } : smallerCopy(look, Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    };
    return {
      ...facts, id, sampleKey: id, width, height, fullWidth, fullHeight, look, read, close,
      readPart: (from, partW, partH) => ask<PhotoPixels>({ kind: 'read', from, width: partW, height: partH, keepLook: false }),
      readFull: () => ask<PhotoPixels>({ kind: 'read', width: fullWidth, height: fullHeight, keepLook: false }),
      readAsync: (longest, stopSignal) => {
        if (stopSignal.aborted) return Promise.resolve(null);
        const scale = longest / Math.max(width, height);
        if (scale >= 1) return Promise.resolve({ ...look, data: look.data.slice() });
        return new Promise<PhotoPixels | null>((resolve) => {
          let settled = false;
          const finish = (value: PhotoPixels | null) => {
            if (settled) return;
            settled = true;
            stopSignal.removeEventListener('abort', onAbort);
            resolve(value);
          };
          const onAbort = () => finish(null);
          stopSignal.addEventListener('abort', onAbort, { once: true });
          void ask<PhotoPixels>({
            kind: 'read',
            width: Math.max(1, Math.round(width * scale)),
            height: Math.max(1, Math.round(height * scale)),
            keepLook: false,
            fromLook: true,
          }).then(
            (pixels) => finish(stopSignal.aborted ? null : pixels),
            () => finish(null),
          );
        });
      },
      refine: async (seed, grid, until) => {
        const { refineFullSubjectCutout } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutFull');
        return refineFullSubjectCutout(width, height, look.data.slice(), seed, grid, until);
      },
      settle: (mark, first) => ask<Float32Array>({ kind: 'settle', mark, first, width, height }, [mark.buffer as ArrayBuffer]),
      cut: (mark) => ask<CutThing | null>({ kind: 'cut', mark, width, height }),
      lift: async (mark, guessed, fill) => {
        let step = await ask<PlaceToFill | LiftedThing | null>({ kind: 'lift', mark, guessed, width, height });
        while (step && 'fill' in step) {
          const filled = await fill(step);
          step = await ask({ kind: 'filled', filled }, filled ? [filled.pixels.buffer as ArrayBuffer, ...(filled.other ? [filled.other.buffer as ArrayBuffer] : [])] : []);
        }
        return step;
      },
    };
  } catch (error) {
    close();
    throw error;
  }
}

function smallerCopy({ data, height, width }: PhotoPixels, w: number, h: number): PhotoPixels {
  const whole = new OffscreenCanvas(width, height), small = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!;
  whole.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
  small.imageSmoothingQuality = 'high';
  small.drawImage(whole, 0, 0, w, h);
  return { width: w, height: h, data: new Uint8Array(small.getImageData(0, 0, w, h).data.buffer) };
}

/** A photo from the disk, read as Place as Layer reads it. */
export async function openPhotoFile(file: File, maxTextureSize: number, signal: AbortSignal): Promise<OtherPhoto> {
  const { openImageFile } = await import('@/lib/image/open');
  const { aiMade, bitmap, name, pixels, sourceProvenance } = await openImageFile(file, { maxTextureSize }, 'place');
  const given = pixels && pixels.data.byteLength === pixels.data.buffer.byteLength ? pixels
    : bitmap instanceof ImageBitmap ? bitmap : await createImageBitmap(bitmap as ImageBitmapSource, { colorSpaceConversion: 'none' });
  return holdPhoto(given, { name, origin: { ...(aiMade ? { aiMade } : {}), sourceProvenance } }, signal);
}

/** A photo that is open in another tab, as it looks now. Null when the canvas has no time for it. */
export async function openPhotoTab({ displayTitle, session, title }: DocumentTabSession, actions: CanvasActions, signal: AbortSignal): Promise<OtherPhoto | null> {
  const document = session?.document;
  if (!document) return null;
  await awaitPendingFullResolutionUpgrade(document.id);
  const part = await actions.drawPhotoPart?.(document, { x: 0, y: 0, w: document.width, h: document.height }, 1, () => !signal.aborted);
  signal.throwIfAborted();
  if (!part) return null;
  const { data, height, width } = part.picture, aiMade = aiMadeIn(document);
  return holdPhoto({ width, height, data: Uint8Array.from(data) }, { name: displayTitle ?? title, origin: aiMade ? { aiMade } : {} }, signal);
}
