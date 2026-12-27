import { localResizeDimensions, readLocalResizeRequest } from '@/lib/automation/generalImage/localFrameRequest';
import type { CreativeAssignmentOperationValueV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1, CreativeAssignmentSupportV1 } from './assignmentTypes';
import { cropOperationFromRectV1, cropRectFromOperationV1, sizedCropV1, type CropOperationValueV1 } from './cropOperationRect';

type PhotoSize = Pick<CreativeAssignmentSourceV1, 'width' | 'height'>;

/** "1200 wide" and "make it 1200 px on the long side": the words of a size without the word resize. */
const inFull = (wording: string): string => wording.trim().replace(/^make (?:it|this|the (?:photo|image|picture))(?: (?:smaller|small))?(?:,| to| at)? (?=\d|half\b)/iu, 'resize it to ')
  .replace(/^(?=\d[\d,. ]*(?: ?(?:px|pixels?))? (?:wide|across|tall|high|on the long(?:est)? (?:edge|side))\b)/iu, 'resize it to ')
  .replace(/(\d)[,. ](?=\d{3}\b)/gu, '$1');

/** Whether words ask for a smaller photo in figures this device can read. */
export const asksForNewSizeV1 = (wording: string): boolean => readLocalResizeRequest(inFull(wording)) !== null;

/**
 * The smaller photo a clause asks for, as the frame it is cut from and the size it is drawn at, so that a draft shows it,
 * keeps it and takes it back together with everything else. Null for a larger or a stretched one: Image Size does those.
 */
export function readNewSizeV1(wording: string, source: PhotoSize, crop: CropOperationValueV1 | null): CropOperationValueV1 | null {
  const asked = readLocalResizeRequest(inFull(wording));
  if (!asked) return null;
  const rect = cropRectFromOperationV1(source, crop);
  const size = localResizeDimensions(asked, { width: rect.w, height: rect.h });
  return size && sizedCropV1(crop ?? cropOperationFromRectV1(source, rect, 0, 0), size);
}

interface Item {
  readonly wording: string;
  readonly operation: CreativeAssignmentOperationValueV1 | null;
  readonly scope: CreativeAssignmentScopeV1;
  readonly support: CreativeAssignmentSupportV1;
}

const isSharpening = (item: Item): boolean => item.operation?.kind === 'sharpen';

/** Said the other way round, the photo would lose the sharpening again with its pixels. */
export const saysSharpenBeforeSizeV1 = (wordings: readonly string[]): boolean => {
  const size = wordings.findIndex(asksForNewSizeV1);
  return size > 0 && wordings.slice(0, size).some(wording => /\b(?:sharpen\p{L}*|sharper|crisper|unsharp)\b/iu.test(wording));
};

/** The frame first, then its size, then the sharpening, however they were said. A frame and its size are one step. */
export function sizeAfterFrameV1<T extends Item>(items: readonly T[], source: PhotoSize): readonly T[] {
  const size = [...items].reverse().find(item => item.support === 'executable' && item.operation?.kind === 'crop' && asksForNewSizeV1(item.wording));
  if (!size) return items;
  const frame = items.find(item => item !== size && item.support === 'executable' && item.operation?.kind === 'crop');
  const operation = frame?.operation?.kind === 'crop' ? readNewSizeV1(size.wording, source, frame.operation) : null;
  // The cut photo is smaller than the size asked for: only the frame is drafted, and the size stays open.
  if (frame && !operation) return items.map(item => (item === size ? { ...item, operation: null, support: 'guided' } : item));
  const step = frame ? { ...frame, operation, wording: `${frame.wording} and ${size.wording}` } : size;
  const others = items.filter(item => item !== size && item !== frame);
  const at = Math.min(...[items.indexOf(frame ?? size), others.findIndex(isSharpening)].filter(index => index >= 0));
  return [...others.slice(0, at), step, ...others.slice(at)];
}
