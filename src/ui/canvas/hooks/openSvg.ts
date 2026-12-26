/** An SVG on its way into the editor: as a shape layer that stays sharp, else as a large picture, else a plain refusal. */
import type { Compositor } from '@/engine/Compositor';
import { admitDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { readXmpAiMark } from '@/lib/export/fileAiMark';
import { embedPngExportMetadata, fileMetadata } from '@/lib/export/metadata';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { imageSubject } from '@/lib/image/imageSubject';
import { drawSvgPicture } from '@/lib/image/svgPicture';
import { drawnOnPhoto, planNewShapeLayer } from '@/lib/vector/shapeSourcePlan';
import { placedSvgShapes, readSvgDrawing, type SvgDrawing, type SvgPictureReason, type SvgRefusalReason } from '@/lib/vector/svgShapes';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { createDocument, replaceLayers, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, layerSourceSize, type AiMade, type Layer } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { useEditorStore } from '@/state/editorStore';
import { insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';

import { FileOpenRefusal, MemoryLimitRefusal } from './fileOpenRefusal';
import { maskedToSelection } from './pasteInto';
import { notePlaced, placedSetStep, type PlacedSet } from './placedSet';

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
  | { readonly kind: 'shapes'; readonly drawing: Extract<SvgDrawing, { kind: 'shapes' }>; readonly size: Size; readonly aiMade?: AiMade }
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
  const aiMade = readXmpAiMark(text);
  const drawing = readSvgDrawing(text);
  if (drawing.kind === 'refused') throw refuse(drawing.reason);
  const sized = (size: Size) => photo ? sizeOnPhoto(size, photo) : sizeOnItsOwn(size, maxTextureSize);
  if (drawing.kind === 'shapes') return { kind: 'shapes', drawing, size: sized(drawing.size), ...(aiMade ? { aiMade } : {}) };
  const own = drawing.size && sized(drawing.size);
  const edge = Math.round(Math.min(maxTextureSize, MAX_PICTURE_EDGE, photo ? Math.max(PICTURE_EDGE, own ? 2 * Math.max(own.w, own.h) : 0) : own ? Math.max(own.w, own.h) : PICTURE_EDGE));
  const pixels = await drawSvgPicture(text, edge, { allowUnsized: true }).catch(() => null);
  if (!pixels) throw refuse('too-complex');
  const encoded = encodeRgba8Png(pixels);
  const bytes = aiMade ? embedPngExportMetadata(encoded, fileMetadata(undefined, aiMade)) : encoded;
  return {
    kind: 'picture',
    file: new File([bytes as BlobPart], file.name, { type: 'image/png', lastModified: file.lastModified }),
    size: own ?? sized({ w: pixels.width, h: pixels.height }),
    note: `${subject} came in as a picture ${Math.max(pixels.width, pixels.height).toString()} px long, because ${PICTURE_BECAUSE[drawing.reason]}. Made larger than that it gets soft.`,
  };
}

type SvgShapes = Extract<SvgForEditor, { kind: 'shapes' }>;

/** The drawing as a layer of a photo of this size, its pixels already on the graphics card. */
function installSvgLayer({ aiMade, drawing }: SvgShapes, { offset, size }: { readonly offset: Point; readonly size: Size },
  { compositor, name, page, parentId = null }: { readonly compositor: Compositor; readonly name: string; readonly page: Size; readonly parentId?: string | null },
  admit?: (layer: Layer) => void): Layer {
  const whole = createRasterLayer({ name, width: page.w, height: page.h, parentId, aiMade });
  const layer = planNewShapeLayer(whole, placedSvgShapes(drawing, offset, size.w), compositor.caps.maxTextureSize);
  admit?.(layer);
  const { w, h } = layerSourceSize(layer);
  const drawn = drawnOnPhoto(renderVectorToPixels, layer)(layer.vector!, w, h);
  if (!compositor.installLayerPixelsChecked(layer, w, h, new Uint8Array(drawn.buffer, drawn.byteOffset, drawn.byteLength))) {
    throw new Error('The drawing could not be put on the graphics card.');
  }
  return layer;
}

/** A document of its own for the drawing. */
export function createSvgDocument(svg: SvgShapes, name: string, compositor: Compositor): EditorDocument {
  const { size } = svg;
  const layer = installSvgLayer(svg, { offset: { x: 0, y: 0 }, size }, { compositor, name, page: size });
  return createDocument({ name, width: size.w, height: size.h, layers: [layer], activeLayerId: layer.id });
}

/** Puts the drawing on the open photo as one History step, or as part of the step of the files placed with it. */
export function placeSvgLayer(svg: SvgShapes, placement: { readonly offset: Point; readonly size: Size }, { compositor, document, into, name, pasted, placedSet }: {
  readonly compositor: Compositor; readonly document: EditorDocument; readonly name: string; readonly placedSet?: PlacedSet;
  /** `into` the selection, which becomes the layer's mask. */
  readonly pasted?: boolean; readonly into?: boolean;
}): void {
  const { commitDocumentChange, history } = useEditorStore.getState();
  const parentId = parentForNewLayer(document);
  const index = insertionIndexAboveActive(document, parentId);
  const withLayer = (layer: Layer) => replaceLayers(document, [...document.layers.slice(0, index), layer, ...document.layers.slice(index)], layer.id);
  const layer = installSvgLayer(svg, placement, { compositor, name, page: { w: document.width, h: document.height }, parentId }, (planned) => {
    const admission = admitDocumentByteGrowth({ beforeDocument: document, afterDocument: withLayer(planned), historyBytes: history.estimatedMemoryBytes, history });
    if (!admission.admitted) throw new MemoryLimitRefusal(admission.refusal);
  });
  const step = placedSetStep(placedSet);
  try {
    const placed = into ? maskedToSelection(layer, document, compositor) : layer;
    commitDocumentChange(into ? 'Paste into selection' : pasted ? 'Paste image' : step.label, document,
      { ...withLayer(placed), ...(placed.hasMask ? { selection: null } : {}) }, { consumesFreshCanvas: true, ...step.history });
    notePlaced(placedSet, layer.id);
  } catch (error) {
    compositor.disposeLayerResource(layer.id);
    throw error;
  }
}
