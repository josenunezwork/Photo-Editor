import type { ChosenBefore } from '@/lib/effect/chosenBefore';
import type { OpenedPhoto } from '@/lib/effect/openedPhoto';
import type { Command } from '@/state/history';

/** A second look soon after the first needs no second decode; after this long the picture's memory is given back. */
const KEEP_DECODED_MS = 20_000;

export type OpenedPhotoPicture = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;

interface DecodedEntry {
  readonly photo: OpenedPhoto;
  readonly picture: Promise<OpenedPhotoPicture>;
  users: number;
  releaseTimer: number;
}

let cached: DecodedEntry | null = null;

function disposeEntry(entry: DecodedEntry): void {
  window.clearTimeout(entry.releaseTimer);
  entry.releaseTimer = 0;
  if (cached === entry) cached = null;
  void entry.picture.then(
    (picture) => {
      releasePictureSurface(picture);
    },
    () => undefined,
  );
}

/** A PNG may come as its exact pixels, which a canvas takes but does not draw. */
async function decodeDrawable(file: File): Promise<OpenedPhotoPicture> {
  const { openImageFile } = await import('@/lib/image/open');
  const { bitmap } = await openImageFile(file);
  return bitmap instanceof ImageData ? createImageBitmap(bitmap) : (bitmap as OpenedPhotoPicture);
}

export interface HeldOpenedPhotoPicture {
  readonly picture: Promise<OpenedPhotoPicture>;
  /** Releases this caller's claim; the decoded bitmap stays warm briefly if still current. */
  release(): void;
  /** Releases and evicts this entry immediately (e.g. after a decode failure). */
  forget(): void;
}

/**
 * Shares a single decoded `OpenedPhoto` bitmap across Before/After canvas comparison
 * and Export Moving Picture so a 24 MP photo is decoded at most once.
 */
export function acquireOpenedPhotoPicture(photo: OpenedPhoto): HeldOpenedPhotoPicture {
  if (cached?.photo !== photo) {
    const previous = cached;
    cached = {
      photo,
      picture: decodeDrawable(photo.file),
      users: 0,
      releaseTimer: 0,
    };
    if (previous && previous.users <= 0) {
      disposeEntry(previous);
    }
  }
  const entry = cached;
  window.clearTimeout(entry.releaseTimer);
  entry.releaseTimer = 0;
  entry.users += 1;

  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    entry.users = Math.max(0, entry.users - 1);
    if (entry.users > 0) return;
    if (cached === entry) {
      entry.releaseTimer = window.setTimeout(() => {
        if (entry.users <= 0) disposeEntry(entry);
      }, KEEP_DECODED_MS);
    } else {
      disposeEntry(entry);
    }
  };

  const forget = () => {
    if (!released) {
      released = true;
      entry.users = Math.max(0, entry.users - 1);
    }
    if (entry.users <= 0) disposeEntry(entry);
  };

  return { picture: entry.picture, release, forget };
}

/** Commands applied since the chosen Before step (or since open when no step was chosen). */
export function chosenBeforeCommands(chosen: ChosenBefore | null, applied: readonly Command[]): readonly Command[] {
  if (!chosen) return applied;
  return applied.slice(chosen.step ? applied.indexOf(chosen.step) + 1 || applied.length : 0);
}

export function releasePictureSurface(picture: OpenedPhotoPicture): void {
  if ('close' in picture) {
    picture.close();
  } else {
    picture.width = 0;
    picture.height = 0;
  }
}

/**
 * The picture halved until less than one more halving is left, each time by averaging, as the canvas shows a photo below
 * 100 %. Drawn down in one go it would keep grain that the After side has lost, and the two would seem to differ.
 */
export function shrunkFor(picture: OpenedPhotoPicture, scale: number): OpenedPhotoPicture {
  let shrunk: OpenedPhotoPicture = picture;
  for (let left = scale; left <= 0.5 && shrunk.width > 1 && shrunk.height > 1; left *= 2) {
    const half = window.document.createElement('canvas');
    half.width = Math.ceil(shrunk.width / 2);
    half.height = Math.ceil(shrunk.height / 2);
    const context = half.getContext('2d');
    if (!context) return shrunk;
    context.imageSmoothingQuality = 'low';
    context.drawImage(shrunk, 0, 0, half.width, half.height);
    if (shrunk !== picture) releasePictureSurface(shrunk);
    shrunk = half;
  }
  return shrunk;
}

/**
 * Off-thread progressive halving via `createImageBitmap` so shrinking a 24 MP
 * photo for Moving Picture never freezes the main thread.
 */
export async function shrinkPictureAsync(
  picture: OpenedPhotoPicture,
  scale: number,
  signal?: AbortSignal,
): Promise<OpenedPhotoPicture> {
  if (scale > 0.5 || picture.width <= 1 || picture.height <= 1) return picture;
  if (typeof createImageBitmap !== 'function') return shrunkFor(picture, scale);

  let shrunk: OpenedPhotoPicture = picture;
  try {
    for (let left = scale; left <= 0.5 && shrunk.width > 1 && shrunk.height > 1; left *= 2) {
      if (signal?.aborted) {
        if (shrunk !== picture) releasePictureSurface(shrunk);
        throw new DOMException('Cancelled', 'AbortError');
      }
      const nextW = Math.max(1, Math.ceil(shrunk.width / 2));
      const nextH = Math.max(1, Math.ceil(shrunk.height / 2));
      const half = await createImageBitmap(shrunk, {
        resizeWidth: nextW,
        resizeHeight: nextH,
        resizeQuality: 'high',
      });
      if (shrunk !== picture) releasePictureSurface(shrunk);
      shrunk = half;
    }
    return shrunk;
  } catch (error) {
    if (shrunk !== picture) releasePictureSurface(shrunk);
    if (signal?.aborted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    return shrunkFor(picture, scale);
  }
}
