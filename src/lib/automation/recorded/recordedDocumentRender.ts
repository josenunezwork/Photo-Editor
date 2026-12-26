/**
 * Headless renderer for a recorded automation's document steps (plan rec-automate, rec-textrun). One photo at a
 * time: the steps are drawn on a detached per-photo document (a copy of the role-tier output, never the open
 * document), each text layer is flattened onto it in order, and the flattened raster is returned, or a typed hold
 * and no raster. Try on and the project runner both call this one function, so a run's output equals Try on's
 * after picture. Main thread only: text rasterises through the page canvas and FontFaceSet (src/lib/text/text.ts).
 */

import { createTextContent, resolveRunStyle, type TextContent } from '@/model/Layer';
import type { BlendMode, Point } from '@/model/types';
import { normalizeHexColor } from '@/lib/color/color';
import { rotatePointAround } from '@/lib/layer/layerTransform';
import { isGenericFontFamily, pageFontIsReady } from '@/lib/text/fontPresence';
import type { AutomationRecipe, AutomationRecipeStep, AutomationTextLayerStep } from '@/lib/automation/recipe/recipeTypes';
import { recordedFontFamiliesV1, recordedQuoteFontFamilyV1, type RecordedHoldReasonKeyV1 } from './recordedAutomationCopy';
import {
  isRecordedPictureV1, type RecordedDocumentStepV1, type RecordedLookLeftV1, type RecordedPictureV1, type RecordedPlacedTextV1, type RecordedPlaceV1,
} from './recordedAutomationTypes';
import { placePictureV1, recordedOverhangV1, recordedResizeOffsetV1 } from './recordedGeneralize';

/** A Look, or a filter the CPU path has no kernel for: drawn on the photo by the editor's renderer (`recordedEffectRender.ts`). */
export type RecordedEffectStepV1 = Extract<AutomationRecipeStep, { type: 'apply-look-preset' | 'minted-effect-add' | 'minted-adjustment-add' }>;
/**
 * `photo` is the photo's own size when `source` is a small copy of it, `look` what a person changed about the Look. Null
 * when it cannot draw this photo; the step then holds it.
 */
export type RecordedEffectPainterV1 = (source: RecordedRasterV1, step: RecordedEffectStepV1, photo?: Readonly<{ width: number; height: number }>,
  look?: RecordedLookLeftV1) => Promise<RecordedRasterV1 | null>;

/** Steps drawn into the photo, below any text. A Look carrying its own snapshot is another app version's and stays "needs the app". */
export function isRecordedEffectStepV1(step: AutomationRecipeStep): step is RecordedEffectStepV1 {
  return step.type === 'minted-effect-add' || step.type === 'minted-adjustment-add'
    || (step.type === 'apply-look-preset' && step.snapshot === undefined);
}

/** What a person put on the photo by hand, and where. */
export type RecordedPutOnStepV1 = Pick<RecordedDocumentStepV1, 'binding' | 'placed'>;

/** Drawn in turn on what the looks and adjustments leave. */
function isDrawnInTurn(step: AutomationRecipeStep, putOn?: RecordedPutOnStepV1): boolean {
  return step.type === 'add-text-layer' || step.type === 'resize-canvas' || isRecordedPictureV1(putOn?.placed);
}

/** Whether a run draws this step without the editor; any other step stays "needs the app". */
export function recordedDocumentStepRendersV1(step: AutomationRecipeStep, putOn?: RecordedPutOnStepV1): boolean {
  return isDrawnInTurn(step, putOn) || isRecordedEffectStepV1(step);
}

export type RecordedDocumentRenderReasonV1 = 'text-does-not-fit' | 'font-missing' | 'step-failed' | 'needs-the-app';

/** The hold key a render reason shows as: a failed step is finished in the app; a missing font names itself. */
export function recordedRenderHoldKeyV1(reason: RecordedDocumentRenderReasonV1): RecordedHoldReasonKeyV1 {
  return reason === 'text-does-not-fit' || reason === 'font-missing' ? reason : 'needs-the-app';
}

export type RecordedRasterV1 = Readonly<{ width: number; height: number; data: Uint8Array }>;

/** How text reaches pixels; injectable so tests run without a DOM canvas. */
export interface RecordedTextPainterV1 {
  fontReady(text: TextContent): boolean;
  /** Null when the ink cannot be measured; the step then holds, since its fit cannot be checked. */
  inkBounds(text: TextContent): { left: number; top: number; right: number; bottom: number } | null;
  /** Straight-alpha RGBA, `width * height * 4`. Throws when it cannot paint (the step then holds). */
  paint(text: TextContent, width: number, height: number, scale?: RecordedPaintScaleV1): Uint8Array;
  /**
   * Optional: paints only `region` (document pixels) and returns its straight-alpha RGBA, `region.width * region.height * 4`.
   * The result equals the same crop of `paint`'s. Painters without it are drawn full frame.
   */
  paintRegion?(text: TextContent, region: RecordedPaintRegionV1, scale?: RecordedPaintScaleV1): Uint8Array;
}

/** The copy's size as a share of the photo `text` is laid out on. A small font has its letters spaced in whole pixels, so the layout shrinks, not the font. */
export type RecordedPaintScaleV1 = Readonly<{ x: number; y: number }>;

export type RecordedPaintRegionV1 = Readonly<{ x: number; y: number; width: number; height: number }>;

export type RecordedDocumentRenderResultV1 =
  | Readonly<{ status: 'rendered'; raster: RecordedRasterV1 }>
  | Readonly<{ status: 'held'; stepId: string; reason: RecordedDocumentRenderReasonV1; /** Only for 'font-missing': the step's family. */ font?: string }>;

/** A small picture that lies on the photo as a layer of its own. */
export interface RecordedLayerV1 {
  readonly pixels: RecordedRasterV1;
  /** The size it is drawn at before it is turned; omitted: that of its pixels. */
  readonly size?: Readonly<{ width: number; height: number }>;
  /** Where its middle lies on the photo; it is turned about it. */
  readonly middle: Point;
  readonly angle: number;
  readonly opacity: number;
  readonly blendMode: BlendMode;
  readonly styles: NonNullable<RecordedPlaceV1['styles']>;
  /** What the pixel sizes of its styles are multiplied by. */
  readonly styleScale: number;
}
/** Null when it cannot draw this photo; the step then holds it. */
export type RecordedLayerPainterV1 = (source: RecordedRasterV1, layer: RecordedLayerV1) => Promise<RecordedRasterV1 | null>;

/** An earlier frame that crops came after, as it lies on the photo that is drawn on. */
export interface RecordedFrameOnPhotoV1 {
  readonly width: number;
  readonly height: number;
  /** Radians it is turned there. */
  readonly turn: number;
  readonly onPhoto: (point: Point) => Point;
}

export interface RecordedDocumentRenderOptionsV1 {
  /** Omitted: the page painter; null: none (holds). */
  readonly painter?: RecordedTextPainterV1 | null;
  /** Draws a picture, and a text that is turned, see-through, blended or has a shadow. Omitted: such a step holds the photo. */
  readonly layerPainter?: RecordedLayerPainterV1;
  /** What the recipe step of the same index cannot say about a text or a picture a person put on the photo. */
  readonly putOn?: readonly RecordedPutOnStepV1[];
  /** The frame those were bound on; omitted: the photo. */
  readonly frame?: RecordedFrameOnPhotoV1;
  readonly signal?: AbortSignal;
  /**
   * The photo the recipe was bound on, when `source` is a smaller copy of it (Try on's thumbnail): each text layer
   * is made at the photo's size, with the editor's clamps, then drawn scaled down to the copy. Omitted: `source` is
   * the photo itself.
   */
  readonly photoSize?: Readonly<{ width: number; height: number }>;
}

let cachedPagePainter = null as Promise<RecordedTextPainterV1> | null;

/** The page painter (text.ts), or null where there is no DOM canvas. Built once; it reads `document` at each call. */
async function pagePainter(): Promise<RecordedTextPainterV1 | null> {
  if (typeof document === 'undefined' || !document.fonts) return null;
  cachedPagePainter ??= buildPagePainter().catch((error: unknown) => { cachedPagePainter = null; throw error; });
  return cachedPagePainter;
}

/** The pixels of a canvas context as an owned array: `getImageData` already returns a fresh buffer, so it is not copied. */
function ownedPixels(data: Uint8ClampedArray): Uint8Array {
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * Keeps the text off the GPU, whose first paint of large letters can be a shade off the next. A result is drawn again
 * before it is shown at full size or exported, and is turned down unless it is the same to the byte. On an
 * OffscreenCanvas: the first <canvas> of the page made for reading can stop the window for seconds on a Mac.
 */
const SAME_EVERY_TIME: CanvasRenderingContext2DSettings = { willReadFrequently: true };

async function buildPagePainter(): Promise<RecordedTextPainterV1> {
  const { fragmentFontShorthand, measureTextInkBounds, paintText } = await import('@/lib/text/text');
  return {
    fontReady: (text) => {
      const style = resolveRunStyle(text, undefined);
      return pageFontIsReady(fragmentFontShorthand(style), style.fontFamily, text.content);
    },
    inkBounds: (text) => measureTextInkBounds(text),
    // renderTextToPixels' own steps, except a missing 2D context throws instead of returning blank pixels, and
    // the canvas is shrunk afterwards so a long run does not keep one full-size backing store per photo.
    paint: (text, width, height, scale) => {
      const canvas = new OffscreenCanvas(Math.max(1, width), Math.max(1, height));
      try {
        const ctx = canvas.getContext('2d', SAME_EVERY_TIME);
        if (!ctx) throw new Error('No 2D canvas context for text.');
        ctx.clearRect(0, 0, width, height);
        if (scale) ctx.setTransform(scale.x, 0, 0, scale.y, 0, 0);
        paintText(ctx, text);
        return ownedPixels(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    },
    // The same paint on a canvas of just the region: the layer is moved by the whole-pixel region origin (all of
    // paintText's layout is relative to the layer's x and y), so each pixel equals the full frame's.
    paintRegion: (text, region, scale) => {
      const canvas = new OffscreenCanvas(Math.max(1, region.width), Math.max(1, region.height));
      try {
        const ctx = canvas.getContext('2d', SAME_EVERY_TIME);
        if (!ctx) throw new Error('No 2D canvas context for text.');
        ctx.clearRect(0, 0, region.width, region.height);
        if (scale) ctx.setTransform(scale.x, 0, 0, scale.y, -region.x, -region.y);
        paintText(ctx, scale ? text : { ...text, x: text.x - region.x, y: text.y - region.y });
        return ownedPixels(ctx.getImageData(0, 0, canvas.width, canvas.height).data);
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    },
  };
}

/** `editorStore.addTextLayer`'s font-size clamp. */
const MIN_FONT_SIZE = 6;
const MAX_FONT_SIZE = 2_000;

/** The text layer `editorStore.addTextLayer` would make for this step (its defaults and clamps). */
function textContentOf(step: AutomationTextLayerStep, width: number, height: number): TextContent {
  const base = createTextContent(width, height);
  const fontSize = typeof step.fontSize === 'number' && Number.isFinite(step.fontSize)
    ? Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, step.fontSize)) : base.fontSize;
  const bold = typeof step.bold === 'boolean' ? step.bold : base.bold;
  const text: TextContent = {
    ...base,
    align: step.align ?? base.align,
    bold,
    color: normalizeHexColor(step.color ?? '') ?? base.color,
    content: step.content.trim() ? step.content : base.content,
    fontSize,
    fontWeight: bold ? 700 : 400,
    italic: typeof step.italic === 'boolean' ? step.italic : base.italic,
  };
  if (!step.position) return text;
  return { ...text, x: Math.max(0, Math.min(width - 1, Math.round(step.position.x))), y: Math.max(0, Math.min(height - 1, Math.round(step.position.y))) };
}

/** Normal blend, opacity 1, straight alpha: one pixel of the layer flattened onto the document in place. */
function flattenPixel(target: Uint8Array, ti: number, layer: Uint8Array, li: number): void {
  const sa = layer[li + 3]! / 255;
  if (sa === 0) return;
  const da = target[ti + 3]! / 255;
  const oa = sa + da * (1 - sa);
  for (let c = 0; c < 3; c += 1) target[ti + c] = Math.round((layer[li + c]! * sa + target[ti + c]! * da * (1 - sa)) / oa);
  target[ti + 3] = Math.round(oa * 255);
}

/** A full-frame layer flattened onto the document in place. */
export function flattenOnto(target: Uint8Array, layer: Uint8Array): void {
  for (let i = 0; i < target.length; i += 4) flattenPixel(target, i, layer, i);
}

/** A region-sized layer (its top-left at `region` in the document) flattened onto the document in place. */
function flattenRegionOnto(target: Uint8Array, width: number, layer: Uint8Array, region: RecordedPaintRegionV1): void {
  for (let y = 0; y < region.height; y += 1) {
    for (let x = 0; x < region.width; x += 1) flattenPixel(target, ((region.y + y) * width + region.x + x) * 4, layer, (y * region.width + x) * 4);
  }
}

/** Beyond the measured ink (which already carries a pixel of fringe), in case a font's antialiasing reaches further. */
const REGION_MARGIN = 2;

/** The whole-pixel box that holds the ink, clamped to the frame; null when it is empty or off the frame. */
function regionOfInk(ink: InkBoxV1, width: number, height: number): RecordedPaintRegionV1 | null {
  const x0 = Math.max(0, Math.floor(ink.left) - REGION_MARGIN);
  const y0 = Math.max(0, Math.floor(ink.top) - REGION_MARGIN);
  const x1 = Math.min(width, Math.ceil(ink.right) + REGION_MARGIN);
  const y1 = Math.min(height, Math.ceil(ink.bottom) + REGION_MARGIN);
  if (!(x1 > x0 && y1 > y0)) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

type InkBoxV1 = { left: number; top: number; right: number; bottom: number };

/** True when the ink box is non-empty yet the painted layer has no alpha inside it. */
function paintedNothingIn(layer: Uint8Array, width: number, ink: InkBoxV1): boolean {
  const height = layer.length / 4 / width;
  const x0 = Math.max(0, Math.floor(ink.left));
  const y0 = Math.max(0, Math.floor(ink.top));
  const x1 = Math.min(width, Math.ceil(ink.right));
  const y1 = Math.min(height, Math.ceil(ink.bottom));
  if (x1 <= x0 || y1 <= y0) return false;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) if (layer[(y * width + x) * 4 + 3]! > 0) return false;
  }
  return true;
}

/** The words as the editor laid them out, at the size and place they were bound to: `position` is their middle. */
async function placedTextContentOf(step: AutomationTextLayerStep, { at, lettering }: RecordedPlacedTextV1): Promise<Readonly<{ text: TextContent; middle: Point; scale: number }> | null> {
  const { position: middle } = step;
  if (!middle) return null;
  const scale = (step.fontSize ?? lettering.fontSize) / lettering.fontSize;
  const own: TextContent = { ...lettering, align: lettering.align ?? step.align ?? 'left', bold: step.bold === true, color: step.color ?? '#000000',
    content: step.content, italic: step.italic === true, x: 0, y: 0 };
  if (scale === 1) return { middle, scale, text: { ...own, x: middle.x + at.x, y: middle.y + at.y } };
  const { scaleTextContentUniformly } = await import('@/state/textStateHelpers');
  const sized = scaleTextContentUniformly(own, scale);
  return sized && { middle, scale, text: { ...sized, x: Math.round(middle.x + at.x * scale), y: Math.round(middle.y + at.y * scale) } };
}

/** Each style of the letters as a text of its own, for a painter that is asked about one font at a time. */
const lettersOf = (text: TextContent): TextContent[] => [{ ...text, runs: undefined },
  ...(text.runs ?? []).map(({ start, end, style }): TextContent => ({ ...text, ...resolveRunStyle(text, style), content: text.content.slice(start, end), runs: undefined }))];

/** How far to move words that measure a little wider here than they were bound, so that they stay inside; null when they are too long. */
function backInside(before: number, after: number): number | null {
  if (before + after < -1) return null;
  return before < -0.5 ? Math.ceil(-before) : after < -0.5 ? Math.floor(after) : 0;
}

/** One text a person put on the photo by hand, drawn on `raster` (upright, plain letters in place) or on a copy. */
async function drawPlacedText(raster: RecordedRasterV1, photo: Readonly<{ width: number; height: number }>, step: AutomationTextLayerStep, placed: RecordedPlacedTextV1,
  painter: RecordedTextPainterV1, { frame, layerPainter }: RecordedDocumentRenderOptionsV1): Promise<RecordedRasterV1 | Readonly<{ reason: RecordedDocumentRenderReasonV1; font?: string }>> {
  const made = await placedTextContentOf(step, placed);
  if (!made) return { reason: 'text-does-not-fit' };
  const missing = lettersOf(made.text).find((letters) => !painter.fontReady(letters));
  if (missing) return { reason: 'font-missing', font: missingFamily(painter, missing) };
  const inkOnFrame = painter.inkBounds(made.text);
  if (!inkOnFrame) return { reason: 'step-failed' };
  const { width: frameWidth, height: frameHeight } = frame ?? photo, angle = placed.angle ?? 0, over = recordedOverhangV1(placed, made.scale);
  const corners = [[inkOnFrame.left, inkOnFrame.top], [inkOnFrame.right, inkOnFrame.top], [inkOnFrame.right, inkOnFrame.bottom], [inkOnFrame.left, inkOnFrame.bottom]]
    .map(([x, y]) => rotatePointAround({ x: x!, y: y! }, made.middle, angle));
  const xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
  // The ink is measured with a pixel of fringe on each side.
  const across = backInside(Math.min(...xs) + 1 + over.left, frameWidth - Math.max(...xs) + 1 + over.right);
  const down = backInside(Math.min(...ys) + 1 + over.top, frameHeight - Math.max(...ys) + 1 + over.bottom);
  if (across === null || down === null) return { reason: 'text-does-not-fit' };
  const middle = { x: made.middle.x + across, y: made.middle.y + down }, onPhoto = frame ? frame.onPhoto(middle) : middle;
  // Laid out where it lies on the photo, still upright.
  const move = { x: onPhoto.x - made.middle.x, y: onPhoto.y - made.middle.y };
  const text = { ...made.text, x: made.text.x + move.x, y: made.text.y + move.y };
  const { width, height, data: flat } = raster, small = { x: width / photo.width, y: height / photo.height };
  const scale = small.x === 1 && small.y === 1 ? undefined : small, blur = scale ? 1 : 0;
  const ink: InkBoxV1 = { left: (inkOnFrame.left + move.x) * small.x - blur, top: (inkOnFrame.top + move.y) * small.y - blur,
    right: (inkOnFrame.right + move.x) * small.x + blur, bottom: (inkOnFrame.bottom + move.y) * small.y + blur };
  const paintOn = (region: RecordedPaintRegionV1) => (painter.paintRegion ? painter.paintRegion(text, region, scale)
    : painter.paint({ ...text, x: text.x - region.x / small.x, y: text.y - region.y / small.y }, region.width, region.height, scale));
  const { opacity = 1, blendMode = 'normal', styles = [] } = placed, turned = angle + (frame?.turn ?? 0);
  if (Math.abs(turned) < 1e-9 && opacity === 1 && blendMode === 'normal' && styles.length === 0) {
    const region = regionOfInk(ink, width, height);
    // A later crop cut it away.
    if (!region) return raster;
    const layer = paintOn(region);
    const isWhole = ink.left >= 0 && ink.top >= 0 && ink.right <= width && ink.bottom <= height;
    if (layer.length !== region.width * region.height * 4 || (isWhole && paintsNothing(layer))) return { reason: 'step-failed' };
    flattenRegionOnto(flat, width, layer, region);
    return raster;
  }
  if (!layerPainter) return { reason: 'needs-the-app' };
  const region = { x: Math.floor(ink.left) - REGION_MARGIN, y: Math.floor(ink.top) - REGION_MARGIN, width: 0, height: 0 };
  region.width = Math.ceil(ink.right) + REGION_MARGIN - region.x;
  region.height = Math.ceil(ink.bottom) + REGION_MARGIN - region.y;
  const pixels = { width: region.width, height: region.height, data: paintOn(region) };
  if (paintsNothing(pixels.data)) return { reason: 'step-failed' };
  const turnsAbout = { x: onPhoto.x * small.x, y: onPhoto.y * small.y };
  return await layerPainter(raster, { pixels, angle: turned, opacity, blendMode, styles, styleScale: made.scale * small.x,
    middle: rotatePointAround({ x: region.x + region.width / 2, y: region.y + region.height / 2 }, turnsAbout, turned) }) ?? { reason: 'needs-the-app' };
}

/** A picture a person put on the photo by hand, drawn on a copy of `raster`. */
async function drawPicture(raster: RecordedRasterV1, photo: Readonly<{ width: number; height: number }>, binding: RecordedPutOnStepV1['binding'],
  placed: RecordedPictureV1, { frame, layerPainter }: RecordedDocumentRenderOptionsV1): Promise<RecordedRasterV1 | Readonly<{ reason: RecordedDocumentRenderReasonV1 }>> {
  if (!layerPainter || binding.kind !== 'anchor') return { reason: 'needs-the-app' };
  const { angle = 0, blendMode = 'normal', box, opacity = 1, png, size, styles = [] } = placed, at = placePictureV1(binding, placed, frame ?? photo);
  const middle = { x: at.x + (box.width * at.scale) / 2, y: at.y + (box.height * at.scale) / 2 }, onPhoto = frame ? frame.onPhoto(middle) : middle;
  const small = { x: raster.width / photo.width, y: raster.height / photo.height };
  const { decodePngPixels } = await import('@/lib/image/pngDecoder');
  return await layerPainter(raster, { pixels: await decodePngPixels(Uint8Array.from(atob(png), (byte) => byte.charCodeAt(0))),
    size: { width: size.width * at.scale * small.x, height: size.height * at.scale * small.y }, middle: { x: onPhoto.x * small.x, y: onPhoto.y * small.y },
    angle: angle + (frame?.turn ?? 0), opacity, blendMode, styles, styleScale: at.scale * small.x }) ?? { reason: 'needs-the-app' };
}

/** A context that exists but paints nothing (lost or unallocated backing store) must not drop the text silently. */
function paintsNothing(layer: Uint8Array): boolean {
  for (let at = 3; at < layer.length; at += 4) if (layer[at]! > 0) return false;
  return true;
}

/** The picture on a canvas of another size, as Canvas Size leaves it: clear where the picture does not reach. */
function onCanvas({ width, height, data }: RecordedRasterV1, size: Readonly<{ width: number; height: number }>, x: number, y: number): RecordedRasterV1 {
  const out = new Uint8Array(size.width * size.height * 4);
  const left = Math.max(0, x), right = Math.min(size.width, x + width);
  for (let row = Math.max(0, y); right > left && row < Math.min(size.height, y + height); row += 1) {
    const from = (row - y) * width - x;
    out.set(data.subarray((from + left) * 4, (from + right) * 4), (row * size.width + left) * 4);
  }
  return { width: size.width, height: size.height, data: out };
}

/**
 * Runs a bound recipe's steps on a detached copy of `source` and returns the flattened raster. `stepIds[i]` names
 * the recorded step of `recipe.steps[i]`. All or nothing: the first step that cannot be drawn holds the photo.
 * Throws when `signal` aborts.
 */
export async function renderRecordedDocumentStepsV1(source: RecordedRasterV1, recipe: AutomationRecipe,
  stepIds: readonly string[], options: RecordedDocumentRenderOptionsV1 = {}): Promise<RecordedDocumentRenderResultV1> {
  const { signal } = options;
  signal?.throwIfAborted();
  const idOf = (index: number) => stepIds[index] ?? '*';
  const refused = recipe.steps.findIndex((step, index) => !isDrawnInTurn(step, options.putOn?.[index]));
  if (refused >= 0) return { status: 'held', stepId: idOf(refused), reason: 'needs-the-app' };
  const firstText = recipe.steps.findIndex((step) => step.type === 'add-text-layer');
  const painter = firstText < 0 ? null : options.painter === undefined ? await pagePainter() : options.painter;
  if (firstText >= 0 && !painter) return { status: 'held', stepId: idOf(firstText), reason: 'step-failed' };
  let raster: RecordedRasterV1 = { width: source.width, height: source.height, data: Uint8Array.from(source.data) };
  // With a photo size, a text layer is made, checked for its font and measured for fit on the photo, exactly as the
  // run on the full photo does; only the drawing is scaled to the copy.
  let photo: Readonly<{ width: number; height: number }> = options.photoSize ?? source;
  for (const [index, step] of recipe.steps.entries()) {
    signal?.throwIfAborted();
    if (step.type === 'resize-canvas') {
      const across = raster.width / photo.width, down = raster.height / photo.height, { x, y } = recordedResizeOffsetV1(step, photo);
      raster = onCanvas(raster, { width: Math.max(1, Math.round(step.width * across)), height: Math.max(1, Math.round(step.height * down)) },
        Math.round(x * across), Math.round(y * down));
      photo = step;
      continue;
    }
    const { binding, placed } = options.putOn?.[index] ?? {};
    const drawing = isRecordedPictureV1(placed) ? drawPicture(raster, photo, binding!, placed, options)
      : placed && painter && step.type === 'add-text-layer' ? drawPlacedText(raster, photo, step.text, placed, painter, options) : null;
    if (drawing) {
      const drawn = await drawing.catch(() => ({ reason: 'step-failed' as const }));
      if ('reason' in drawn) return { status: 'held', stepId: idOf(index), ...drawn };
      raster = drawn;
      continue;
    }
    if (step.type !== 'add-text-layer' || !painter) return { status: 'held', stepId: idOf(index), reason: 'needs-the-app' };
    const { width, height, data: flat } = raster;
    const text = textContentOf(step.text, photo.width, photo.height);
    const scale = photo.width === width && photo.height === height ? undefined : { x: width / photo.width, y: height / photo.height };
    let layer: Uint8Array;
    let ink: InkBoxV1 | null;
    let region = null as RecordedPaintRegionV1 | null;
    try {
      if (!painter.fontReady(text)) return { status: 'held', stepId: idOf(index), reason: 'font-missing', font: missingFamily(painter, text) };
      const photoInk = painter.inkBounds(text);
      if (!photoInk) return { status: 'held', stepId: idOf(index), reason: 'step-failed' };
      if (photoInk.left < 0 || photoInk.top < 0 || photoInk.right > photo.width || photoInk.bottom > photo.height) {
        return { status: 'held', stepId: idOf(index), reason: 'text-does-not-fit' };
      }
      // One pixel wider on the copy, for the blur of a line that falls between two of its pixels.
      ink = scale ? { left: photoInk.left * scale.x - 1, top: photoInk.top * scale.y - 1, right: photoInk.right * scale.x + 1, bottom: photoInk.bottom * scale.y + 1 } : photoInk;
      region = painter.paintRegion ? regionOfInk(ink, width, height) : null;
      layer = region ? painter.paintRegion!(text, region, scale) : painter.paint(text, width, height, scale);
    } catch {
      return { status: 'held', stepId: idOf(index), reason: 'step-failed' };
    }
    signal?.throwIfAborted();
    if (layer.length !== (region ? region.width * region.height * 4 : flat.length)) return { status: 'held', stepId: idOf(index), reason: 'step-failed' };
    // A context that exists but paints nothing (lost or unallocated backing store) must not drop the text silently.
    if (region) {
      const local = { left: ink.left - region.x, top: ink.top - region.y, right: ink.right - region.x, bottom: ink.bottom - region.y };
      if (paintedNothingIn(layer, region.width, local)) return { status: 'held', stepId: idOf(index), reason: 'step-failed' };
      flattenRegionOnto(flat, width, layer, region);
    } else {
      if (paintedNothingIn(layer, width, ink)) return { status: 'held', stepId: idOf(index), reason: 'step-failed' };
      flattenOnto(flat, layer);
    }
  }
  signal?.throwIfAborted();
  return { status: 'rendered', raster };
}

/** The family that is actually missing, as a one-family CSS list: the first family of the list the painter can't use alone. */
function missingFamily(painter: Pick<RecordedTextPainterV1, 'fontReady'>, text: TextContent): string {
  const list = resolveRunStyle(text, undefined).fontFamily;
  const families = recordedFontFamiliesV1(list);
  // Generic families (serif, system-ui…) are always there; a quoted one would name a font, so they are skipped.
  const missing = families.find(family => !isGenericFontFamily(family)
    && !painter.fontReady({ ...text, fontFamily: recordedQuoteFontFamilyV1(family) }));
  return missing !== undefined ? recordedQuoteFontFamilyV1(missing) : list.trim();
}
