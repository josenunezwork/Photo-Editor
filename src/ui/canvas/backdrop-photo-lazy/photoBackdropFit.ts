import { matchColorLutTitle } from '@/lib/effect/effectName';
import type { CutoutEdgeTile } from '@/lib/selection/cutoutEdgeColor';
import { layersWithPhotoMask, type PhotoMaskTarget } from '@/lib/selection/photoMaskLayers';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { pruneUnreferencedLutAssets, replaceLayers, withLutAsset, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { LutAsset } from '@/model/LutAsset';
import type { Size } from '@/model/types';
import { fitted, shadowOfThing, softened, type PlaceFit, type ShadowPixels } from '@/state/slices/addFromAnotherPhoto';
import { scaleOf, spreadColors } from '@/ui/dialogs/add-from-photo-lazy/addThing';
import { grainLacking, lightCube, lightOfPlace, partOf, softnessOf, spotsIn, type Grain, type Picture, type Rect } from '@/ui/dialogs/add-from-photo-lazy/fitToPlace';
import type { OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';
import { standingShadow } from '@/ui/dialogs/add-from-photo-lazy/standingShadow';

/** Long sides matching `addThing.ts`, so light, softness and grain agree whether the thing or the background came second. */
const PHOTO = 1024, LIGHT = 256, NEAR = 512, CALM = 192;
const ROUND = 0.75, SHARP = 0.25, UNSEEN = 0.35;
/** Softness ceiling in document pixels so a very low-resolution backdrop never turns a crisp subject into soup. */
const MAX_BLUR_DOC_PX = 6;
/** Margin from the canvas bottom edge within which a cut-off subject stays grounded with no shadow. */
const BOTTOM_CUTOFF_PX = 4;
/** Minimum alpha (0..255) treated as foreground when spreading colors outward under a softness blur. */
const SPREAD_MIN_MASK = 23;
/** Tile size used when extracting changed pixels for undoable edge-spread writes. */
const TILE = 256;

const yieldSlice = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export interface PhotoBackdropOptions {
  readonly light: boolean;
  readonly softness: boolean;
  readonly grain: boolean;
  readonly shadow: boolean;
  /** Offset from centered cover placement, in document pixels. */
  readonly panX: number;
  readonly panY: number;
  /** Scale multiplier over cover placement (>= 1). */
  readonly zoom: number;
}

export const DEFAULT_PHOTO_BACKDROP_OPTIONS: PhotoBackdropOptions = {
  light: true,
  softness: true,
  grain: true,
  shadow: true,
  panX: 0,
  panY: 0,
  zoom: 1,
};

/** Measured fit before `createLutAsset` hashes the 3D LUT. */
export interface MeasuredBackdropFit {
  readonly lightCube: CubeLut3D;
  /** Blur sigma in the subject layer's own source pixels (0 for none). */
  readonly blur: number;
  readonly grain: Grain | null;
  readonly shadow: ShadowPixels | null;
}

export interface CoverPlacement extends Rect {
  readonly scale: number;
  readonly maxPanX: number;
  readonly maxPanY: number;
}

/** Clamps `(panX, panY)` so the cover-scaled background photo always fills `frame` without showing empty edges. */
export function clampBackdropPan(frame: Rect, photo: Size, panX: number, panY: number, zoom = 1): { readonly panX: number; readonly panY: number; readonly maxPanX: number; readonly maxPanY: number } {
  const safeW = Math.max(1, photo.w), safeH = Math.max(1, photo.h);
  const scale = Math.max(frame.w / safeW, frame.h / safeH) * Math.max(1, zoom);
  const w = Math.max(frame.w, Math.round(safeW * scale));
  const h = Math.max(frame.h, Math.round(safeH * scale));
  const maxPanX = Math.max(0, (w - frame.w) / 2);
  const maxPanY = Math.max(0, (h - frame.h) / 2);
  return {
    panX: Math.round(Math.max(-maxPanX, Math.min(maxPanX, panX))),
    panY: Math.round(Math.max(-maxPanY, Math.min(maxPanY, panY))),
    maxPanX,
    maxPanY,
  };
}

/** Places a background photo to fill `frame` (cover fit), centered plus clamped user pan and zoom. */
export function coverPlacement(frame: Rect, photo: Size, panX = 0, panY = 0, zoom = 1): CoverPlacement {
  const safeW = Math.max(1, photo.w), safeH = Math.max(1, photo.h);
  const baseScale = Math.max(frame.w / safeW, frame.h / safeH);
  const scale = baseScale * Math.max(1, zoom);
  const w = Math.max(frame.w, Math.round(safeW * scale));
  const h = Math.max(frame.h, Math.round(safeH * scale));
  const maxPanX = Math.max(0, (w - frame.w) / 2);
  const maxPanY = Math.max(0, (h - frame.h) / 2);
  const clampedX = Math.max(-maxPanX, Math.min(maxPanX, panX));
  const clampedY = Math.max(-maxPanY, Math.min(maxPanY, panY));
  const x = Math.round(frame.x + (frame.w - w) / 2 + clampedX);
  const y = Math.round(frame.y + (frame.h - h) / 2 + clampedY);
  return { x, y, w, h, scale, maxPanX, maxPanY };
}

/** Frame the background photo fills: the photo's own frame when lying on another picture, else the whole canvas. */
export function backdropFrameRect(document: Pick<Document, 'width' | 'height'>, target?: Pick<PhotoMaskTarget, 'frame'>): Rect {
  const frame = target?.frame;
  if (!frame) return { x: 0, y: 0, w: document.width, h: document.height };
  return { x: frame.offset.x, y: frame.offset.y, w: frame.size.w, h: frame.size.h };
}

/** Tight bounding box of opaque pixels (`alpha > 127`) in document coordinates. */
export function subjectDocumentBox(picture: Picture, canvas: Size): Rect | null {
  const { data, height, width } = picture;
  let left = width, right = 0, top = height, bottom = 0;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3]! > 127) {
        if (x < left) left = x;
        if (x + 1 > right) right = x + 1;
        if (y < top) top = y;
        if (y + 1 > bottom) bottom = y + 1;
      }
    }
  }
  if (right <= left || bottom <= top) return null;
  const sx = canvas.w / width, sy = canvas.h / height;
  return { x: left * sx, y: top * sy, w: (right - left) * sx, h: (bottom - top) * sy };
}

function clampRect(rect: Rect, width: number, height: number): Rect {
  const x = Math.max(0, Math.min(width - 1, rect.x));
  const y = Math.max(0, Math.min(height - 1, rect.y));
  const w = Math.max(1, Math.min(width - x, rect.w));
  const h = Math.max(1, Math.min(height - y, rect.h));
  return { x, y, w, h };
}

/** Identity document-grid layer for `standingShadow`, because `thingWhole` is already captured in document coordinates. */
function documentGridLayer(layer: Layer, canvas: Size): Layer {
  return {
    ...layer,
    offset: { x: 0, y: 0 },
    size: { w: canvas.w, h: canvas.h },
    sourceSize: { w: canvas.w, h: canvas.h },
    rotation: 0,
    quad: undefined,
  };
}

function backgroundSquarePlan(bgSize: Size, bgRect: Rect, cxDoc: number, cyDoc: number, sideDoc: number) {
  const docToBgX = bgSize.w / Math.max(1, bgRect.w);
  const docToBgY = bgSize.h / Math.max(1, bgRect.h);
  const bgScale = Math.sqrt((bgRect.w * bgRect.h) / Math.max(1, bgSize.w * bgSize.h));
  const wBg = Math.min(bgSize.w, sideDoc * docToBgX);
  const hBg = Math.min(bgSize.h, sideDoc * docToBgY);
  const left = Math.max(0, Math.min(bgSize.w - wBg, (cxDoc - bgRect.x) * docToBgX - wBg / 2));
  const top = Math.max(0, Math.min(bgSize.h - hBg, (cyDoc - bgRect.y) * docToBgY - hBg / 2));
  const box = clampRect({ x: Math.floor(left), y: Math.floor(top), w: Math.max(1, Math.round(wBg)), h: Math.max(1, Math.round(hBg)) }, bgSize.w, bgSize.h);
  const scale = bgScale < 1 ? bgScale : 1;
  return {
    box,
    scale,
    outW: Math.max(1, Math.round(box.w * scale)),
    outH: Math.max(1, Math.round(box.h * scale)),
    upscale: bgScale > 1 ? bgScale : 1,
  };
}

function finishBackdropFit(
  {
    bgName, canvas, layer, thingBox, thingNear, thingWhole,
  }: Omit<ComputeBackdropFitInput, 'bgPhoto' | 'bgRect'>,
  photo: Picture,
  nearSample: { readonly picture: Picture; readonly upscale: number },
  evenSample: { readonly picture: Picture; readonly upscale: number },
  busySample: { readonly picture: Picture; readonly upscale: number } | null,
): MeasuredBackdropFit {
  const photoScale = photo.width / Math.max(1, canvas.w);
  const whole = partOf(photo, { x: 0, y: 0, w: photo.width, h: photo.height }, Math.min(1, LIGHT / Math.max(photo.width, photo.height)));
  const roundRect = clampRect({
    x: (thingBox.x - thingBox.w * ROUND) * photoScale,
    y: (thingBox.y - thingBox.h * ROUND) * photoScale,
    w: thingBox.w * (1 + 2 * ROUND) * photoScale,
    h: thingBox.h * (1 + 2 * ROUND) * photoScale,
  }, photo.width, photo.height);
  const round = partOf(photo, roundRect, Math.min(1, LIGHT / Math.max(roundRect.w, roundRect.h)));
  const light = lightOfPlace(thingWhole, round, whole);

  let rawSoft = softnessOf(nearSample.picture);
  let softUpscale = nearSample.upscale;
  if (rawSoft === null && busySample) {
    rawSoft = softnessOf(busySample.picture);
    softUpscale = busySample.upscale;
  }
  const bgSoftDoc = rawSoft === null ? 0 : rawSoft * softUpscale;
  const thingSoftDoc = softnessOf(thingNear) ?? SHARP;
  const softer = Math.sqrt(Math.max(0, bgSoftDoc ** 2 - thingSoftDoc ** 2));
  const blurDoc = softer < UNSEEN ? 0 : Math.min(MAX_BLUR_DOC_PX, softer);
  const ownScale = scaleOf(layer);

  const rawGrain = grainLacking([evenSample.picture, nearSample.picture], thingNear, blurDoc);
  const grain: Grain | null = rawGrain
    ? { ...rawGrain, size: Math.min(5, Math.max(0.5, (rawGrain.size * nearSample.upscale) / ownScale)) }
    : null;

  // A person or thing cut off at the frame's lower edge stays at that edge with no shadow.
  const touchesBottomEdge = thingBox.y + thingBox.h >= canvas.h - BOTTOM_CUTOFF_PX;
  const shadow = touchesBottomEdge ? null : standingShadow(documentGridLayer(layer, canvas), thingWhole, canvas);

  return {
    lightCube: lightCube(light, matchColorLutTitle(bgName)),
    blur: blurDoc / ownScale,
    grain,
    shadow,
  };
}

export interface ComputeBackdropFitInput {
  readonly thingWhole: Picture;
  readonly thingNear: Picture;
  readonly thingBox: Rect;
  readonly layer: Layer;
  readonly canvas: Size;
  readonly bgPhoto: Picture;
  readonly bgRect: Rect;
  readonly bgName: string;
}

/**
 * Pure synchronous fit computation for unit tests and in-memory pictures.
 * Reuses `fitToPlace.ts`, `standingShadow.ts`, and `scaleOf` from `addThing.ts`.
 */
export function computePhotoBackdropFit(input: ComputeBackdropFitInput): MeasuredBackdropFit {
  const { bgPhoto, bgRect, canvas, thingBox } = input;
  const bgSize = { w: bgPhoto.width, h: bgPhoto.height };
  const docToBgX = bgPhoto.width / Math.max(1, bgRect.w);
  const docToBgY = bgPhoto.height / Math.max(1, bgRect.h);
  const visRect = clampRect({
    x: -bgRect.x * docToBgX,
    y: -bgRect.y * docToBgY,
    w: canvas.w * docToBgX,
    h: canvas.h * docToBgY,
  }, bgPhoto.width, bgPhoto.height);

  const photo = partOf(bgPhoto, visRect, Math.min(1, PHOTO / Math.max(visRect.w, visRect.h)));
  const photoScale = photo.width / Math.max(1, canvas.w);
  const { busy, calm } = spotsIn(photo, CALM * photoScale);

  const sample = (cxDoc: number, cyDoc: number, sideDoc: number) => {
    const plan = backgroundSquarePlan(bgSize, bgRect, cxDoc, cyDoc, sideDoc);
    return { picture: partOf(bgPhoto, plan.box, plan.scale), upscale: plan.upscale };
  };
  const nearSample = sample(thingBox.x + thingBox.w / 2, thingBox.y + thingBox.h / 2, NEAR);
  const evenSample = sample(calm.x * canvas.w, calm.y * canvas.h, CALM);
  const busySample = sample(busy.x * canvas.w, busy.y * canvas.h, NEAR);
  return finishBackdropFit(input, photo, nearSample, evenSample, busySample);
}

/**
 * Computes light, softness, grain and standing shadow using `OtherPhoto`'s worker-held full photo:
 * reads the overview from `other.look` and 1:1 sharpness/grain squares via `other.readPart`, yielding
 * between steps so large photos never block a frame.
 */
export async function computeBackdropFitFromOtherPhoto(
  input: Omit<ComputeBackdropFitInput, 'bgPhoto'>,
  other: OtherPhoto,
  signal: AbortSignal,
): Promise<MeasuredBackdropFit> {
  const { bgRect, canvas, thingBox } = input;
  const bgSize = { w: other.fullWidth, h: other.fullHeight };
  const docToLookX = other.look.width / Math.max(1, bgRect.w);
  const docToLookY = other.look.height / Math.max(1, bgRect.h);
  const visLookRect = clampRect({
    x: -bgRect.x * docToLookX,
    y: -bgRect.y * docToLookY,
    w: canvas.w * docToLookX,
    h: canvas.h * docToLookY,
  }, other.look.width, other.look.height);

  const photo = partOf(other.look, visLookRect, Math.min(1, PHOTO / Math.max(visLookRect.w, visLookRect.h)));
  signal.throwIfAborted();
  await yieldSlice();
  signal.throwIfAborted();

  const photoScale = photo.width / Math.max(1, canvas.w);
  const { busy, calm } = spotsIn(photo, CALM * photoScale);

  const readSquare = async (cxDoc: number, cyDoc: number, sideDoc: number) => {
    const plan = backgroundSquarePlan(bgSize, bgRect, cxDoc, cyDoc, sideDoc);
    const picture = await other.readPart(plan.box, plan.outW, plan.outH);
    signal.throwIfAborted();
    return { picture, upscale: plan.upscale };
  };

  const [nearSample, evenSample] = await Promise.all([
    readSquare(thingBox.x + thingBox.w / 2, thingBox.y + thingBox.h / 2, NEAR),
    readSquare(calm.x * canvas.w, calm.y * canvas.h, CALM),
  ]);
  const needBusy = softnessOf(nearSample.picture) === null;
  const busySample = needBusy ? await readSquare(busy.x * canvas.w, busy.y * canvas.h, NEAR) : null;
  await yieldSlice();
  signal.throwIfAborted();

  return finishBackdropFit(input, photo, nearSample, evenSample, busySample);
}

/** Carries foreground colors outward across transparent pixels so softness blur pulls no old background rim. */
export function spreadEdgeColors(
  rgba: Uint8Array,
  maskAlpha: Uint8Array,
  width: number,
  height: number,
  steps: number,
  onChanged?: (x: number, y: number) => void,
): void {
  spreadColors({ data: rgba, width, height, mask: maskAlpha }, steps, {
    minMask: SPREAD_MIN_MASK,
    requireOpaque: true,
    ...(onChanged ? { onChanged } : {}),
  });
}

/** Applies edge decontamination tiles onto `baseRgba`, spreads foreground colors outward by `spreadRadius`, and returns compact changed tiles. */
export function buildSpreadEdgeTiles(
  baseRgba: Uint8Array,
  maskAlpha: Uint8Array,
  width: number,
  height: number,
  baseTiles: readonly CutoutEdgeTile[],
  spreadRadius: number,
): CutoutEdgeTile[] {
  const work = baseRgba.slice();
  const dirtyTiles = new Set<number>();
  const cols = Math.ceil(width / TILE);
  const markTile = (x: number, y: number) => dirtyTiles.add(((y / TILE) | 0) * cols + ((x / TILE) | 0));

  for (const { pixels, rect } of baseTiles) {
    for (let row = 0; row < rect.h; row += 1) {
      const dst = ((rect.y + row) * width + rect.x) * 4;
      work.set(pixels.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), dst);
    }
    const tyEnd = Math.floor((rect.y + rect.h - 1) / TILE);
    const txEnd = Math.floor((rect.x + rect.w - 1) / TILE);
    for (let ty = Math.floor(rect.y / TILE); ty <= tyEnd; ty += 1) {
      for (let tx = Math.floor(rect.x / TILE); tx <= txEnd; tx += 1) {
        dirtyTiles.add(ty * cols + tx);
      }
    }
  }

  if (spreadRadius > 0) {
    spreadEdgeColors(work, maskAlpha, width, height, spreadRadius, markTile);
  }

  const out: CutoutEdgeTile[] = [];
  for (const key of dirtyTiles) {
    const ty = Math.floor(key / cols), tx = key % cols;
    const x = tx * TILE, y = ty * TILE;
    const w = Math.min(TILE, width - x), h = Math.min(TILE, height - y);
    const pixels = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row += 1) {
      const src = ((y + row) * width + x) * 4;
      pixels.set(work.subarray(src, src + w * 4), row * w * 4);
    }
    out.push({ rect: { x, y, w, h }, pixels });
  }
  return out;
}

/**
 * Non-blocking in-place version of `buildSpreadEdgeTiles` for large (24 MP) Keep runs:
 * mutates `work` directly (avoiding an extra 96 MB copy) and yields between row bands so rAF never stalls.
 */
export async function buildSpreadEdgeTilesAsync(
  work: Uint8Array,
  maskAlpha: Uint8Array,
  width: number,
  height: number,
  baseTiles: readonly CutoutEdgeTile[],
  spreadRadius: number,
  signal: AbortSignal,
): Promise<CutoutEdgeTile[]> {
  const dirtyTiles = new Set<number>();
  const cols = Math.ceil(width / TILE);
  const markTile = (x: number, y: number) => dirtyTiles.add(((y / TILE) | 0) * cols + ((x / TILE) | 0));

  for (let t = 0; t < baseTiles.length; t += 1) {
    const { pixels, rect } = baseTiles[t]!;
    for (let row = 0; row < rect.h; row += 1) {
      const dst = ((rect.y + row) * width + rect.x) * 4;
      work.set(pixels.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), dst);
    }
    const tyEnd = Math.floor((rect.y + rect.h - 1) / TILE);
    const txEnd = Math.floor((rect.x + rect.w - 1) / TILE);
    for (let ty = Math.floor(rect.y / TILE); ty <= tyEnd; ty += 1) {
      for (let tx = Math.floor(rect.x / TILE); tx <= txEnd; tx += 1) {
        dirtyTiles.add(ty * cols + tx);
      }
    }
    if ((t & 15) === 15) {
      signal.throwIfAborted();
      await yieldSlice();
    }
  }

  if (spreadRadius > 0 && width >= 3 && height >= 3) {
    const total = width * height;
    const known = new Uint8Array(total);
    let current = new Int32Array(total);
    let next = new Int32Array(total);
    let currentLen = 0;
    const BAND = 256;

    for (let y0 = 0; y0 < height; y0 += BAND) {
      signal.throwIfAborted();
      const yEnd = Math.min(height, y0 + BAND);
      const start = y0 * width, end = yEnd * width;
      for (let at = start; at < end; at += 1) {
        if (maskAlpha[at]! > SPREAD_MIN_MASK && work[at * 4 + 3]! > 0) known[at] = 1;
      }
      if (yEnd < height) await yieldSlice();
    }
    for (let y0 = 1; y0 < height - 1; y0 += BAND) {
      signal.throwIfAborted();
      const yEnd = Math.min(height - 1, y0 + BAND);
      for (let y = y0; y < yEnd; y += 1) {
        const row = y * width;
        for (let x = 1; x < width - 1; x += 1) {
          const at = row + x;
          if (known[at] !== 0) continue;
          if (known[at - width - 1]! | known[at - width]! | known[at - width + 1]! | known[at - 1]! | known[at + 1]! | known[at + width - 1]! | known[at + width]! | known[at + width + 1]!) {
            known[at] = 2;
            current[currentLen++] = at;
          }
        }
      }
      if (yEnd < height - 1) await yieldSlice();
    }

    const beside = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
    for (let step = 0; step < spreadRadius && currentLen > 0; step += 1) {
      signal.throwIfAborted();
      for (let i = 0; i < currentLen; i += 1) {
        const at = current[i]!;
        let sr = 0, sg = 0, sb = 0, count = 0;
        for (let k = 0; k < 8; k += 1) {
          const nb = at + beside[k]!;
          if (known[nb] === 1) {
            const o = nb * 4;
            sr += work[o]!; sg += work[o + 1]!; sb += work[o + 2]!;
            count += 1;
          }
        }
        if (count > 0) {
          const o = at * 4, nr = Math.round(sr / count), ng = Math.round(sg / count), nb = Math.round(sb / count);
          if (work[o] !== nr || work[o + 1] !== ng || work[o + 2] !== nb) {
            work[o] = nr; work[o + 1] = ng; work[o + 2] = nb;
            const x = at % width;
            markTile(x, (at - x) / width);
          }
        }
      }
      let nextLen = 0;
      for (let i = 0; i < currentLen; i += 1) known[current[i]!] = 1;
      if (step + 1 < spreadRadius) {
        for (let i = 0; i < currentLen; i += 1) {
          const at = current[i]!, x = at % width, y = (at - x) / width;
          if (x <= 1 || x >= width - 2 || y <= 1 || y >= height - 2) continue;
          for (let k = 0; k < 8; k += 1) {
            const nb = at + beside[k]!;
            if (known[nb] === 0) { known[nb] = 2; next[nextLen++] = nb; }
          }
        }
      }
      const swap = current; current = next; next = swap; currentLen = nextLen;
      await yieldSlice();
    }
  }

  const out: CutoutEdgeTile[] = [];
  let copied = 0;
  for (const key of dirtyTiles) {
    const ty = Math.floor(key / cols), tx = key % cols;
    const x = tx * TILE, y = ty * TILE;
    const w = Math.min(TILE, width - x), h = Math.min(TILE, height - y);
    const pixels = new Uint8Array(w * h * 4);
    for (let row = 0; row < h; row += 1) {
      const src = ((y + row) * width + x) * 4;
      pixels.set(work.subarray(src, src + w * 4), row * w * 4);
    }
    out.push({ rect: { x, y, w, h }, pixels });
    copied += 1;
    if ((copied & 15) === 15) {
      signal.throwIfAborted();
      await yieldSlice();
    }
  }
  return out;
}

/** Updates the subject layer's placed-fit adjustments (blur, light, grain) via `addFromAnotherPhoto`'s shared helper so Match Again works. */
export function applyBackdropFitToEffects(
  effects: readonly AdjustmentNode[],
  fit: Pick<PlaceFit, 'blur' | 'grain' | 'light'>,
  options: Pick<PhotoBackdropOptions, 'light' | 'softness' | 'grain'>,
): AdjustmentNode[] {
  return fitted(effects, {
    light: options.light ? fit.light : null,
    blur: options.softness && fit.blur > 0 ? fit.blur : 0,
    grain: options.grain ? fit.grain : null,
  });
}

/** Matches `addFromAnotherPhoto.ts`'s mask feathering when softness blur is applied. */
export function applyBackdropFitToMaskProperties(layer: Layer, blur: number): Layer['maskProperties'] {
  return softened(layer, blur);
}

/** Prior contact shadow lying between `oldGround` and `subject` that must be removed alongside `oldGround`. */
export function replacedShadowForGround(document: Document, subject: Layer, oldGround: Layer | null | undefined): Layer | null {
  if (!oldGround) return null;
  const shadow = shadowOfThing(document, subject);
  if (!shadow) return null;
  const groundAt = document.layers.indexOf(oldGround);
  const shadowAt = document.layers.indexOf(shadow);
  return groundAt >= 0 && shadowAt === groundAt + 1 ? shadow : null;
}

export interface PlannedPhotoBackdrop {
  readonly after: Document;
  readonly subjectLayer: Layer;
  readonly bgLayer: Layer;
  readonly shadowLayer: Layer | null;
  readonly replacedShadow: Layer | null;
}

/** Builds the document with the background photo (and optional contact shadow) behind the masked, fitted subject layer. */
export function planPhotoBackdropDocument(
  source: Document,
  target: PhotoMaskTarget,
  bgLayer: Layer,
  shadowLayer: Layer | null,
  fit: { readonly light: LutAsset; readonly blur: number; readonly grain: Grain | null },
  options: Pick<PhotoBackdropOptions, 'light' | 'softness' | 'grain' | 'shadow'>,
  activeLayerId?: string,
): PlannedPhotoBackdrop {
  const base = target.document.layers;
  const replacedShadow = replacedShadowForGround(target.document, target.layer, target.ground);
  const maskedLayers = layersWithPhotoMask(base, target.layer, undefined)
    .filter((kept) => kept !== target.ground && kept !== replacedShadow);
  const subjectIndex = maskedLayers.findIndex(({ id }) => id === target.layer.id);
  const rawSubject = maskedLayers[subjectIndex]!;
  const activeBlur = options.softness && fit.blur > 0 ? fit.blur : 0;
  const subjectLayer: Layer = {
    ...rawSubject,
    effects: applyBackdropFitToEffects(rawSubject.effects, fit, options),
    maskProperties: applyBackdropFitToMaskProperties(rawSubject, activeBlur),
  };
  maskedLayers[subjectIndex] = subjectLayer;
  const activeShadow = options.shadow ? shadowLayer : null;
  const inserted = activeShadow ? [bgLayer, activeShadow] : [bgLayer];
  maskedLayers.splice(subjectIndex, 0, ...inserted);

  let after = replaceLayers(source, maskedLayers, activeLayerId ?? bgLayer.id);
  if (options.light) after = withLutAsset(after, fit.light);
  after = pruneUnreferencedLutAssets(after);
  return { after, subjectLayer, bgLayer, shadowLayer: activeShadow, replacedShadow };
}
