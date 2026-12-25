import type { Compositor } from '@/engine/Compositor';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from '@/engine/gl/rawTextureLimits';
import { applyHomography, homographyFromRect, isRenderableQuad } from '@/lib/homography';
import type { OpenedImage } from '@/lib/image/open';
import { rotatePointAround } from '@/lib/layer/layerTransform';
import { photoFrameHolding } from '@/lib/layer/photoFrame';
import type { Document as EditorDocument } from '@/model/Document';
import { createId, createRasterLayer, layerSourceSize, type Layer } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import { REPLACE_CONTENTS_COPY } from './replaceContentsCopy';
import { installReplacement } from './replaceContentsStage';

interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** A thing cut out of its photo, before its picture is replaced. */
export interface OldCutOut {
  /** Its outline is the layer's mask, or already in its pixels, where a mask then only hides it behind something. */
  readonly by: 'mask' | 'pixels';
  /** Where it is, in the old picture's pixels. */
  readonly box: Box;
}

/** What became of the new picture: its thing was cut out, perhaps wrongly, none was found, or all of it was asked for. */
export type NewCutOut = 'cut' | 'unsure' | 'not-found' | 'whole';

const KEEP_CUTTING_OUT = 'gimpshop:replaceContentsCutsOut';

/** Whether a thing swapped into the place of a cut-out is cut out as well: yes, until a person asked for the whole photo. */
export function swapCutsOut(): boolean {
  try { return localStorage.getItem(KEEP_CUTTING_OUT) !== 'false'; } catch { return true; }
}

export function rememberSwapCutsOut(value: boolean): void {
  try { localStorage.setItem(KEEP_CUTTING_OUT, String(value)); } catch { /* This swap still follows the choice. */ }
}

/** Long side a layer is looked at with; enough to stand a thing on its feet to the pixel. */
const LOOK_EDGE = 2048;
const HIDDEN = 0.1, SHOWN = 0.5;

/** The box of what shows, without stray specks: a row or column counts from a few shown pixels on. */
function shownBox(width: number, height: number, shown: (index: number) => boolean): Box | null {
  const rows = new Uint32Array(height), columns = new Uint32Array(width);
  for (let y = 0, at = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, at += 1) if (shown(at)) { rows[y]! += 1; columns[x]! += 1; }
  }
  const ends = (counts: Uint32Array, least: number) => {
    let last = counts.length - 1;
    while (last >= 0 && counts[last]! < least) last -= 1;
    return [counts.findIndex((count) => count >= least), last] as const;
  };
  const [top, bottom] = ends(rows, Math.max(1, width * 0.002)), [left, right] = ends(columns, Math.max(1, height * 0.002));
  return top < 0 || left < 0 ? null : { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/**
 * Tells the outline of a thing from other coverage, `cover` running from 0 (hidden) to 1. A fade is soft, a mask that
 * hides one side leaves the other sides of the picture shown, and a drawn frame (circle, box, rounded box) is its own
 * mirror image both ways: each of those is a shape the person gave the picture, and stays.
 */
export function outlinedThing(width: number, height: number, cover: (index: number) => number, needsMargin: boolean): Box | null {
  let hidden = 0, soft = 0;
  for (let at = 0; at < width * height; at += 1) {
    const value = cover(at);
    if (value < HIDDEN) hidden += 1;
    else if (value < 1 - HIDDEN) soft += 1;
  }
  const area = width * height;
  if (hidden < area * 0.01 || soft > (area - hidden) * 0.15) return null;
  const shown = (at: number) => cover(at) >= SHOWN;
  if (needsMargin) {
    const mostlyHidden = (length: number, index: (at: number) => number) => {
      let clear = 0;
      for (let at = 0; at < length; at += 1) if (!shown(index(at))) clear += 1;
      return clear >= length / 2;
    };
    const sides = [mostlyHidden(width, (x) => x), mostlyHidden(width, (x) => (height - 1) * width + x),
      mostlyHidden(height, (y) => y * width), mostlyHidden(height, (y) => y * width + width - 1)];
    if (sides.filter(Boolean).length < 3) return null;
  }
  const box = shownBox(width, height, shown);
  if (!box) return null;
  let uneven = 0;
  for (let y = 0; y < box.h; y += 1) {
    for (let x = 0; x < box.w; x += 1) {
      const at = shown((box.y + y) * width + box.x + x);
      if (at !== shown((box.y + y) * width + box.x + box.w - 1 - x) || at !== shown((box.y + box.h - 1 - y) * width + box.x + x)) uneven += 1;
    }
  }
  return uneven <= box.w * box.h * 0.001 ? null : box;
}

/** The cut-out this layer shows, or null when it is a whole picture, or one in a shape or frame of the person's making. */
export function findOldCutOut(compositor: Compositor, target: Layer, document: EditorDocument): OldCutOut | null {
  if (photoFrameHolding(document.layers, target)) return null;
  const source = layerSourceSize(target);
  const inSource = (box: Box, width: number, height: number): Box => ({
    x: box.x * source.w / width, y: box.y * source.h / height, w: box.w * source.w / width, h: box.h * source.h / height,
  });
  const pixels = compositor.readLayerSampleSrgb(target, LOOK_EDGE)?.pixels;
  if (!pixels) return null;
  const own = outlinedThing(pixels.width, pixels.height, (at) => pixels.data[at * 4 + 3]! / 255, false);
  if (own) return { by: 'pixels', box: inSource(own, pixels.width, pixels.height) };
  if (!target.hasMask || !target.maskEnabled) return null;
  const mask = compositor.captureEffectiveMaskSample({ ...target, maskProperties: { ...target.maskProperties, feather: 0, density: 1 } }, LOOK_EDGE);
  const outline = mask && outlinedThing(mask.width, mask.height, (at) => mask.data[at * 4]! / 255, true);
  return outline && { by: 'mask', box: inSource(outline, mask.width, mask.height) };
}

type StandingPlace = Pick<Layer, 'offset' | 'size'> & Partial<Pick<Layer, 'quad'>> & { /** Where the new layer begins inside the old one. */ readonly shift: Point };

/** Share of a thing across: its left side, its middle or its right side. */
type Anchor = 0 | 0.5 | 1;
type MaskPixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };

/** The side of the old thing that something stands in front of, or its middle when that is neither side or both. */
export function hiddenSide(target: Pick<Layer, 'maskProperties' | 'sourceSize'>, mask: MaskPixels, old: Box): Anchor {
  const across = mask.width / target.sourceSize.w, down = mask.height / target.sourceSize.h;
  const from = Math.max(0, Math.floor(old.y * down)), to = Math.min(mask.height, Math.ceil((old.y + old.h) * down));
  const isHidden = (x: number) => {
    const column = Math.max(0, Math.min(mask.width - 1, Math.round(x)));
    let hidden = 0;
    for (let y = from; y < to; y += 1) if ((mask.data[(y * mask.width + column) * 4]! < 128) !== Boolean(target.maskProperties?.inverted)) hidden += 1;
    return hidden > (to - from) * 0.05;
  };
  const left = isHidden(old.x * across), right = isHidden((old.x + old.w) * across - 1);
  return left === right ? 0.5 : left ? 0 : 1;
}

/** Stands the new thing on the old one's feet, as high as the old one was, turned and in perspective as before. */
export function standInPlace(target: Pick<Layer, 'offset' | 'quad' | 'rotation' | 'size' | 'sourceSize'>, old: Box, next: Size, thing: Box, anchor: Anchor = 0.5): StandingPlace {
  const { offset, quad, rotation, size, sourceSize } = target;
  const scale = old.h * size.h / sourceSize.h / thing.h;
  const box = { w: Math.max(1, Math.round(next.w * scale)), h: Math.max(1, Math.round(next.h * scale)) };
  const shift = {
    x: (old.x + old.w * anchor) * size.w / sourceSize.w - (thing.x + thing.w * anchor) * box.w / next.w,
    y: (old.y + old.h) * size.h / sourceSize.h - (thing.y + thing.h) * box.h / next.h,
  };
  // A layer turns about its middle, and the middle has moved.
  const turned = rotatePointAround({ x: shift.x + (box.w - size.w) / 2, y: shift.y + (box.h - size.h) / 2 }, { x: 0, y: 0 }, rotation);
  const place = { size: box, shift, offset: { x: Math.round(offset.x + (size.w - box.w) / 2 + turned.x), y: Math.round(offset.y + (size.h - box.h) / 2 + turned.y) } };
  if (!quad) return place;
  const surface = homographyFromRect(size.w, size.h, quad.corners);
  const corner = (x: number, y: number) => surface && applyHomography(surface, { x: shift.x + x, y: shift.y + y });
  const corners = [corner(0, 0), corner(box.w, 0), corner(box.w, box.h), corner(0, box.h)];
  return isRenderableQuad(corners) ? { ...place, quad: { corners } } : place;
}

/** The hiding mask as it lies over the new layer, so what stood in front of the old thing stands in front of the new one. */
export function carryHidingMask(target: Layer, mask: MaskPixels, next: Size, place: StandingPlace): Float32Array {
  const { maskProperties, rotation, size } = target;
  const moved = maskProperties?.offset ? rotatePointAround(maskProperties.offset, { x: 0, y: 0 }, -rotation) : { x: 0, y: 0 };
  // Past the old layer its rim goes on: nothing says more about what stands in front there.
  const value = (x: number, y: number) => mask.data[(Math.max(0, Math.min(mask.height - 1, y)) * mask.width + Math.max(0, Math.min(mask.width - 1, x))) * 4]! / 255;
  const out = new Float32Array(next.w * next.h);
  for (let y = 0; y < next.h; y += 1) {
    const v = ((y + 0.5) * place.size.h / next.h + place.shift.y - moved.y) * mask.height / size.h - 0.5, top = Math.floor(v), fy = v - top;
    for (let x = 0; x < next.w; x += 1) {
      const u = ((x + 0.5) * place.size.w / next.w + place.shift.x - moved.x) * mask.width / size.w - 0.5, left = Math.floor(u), fx = u - left;
      out[y * next.w + x] = (value(left, top) * (1 - fx) + value(left + 1, top) * fx) * (1 - fy) + (value(left, top + 1) * (1 - fx) + value(left + 1, top + 1) * fx) * fy;
    }
  }
  return out;
}

export interface StagedCutOut { readonly layer: Layer; readonly snapshot: LayerResourceSnapshot; readonly outcome: NewCutOut }

/** Prepares the new picture as a cut-out in a layer of its own, which nothing shows, and says where it goes. */
export async function stageCutOut({ afterLayer, assertOwner, compositor, cutOut, old, opened, target }: {
  readonly target: Layer; readonly old: OldCutOut; readonly cutOut: boolean; readonly compositor: Compositor; readonly opened: OpenedImage;
  /** The layer with its new source, still at the old place. */
  readonly afterLayer: Layer; readonly assertOwner: () => void;
}): Promise<StagedCutOut> {
  const next = afterLayer.sourceSize, { w: width, h: height } = next;
  const stage = createRasterLayer({ id: createId('replace-image-stage'), name: target.name, width, height });
  if (!compositor.layerResourceAbsent(stage.id)) throw new Error(REPLACE_CONTENTS_COPY.imageStageUnavailable);
  try {
    installReplacement(compositor, stage, opened, width, height);
    assertOwner();
    let thing: Box = { x: 0, y: 0, w: width, h: height };
    let alpha: Float32Array | null = null;
    let outcome: NewCutOut = 'whole';
    if (cutOut) {
      const look = compositor.readLayerSampleSrgb(stage, LOOK_EDGE)?.pixels;
      const ready = look ? outlinedThing(look.width, look.height, (at) => look.data[at * 4 + 3]! / 255, false) : null;
      if (look && ready) {
        // The new file is a cut-out already.
        thing = { x: ready.x * width / look.width, y: ready.y * height / look.height, w: ready.w * width / look.width, h: ready.h * height / look.height };
        outcome = 'cut';
      } else {
        const { findThingInLayer } = await import('@/ui/canvas/segmentation-lazy/layerSubject');
        const found = await findThingInLayer(compositor, stage);
        assertOwner();
        const box = found && shownBox(width, height, (at) => found.alpha[at]! >= SHOWN);
        if (found && box) { alpha = found.alpha; thing = box; outcome = found.unsure ? 'unsure' : 'cut'; }
        else outcome = 'not-found';
      }
    }
    const hiding = old.by === 'pixels' && target.hasMask ? compositor.readMaskPixelsSrgb(target) : null;
    const { shift, ...stand } = standInPlace(target, old.box, next, thing, hiding ? hiddenSide(target, hiding, old.box) : 0.5);
    let layer: Layer = { ...afterLayer, ...stand };
    if (old.by === 'mask') {
      // The old outline goes with the old picture; how soft and how strong the mask is stays.
      const { density, feather } = target.maskProperties ?? {};
      const settings = { ...(density === undefined ? {} : { density }), ...(feather === undefined ? {} : { feather }) };
      layer = { ...layer, hasMask: alpha !== null, maskProperties: alpha && Object.keys(settings).length > 0 ? settings : undefined };
      if (alpha) compositor.uploadMaskDataTopDown(stage.id, width, height, alpha);
    } else {
      if (alpha) {
        compositor.uploadMaskDataTopDown(stage.id, width, height, alpha);
        compositor.applyMaskToLayer(stage.id);
      }
      if (target.hasMask) {
        if (!hiding) throw new Error(REPLACE_CONTENTS_COPY.maskCaptureFailed);
        compositor.uploadMaskDataTopDown(stage.id, width, height, carryHidingMask(target, hiding, next, { ...stand, shift }));
        if (target.maskProperties?.offset) layer = { ...layer, maskProperties: { ...target.maskProperties, offset: undefined } };
      }
    }
    assertOwner();
    const staged = compositor.captureLayerResourceSnapshot(stage.id, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    if (!staged || staged.source.width !== width || staged.source.height !== height || Boolean(staged.mask) !== layer.hasMask) {
      throw new Error(REPLACE_CONTENTS_COPY.imageCaptureFailed);
    }
    return { layer, snapshot: { ...staged, id: target.id }, outcome };
  } finally {
    compositor.disposeLayerResource(stage.id);
  }
}
