import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { edgeBand, edgeColor, FRAME_SIDES, type FrameSize, type Rgb } from '@/lib/document/canvasFrame';
import { planCollage } from '@/lib/document/collageInSize';
import { restyleWordsForAnotherSize, type GroundLook } from '@/lib/document/groundRoom';
import { refitReadableText } from '@/lib/text/readableText';
import { readCalmMap, withFindings, type CalmMap, type PhotoFindings } from '@/lib/text/wordsOnPhoto/calmMap';
import { documentInAnotherSize, planAnotherSize, shareForSubjectX, shareToKeep, SUBJECT_CENTER_DEADBAND, type AnotherSizePlan, type GroundFit } from '@/lib/document/sameInAnotherSize';
import { agreedInAll, hasOwnPicture, printMask, printPicture, type SizeInHand } from '@/lib/document/sizeNews';
import { encodeExactPngInWorker } from '@/lib/export/encoderWorker';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { layerContentBounds, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { mapPoint, mappedMaskLayer, type LayerSetMap } from '@/lib/layer/layerSetTransform';
import { documentToSourcePoint, layerDocumentCorners } from '@/lib/layer/layerTransform';
import { maskGeometry } from '@/lib/layer/maskProperties';
import { isPhotoFrame, photoFrameRadius } from '@/lib/layer/photoFrame';
import { detectMainSubjectFocus } from '@/lib/movingPicture/mainSubjectFocus';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { PROJECT_FILE_EXTENSION } from '@/lib/project/projectFileKinds';
import { renderTextToPixels } from '@/lib/text/text';
import { rectPathWithRadius, roundedRectOf } from '@/lib/vector/rectCorners';
import { renderVectorToPixels } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import { layerKey, type SizeLink } from '@/model/SizeLink';
import type { Point } from '@/model/types';
import type { VectorContent } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { planUniformTextScale } from '@/state/textUniformScale';
import { CANVAS_FILL_LAYER_NAME } from '@/ui/canvas/geometryCompanion';
import { deepSaveOptions } from '@/ui/canvas/hooks/documentDepth';
import { settleMissingMasks } from '@/ui/canvas/missingLayerMasks';
import { findPhotoSubjectAndFaces } from '@/ui/dialogs/wordsOnPhoto/usePhotoForWords';

import { rememberPrints } from './pixelPrints';

/** Async GPU readbacks and worker-encoded PNGs shared across all sizes made from one source picture. */
export interface SourcePixelCache {
  readonly layers: ReadonlyMap<string, ReadbackPixels>;
  readonly masks: ReadonlyMap<string, ReadbackPixels>;
  readonly encodePixels: (pixels: ReadbackPixels) => Promise<Uint8Array>;
}

/** Reads every source layer and mask once asynchronously and caches its worker PNG encode across sizes. */
export async function readSourcePixelCache(
  compositor: Compositor,
  document: Document,
  tabId: string,
  signal?: AbortSignal,
): Promise<SourcePixelCache> {
  const settled = await settleMissingMasks({
    document,
    tabId,
    masks: compositor,
    isCurrent: () => useEditorStore.getState().document === document,
  });
  if (settled.unreadable.length > 0) throw new Error('A layer mask could not be read.');
  const layers = new Map<string, ReadbackPixels>();
  const masks = new Map<string, ReadbackPixels>();
  for (const layer of settled.document.layers) {
    if (signal?.aborted) break;
    const picture = layer.type === 'raster' ? await compositor.readLayerPixelsSrgbAsync(layer, signal) : null;
    if (signal?.aborted) break;
    if (picture) layers.set(layer.id, picture);
    const mask = layer.hasMask ? await compositor.readMaskPixelsSrgbAsync(layer, signal) : null;
    if (signal?.aborted) break;
    if (mask) masks.set(layer.id, mask);
    if ((picture || !hasOwnPicture(layer)) && (mask || !layer.hasMask)) {
      rememberPrints(compositor, layer.id, {
        picture: hasOwnPicture(layer) && picture ? printPicture(picture) : '',
        mask: mask ? printMask(mask) : '',
      });
    }
  }
  const encoded = new WeakMap<ReadbackPixels, Promise<Uint8Array>>();
  const encodePixels = (pixels: ReadbackPixels): Promise<Uint8Array> => {
    let pending = encoded.get(pixels);
    if (!pending) {
      pending = encodeExactPngInWorker(pixels);
      encoded.set(pixels, pending);
    }
    return pending;
  };
  return { layers, masks, encodePixels };
}

/** The open picture, looked at once: what each layer shows, and what the ground is like. */
export interface PictureInHand {
  readonly document: Document;
  readonly boxOf: (layer: Layer) => ContentBox | null;
  /** The ground is a photo, so covering a new shape cuts some of it off; an even or graded one is simply made larger. */
  readonly photoGround: boolean;
  /** Where a person is not asked. */
  readonly startFit: GroundFit;
  /** What the picture is like along its edges, for room around it; null when that is see-through. */
  readonly edge: Rgb | null;
  /** The photo under everything, for words that have to keep clear of what is in it. */
  readonly look: GroundLook | null;
  /** Box around the heads found on the photo ground, in document pixels; null when none found or not a photo ground. */
  readonly keep: ContentBox | null;
  /** Individual significant heads, largest first, so a narrow size keeps the largest ones when all cannot fit together. */
  readonly heads: readonly ContentBox[];
  /** Sideways subject focus (0 to 1) when no face was found on a photo ground; vertical stays centered. */
  readonly subjectX: number | null;
  /** Ground layer ids of `document`, so Update Sizes can read where an existing size already placed the photo. */
  readonly groundIds: ReadonlySet<string>;
  /** Set only when face lookup outlasted the opening wait; resolves to the final hand once ready. */
  readonly settle?: Promise<PictureInHand>;
}

/** Head padding on top of `findPrivateFaces`'s padded face box (measured on portraits so hair and chin stay inside Banner and Story). */
const HEAD_ABOVE = 0.19;
const HEAD_BELOW = 0.02;
const HEAD_SIDE = 0.44;
/** 440 px runs the 5 overlapping tiles (1 full + 2×2) in `findPrivateFaces`, catching secondary faces in groups without triggering the 17-tile 480+ px pass. */
const FACE_EDGE = 440;

/** Expands one detected face box to cover hair, ears and chin, clipped to the photo's edges. */
export function headFromFace(rect: ContentBox, frame: FrameSize): ContentBox {
  const x0 = Math.max(0, rect.x - rect.w * HEAD_SIDE);
  const y0 = Math.max(0, rect.y - rect.h * HEAD_ABOVE);
  const x1 = Math.min(frame.width, rect.x + rect.w + rect.w * HEAD_SIDE);
  const y1 = Math.min(frame.height, rect.y + rect.h + rect.h * HEAD_BELOW);
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** Filters out faces lower than a third of the largest and returns head boxes ordered largest first. */
export function headsFromFaces(faces: readonly { readonly rect: ContentBox }[], frame: FrameSize): ContentBox[] {
  if (faces.length === 0) return [];
  const largest = Math.max(...faces.map(({ rect }) => rect.h));
  return faces
    .filter(({ rect }) => rect.h >= largest / 3)
    .sort((a, b) => b.rect.h - a.rect.h || b.rect.w * b.rect.h - a.rect.w * a.rect.h)
    .map(({ rect }) => headFromFace(rect, frame));
}

/** Box around all heads when they fit together in `target`; otherwise the largest heads that fit together. */
export function keepForTarget(heads: readonly ContentBox[], from: FrameSize, to: FrameSize, fit: GroundFit): ContentBox | null {
  if (heads.length === 0) return null;
  if (heads.length === 1 || fit !== 'cover') return unionBox(heads);
  const all = unionBox(heads)!;
  const scale = Math.max(to.width / from.width, to.height / from.height);
  const visW = to.width / scale, visH = to.height / scale;
  const fits = (box: ContentBox) => box.w <= visW + 1e-3 && box.h <= visH + 1e-3;
  if (fits(all)) return all;
  let chosen = heads[0]!;
  for (let i = 1; i < heads.length; i += 1) {
    const next = unionBox([chosen, heads[i]!])!;
    if (fits(next)) chosen = next;
  }
  return chosen;
}

const targetKeep = (picture: PictureInHand, target: FrameSize, fit: GroundFit): ContentBox | null =>
  picture.heads.length > 0 ? keepForTarget(picture.heads, picture.document, target, fit) : picture.keep;

/** Covering share for `target`, used to check whether a preview card needs redrawing or an existing size already sits here. */
export function placementShare(picture: PictureInHand, target: FrameSize, fit: GroundFit): number {
  if (fit !== 'cover') return 0.5;
  const keep = targetKeep(picture, target, fit);
  if (keep) return shareToKeep(picture.document, target, keep);
  return !picture.look && picture.subjectX !== null ? shareForSubjectX(picture.subjectX, picture.document, target) : 0.5;
}

/**
 * Placement for Update Sizes: keeps a pre-change (or manually moved) size from jumping by checking where its own
 * photo ground layer already lies. Passes `keep`/`subjectX` when the size already sits there, holds `keep` with words,
 * has no ground layer yet, or is replacing the ground photo with one of different source dimensions.
 */
export function placementForExistingSize(
  picture: PictureInHand,
  fromLink: SizeLink,
  size: Document,
  fit: GroundFit,
): { readonly keep: ContentBox | null; readonly subjectX: number | null } {
  if (fit !== 'cover' || !picture.photoGround) return { keep: null, subjectX: null };
  const keep = targetKeep(picture, size, fit);
  const subjectX = keep || picture.look ? null : picture.subjectX;
  if (!keep && subjectX === null) return { keep: null, subjectX: null };
  let fromGround: Layer | undefined;
  for (let i = picture.document.layers.length - 1; i >= 0; i -= 1) {
    const layer = picture.document.layers[i]!;
    if (layer.type !== 'raster' || !layer.visible || layer.clipToBelow || layer.text || layer.vector || !picture.groundIds.has(layer.id)) continue;
    const src = layerSourceSize(layer);
    if (src.w > 1 || src.h > 1) { fromGround = layer; break; }
  }
  if (!fromGround) return { keep: null, subjectX: null };
  const toGround = size.sizeLink
    ? size.layers.find((layer) => layer.type === 'raster' && layerKey(size.sizeLink!, layer.id) === layerKey(fromLink, fromGround.id))
    : undefined;
  if (!toGround) return { keep, subjectX };
  const fromSrc = layerSourceSize(fromGround), toSrc = layerSourceSize(toGround);
  // Replacing the ground photo with different source dimensions refits it via the rule in `sizeWithNews`.
  if (fromSrc.w !== toSrc.w || fromSrc.h !== toSrc.h) return { keep, subjectX };
  if (fromGround.quad || toGround.quad || Math.abs(toGround.rotation - fromGround.rotation) >= 1e-3) {
    return { keep: null, subjectX: null };
  }
  const scale = Math.max(size.width / picture.document.width, size.height / picture.document.height);
  const expectedW = fromGround.size.w * scale, expectedH = fromGround.size.h * scale;
  if (
    Math.abs(toGround.size.w - expectedW) > Math.max(2, expectedW * 0.01)
    || Math.abs(toGround.size.h - expectedH) > Math.max(2, expectedH * 0.01)
  ) {
    return { keep: null, subjectX: null };
  }
  const vertical = picture.document.height * scale - size.height > picture.document.width * scale - size.width;
  const spare = vertical ? size.height - picture.document.height * scale : size.width - picture.document.width * scale;
  if (Math.abs(spare) > 0.5) {
    const shift = vertical ? toGround.offset.y - scale * fromGround.offset.y : toGround.offset.x - scale * fromGround.offset.x;
    const existingAt = shift / spare;
    if (existingAt < -0.02 || existingAt > 1.02) return { keep: null, subjectX: null };
    const wantedAt = keep ? shareToKeep(picture.document, size, keep) : shareForSubjectX(subjectX!, picture.document, size);
    if (Math.abs(existingAt - wantedAt) > 0.02) {
      if (picture.look && keep) {
        const span = vertical ? picture.document.height : picture.document.width;
        const vis = (vertical ? size.height : size.width) / scale;
        const start = existingAt * (span - vis);
        const lo = vertical ? keep.y : keep.x;
        const hi = vertical ? keep.y + keep.h : keep.x + keep.w;
        const tol = Math.max(2, span * 0.005);
        if (lo >= start - tol && hi <= start + vis + tol) return { keep, subjectX };
      }
      return { keep: null, subjectX: null };
    }
  }
  return { keep, subjectX };
}

type FaceWorkerModule = typeof import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');

async function findHeadsOnDevice(
  sample: Pixels,
  frame: FrameSize,
  signal: AbortSignal,
  clientModule?: Promise<FaceWorkerModule | null>,
): Promise<ContentBox[]> {
  if (signal.aborted || typeof Worker === 'undefined') return [];
  try {
    const client = clientModule ? await clientModule : await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    if (signal.aborted || !client) return [];
    const shrunk = averageSample(sample, FACE_EDGE);
    const rgba = shrunk.data instanceof Uint8Array ? shrunk.data : Uint8Array.from(shrunk.data);
    const faces = await client.runFindPrivateFacesWorker({ width: shrunk.width, height: shrunk.height, rgba }, frame.width, frame.height, signal);
    return signal.aborted ? [] : headsFromFaces(faces, frame);
  } catch {
    return [];
  }
}

async function findCalmFindingsOnDevice(
  sample: Pixels,
  frame: FrameSize,
  documentId: string,
  signal: AbortSignal,
  clientModule?: Promise<FaceWorkerModule | null>,
): Promise<{ readonly heads: ContentBox[]; readonly findings: PhotoFindings }> {
  if (signal.aborted || typeof Worker === 'undefined') return { heads: [], findings: {} };
  try {
    const shrunk = averageSample(sample, FACE_EDGE);
    const findings = await findPhotoSubjectAndFaces(shrunk, frame, documentId, signal, {
      clientModule,
      fallbackFacesWhenNoCutout: true,
      includeFaceMaskBox: true,
    });
    if (signal.aborted) return { heads: [], findings: {} };
    const heads = headsFromFaces((findings.faces ?? []).map((rect) => ({ rect })), frame);
    return { heads, findings };
  } catch {
    return { heads: [], findings: {} };
  }
}

export interface LookAtPictureOptions {
  /** Wait at most this long (ms) for on-device face lookup before returning the initial hand with `settle`. */
  readonly waitFacesMs?: number;
}

type Pixels = { readonly width: number; readonly height: number; readonly data: ArrayLike<number> };
/** Fine enough to place a cut-out by, and small enough to be read at once. */
const LOOK_EDGE = 512;
const GROUND_EDGE = 48;
/** Fine enough to find a plate by, and coarse enough that the grain of a table is even. */
const PHOTO_EDGE = 96;
/** A small copy of a document. */
export function readSmall(compositor: Compositor, document: Document, edge: number, signal: AbortSignal, averaged = false) {
  return signal.aborted ? Promise.resolve(null) : compositor.captureCompositeSampleAsync(document, edge, signal, undefined, averaged);
}

function shownBox({ data, height, width }: Pixels, document: FrameSize): ContentBox | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3]! < 16) continue;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
  }
  const across = document.width / width, down = document.height / height;
  return x1 < 0 ? null : { x: x0 * across, y: y0 * down, w: (x1 - x0 + 1) * across, h: (y1 - y0 + 1) * down };
}

/** One color, or colors that run evenly into one another: no line or patch that stretching would show. */
export function isSmooth({ data, height, width }: Pixels): boolean {
  const step = 2;
  let bent = 0, seen = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      if (data[at + 3]! < 250) return false;
      for (const [room, by] of [[x >= step && x < width - step, step * 4], [y >= step && y < height - step, step * width * 4]] as const) {
        if (!room) continue;
        seen += 1;
        if ([0, 1, 2].some((channel) => Math.abs(data[at + channel - by]! + data[at + channel + by]! - 2 * data[at + channel]!) > 9)) bent += 1;
      }
    }
  }
  return bent <= seen * 0.01;
}

const onlyLayers = (document: Document, shows: (layer: Layer) => boolean): Document => ({
  ...document, selection: null, layers: document.layers.map((layer) => (layer.type !== 'raster' || shows(layer) || !layer.visible ? layer : { ...layer, visible: false })),
});

function edgesOf(sample: Pixels): Rgb | null {
  const bands = FRAME_SIDES.map((side) => {
    const band = edgeBand(sample, side);
    const pixels = new Uint8Array(band.w * band.h * 4);
    for (let y = 0; y < band.h; y += 1) {
      for (let x = 0; x < band.w * 4; x += 1) pixels[y * band.w * 4 + x] = sample.data[((band.y + y) * sample.width + band.x) * 4 + x]!;
    }
    return pixels;
  });
  return edgeColor(bands);
}

/** Whether the photo ends in this one color almost everywhere, as a product on white does. */
function evenEdges({ data, height, width }: Pixels, color: Rgb): boolean {
  let near = 0, seen = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += y === 0 || y === height - 1 ? 1 : Math.max(1, width - 1)) {
      const at = (y * width + x) * 4;
      seen += 1;
      if (color.every((value, channel) => Math.abs(data[at + channel]! - value) <= 6)) near += 1;
    }
  }
  return near >= seen * 0.95;
}

/** How much of each cell something stands in front of: a cut-out by what it shows, a Put Behind mask by what it hides. */
function coverage({ data, height, width }: Pixels, cells: FrameSize, shows: boolean, before: Float32Array | null): Float32Array {
  return Float32Array.from({ length: cells.width * cells.height }, (_, cell) => {
    const x = cell % cells.width, y = Math.floor(cell / cells.width);
    let sum = 0;
    for (let at = 0; at < 9; at += 1) {
      const u = Math.floor((x + (at % 3 + 0.5) / 3) * width / cells.width), v = Math.floor((y + (Math.floor(at / 3) + 0.5) / 3) * height / cells.height);
      sum += shows ? data[(v * width + u) * 4 + 3]! : 255 - data[(v * width + u) * 4]!;
    }
    return Math.max(sum / 9 / 255, before?.[cell] ?? 0);
  });
}

/** Box-averages a sample down to at most `edge` on its long side so `isSmooth` needs no second GPU readback on bare photos. */
function averageSample({ data, height, width }: Pixels, edge: number): Pixels {
  const long = Math.max(width, height);
  if (long <= edge) return { data, height, width };
  const scale = edge / long;
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const y0 = Math.floor((y * height) / h), y1 = Math.min(height, Math.max(y0 + 1, Math.floor(((y + 1) * height) / h)));
    for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor((x * width) / w), x1 = Math.min(width, Math.max(x0 + 1, Math.floor(((x + 1) * width) / w)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        const row = sy * width;
        for (let sx = x0; sx < x1; sx += 1) {
          const at = (row + sx) * 4;
          r += data[at]!; g += data[at + 1]!; b += data[at + 2]!; a += data[at + 3]!; n += 1;
        }
      }
      const dst = (y * w + x) * 4;
      out[dst] = Math.round(r / n); out[dst + 1] = Math.round(g / n); out[dst + 2] = Math.round(b / n); out[dst + 3] = Math.round(a / n);
    }
  }
  return { width: w, height: h, data: out };
}

export async function lookAtPicture(
  compositor: Compositor,
  document: Document,
  signal: AbortSignal,
  options?: LookAtPictureOptions,
): Promise<PictureInHand | null> {
  const sample = (shown: Document, edge: number, averaged = false) => readSmall(compositor, shown, edge, signal, averaged);
  // A mask hides part of its layer, so what is left is measured from the picture itself.
  const measured = new Map<string, ContentBox | null>();
  for (const layer of document.layers) {
    if (layer.type !== 'raster' || !layer.hasMask || layer.maskEnabled === false || layer.clipToBelow || !layer.visible) continue;
    const pixels = await sample(onlyLayers(document, ({ id }) => id === layer.id), LOOK_EDGE);
    // Placed by a box that is not its own, a cut-out would lie beside or on the words.
    if (signal.aborted || !pixels) return null;
    measured.set(layer.id, shownBox(pixels, document));
  }
  const boxOf = (layer: Layer) => (measured.has(layer.id) ? measured.get(layer.id)! : layerContentBounds(layer));
  const collage = planCollage(document, document);
  const { bare, front, ground } = collage ?? planAnotherSize(document, document, 'cover', boxOf);
  const needsGround = !collage && ground.size > 0;
  const groundOnly = document.layers.every((layer) => layer.type !== 'raster' || !layer.visible || ground.has(layer.id));
  const maybePhoto = needsGround && document.layers.some((layer) => ground.has(layer.id) && (layer.sourceSize.w > 1 || layer.sourceSize.h > 1));
  // Preload the worker client beside the initial GPU readback so photo grounds do not pay the import serially.
  const workerClient = maybePhoto && typeof Worker !== 'undefined'
    ? import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient').catch(() => null)
    : undefined;
  const [separateGround, all] = await Promise.all([
    needsGround && !groundOnly ? sample(onlyLayers(document, ({ id }) => ground.has(id)), GROUND_EDGE, true) : Promise.resolve(null),
    sample(document, LOOK_EDGE),
  ]);
  if (signal.aborted || !all || (needsGround && !groundOnly && !separateGround)) return null;
  const groundPixels = needsGround ? (separateGround ?? averageSample(all, GROUND_EDGE)) : null;
  const photoGround = needsGround && !(groundPixels && isSmooth(groundPixels));
  const edge = edgesOf(all);

  let facesTask: Promise<ContentBox[]> | null = null;
  let findingsTask: Promise<{ readonly heads: ContentBox[]; readonly findings: PhotoFindings }> | null = null;
  let baseCalm: CalmMap | null = null;
  let foundSubjectX: number | null = null;
  if (photoGround) {
    const groundSample = groundOnly ? all : await sample(onlyLayers(document, ({ id }) => ground.has(id)), LOOK_EDGE);
    if (signal.aborted) return null;
    if (groundSample) {
      foundSubjectX = detectMainSubjectFocus(groundSample).x;
      if (!bare) {
        baseCalm = readCalmMap(groundSample, document);
        findingsTask = findCalmFindingsOnDevice(groundSample, document, document.id, signal, workerClient);
      } else {
        // Starts in the worker beside the remaining reads so the window does not wait on them sequentially.
        facesTask = findHeadsOnDevice(groundSample, document, signal, workerClient);
      }
    }
  }

  const photo = photoGround && !bare ? await sample(onlyLayers(document, ({ id }) => ground.has(id)), PHOTO_EDGE, true) : null;
  if (signal.aborted || (photoGround && !bare && !photo)) return null;
  let standing: Float32Array | null = null;
  for (const layer of photo ? document.layers.filter(({ id }) => front.has(id)) : []) {
    const pixels = layer.type === 'raster' ? await sample(onlyLayers(document, ({ id }) => id === layer.id), PHOTO_EDGE, true) : compositor.readMaskPixelsSrgb(layer);
    if (signal.aborted) return null;
    if (pixels) standing = coverage(pixels, photo!, layer.type === 'raster', standing);
  }
  const startFit: GroundFit = !photoGround ? 'stretch' : bare && edge && evenEdges(all, edge) ? 'whole' : 'cover';
  const makeHand = (heads: readonly ContentBox[], subjectX: number | null, calm: CalmMap | null, settle?: Promise<PictureInHand>): PictureInHand => {
    const keep = unionBox(heads);
    const offCenter = subjectX !== null && Math.abs(subjectX - 0.5) > SUBJECT_CENTER_DEADBAND ? subjectX : null;
    const look = photo ? { width: photo.width, height: photo.height, data: photo.data, front: standing, edge, calm } : null;
    return { document, boxOf, photoGround, edge, look, keep, heads, subjectX: keep || look ? null : offCenter, groundIds: ground, startFit, ...(settle ? { settle } : {}) };
  };
  if (!facesTask && !findingsTask) return makeHand([], null, baseCalm);

  const combinedTask = findingsTask
    ? findingsTask.then(({ findings, heads }) => ({ heads, calm: baseCalm ? withFindings(baseCalm, findings) : null }))
    : facesTask!.then((heads) => ({ heads, calm: baseCalm }));

  if (options?.waitFacesMs !== undefined) {
    const settled = () => combinedTask.then(({ calm, heads }) => makeHand(heads, foundSubjectX, calm));
    if (startFit === 'whole' || options.waitFacesMs <= 0) return makeHand([], null, baseCalm, settled());
    const TIMEOUT = Symbol('faces-timeout');
    let timer: ReturnType<typeof setTimeout> | null = null;
    const wait = new Promise<typeof TIMEOUT>((resolve) => { timer = setTimeout(() => resolve(TIMEOUT), options.waitFacesMs); });
    const first = await Promise.race([combinedTask, wait]);
    if (timer !== null) clearTimeout(timer);
    if (signal.aborted) return null;
    if (first !== TIMEOUT) return makeHand(first.heads, foundSubjectX, first.calm);
    return makeHand([], null, baseCalm, settled());
  }

  const done = await combinedTask;
  if (signal.aborted) return null;
  return makeHand(done.heads, foundSubjectX, done.calm);
}

export interface InAnotherSize { readonly document: Document; readonly plan: AnotherSizePlan; readonly fill: Rgb | null }

export function pictureInSize(picture: PictureInHand, target: FrameSize, fit: GroundFit): InAnotherSize {
  const { boxOf, document, edge, look, subjectX } = picture;
  const keep = targetKeep(picture, target, fit);
  const plan = planAnotherSize(document, target, fit, boxOf, look, keep, keep ? null : subjectX);
  const placed = documentInAnotherSize(document, target, plan);
  const styled = restyleWordsForAnotherSize(placed, plan.maps, plan.ground, look?.calm);
  return { document: styled, plan, fill: plan.needsFill ? edge : null };
}

/** The same for a look at it: the masks that lie on the whole canvas are drawn where the file will have them. */
export function previewInSize({ document: source }: PictureInHand, { document, plan }: InAnotherSize): Document {
  const originals = new Map(source.layers.map((layer) => [layer.id, layer]));
  const across = source.width / document.width, down = source.height / document.height;
  return { ...document, layers: document.layers.map((layer) => {
    const before = originals.get(layer.id), map = plan.maps.get(layer.id);
    if (layer.type === 'raster' || !layer.hasMask || !before || !map) return layer;
    // Such a mask is read in the pixels it was made in, stretched over the canvas.
    const placed = mappedMaskLayer(before, { ...map, a: map.a * across, d: map.d * down, e: map.e * across, f: map.f * down });
    return placed ? { ...placed, effects: layer.effects, styles: layer.styles } : layer;
  }) };
}

/** Renders `made` at preview size, redrawing rounded photo frames so their corners stay circular in the cards too. */
export async function readPreviewPixels(compositor: Compositor, picture: PictureInHand, made: InAnotherSize, signal: AbortSignal): Promise<ReadbackPixels | null> {
  if (signal.aborted) return null;
  const base = previewInSize(picture, made);
  const originals = new Map(picture.document.layers.map((layer) => [layer.id, layer]));
  const cornerScale = Math.min(base.width, base.height) / Math.min(picture.document.width, picture.document.height);
  const temporary: string[] = [];
  try {
    const layers = base.layers.map((layer) => {
      const before = originals.get(layer.id), map = made.plan.maps.get(layer.id);
      const reinkedText = Boolean(before?.text && layer.text && layer.text.color !== before.text.color);
      const needsFrameRedraw = Boolean(before && map && isPhotoFrame(before) && Math.abs(map.a - map.d) > 1e-3 * Math.max(map.a, map.d) && (photoFrameRadius(before) ?? 0) > 0);
      if (!before || !map || (!needsFrameRedraw && !reinkedText)) return layer;
      const again = redrawn(before, layer, map, compositor.caps.maxTextureSize, cornerScale);
      if (!again) {
        if (reinkedText && before.text && layer.text) {
          const reverted = { ...layer.text, color: before.text.color };
          const scale = Math.sqrt((layer.size.w * layer.size.h) / Math.max(1, layerSourceSize(layer).w * layerSourceSize(layer).h));
          return { ...layer, text: reverted, styles: refitReadableText(layer.styles, layer.text, reverted, scale) };
        }
        return layer;
      }
      const id = createId('preview-frame');
      const pixels = again.pixels();
      temporary.push(id);
      compositor.uploadPixelsToLayer(id, pixels.width, pixels.height, pixels.data);
      return { ...again.layer, id };
    });
    return await readSmall(compositor, temporary.length > 0 ? { ...base, layers } : base, Math.max(base.width, base.height), signal);
  } finally {
    for (const id of temporary) compositor.disposeLayerResource(id);
  }
}

/** A shape's outline at the size it is drawn at, and `x`, `y` further in, so its edges are clean rather than stretched pixels. */
function vectorAt(content: VectorContent, across: number, down: number, x: number, y: number): VectorContent | null {
  const even = Math.abs(across - down) <= 1e-3 * across;
  if (!even && content.shapes.some(({ stroke }) => stroke.enabled && stroke.width > 0)) return null;
  const at = <P extends { x: number; y: number }>(point: P): P => ({ ...point, x: point.x * across + x, y: point.y * down + y });
  return { ...content, shapes: content.shapes.map((shape) => ({
    ...shape,
    path: { ...shape.path, subpaths: shape.path.subpaths.map((subpath) => ({ ...subpath, anchors: subpath.anchors.map((anchor) => ({
      ...at(anchor), ...(anchor.hIn ? { hIn: at(anchor.hIn) } : {}), ...(anchor.hOut ? { hOut: at(anchor.hOut) } : {}),
    })) })) },
    stroke: { ...shape.stroke, width: shape.stroke.width * across,
      ...(shape.stroke.dash ? { dash: { pattern: shape.stroke.dash.pattern.map((step) => step * across), offset: shape.stroke.dash.offset * across } } : {}) },
  })) };
}

/** A rounded photo frame keeps circular corners instead of oval ones when its sides scale differently. */
function frameVectorAt(before: Layer, across: number, down: number, x: number, y: number, scale: number): VectorContent | null {
  const radius = isPhotoFrame(before) ? photoFrameRadius(before) : null;
  const shape = before.vector?.shapes[0];
  const rect = radius && radius > 0 && shape && !(shape.stroke.enabled && shape.stroke.width > 0) ? roundedRectOf(shape.path) : null;
  if (!rect || !shape || !radius) return null;
  const box = { x: rect.x * across + x, y: rect.y * down + y, w: rect.w * across, h: rect.h * down, radius: 0 };
  return { ...before.vector!, shapes: [{ ...shape, path: rectPathWithRadius(box, radius * scale) }] };
}

export interface Redrawn { readonly layer: Layer; readonly pixels: () => { width: number; height: number; data: Uint8Array } }

/** Text and shapes drawn again for their new size; null for one that can only be stretched. */
export function redrawn(before: Layer, after: Layer, map: LayerSetMap, max: number, cornerScale?: number): Redrawn | null {
  if (before.text && map.a === map.d && (map.a !== 1 || (after.text && after.text.color !== before.text.color))) {
    const sourceText = after.text && after.text.color !== before.text.color ? { ...before.text, color: after.text.color } : before.text;
    const plan = planUniformTextScale({ ...before, text: sourceText, locked: false }, map.a, mapPoint(map, layerDocumentCorners(before)[0]), true);
    if (!plan || plan.sourceSize.w > max || plan.sourceSize.h > max) return null;
    const { w: width, h: height } = plan.sourceSize;
    return { layer: { ...after, ...plan }, pixels: () => ({ width, height, data: renderTextToPixels(plan.text, width, height) }) };
  }
  if (!before.vector || before.hasMask || before.quad || before.rotation) return null;
  const source = layerSourceSize(before);
  // Laid on whole pixels: a layer between two would blur an edge that falls on one.
  const x = Math.floor(after.offset.x), y = Math.floor(after.offset.y), inX = after.offset.x - x, inY = after.offset.y - y;
  const width = Math.ceil(inX + after.size.w), height = Math.ceil(inY + after.size.h);
  if (width < 1 || height < 1 || width > max || height > max) return null;
  const across = after.size.w / source.w, down = after.size.h / source.h;
  const radiusScale = Math.abs(map.a - map.d) <= 1e-9 ? map.a : cornerScale ?? Math.min(map.a, map.d);
  const vector = frameVectorAt(before, across, down, inX, inY, radiusScale) ?? vectorAt(before.vector, across, down, inX, inY);
  return vector && {
    layer: { ...after, vector, offset: { x, y }, sourceSize: { w: width, h: height }, size: { w: width, h: height } },
    pixels: () => ({ width, height, data: new Uint8Array(renderVectorToPixels(vector, width, height)) }),
  };
}

/**
 * A canvas-wide mask carried along with the picture from where it lay on the canvas `from`, moved or turned there or not.
 * Past the old canvas it goes on as it was at that edge, as the preview has it.
 */
export function movedMask({ data, height, width }: Pixels, layer: Layer, map: LayerSetMap, from: FrameSize, target: FrameSize) {
  const placed = maskGeometry(layer);
  const [origin, right, down] = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }].map((point) => documentToSourcePoint(placed, point)) as [Point, Point, Point];
  const next = new Uint8Array(target.width * target.height * 4);
  const at = (column: number, row: number) => data[(row * width + column) * 4]!;
  for (let y = 0; y < target.height; y += 1) {
    const inY = Math.min(from.height - 0.5, Math.max(0.5, (y + 0.5 - map.f) / map.d));
    for (let x = 0; x < target.width; x += 1) {
      const inX = Math.min(from.width - 0.5, Math.max(0.5, (x + 0.5 - map.e) / map.a));
      const across = origin.x + (right.x - origin.x) * inX + (down.x - origin.x) * inY, far = origin.y + (right.y - origin.y) * inX + (down.y - origin.y) * inY;
      const to = (y * target.width + x) * 4;
      next[to + 3] = 255;
      if (across < 0 || far < 0 || across >= width || far >= height) continue;
      const u = Math.min(width - 1, Math.max(0, across - 0.5)), left = Math.floor(u), side = Math.min(width - 1, left + 1);
      const v = Math.min(height - 1, Math.max(0, far - 0.5)), top = Math.floor(v), foot = Math.min(height - 1, top + 1);
      const upper = at(left, top) + (at(side, top) - at(left, top)) * (u - left), lower = at(left, foot) + (at(side, foot) - at(left, foot)) * (u - left);
      next[to] = next[to + 1] = next[to + 2] = Math.round(upper + (lower - upper) * (v - top));
    }
  }
  return { width: target.width, height: target.height, data: next };
}

/** The picture in one size, as the project file its tab opens from, tied to the one it is made `from`. Everything is read now, while the picture is the open one. */
export async function fileInSize(
  compositor: Compositor,
  tabId: string,
  picture: PictureInHand,
  target: FrameSize & { readonly dpi?: number },
  fit: GroundFit,
  name: string,
  from: SizeInHand,
  cache?: SourcePixelCache,
): Promise<File> {
  const isCurrent = () => useEditorStore.getState().document === picture.document;
  const settled = await settleMissingMasks({ document: picture.document, tabId, masks: compositor, isCurrent });
  if (settled.unreadable.length > 0) throw new Error('A layer mask could not be read.');
  const source = settled.document;
  const made = pictureInSize({ ...picture, document: source }, target, fit);
  const drawn = new Map<string, Redrawn>();
  const originals = new Map(source.layers.map((layer) => [layer.id, layer]));
  const cornerScale = Math.min(target.width, target.height) / Math.min(source.width, source.height);
  let layers = made.document.layers.map((layer) => {
    const before = originals.get(layer.id), map = made.plan.maps.get(layer.id);
    const again = before && map ? redrawn(before, layer, map, compositor.caps.maxTextureSize, cornerScale) : null;
    if (again) {
      drawn.set(layer.id, again);
      return again.layer;
    }
    if (before?.text && layer.text && layer.text.color !== before.text.color) {
      const reverted = { ...layer.text, color: before.text.color };
      const scale = Math.sqrt((layer.size.w * layer.size.h) / Math.max(1, layerSourceSize(layer).w * layerSourceSize(layer).h));
      return { ...layer, text: reverted, styles: refitReadableText(layer.styles, layer.text, reverted, scale) };
    }
    return layer;
  });
  const { fill } = made;
  const ground = fill ? createRasterLayer({ name: CANVAS_FILL_LAYER_NAME, locked: true, width: target.width, height: target.height, sourceSize: { w: 1, h: 1 } }) : null;
  if (ground) layers = [ground, ...layers];
  const { readLayerDeepPixels, ...deep } = deepSaveOptions(compositor, source, () => undefined);
  const own = (layer: Layer) => layer.id === ground?.id || drawn.has(layer.id);
  const moved = new Map(layers.flatMap((layer) => {
    const before = originals.get(layer.id), map = made.plan.maps.get(layer.id);
    const mask = before && map && layer.hasMask && layer.type !== 'raster'
      ? (cache?.masks.get(layer.id) ?? compositor.readMaskPixelsSrgb(layer))
      : null;
    return mask ? [[layer.id, movedMask(mask, before!, map!, source, target)] as const] : [];
  }));
  const link: SizeLink = { family: from.link.family, size: createId('size'), fit, keys: from.link.keys, layers: {} };
  const here: SizeInHand = { document: made.document, link, pixels: (layer) => {
    const known = from.pixels(originals.get(layer.id)!), mask = moved.get(layer.id);
    return known && { picture: known.picture, mask: mask ? printMask(mask) : known.mask };
  } };
  const agreed = Object.fromEntries(layers.map((layer) => [layerKey(link, layer.id),
    layer.id === ground?.id ? { by: link.size, parts: {}, alone: true as const } : agreedInAll(from, originals.get(layer.id)!, here, layer)]));
  const archive = await createGimpshopArchive({
    document: { ...made.document, name, layers, sizeLink: { ...link, layers: agreed }, ...(target.dpi ? { dpi: target.dpi } : {}) },
    viewport: { ...useEditorStore.getState().viewport, fit: true },
    readLayerPixels: (layer) => (layer.id === ground?.id ? { width: 1, height: 1, data: Uint8Array.of(...fill!, 255) }
      : drawn.get(layer.id)?.pixels() ?? cache?.layers.get(layer.id) ?? compositor.readLayerPixelsSrgb(layer)),
    readMaskPixels: (layer) => moved.get(layer.id) ?? cache?.masks.get(layer.id) ?? compositor.readMaskPixelsSrgb(layer),
    ...(cache ? { encodePixels: cache.encodePixels } : {}),
    ...(readLayerDeepPixels ? { ...deep, readLayerDeepPixels: (layer: Layer) => (own(layer) ? null : readLayerDeepPixels(layer)) } : {}),
  });
  if (!isCurrent()) throw new Error('The picture changed while it was being copied.');
  return new File([uint8ArrayToArrayBuffer(archive)], name + PROJECT_FILE_EXTENSION, { type: 'application/x-gimpshop' });
}
