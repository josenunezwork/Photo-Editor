import type { Compositor } from '@/engine/Compositor';
import { matchColorLutTitle, PLACED_LIGHT_LUT_ID } from '@/lib/effect/effectName';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { layerAlone } from '@/lib/layer/layerAlone';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerDocumentCorners, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { layerMaskInEffect } from '@/lib/layer/maskProperties';
import { navigatorVisibleDocumentRect } from '@/lib/shell/navigator';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createId, createRasterLayer, findLayerById, type Layer } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';
import { insertionIndexAboveActive, parentForNewLayer } from '@/state/layerStateHelpers';
import { hasVisibleCutPixels, shadowOfThing, type PlaceFit } from '@/state/slices/addFromAnotherPhoto';

import { grainLacking, lightCube, lightOfPlace, partOf, softnessOf, spotsIn, type Picture, type Rect } from '@/lib/layer/fitToPlace';
import type { CutThing } from './otherPhoto.worker';
import { standingShadow } from '@/lib/layer/standingShadow';

/** Long sides of the pictures that are read: the thing, the photo, the parts the light is read in; and of squares at the photo's own size. */
const THING = 512, PHOTO = 1024, LIGHT = 256, NEAR = 512, CALM = 192;
/** How far round a thing the light is read, as a share of its size. */
const ROUND = 0.75;
/** What a thing without a clear edge in it is taken for, and the blur, in photo pixels, that nobody sees. */
const SHARP = 0.25, UNSEEN = 0.35;
/** A thing takes this share of what is seen of the photo, by its area; at most this much of its width and height; and stands this far down. */
const SHARE = 0.06, MOST = 0.7, FOOT = 0.82;

/** A thing as its layer holds it, small and with the strip of its own photo; and its middle, at the size it stands there. */
interface ThingSeen { readonly whole: Picture; readonly near: Picture }

const small = (picture: Picture, longest: number, coverage?: Float32Array) => (
  partOf(picture, { x: 0, y: 0, w: picture.width, h: picture.height }, Math.min(1, longest / Math.max(picture.width, picture.height)), coverage));

/** The open photo and the canvas that draws it, once its full-size pixels are there. */
async function openPhoto() {
  const id = useEditorStore.getState().document?.id;
  if (id) await awaitPendingFullResolutionUpgrade(id);
  const { canvasSize, document, viewport } = useEditorStore.getState(), port = shopReadyPort(), renderer = port?.renderer();
  return document && port && renderer ? { canvasSize, document, port, renderer, viewport } : null;
}

/** Photo pixels to one pixel of the layer. */
export function scaleOf(layer: Layer): number {
  const corners = layerDocumentCorners(layer), area = corners.reduce((sum, { x, y }, at) => sum + x * corners[(at + 1) % 4]!.y - corners[(at + 1) % 4]!.x * y, 0) / 2;
  const scale = Math.sqrt(Math.abs(area) / Math.max(1, layer.sourceSize.w * layer.sourceSize.h));
  return scale > 0 ? scale : 1;
}

/** The box in the photo round what is seen of a thing. */
function standsAt(layer: Layer, { data, height, width }: Picture): Rect | null {
  let left = width, right = 0, top = height, foot = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (data[(y * width + x) * 4 + 3]! > 127) {
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); foot = Math.max(foot, y + 1);
  }
  if (right <= left) return null;
  const corners = [[left, top], [right, top], [right, foot], [left, foot]].flatMap(([x, y]) => (
    trySourceToDocumentPoint(layer, { x: (x! * layer.sourceSize.w) / width, y: (y! * layer.sourceSize.h) / height }) ?? [])), xs = corners.map(({ x }) => x), ys = corners.map(({ y }) => y);
  return corners.length < 4 ? null : { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

/** A square round a point, or as much of it as the photo has room for. */
function squareAt(renderer: Compositor, document: Document, x: number, y: number, side: number, signal: AbortSignal) {
  const w = Math.min(side, document.width), h = Math.min(side, document.height), start = (middle: number, length: number, most: number) => Math.round(Math.min(most - length, Math.max(0, middle - length / 2)));
  return renderer.readCompositeRegionPixelsSrgbAsync(document, { x: start(x, w, document.width), y: start(y, h, document.height), w, h }, signal);
}

/** What the place where `layer` stands does to it. The photo there is all that lies under place `at` in the layers. */
async function fitOf(renderer: Compositor, document: Document, at: number, layer: Layer, thing: ThingSeen, signal: AbortSignal): Promise<PlaceFit | null> {
  const under: Document = {
    ...document, selection: null, revision: nextTransientRenderRevision(document.revision),
    layers: document.layers.map((other, index) => (index >= at && other.type !== 'group' ? { ...other, visible: false } : other)),
  };
  const box = standsAt(layer, thing.whole), photo = box && await renderer.captureCompositeSampleAsync(under, PHOTO, signal, undefined, true);
  if (!photo) return null;
  const scale = photo.width / document.width, whole = small(photo, LIGHT), { busy, calm } = spotsIn(photo, CALM * scale);
  const round = { x: (box.x - box.w * ROUND) * scale, y: (box.y - box.h * ROUND) * scale, w: box.w * (1 + 2 * ROUND) * scale, h: box.h * (1 + 2 * ROUND) * scale };
  const near = await squareAt(renderer, under, box.x + box.w / 2, box.y + box.h / 2, NEAR, signal);
  const even = await squareAt(renderer, under, calm.x * document.width, calm.y * document.height, CALM, signal);
  if (!near || !even) return null;
  let soft = softnessOf(near);
  if (soft === null) {
    const telling = await squareAt(renderer, under, busy.x * document.width, busy.y * document.height, NEAR, signal);
    soft = telling && softnessOf(telling);
  }
  const own = scaleOf(layer), softer = Math.sqrt(Math.max(0, (soft ?? 0) ** 2 - (softnessOf(thing.near) ?? SHARP) ** 2)), blur = softer < UNSEEN ? 0 : softer;
  const grain = grainLacking([even, near], thing.near, blur);
  const light = lightOfPlace(thing.whole, partOf(photo, round, Math.min(1, LIGHT / Math.max(round.w, round.h))), whole);
  return {
    light: await createLutAsset(createId(PLACED_LIGHT_LUT_ID), lightCube(light, matchColorLutTitle(document.name))),
    blur: blur / own,
    grain: grain && { ...grain, size: Math.min(5, Math.max(0.5, grain.size / own)) },
    shadow: standingShadow(layer, thing.whole, { w: document.width, h: document.height }, shadowOfThing(document, layer)?.sourceSize, photo),
  };
}

/** As large as makes sense beside what is in view, rather too small, and never larger than its own pixels. */
function firstPlace({ box }: CutThing, view: Rect) {
  const scale = Math.min(1, Math.sqrt((SHARE * view.w * view.h) / (box.w * box.h)), (MOST * view.w) / box.w, (MOST * view.h) / box.h);
  return { scale, left: view.x + (view.w - box.w * scale) / 2 - box.x * scale, top: view.y + FOOT * view.h - (box.y + box.h) * scale };
}

/** Carries a thing's colors past its edge, so that a blur brings no old ground in. */
export function spreadColors(
  { data, height, mask, width }: { readonly data: Uint8Array; readonly height: number; readonly mask: Uint8Array | Float32Array; readonly width: number },
  steps: number,
  options?: { readonly minMask?: number; readonly requireOpaque?: boolean; readonly onChanged?: (x: number, y: number) => void },
): void {
  if (steps <= 0 || width < 3 || height < 3) return;
  const total = width * height, minMask = options?.minMask ?? 0, requireOpaque = options?.requireOpaque ?? false, onChanged = options?.onChanged;
  const known = new Uint8Array(total), beside = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1];
  let current = new Int32Array(total), next = new Int32Array(total), currentLen = 0;

  for (let at = 0; at < total; at += 1) {
    if (mask[at]! > minMask && (!requireOpaque || data[at * 4 + 3]! > 0)) known[at] = 1;
  }
  // Written out, because a large thing has millions of pixels.
  for (let y = 1; y < height - 1; y += 1) {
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
  for (let step = 0; step < steps && currentLen > 0; step += 1) {
    for (let i = 0; i < currentLen; i += 1) {
      const at = current[i]!;
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let k = 0; k < 8; k += 1) {
        const nb = at + beside[k]!;
        if (known[nb] === 1) {
          const o = nb * 4;
          sr += data[o]!; sg += data[o + 1]!; sb += data[o + 2]!;
          count += 1;
        }
      }
      if (count > 0) {
        const o = at * 4, nr = Math.round(sr / count), ng = Math.round(sg / count), nb = Math.round(sb / count);
        if (data[o] !== nr || data[o + 1] !== ng || data[o + 2] !== nb) {
          data[o] = nr; data[o + 1] = ng; data[o + 2] = nb;
          if (onChanged) { const x = at % width; onChanged(x, (at - x) / width); }
        }
      }
    }
    let nextLen = 0;
    for (let i = 0; i < currentLen; i += 1) known[current[i]!] = 1;
    if (step + 1 < steps) {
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
  }
}

export interface ThingToAdd {
  readonly cut: CutThing;
  readonly name: string;
  /** What its photo hands on to a layer made from it. */
  readonly origin: Pick<Layer, 'aiMade' | 'sourceProvenance'>;
  readonly shadow: boolean;
}

/** Puts a thing into the open photo and fits it to where it stands. False when nothing was changed. */
export async function addThing({ cut, name, origin, shadow }: ThingToAdd, signal: AbortSignal): Promise<boolean> {
  if (!hasVisibleCutPixels(cut)) return false;
  const open = await openPhoto();
  if (!open) return false;
  const { canvasSize, document, port, renderer, viewport } = open;
  const view = navigatorVisibleDocumentRect(document.width, document.height, canvasSize.width, canvasSize.height, viewport);
  const { left, scale, top } = firstPlace(cut, view.w > 0 && view.h > 0 ? view : { x: 0, y: 0, w: document.width, h: document.height }), side = NEAR / scale;
  // On whole photo pixels: a layer that is not turned is read pixel by pixel.
  const layer: Layer = {
    ...createRasterLayer({ ...origin, name, width: cut.width, height: cut.height, parentId: parentForNewLayer(document), hasMask: true }),
    offset: { x: Math.round(left), y: Math.round(top) }, size: { w: Math.max(1, Math.round(cut.width * scale)), h: Math.max(1, Math.round(cut.height * scale)) },
  };
  const thing: ThingSeen = {
    whole: small(cut, THING, cut.mask),
    near: partOf(cut, { x: cut.box.x + (cut.box.w - side) / 2, y: cut.box.y + (cut.box.h - side) / 2, w: side, h: side }, scale, cut.mask),
  };
  try {
    const fit = await fitOf(renderer, document, insertionIndexAboveActive(document, layer.parentId), layer, thing, signal);
    if (!fit || signal.aborted || useEditorStore.getState().document !== document) return false;
    if (fit.blur > 0) spreadColors(cut, Math.ceil(fit.blur * 3));
    return useEditorStore.getState().addFromAnotherPhoto(document, layer, cut, shadow ? fit : { ...fit, shadow: null });
  } finally {
    port.markDirty();
  }
}

async function seenOnCanvas(renderer: Compositor, document: Document, layer: Layer, signal: AbortSignal): Promise<ThingSeen | null> {
  const stored = await renderer.captureCompositeSampleAsync(layerAlone(layer), THING, signal, undefined, true);
  if (!stored) return null;
  const whole = { ...stored, data: Uint8Array.from(stored.data) }, mask = layerMaskInEffect(layer) ? renderer.captureEffectiveMaskSample(layer, THING) : null;
  if (mask) for (let y = 0; y < whole.height; y += 1) for (let x = 0; x < whole.width; x += 1) {
    whole.data[(y * whole.width + x) * 4 + 3] = mask.data[(Math.floor(((y + 0.5) * mask.height) / whole.height) * mask.width + Math.floor(((x + 0.5) * mask.width) / whole.width)) * 4]!;
  }
  const box = standsAt(layer, whole), alone = (hasMask: boolean): Document => ({
    ...document, selection: null, revision: nextTransientRenderRevision(document.revision),
    layers: [{ ...layer, blendIf: undefined, blendMode: 'normal', clipToBelow: false, effects: [], hasMask, opacity: 1, parentId: null, styles: [], visible: true }],
  });
  const square = (from: Document) => box && squareAt(renderer, from, box.x + box.w / 2, box.y + box.h / 2, NEAR, signal);
  const near = await square(alone(layer.hasMask)), uncut = near && await square(alone(false));
  if (!near || !uncut) return null;
  // Where the mask hides them, the pixels are still those of its own photo.
  for (let alpha = 3; alpha < near.data.length; alpha += 4) uncut.data[alpha] = near.data[alpha]!;
  return { whole, near: uncut };
}

/** Fits a thing to where it stands now, in one step. False when nothing was changed. */
export async function matchAgain(layerId: string, signal: AbortSignal): Promise<boolean> {
  const open = await openPhoto(), layer = findLayerById(open?.document.layers, layerId);
  if (!open || !layer) return false;
  const { document, port, renderer } = open;
  try {
    const thing = await seenOnCanvas(renderer, document, layer, signal);
    const fit = thing && await fitOf(renderer, document, document.layers.indexOf(shadowOfThing(document, layer) ?? layer), layer, thing, signal);
    return fit !== null && useEditorStore.getState().document === document && useEditorStore.getState().matchPlaceAgain(document, layerId, fit);
  } finally {
    port.markDirty();
  }
}
