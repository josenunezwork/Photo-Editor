/** An SVG on its way into the editor: as a shape layer that stays sharp, else as a large picture, else a plain refusal. */
import type { Compositor } from '@/engine/Compositor';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { imageSubject } from '@/lib/image/imageSubject';
import { drawSvgPicture } from '@/lib/image/svgPicture';
import { drawnOnPhoto, planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import { placedSvgShapes, readSvgDrawing, type SvgDrawing, type SvgPictureReason, type SvgRefusalReason } from '@/lib/vector/svgShapes';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, layerSourceSize } from '@/model/Layer';
import type { Size } from '@/model/types';

import { FileOpenRefusal } from './fileOpenRefusal';

const MAX_SVG_BYTES = 4 * 1024 * 1024;
/** A drawing opened on its own is at least this long: its own size is often that of an icon. */
const OPENED_EDGE = 2_000;
/** A picture has no more pixels to give, so it gets room to be enlarged later. */
const PICTURE_EDGE = 2_048;
const MAX_PICTURE_EDGE = 8_192;
/** A drawing smaller than this share of the photo is placed at it: at 24 px on 24 megapixels nobody would find it. */
const SMALLEST_SHARE = 0.25;

const REFUSED: Readonly<Record<SvgRefusalReason | 'too-large', (subject: string) => string>> = {
  script: (subject) => `${subject} has a script or a web page inside, so it was not opened. The file is unchanged. Save it as a plain SVG, then open that copy.`,
  'outside-file': (subject) => `${subject} uses a picture, font or style from outside the file, so it was not opened. The file is unchanged. Embed them in the drawing program, then open that copy.`,
  'not-svg': (subject) => `${subject} could not be read as an SVG. It may be damaged. The file is unchanged. Save it again in the drawing program, then open that copy.`,
  empty: (subject) => `${subject} draws nothing, so there is nothing to place. The file is unchanged.`,
  'too-complex': (subject) => `${subject} is too complex to open. The file is unchanged. Export it as PNG, then open that copy.`,
  'too-large': (subject) => `${subject} is larger than 4 MB, too much for a drawing. The file is unchanged. Export it as PNG, then open that copy.`,
};

const PICTURE_BECAUSE: Readonly<Record<SvgPictureReason, string>> = {
  text: 'its words are not outlines yet, so they are drawn with the fonts on this computer',
  image: 'it has a photo inside',
  clip: 'part of it is cut off by a mask or by the edge of its page',
  effect: 'it uses an effect',
  paint: 'it uses a pattern, a marker or a gradient that a shape cannot have',
  'see-through': 'see-through parts of it overlap',
  detail: 'it has too many points for a shape',
  style: 'it is written in a way the editor cannot take apart',
};

export type SvgForEditor =
  | { readonly kind: 'shapes'; readonly drawing: Extract<SvgDrawing, { kind: 'shapes' }>; readonly size: Size }
  | { readonly kind: 'picture'; readonly file: File; readonly size: Size; readonly note: string };

/** How large the drawing lands on a photo: its own size, but never too small to find nor larger than the photo. */
function sizeOnPhoto(size: Size, photo: Size): Size {
  const whole = Math.min(photo.w / size.w, photo.h / size.h);
  const scale = Math.min(whole, Math.max(1, whole * SMALLEST_SHARE));
  return { w: Math.max(1, size.w * scale), h: Math.max(1, size.h * scale) };
}

function sizeOnItsOwn(size: Size, maxTextureSize: number): Size {
  const longest = Math.max(size.w, size.h);
  const scale = Math.min(maxTextureSize, Math.max(OPENED_EDGE, longest)) / longest;
  return { w: Math.max(1, Math.round(size.w * scale)), h: Math.max(1, Math.round(size.h * scale)) };
}

/** Reads the file; `photo` is what it is placed on, null when it opens on its own. */
export async function readSvgForEditor(file: File, photo: Size | null, maxTextureSize: number): Promise<SvgForEditor> {
  const subject = imageSubject(file.name);
  const refuse = (reason: keyof typeof REFUSED) => new FileOpenRefusal(REFUSED[reason](subject), 'svg');
  if (file.size > MAX_SVG_BYTES) throw refuse('too-large');
  const text = await file.text();
  const drawing = readSvgDrawing(text);
  if (drawing.kind === 'refused') throw refuse(drawing.reason);
  const sized = (size: Size) => photo ? sizeOnPhoto(size, photo) : sizeOnItsOwn(size, maxTextureSize);
  if (drawing.kind === 'shapes') return { kind: 'shapes', drawing, size: sized(drawing.size) };
  const own = drawing.size && sized(drawing.size);
  const edge = Math.round(Math.min(maxTextureSize, MAX_PICTURE_EDGE, photo ? Math.max(PICTURE_EDGE, own ? 2 * Math.max(own.w, own.h) : 0) : own ? Math.max(own.w, own.h) : PICTURE_EDGE));
  const pixels = await drawSvgPicture(text, edge).catch(() => null);
  if (!pixels) throw refuse('too-complex');
  return {
    kind: 'picture',
    file: new File([encodeRgba8Png(pixels) as Uint8Array<ArrayBuffer>], file.name, { type: 'image/png', lastModified: file.lastModified }),
    size: own ?? sized({ w: pixels.width, h: pixels.height }),
    note: `${subject} came in as a picture ${Math.max(pixels.width, pixels.height).toString()} px long, because ${PICTURE_BECAUSE[drawing.reason]}. Made larger than that it gets soft.`,
  };
}

/** A document of its own for the drawing, its one layer already on the graphics card. */
export function createSvgDocument({ drawing, size }: Extract<SvgForEditor, { kind: 'shapes' }>, name: string, compositor: Compositor): EditorDocument {
  const whole = createRasterLayer({ name, width: size.w, height: size.h });
  const layer = planNewShapeLayer(whole, placedSvgShapes(drawing, { x: 0, y: 0 }, size.w), compositor.caps.maxTextureSize);
  const { w, h } = layerSourceSize(layer);
  const drawn = drawnOnPhoto(renderVectorToPixels, layer)(layer.vector!, w, h);
  if (!compositor.installLayerPixelsChecked(layer, w, h, new Uint8Array(drawn.buffer, drawn.byteOffset, drawn.byteLength))) {
    throw new Error('The drawing could not be put on the graphics card.');
  }
  return createDocument({ name, width: size.w, height: size.h, layers: [layer], activeLayerId: layer.id });
}
