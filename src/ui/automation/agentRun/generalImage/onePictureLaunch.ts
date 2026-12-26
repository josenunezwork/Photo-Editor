import { markInPart, partArea, type MarkedPart } from '@/lib/automation/generalImage/directPicturePart';
import type { DirectPicturePressed, DirectPictureTurn } from '@/lib/automation/generalImage/directPicture';
import type { AreaEditProviderTarget } from '@/lib/automation/generalImage/areaEdit';
import type { GeneralImageCapture, GeneralImageCaptureOptions } from '@/lib/automation/generalImage/types';
import type { Document } from '@/model/Document';
import { onePictureMarkAsset } from './onePictureMark';
import type { OnePicture } from './useOnePicture';

type Photo = Pick<Document, 'id' | 'revision' | 'width' | 'height'>;

/**
 * One picture on its way from the press to the start. All of it is what the card showed at that press: the words, the
 * mark, the part. Nothing here is read or worked out again afterwards.
 */
export interface OnePictureLaunch extends Omit<DirectPictureTurn, 'mark' | 'part'> {
  readonly photo: Photo;
  readonly marked: boolean;
  readonly markMask: Float32Array | null;
  readonly partShown: MarkedPart | null;
  /** All three are filled from the captured photo. */
  mark: DirectPictureTurn['mark'];
  part: DirectPictureTurn['part'];
  captured: GeneralImageCapture | null;
}

export function onePictureLaunch(pressed: DirectPicturePressed, picture: OnePicture, photo: Photo | null): OnePictureLaunch | null {
  if (!photo || picture.finding || picture.none !== null) return null;
  const { part, marked, markMask } = picture;
  return {
    pressed, share: picture.share, words: picture.words, markPoints: picture.markSays !== 'limit',
    photo: { id: photo.id, revision: photo.revision, width: photo.width, height: photo.height },
    marked, markMask, partShown: part, mark: null, part: null, captured: null,
  };
}

/**
 * What the canvas cuts out for it: exactly the box the card drew, or the whole photo. Whatever is marked by now does not
 * count. All of the box may change as far as the canvas goes: the mark limits the picture when it is laid in, softly.
 */
export function onePictureCapture({ partShown }: OnePictureLaunch, target: AreaEditProviderTarget): GeneralImageCaptureOptions {
  return partShown
    ? { selection: 'editable', areaMask: partArea(partShown), areaEdit: true, providerTarget: { ...target, onePicture: true, part: partShown.box } }
    : { selection: 'ignore', areaMask: null, areaEdit: false, providerTarget: { ...target, onePicture: true } };
}

/** The photo was edited, or another one opened, since the press: that yes was for the photo as it was. */
export function onePictureMoved({ photo }: OnePictureLaunch, now: Photo | null, capture: GeneralImageCapture | null): boolean {
  return now?.id !== photo.id || now.revision !== photo.revision
    || capture !== null && (capture.binding.documentId !== photo.id || capture.binding.revision !== photo.revision);
}

/**
 * Only the photo captured for this press starts it. A picture that waits for Keep stays on screen with the capture it was
 * made from, so after a capture that failed there is still an older one at hand.
 */
export function onePictureMayStart(launch: OnePictureLaunch | null, capture: GeneralImageCapture): boolean {
  return launch === null || launch.captured === capture;
}

/** What was really cut out, for the run to check, and the mark on the captured photo's own grid. */
export function onePictureCaptured(launch: OnePictureLaunch, capture: GeneralImageCapture): void {
  const { photo, markMask, partShown } = launch, cut = capture.areaEdit, { width, height } = capture.asset;
  launch.captured = capture;
  launch.part = cut ? { box: cut.cropRect, photo: { width: cut.documentWidth, height: cut.documentHeight } } : null;
  launch.mark = markMask && (partShown ? onePictureMarkAsset(markInPart(partShown, markMask), partShown.box.width, partShown.box.height, width, height)
    : onePictureMarkAsset(markMask, photo.width, photo.height, width, height));
}
