/**
 * How much of the person's photo a paid image call shows. The browser asks before a call leaves; the image services ask
 * while they choose a window. Both measure the pictures the call will really carry, never a flag that says "crop": the
 * window the service cuts and every reference that shows this photo, counted together over the photo's own visible
 * pixels. A canvas or an added border is not photo.
 */
import { applyHomography, invertHomography } from '@/lib/homography';
import { approvedReferencesOf } from './approvedReferences';
import { isWholePhotoEngineRegionCoverage } from './editScope';
import { prepareFramedImageEdit } from './framedImageEdit';
import type { GeneralImageFrameTransform } from './framing';
import { isGraphicPrintServiceShape } from './graphicPrintServiceShape';
import { GEMINI_AVOID_BISECT_MIN_PIXELS, geminiPlaneComponentBoxes } from './paidFocusWindow';
import {
  GEMINI_HARD_MASK_AUTO_PATCH_KINDS, GEMINI_HARD_MASK_AUTO_REVISION_SUFFIX, GEMINI_HARD_MASK_PATCH_KINDS, GEMINI_HARD_MASK_REVISION_SUFFIX,
  GEMINI_IMAGE_DEFAULT_MODEL, GEMINI_IMAGE_LITE_MODEL, GEMINI_IMAGE_LITE_REVISION_SUFFIX, GEMINI_IMAGE_NANO_BANANA_3_REVISION_SUFFIX,
  GEMINI_ROUTED_REVISION_SUFFIX, imageEditGeometry, planGeminiRequest, planOpenAIFocusWindow, type GeminiCanvasModel, type IsCrop,
} from './paidImagePlan';
import { detectPaidPatchKind } from './paidPatchPrompt';
import { decodeGeneralImagePixels } from './pixels';
import type { GeneralImageMarkedPhoto, GeneralImagePixels, GeneralImageServiceRequest } from './types';

type Rect = Readonly<{ x: number; y: number; width: number; height: number }>;
/** Whether a pixel of the photo is shown. */
type Shown = (x: number, y: number) => boolean;
interface Raster { readonly width: number; readonly height: number; readonly data: Uint8Array }

/** Longest side of the grid a large photo is counted on; a photo up to this size is counted pixel by pixel. */
const COUNT_EDGE = 1024;
/** Side of the coarse picture two photos are compared on when one of them was scaled, and the largest step that still matches. */
const LOOK_EDGE = 24;
const LOOK_STEP = 20;
/** Largest step of one channel between two copies of the same pixel. */
const SAME_PIXEL_STEP = 3;
/** The part of a photo's detail, away from its plain background, that must match before another picture counts as the same photo with a part of it changed. */
const SAME_PHOTO_PIXELS = 0.5, SAME_PHOTO_CELLS = 0.75;
/** How far from the commonest colour a pixel is detail and not background, over the three channels together. */
const DETAIL_STEP = 48;

/** Where a photo pixel lands in the picture sent, whose grid is `transform.output`. */
function toStage(transform: GeneralImageFrameTransform | null): ((x: number, y: number) => Readonly<{ x: number; y: number }> | null) | null {
  if (!transform) return null;
  const { source, output, centerX, centerY, scale, rotation, perspective } = transform;
  if (perspective) {
    const forward = invertHomography(perspective);
    // An unreadable frame hides nothing: every photo pixel counts as shown.
    if (!forward) return () => ({ x: Number.NaN, y: Number.NaN });
    return (x, y) => {
      const at = applyHomography(forward, { x: x / source.width, y: y / source.height });
      return at && { x: at.x * output.width, y: at.y * output.height };
    };
  }
  const radians = rotation * Math.PI / 180, cos = Math.cos(radians), sin = Math.sin(radians);
  return (x, y) => {
    const dx = (x - centerX) * scale, dy = (y - centerY) * scale;
    return { x: cos * dx - sin * dy + output.width / 2, y: sin * dx + cos * dy + output.height / 2 };
  };
}

const inside = (rect: Rect, x: number, y: number) => x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;

/** The rectangle of `hay` that `needle` is an unscaled copy of, or null. */
function findCopy(needle: Raster, hay: Raster): Rect | null {
  if (needle.width > hay.width || needle.height > hay.height) return null;
  // The pixels furthest from the picture's own first pixel are tried first, so most places fail at once.
  const probes: { x: number; y: number; at: number; step: number }[] = [];
  for (let row = 0; row < 32; row += 1) for (let column = 0; column < 32; column += 1) {
    const x = Math.floor((column + 0.5) * needle.width / 32), y = Math.floor((row + 0.5) * needle.height / 32), at = (y * needle.width + x) * 4;
    if (needle.data[at + 3] === 0) continue;
    const first = probes[0]?.at ?? at;
    probes.push({ x, y, at, step: Math.abs(needle.data[at]! - needle.data[first]!) + Math.abs(needle.data[at + 1]! - needle.data[first + 1]!) + Math.abs(needle.data[at + 2]! - needle.data[first + 2]!) });
  }
  if (probes.length === 0) return null;
  probes.sort((a, b) => b.step - a.step);
  for (let y = 0; y <= hay.height - needle.height; y += 1) for (let x = 0; x <= hay.width - needle.width; x += 1) {
    if (probes.every(probe => {
      const at = ((y + probe.y) * hay.width + x + probe.x) * 4;
      return hay.data[at + 3] !== 0 && Math.abs(hay.data[at]! - needle.data[probe.at]!) <= SAME_PIXEL_STEP
        && Math.abs(hay.data[at + 1]! - needle.data[probe.at + 1]!) <= SAME_PIXEL_STEP && Math.abs(hay.data[at + 2]! - needle.data[probe.at + 2]!) <= SAME_PIXEL_STEP;
    })) return { x, y, width: needle.width, height: needle.height };
  }
  return null;
}

function coarse({ width, height, data }: Raster): Float64Array {
  const sums = new Float64Array(LOOK_EDGE * LOOK_EDGE * 3), counts = new Float64Array(LOOK_EDGE * LOOK_EDGE);
  const stepX = Math.max(1, Math.floor(width / (LOOK_EDGE * 8))), stepY = Math.max(1, Math.floor(height / (LOOK_EDGE * 8)));
  for (let y = 0; y < height; y += stepY) for (let x = 0; x < width; x += stepX) {
    const cell = Math.floor(y * LOOK_EDGE / height) * LOOK_EDGE + Math.floor(x * LOOK_EDGE / width), at = (y * width + x) * 4;
    const alpha = data[at + 3]! / 255;
    counts[cell]! += 1;
    for (let channel = 0; channel < 3; channel += 1) sums[cell * 3 + channel]! += data[at + channel]! * alpha + 255 * (1 - alpha);
  }
  return sums.map((sum, index) => counts[Math.floor(index / 3)] ? sum / counts[Math.floor(index / 3)]! : 255);
}

/** The commonest colour, to 16 levels a channel. */
function plainColour({ width, height, data }: Raster): readonly [number, number, number] {
  const counts = new Uint32Array(4096);
  for (let at = 0; at < width * height * 4; at += 4) if (data[at + 3] !== 0) counts[(data[at]! >> 4) << 8 | (data[at + 1]! >> 4) << 4 | data[at + 2]! >> 4]! += 1;
  let most = 0;
  for (let index = 1; index < counts.length; index += 1) if (counts[index]! > counts[most]!) most = index;
  return [(most >> 8) * 16 + 8, (most >> 4 & 15) * 16 + 8, (most & 15) * 16 + 8];
}
const isDetail = (plain: readonly [number, number, number], red: number, green: number, blue: number) =>
  Math.abs(red - plain[0]) + Math.abs(green - plain[1]) + Math.abs(blue - plain[2]) > DETAIL_STEP;

/** The same picture at another size, perhaps with a part of it changed. Two photos on white paper agree nearly everywhere, so only detail is compared. */
function looksTheSame(a: Raster, b: Raster): boolean {
  if (Math.abs(Math.log(a.width / a.height / (b.width / b.height))) > 0.03) return false;
  const left = coarse(a), right = coarse(b), plain = plainColour(a);
  let detail = 0, same = 0, all = true;
  for (let at = 0; at < left.length; at += 3) {
    const matches = [0, 1, 2].every(channel => Math.abs(left[at + channel]! - right[at + channel]!) <= LOOK_STEP);
    all &&= matches;
    if (!isDetail(plain, left[at]!, left[at + 1]!, left[at + 2]!)) continue;
    detail += 1;
    if (matches) same += 1;
  }
  return all || detail > 0 && same >= detail * SAME_PHOTO_CELLS;
}

/** An earlier result of this photo, pixel for pixel: tells which of the photo's pixels it still shows. Null for another picture. */
function unchangedPixels(photo: Raster, other: Raster): Shown | null {
  if (photo.width !== other.width || photo.height !== other.height) return null;
  const plain = plainColour(photo), a = photo.data, b = other.data;
  const same = (at: number) => b[at + 3] !== 0 && Math.abs(a[at]! - b[at]!) <= SAME_PIXEL_STEP
    && Math.abs(a[at + 1]! - b[at + 1]!) <= SAME_PIXEL_STEP && Math.abs(a[at + 2]! - b[at + 2]!) <= SAME_PIXEL_STEP;
  let detail = 0, kept = 0;
  for (let at = 0; at < photo.width * photo.height * 4; at += 4) if (a[at + 3] !== 0 && isDetail(plain, a[at]!, a[at + 1]!, a[at + 2]!)) { detail += 1; if (same(at)) kept += 1; }
  return detail > 0 && kept >= detail * SAME_PHOTO_PIXELS ? (x, y) => same((Math.floor(y) * photo.width + Math.floor(x)) * 4) : null;
}

/** The part of the photo a reference shows: all of it, some of its pixels, or nothing. Another picture shows nothing. */
function shownByReference(photo: Raster, reference: Raster): 'all' | Shown | null {
  const unchanged = unchangedPixels(photo, reference);
  if (unchanged) return unchanged;
  if (looksTheSame(photo, reference) || findCopy(photo, reference)) return 'all';
  const crop = findCopy(reference, photo);
  return crop && ((x, y) => inside(crop, x, y));
}

const raster = (pixels: GeneralImagePixels): Raster | null => {
  const data = decodeGeneralImagePixels(pixels);
  return data && { width: pixels.width, height: pixels.height, data };
};

/**
 * Measures the share of the photo that a call shows when the service cuts `window` out of the picture it was given
 * (null: it sends that picture whole). The parts the call's references show are counted with it.
 */
export function photoShareMeter(marked: GeneralImageMarkedPhoto, request: Pick<GeneralImageServiceRequest, 'approvedReference' | 'approvedReferences' | 'samePhotoReference'>): (window: Rect | null) => number {
  const photo = raster(marked.photo);
  if (!photo) return () => 1;
  const references: Shown[] = [];
  for (const { asset } of approvedReferencesOf(request)) {
    const reference = raster(asset), shown = reference ? shownByReference(photo, reference) : 'all';
    // A reference may show more of the photo than this call's own copy, which can be a crop of it.
    if (shown === 'all') return () => 1;
    if (shown) references.push(shown);
  }
  const samePhoto = request.samePhotoReference?.rect;
  if (samePhoto) references.push((x, y) => inside(samePhoto, x, y));
  const project = toStage(marked.transform);
  const stepX = Math.max(1, photo.width / COUNT_EDGE), stepY = Math.max(1, photo.height / COUNT_EDGE);
  return window => {
    let visible = 0, shown = 0, counted = 0;
    for (let y = stepY / 2; y < photo.height; y += stepY) for (let x = stepX / 2; x < photo.width; x += stepX) {
      counted += 1;
      if (photo.data[(Math.floor(y) * photo.width + Math.floor(x)) * 4 + 3] === 0) continue;
      visible += 1;
      const at = project ? project(x, y) : { x, y };
      const stage = window ?? (marked.transform ? { x: 0, y: 0, ...marked.transform.output } : null);
      if (!stage || at && (Number.isNaN(at.x) || inside(stage, at.x, at.y)) || references.some(shows => shows(x, y))) shown += 1;
    }
    // A crop with see-through pixels comes from a photo whose empty part is not known: it counts as that whole photo.
    return visible === 0 ? 1 : shown / visible * (visible === counted ? marked.share : 1);
  };
}

/** Whether a window is still a crop of the marked photo: the service asks this of each window it could send. */
export function markedPhotoCrop(request: GeneralImageServiceRequest): IsCrop | null {
  if (!request.markedPhoto) return null;
  const share = photoShareMeter(request.markedPhoto, request);
  return window => !isWholePhotoEngineRegionCoverage(share(window));
}

/** The windows a service may cut for this request, as it reads the request; null in the list is the whole picture. */
function serviceWindows(request: GeneralImageServiceRequest): readonly (Rect | null)[] {
  const source = raster(request.source), mask = request.mask && raster(request.mask), service = request.imageService;
  const { width, height } = request.source, cropOnly = request.cropOnly === true;
  if (!source || !service || request.mask && !mask) return [null];
  const isCrop = markedPhotoCrop(request);
  // A crop-only call that has no window is refused by the service, unsent.
  const none = cropOnly ? [] : [null];
  if (service.provider === 'openai') {
    const geometry = imageEditGeometry(width, height);
    return geometry && mask ? [planOpenAIFocusWindow(mask.data, width, height, geometry, cropOnly, isCrop)].flatMap(window => window ? [window] : none) : none;
  }
  if (service.provider !== 'gemini') return [null];
  const revision = String(service.executionRevision);
  const graphicPrint = isGraphicPrintServiceShape(request);
  const kind = request.patchKind ?? detectPaidPatchKind(request.prompt);
  const softZone = request.softZone && raster(request.softZone);
  const avoidBisectBoxes = softZone ? geminiPlaneComponentBoxes(softZone.data, width, height, 1, GEMINI_AVOID_BISECT_MIN_PIXELS) : undefined;
  const plan = (canvasModel: GeminiCanvasModel, imageSize: '1K' | '2K' | 'auto', hardMask: boolean) => {
    const { envelope, hard } = planGeminiRequest({
      width, height, source: source.data, mask: mask?.data ?? null, prompt: request.prompt, imageSize, cropOnly, patchKind: kind, canvasModel,
      focusMode: /full-frame(?:-2k|-auto)?-v4/u.test(revision) ? 'auto' : 'off', avoidBisectBoxes, graphicPrint, hardMask, isCrop,
    });
    return graphicPrint ? (hard ? [hard] : []) : [envelope?.focus ?? null, hard].filter((window, index) => index === 0 || window !== null);
  };
  const newest = service.model === GEMINI_IMAGE_DEFAULT_MODEL || revision.includes(GEMINI_IMAGE_NANO_BANANA_3_REVISION_SUFFIX);
  const lite = revision.includes(GEMINI_IMAGE_LITE_REVISION_SUFFIX);
  const hardKinds = !newest ? null : revision.includes(GEMINI_HARD_MASK_AUTO_REVISION_SUFFIX) ? GEMINI_HARD_MASK_AUTO_PATCH_KINDS
    : revision.includes(GEMINI_HARD_MASK_REVISION_SUFFIX) ? GEMINI_HARD_MASK_PATCH_KINDS : null;
  const imageSize = cropOnly && request.quality === 'low' || lite ? '1K' : revision.includes('-auto') ? 'auto' : revision.includes('-2k') ? '2K' : '1K';
  const windows = plan(newest ? GEMINI_IMAGE_DEFAULT_MODEL : lite ? GEMINI_IMAGE_LITE_MODEL : false, imageSize,
    kind !== undefined && hardKinds?.has(kind) === true && request.samePhotoReference === undefined);
  // A routed service may give a crop to the smaller model first; whichever serves it, its window is in the list.
  if (cropOnly && !graphicPrint && revision.endsWith(GEMINI_ROUTED_REVISION_SUFFIX)) windows.push(...plan(GEMINI_IMAGE_LITE_MODEL, '1K', false));
  return cropOnly ? windows.filter(window => window !== null) : windows;
}

/** The share a request shows that the worker is about to hand to its image service; it carries `markedPhoto`. */
export function outgoingPhotoShare(request: GeneralImageServiceRequest): number {
  if (!request.markedPhoto) return 0;
  const windows = serviceWindows(request);
  return windows.length === 0 ? 0 : Math.max(...windows.map(photoShareMeter(request.markedPhoto, request)));
}

/** The request as the image service reads it: framed pixels in place of the photo's, or a checkpoint of the same photo. */
function asServiceReads(request: GeneralImageServiceRequest, share: number): Readonly<{ request: GeneralImageServiceRequest; marked: GeneralImageMarkedPhoto }> | null {
  const { framedInput, surgicalCheckpoint, ...rest } = request;
  const marked = { share, photo: request.source, transform: framedInput?.transform ?? null };
  const framed = framedInput && request.mask ? prepareFramedImageEdit(request.source, request.mask, framedInput) : null;
  // The engine refuses a framed edit it cannot prepare; nothing leaves.
  if (framedInput && !framed) return null;
  const source = framed?.source ?? (surgicalCheckpoint ? { ...request.source, ...surgicalCheckpoint } : request.source);
  return { marked, request: { ...rest, source, mask: framed?.mask ?? request.mask, ...(request.markedPhotoShare === undefined ? {} : { markedPhoto: marked }) } };
}

/**
 * The largest share of the person's photo that sending `request` can show, 0 when the engine would refuse it unsent.
 * `share` is how much of that photo the request's own source is: 1, or less when the source is already a crop of it.
 */
export function sentPhotoShare(request: GeneralImageServiceRequest, share: number): number {
  const read = asServiceReads(request, share);
  if (!read) return 0;
  const windows = serviceWindows(read.request);
  if (windows.length === 0) return 0;
  const measure = photoShareMeter(read.marked, request);
  return Math.max(...windows.map(measure));
}
