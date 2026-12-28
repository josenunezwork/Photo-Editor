import type { Compositor } from '@/engine/Compositor';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { srgbToLinear } from '@/lib/color/color';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import { deepestPoint } from '@/lib/segmentation/sam2EdgeRefine';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { shadowOfThing } from '@/state/slices/addFromAnotherPhoto';

import type { LinearColor } from './inFrontEdge';
import { readEdge } from './readEdge';
import { SAMPLE_EDGE, thingInPicture, type CoarseThing, type FinderDownload, type FinderUse, type PressedPicture, type PressPoint } from './thingInPicture';

/** The layer on nothing, small. */
function layerAlone(document: Document, layerId: string, renderer: Compositor) {
  const alone = document.layers.filter((layer) => layer.id === layerId).map((layer) => ({ ...layer, parentId: null, clipToBelow: false }));
  return renderer.captureCompositeSample({ ...document, selection: null, revision: nextTransientRenderRevision(document.revision), layers: alone }, 512);
}

/** Whether what is marked is a part of the layer itself, such as a letter of the word. */
function isPartOfLayer(marked: Float32Array, document: Document, { data, height, width }: ReturnType<typeof layerAlone>): boolean {
  let all = 0, on = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (marked[Math.floor(((y + 0.5) * document.height) / height) * document.width + Math.floor(((x + 0.5) * document.width) / width)]! < 0.5) continue;
    all += 1;
    if (data[(y * width + x) * 4 + 3]! >= 128) on += 1;
  }
  return on > all * 0.6;
}

/** The mean colour a layer covers with, or null when it covers nothing. */
function colorOf({ data }: ReturnType<typeof layerAlone>): LinearColor | null {
  const sum = [0, 0, 0];
  let covered = 0;
  for (let p = 0; p < data.length; p += 4) {
    if (data[p + 3]! < 230) continue;
    covered += 1;
    for (let c = 0; c < 3; c += 1) sum[c]! += srgbToLinear(data[p + c]! / 255);
  }
  return covered ? [sum[0]! / covered, sum[1]! / covered, sum[2]! / covered] : null;
}

export interface ThingUnderPress {
  /** As large as the photo and 0 to 1, or null when nothing stands there. */
  readonly inFront: Float32Array | null;
  readonly finder: FinderUse;
}

/** The picture without the layer, which may lie over what is looked for, and without the shadow it brought along: a lamp in half shade is not found. */
export function pictureWithout(document: Document, layerId: string, renderer: Compositor): PressedPicture {
  const { height, id, width } = document, layer = document.layers.find((each) => each.id === layerId), shadow = layer && shadowOfThing(document, layer);
  const picture: Document = {
    ...document, selection: null, revision: nextTransientRenderRevision(document.revision),
    layers: document.layers.map((each) => (each === layer || each === shadow ? { ...each, visible: false } : each)),
  };
  return {
    id, height, width, sampleKey: `${id}:${String(document.revision)}:without:${layerId}`,
    read: (longest) => {
      const { data, ...size } = renderer.captureCompositeSample(picture, longest);
      return { ...size, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
    },
    readAsync: (longest, signal) => renderer.captureCompositeSampleAsync(picture, longest, signal),
    refine: (seed, grid, signal) => renderer.refineSubjectCutoutGpu(picture, seed, grid, signal),
  };
}

/** A part of a mark smaller than this share of its largest part is a crumb; no more parts than this are looked at. */
const CRUMB = 0.02, PARTS = 4;
/** This much of an answer, away from the layer, must be what was marked for the two to be the same thing. */
const SAME_THING = 0.7;

/**
 * What somebody has marked already, to stand in front of the layer. A layer that lies on the thing cuts its shape out of
 * the mark, so there the finder answers for the same thing in the picture without the layer; elsewhere the mark is kept.
 * Null when the mark is a part of the layer. `behind`: the layer will stand behind it, so its colour shows at the outline.
 */
export async function markedInFront(
  document: Document, layer: Layer, marked: Float32Array, renderer: Compositor, signal: AbortSignal, behind = true,
): Promise<Float32Array | null> {
  const { height, width } = document, { read, sampleKey } = pictureWithout(document, layer.id, renderer), alone = layerAlone(document, layer.id, renderer);
  if (isPartOfLayer(marked, document, alone)) return null;
  const { x, y, w, h } = layerDocumentBounds(layer), rim = Math.ceil(Math.max(width, height) * 0.01);
  const left = Math.max(0, Math.floor(x) - rim), right = Math.min(width, Math.ceil(x + w) + rim), top = Math.max(0, Math.floor(y) - rim), foot = Math.min(height, Math.ceil(y + h) + rim);
  const under = (at: number) => { const px = at % width, py = (at - px) / width; return px >= left && px < right && py >= top && py < foot; };
  const { selectAskObject } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
  const { components, labels } = labelComponents(Uint8Array.from(marked, (value) => (value >= 0.5 ? 1 : 0)), width, height);
  const parts = [...components].sort((a, b) => b.pixels - a.pixels).slice(0, PARTS);
  const whole = marked.slice();
  let looked = false;
  for (const { box, id, pixels } of parts) {
    if (pixels < parts[0]!.pixels * CRUMB || box.x >= right || box.x + box.width <= left || box.y >= foot || box.y + box.height <= top) continue;
    const { point } = deepestPoint(Uint8Array.from(labels, (label) => (label === id ? 1 : 0)), width, box)!;
    const answer = await selectAskObject({ sampleKey, docWidth: width, docHeight: height, read: () => read(SAMPLE_EDGE), readAt: read, points: [point], mode: 'click', signal });
    signal.throwIfAborted();
    const found = answer.ok ? answer.mask : (await thingUnderPress(document, layer.id, point, renderer, signal, { guess: true })).inFront;
    signal.throwIfAborted();
    let away = 0, same = 0;
    if (found) for (let i = 0; i < found.length; i += 1) if (found[i]! >= 0.5 && !under(i)) { away += 1; if (marked[i]! >= 0.5) same += 1; }
    if (!found || same < away * SAME_THING) continue;
    for (let py = top; py < foot; py += 1) for (let i = py * width + left; i < py * width + right; i += 1) {
      if (labels[i] === id || (!looked && marked[i]! < 0.5)) whole[i] = 0;
      whole[i] = Math.max(whole[i]!, found[i]!);
    }
    looked = true;
  }
  return readEdge({ mask: whole, photo: read(Math.max(width, height)), letters: behind ? colorOf(alone) : null, twice: false }, signal);
}

/** Up to this many pixels hair is read twice; above it the second time costs more seconds than it shows. */
const TWICE = 12_000_000;

/** What stands under a press, looked for in `picture`, the photo without the layer (`thingInPicture`). Its outline is then read from the photo itself. */
export async function thingUnderPress(
  document: Document, layerId: string, point: PressPoint, renderer: Compositor, signal: AbortSignal,
  options: { readonly guess?: boolean; readonly onCoarse?: (thing: CoarseThing) => void; readonly onDownload?: (progress: FinderDownload) => void } = {},
  picture: PressedPicture = pictureWithout(document, layerId, renderer),
): Promise<ThingUnderPress> {
  const { finder, isPerson, thing } = await thingInPicture(picture, point, signal, options);
  if (!thing) return { inFront: null, finder };
  const photo = await picture.readAsync(Math.max(document.width, document.height), signal);
  signal.throwIfAborted();
  if (!photo) throw new Error('photo-unread');
  // The thing may be kept for the next press; the worker takes what it is given.
  return { inFront: await readEdge({ mask: thing.slice(), photo, letters: colorOf(layerAlone(document, layerId, renderer)), twice: isPerson && thing.length <= TWICE, person: isPerson }, signal), finder };
}
