import type { Compositor, ReadbackPixels } from '@/engine/Compositor';
import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { dilate } from '@/lib/marketplace/morphology';
import { ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';
import { createSelectionFromNormalizedMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { DrawnLayer } from '@/state/slices/addFromAnotherPhoto';
import { applySelectionFill, prepareSelectionFill, selectionFillMargin } from '@/ui/canvas/pixelOps/selectionFill';
import { createSelectionFillWorker, runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import { holdPhoto, type OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';
import type { CutThing, PixelBox } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';

import { darkBeside, FAINT, shadePlace, shadowIn, type Cells } from './thingShadow';

const COPY = { behind: 'Filled Place', step: 'Take a thing off the photo', thing: 'Moved Thing' } as const;

/** How far round a thing its place is filled, as a share of the photo's long side: its rim has colored the ground there. */
const RIM = 0.002;
/** Over how much of its own length a shadow fades that the photo's edge cuts off. */
const FADE = 0.15;
/** Less than this much of a pixel is not seen. */
const SEEN = 0.02;

const LINEAR = Float32Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));

/** On a large photo each step of the work takes a while; between two of them the page gets its turn. */
const pageGoesOn = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** The open photo, held so that things can be found in it and cut out of it. */
export interface PhotoHere {
  readonly document: Document;
  /** What a thing is taken from: the picture in hand and all that lies below it. Words and shapes over it stay where they are. */
  readonly below: Document;
  /** Where in the stack, and in which group, the thing comes to lie. */
  readonly at: number;
  readonly parentId: string | null;
  readonly photo: OtherPhoto;
  readonly renderer: Compositor;
}

/** Null when there is no picture to take a thing from, or it cannot be read. */
export async function openPhotoHere(signal: AbortSignal): Promise<PhotoHere | null> {
  const id = useEditorStore.getState().document?.id;
  if (id) await awaitPendingFullResolutionUpgrade(id);
  const { document } = useEditorStore.getState(), canvas = shopReadyPort(), renderer = canvas?.renderer();
  if (!document || !canvas || !renderer) return null;
  const { height, layers, width } = document, inHand = layers.findIndex((layer) => layer.id === document.activeLayerId);
  const pictures = layers.flatMap((layer, index) => (layer.type === 'raster' && !layer.text && !layer.vector && layerHasVisibleAncestry(document, layer) ? [{ index, layer }] : []));
  const picture = (pictures.filter(({ index }) => index <= inHand).at(-1) ?? pictures.at(-1))?.layer;
  if (!picture) return null;
  const at = insertionIndexAboveClippingRun(layers, picture.id, picture.parentId);
  const below: Document = {
    ...document, selection: null, revision: nextTransientRenderRevision(document.revision),
    layers: layers.map((layer, index) => (index >= at && layer.type !== 'group' ? { ...layer, visible: false } : layer)),
  };
  const pixels = await renderer.readCompositeRegionPixelsSrgbAsync(below, { x: 0, y: 0, w: width, h: height }, signal);
  canvas.markDirty();
  if (!pixels) return null;
  const aiMade = aiMadeIn(below), photo = await holdPhoto({ width, height, data: Uint8Array.from(pixels.data) }, { name: document.name, origin: aiMade ? { aiMade } : {} }, signal);
  return { document, below, at, parentId: picture.parentId, photo, renderer };
}

/** `box` with `room` round it, as far as the photo goes. */
function widened({ h, w, x, y }: PixelBox, room: number, { height, width }: Document): PixelBox {
  const left = Math.max(0, x - room), top = Math.max(0, y - room);
  return { x: left, y: top, w: Math.min(width, x + w + room) - left, h: Math.min(height, y + h + room) - top };
}

function boxOf(width: number, height: number, holds: (at: number) => boolean): PixelBox | null {
  let left = width, right = -1, top = height, foot = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (holds(y * width + x)) {
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); foot = Math.max(foot, y);
  }
  return right < 0 ? null : { x: left, y: top, w: right - left + 1, h: foot - top + 1 };
}

/** The part `place` of the photo `before` with what stood behind `hole` (0 to 1 over all of `before`) drawn in. Null when that cannot be told, or when the photo is see-through there. */
async function groundBehind(before: ReadbackPixels, hole: Float32Array, place: PixelBox, signal: AbortSignal): Promise<Uint8Array | null> {
  const { height, width } = before;
  const prepared = prepareSelectionFill(createRasterLayer({ name: '', width, height }), before, createSelectionFromNormalizedMask(width, height, hole), 'texture', undefined, undefined, { growSoftRim: false });
  if ('skip' in prepared) return null;
  const outcome = await runSelectionFillWorker(createSelectionFillWorker, prepared, { signal, idea: 'ask' });
  if (outcome.kind !== 'ok') return null;
  const { output, rect } = applySelectionFill(prepared, outcome.pixels);
  if (prepared.coverage.some((share, i) => share > 0 && output[i * 4 + 3] !== 255)) return null;
  const ground = partOf(before, place);
  for (let y = 0; y < rect.h; y += 1) ground.set(output.subarray(y * rect.w * 4, (y + 1) * rect.w * 4), ((y + rect.y - place.y) * place.w + rect.x - place.x) * 4);
  return ground;
}

function partOf({ data, width }: Pick<ReadbackPixels, 'data' | 'width'>, { h, w, x, y }: PixelBox): Uint8Array {
  const part = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row += 1) part.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
  return part;
}

/** The thing over its own shadow, which goes with it: black, and as strong as `shadow` tells (0 to 1). */
function thingWithShadow({ h, w, x: left, y: top }: PixelBox, whole: Document, cut: CutThing, shadow: Float32Array | undefined): Uint8Array {
  const out = new Uint8Array(w * h * 4), own = new Int32Array(w * h).fill(-1);
  for (let y = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1) own[(y + cut.at.y - top) * w + x + cut.at.x - left] = y * cut.width + x;
  // A shadow that ran out of the photo fades there, or its cut end would lie in the picture as a straight edge.
  const cutOff = { left: left === 0, right: left + w === whole.width, top: top === 0, foot: top + h === whole.height }, fade = Math.max(w, h) * FADE;
  for (let i = 0; i < own.length; i += 1) {
    const x = i % w, y = (i - x) / w, over = own[i]! < 0 ? 0 : cut.mask[own[i]!]!;
    const inside = Math.min(cutOff.left ? x : Infinity, cutOff.right ? w - 1 - x : Infinity, cutOff.top ? y : Infinity, cutOff.foot ? h - 1 - y : Infinity);
    const alpha = over + (shadow?.[i] ?? 0) * Math.min(1, inside / fade) * (1 - over);
    if (alpha <= 0) continue;
    for (let c = 0; over > 0 && c < 3; c += 1) {
      const color = cut.data[own[i]! * 4 + c]!;
      out[i * 4 + c] = alpha === over ? color : Math.round(255 * linearToSrgb((LINEAR[color]! * over) / alpha));
    }
    out[i * 4 + 3] = Math.round(alpha * 255);
  }
  return out;
}

/**
 * Takes what `mark` covers off the photo, in one step: the thing comes to lie on a layer of its own with its shadow, and
 * under it a layer with the place it leaves, filled. The photo itself stays as it is. False when nothing was changed.
 */
export async function liftThing({ at, below, document, parentId, photo, renderer }: PhotoHere, mark: Float32Array, signal: AbortSignal): Promise<boolean> {
  const cut = await photo.cut(mark);
  if (!cut || signal.aborted) return false;
  await pageGoesOn();
  const { height, width } = document, beside = darkBeside(photo, cut, width), rim = Math.max(2, Math.round(Math.max(width, height) * RIM));
  const zoom = beside?.zoom ?? 1, found = beside && boxOf(beside.width, beside.height, (i) => beside.mask[i]! > 0);
  const left = Math.min(cut.at.x, found ? Math.floor(found.x * zoom) : Infinity), top = Math.min(cut.at.y, found ? Math.floor(found.y * zoom) : Infinity);
  const right = Math.max(cut.at.x + cut.width, found ? Math.ceil((found.x + found.w) * zoom) : 0), foot = Math.max(cut.at.y + cut.height, found ? Math.ceil((found.y + found.h) * zoom) : 0);
  const place = widened({ x: left, y: top, w: right - left, h: foot - top }, Math.max(rim * 3, Math.ceil(FAINT * zoom)), document), { h, w } = place;

  const cells: Cells = { columns: Math.max(1, Math.round(w / zoom)), rows: Math.max(1, Math.round(h / zoom)), w, h }, { columns, rows } = cells;
  const thing = new Uint8Array(w * h), covered = new Uint8Array(columns * rows);
  for (let y = 0; y < cut.height; y += 1) for (let x = 0; x < cut.width; x += 1) if (cut.mask[y * cut.width + x]! > SEEN) {
    const px = x + cut.at.x - place.x, py = y + cut.at.y - place.y;
    thing[py * w + px] = 1;
    covered[Math.floor((py * rows) / h) * columns + Math.floor((px * columns) / w)] = 1;
  }
  const dark = beside && covered.map((_, i) => {
    const column = i % columns, x = Math.floor((place.x + ((column + 0.5) * w) / columns) / zoom), y = Math.floor((place.y + (((i - column) / columns + 0.5) * h) / rows) / zoom);
    return beside.mask[Math.min(beside.height - 1, y) * beside.width + Math.min(beside.width - 1, x)]!;
  });
  const round = widened(place, selectionFillMargin('texture', w, h), document), here = { ...place, x: place.x - round.x, y: place.y - round.y };
  const pixels = await renderer.readCompositeRegionPixelsSrgbAsync(below, round, signal);
  shopReadyPort()?.markDirty();
  if (!pixels) return false;
  await pageGoesOn();
  const own = ensureFeatheredAreaMask(Float32Array.from(dilate(thing, w, h, rim * 2)), w, h, { featherRadiusPx: rim });
  /** The ground without the thing and without `shade`, clear where nothing was drawn. */
  const groundWithout = async (shade: Uint8Array | null) => {
    const around = shade && shadePlace(shade, cells), taken = around ? own.map((share, i) => Math.max(share, around[i]!)) : own, hole = new Float32Array(round.w * round.h);
    for (let y = 0; y < h; y += 1) hole.set(taken.subarray(y * w, (y + 1) * w), (y + here.y) * round.w + here.x);
    await pageGoesOn();
    const drawn = await groundBehind(pixels, hole, here, signal);
    await pageGoesOn();
    if (drawn) for (let i = 0; i < taken.length; i += 1) if (!taken[i]) drawn[i * 4 + 3] = 0;
    return drawn;
  };
  // The ground is drawn twice: without all that is dark there, which tells what of it is shadow, and then without only that.
  const bare = dark && await groundWithout(dark), shadow = bare && dark && shadowIn(dark, covered, partOf(pixels, here), bare, cells);
  const ground = shadow?.all ? bare : await groundWithout(shadow && shadow.mask);
  if (!ground) return false;
  await pageGoesOn();
  const moved = thingWithShadow(place, document, cut, shadow?.strength);
  await pageGoesOn();
  if (signal.aborted || useEditorStore.getState().document !== document) return false;

  /** The handles of a layer lie close round what is seen of it. */
  const layer = (name: string, data: Uint8Array): DrawnLayer => {
    const seen = boxOf(w, h, (i) => data[i * 4 + 3]! > 255 * SEEN) ?? { x: 0, y: 0, w, h };
    return { layer: createRasterLayer({ ...photo.origin, name, parentId, width: seen.w, height: seen.h, offset: { x: place.x + seen.x, y: place.y + seen.y } }), data: partOf({ data, width: w }, seen) };
  };
  return useEditorStore.getState().addDrawnLayers(document, COPY.step, [layer(COPY.behind, ground), layer(COPY.thing, moved)], at);
}
