/**
 * Which of Google's picture sizes takes a photo, or a part of one. The engine picks the size here, and the card asks here
 * before the press, so what no size takes is never offered.
 */
import type { AreaEditRect } from './areaEdit';
import { DIRECT_PICTURE_SERVICE, type DirectPicturePart } from './directPicture';
import { createGeminiFrameMapping, GEMINI_FRAME_LIMITS, type GeminiFrameMapping } from './paidFocusWindow';
import { canvasTable, type Canvas } from './paidImagePlan';
import { planWholePhotoScale } from './wholePhotoScale';

const SIZES = canvasTable(DIRECT_PICTURE_SERVICE.model).twoK;
/**
 * How much more a part may be squeezed one way than the other. Between two sizes no shape needs more than the first of
 * these, and squeezed further a round thing comes back oval; the second is for a photo with no room for a better shape.
 */
const SQUEEZES = [1.15, GEMINI_FRAME_LIMITS.maxSqueeze - 0.01] as const;

/** The size whose shape is closest, and how a picture of `width` by `height` lies in it. Null: too long or too small for all of them. */
export function directPictureFrame(width: number, height: number): Readonly<{ canvas: Canvas; mapping: GeminiFrameMapping }> | null {
  const shape = Math.log(width / height);
  const away = (canvas: Canvas) => Math.abs(Math.log(canvas.width / canvas.height) - shape);
  for (const canvas of [...SIZES].sort((a, b) => away(a) - away(b))) {
    const mapping = createGeminiFrameMapping(width, height, canvas.width, canvas.height);
    if (mapping) return { canvas, mapping };
  }
  return null;
}

/**
 * Why no size takes this photo whole: it is too long, so only a part of it can go, or too small even for that. Null: one
 * does, or the photo cannot be read at all, which its capture says.
 */
export function wholePhotoMisfit(width: number, height: number): 'long' | 'small' | null {
  const sent = planWholePhotoScale(width, height, { providerTarget: { onePicture: true } });
  if (sent === null || directPictureFrame(sent.requestWidth, sent.requestHeight)) return null;
  return growToDirectPictureFrame({ x: 0, y: 0, width: 1, height: 1 }, { width, height }) ? 'long' : 'small';
}

/** `box`, grown on all sides no further than one of the sizes needs to take it. Null: the photo has no room for that. */
export function growToDirectPictureFrame(box: AreaEditRect, photo: DirectPicturePart['photo']): AreaEditRect | null {
  const { maxScale } = GEMINI_FRAME_LIMITS;
  const from = (start: number, span: number, grown: number, limit: number) => Math.max(0, Math.min(limit - grown, start - Math.floor((grown - span) / 2)));
  for (const squeeze of SQUEEZES) {
    let least: Readonly<{ width: number; height: number; growth: number }> | null = null;
    for (const size of SIZES) {
      const shape = size.width / size.height, tall = Math.max(box.height, size.height / maxScale);
      const width = Math.ceil(Math.max(box.width, size.width / maxScale, tall * shape / squeeze)), height = Math.ceil(Math.max(tall, width / shape / squeeze));
      const growth = Math.max(width / box.width, height / box.height);
      if (width <= photo.width && height <= photo.height && (least === null || growth < least.growth)) least = { width, height, growth };
    }
    if (least) {
      const { width, height } = least;
      return { x: from(box.x, box.width, width, photo.width), y: from(box.y, box.height, height, photo.height), width, height };
    }
  }
  return null;
}
