/**
 * Which layers carry the photo a person sees. Finding a subject reads the finished picture, while a mask belongs to a
 * layer, and the selected layer may be empty, a copy underneath, or an adjustment. What acts on a found subject asks here.
 */
import { layerDocumentBounds, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { layerContentBounds, layerHasPaint, layerStrengthAt } from '@/lib/layer/layerContentBounds';
import { layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';
import { projectLayerGrouping } from '@/lib/layer/layerGrouping';
import type { Document } from '@/model/Document';
import { createGroupLayer, findLayerById, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { Point } from '@/model/types';
import type { PhotoMaskTarget } from './photoMaskLayers';

export type PhotoMaskTargetResult = { readonly status: 'ready'; readonly target: PhotoMaskTarget }
  | { readonly status: 'none' } | { readonly status: 'locked'; readonly name: string };

const GRID = 6;
/** For one layer's own paint, which may be a thin line. */
const FINE_GRID = 16;
/** A read finds paint up to four pixels away, so points this far apart leave no gap. */
const GAPLESS = 8;
/** Weaker than this, a layer is a tint over what is under it. */
const SEEN = 0.25;
/** The layer a person selected counts from here: a soft shadow or a faint tint is what they mean to mask. */
const FAINT = 0.03;
/** From here on, nothing under the layer shows. */
const COVERS = 0.95;
/** The share of the subject a placed picture must hold to be part of the photo, not something standing on it. */
const PART = 0.1;

function gridPoints(x: number, y: number, w: number, h: number, grid = GRID): Point[] {
  const at = (index: number, start: number, length: number) => Math.min(start + length - 1, Math.floor(start + (index + 0.5) * length / grid));
  return Array.from({ length: grid * grid }, (_, index) => ({ x: at(index % grid, x, w), y: at(Math.floor(index / grid), y, h) }));
}

/** Points well inside the subject; the strongest found when it is too thin or soft to have any. */
function subjectPoints({ bounds, data, width }: Selection): Point[] {
  if (!bounds) return [];
  const points = gridPoints(bounds.x, bounds.y, bounds.w, bounds.h)
    .map((point) => ({ point, coverage: data[point.y * width + point.x] ?? 0 })).filter(({ coverage }) => coverage > 0);
  const inside = points.filter(({ coverage }) => coverage >= 0.9);
  if (inside.length) return inside.map(({ point }) => point);
  if (points.length) return points.map(({ point }) => point);
  let best = 0, bestAt = 0;
  for (let y = bounds.y; y < bounds.y + bounds.h; y += 1) {
    for (let x = bounds.x; x < bounds.x + bounds.w; x += 1) if (data[y * width + x]! > best) { best = data[y * width + x]!; bestAt = y * width + x; }
  }
  return best > 0 ? [{ x: bestAt % width, y: Math.floor(bestAt / width) }] : [];
}

/** The layer and the groups it sits in, innermost first. */
function lineage(document: Document, layer: Layer): Layer[] {
  const line: Layer[] = [];
  for (let part: Layer | null = layer; part && !line.includes(part); part = findLayerById(document.layers, part.parentId) ?? null) line.push(part);
  return line;
}

interface SeenLayer { readonly layer: Layer; readonly share: number; readonly clear: boolean }

/** Every pixel, text and shape layer from the top down, with the share of the points where it is really seen, until nothing under shows. */
function seenLayers(document: Document, points: readonly Point[], seenFrom = SEEN): SeenLayer[] {
  const seen: SeenLayer[] = [];
  let open = [...points];
  for (let index = document.layers.length - 1; index >= 0 && open.length > points.length * 0.03; index -= 1) {
    const layer = document.layers[index]!;
    if (layer.type !== 'raster' || layer.clipToBelow) continue;
    const line = lineage(document, layer);
    if (line.some(({ visible }) => !visible)) continue;
    // What is inside a group with a mask never counts as covering: the mask may let something through beside the points.
    const solid = line.every(({ blendMode, hasMask, maskEnabled, type }) => (blendMode === 'normal' || blendMode === 'pass-through')
      && !(type === 'group' && hasMask && maskEnabled));
    const strengths = open.map((point) => layerStrengthAt(document.layers, layer, point));
    seen.push({ layer, share: strengths.filter((strength) => strength >= seenFrom).length / points.length, clear: strengths.some((strength) => strength < seenFrom) });
    if (solid) open = open.filter((_, at) => strengths[at]! < COVERS);
  }
  return seen;
}

const isPicture = ({ text, vector }: Layer) => !text && !vector;

function fillsDocument(document: Document, layer: Layer): boolean {
  const { x, y, w, h } = layerDocumentBounds(layer);
  return x <= 1 && y <= 1 && x + w >= document.width - 1 && y + h >= document.height - 1;
}

/**
 * The photo that is cut out, when it lies on another picture: a new background fills its frame then and not the whole
 * picture. Null where nothing is seen under it and its copies, or first a plain canvas that fills the picture.
 */
export function photoOnAnother(document: Document, cutOut: Layer, copiesBelow: readonly string[], isPlain: (layer: Layer) => boolean): Layer | null {
  const { layers } = document;
  // The layers of one photo lie in a group, retouches over the photo itself.
  const photo = cutOut.type === 'group' ? layers.find((layer) => layer.type === 'raster' && lineage(document, layer).includes(cutOut)) : cutOut;
  if (!photo || fillsDocument(document, photo)) return null;
  const under = layers.slice(0, layers.indexOf(cutOut)).reverse().find((layer) => layer.type === 'raster' && !copiesBelow.includes(layer.id)
    && layerHasVisibleAncestry(document, layer) && (!isPicture(layer) || layerHasPaint(layer)));
  return under && !(fillsDocument(document, under) && isPlain(under)) ? photo : null;
}

/** The picture layer a person takes for the photo: the topmost one seen that fills the document, else the topmost one seen. */
export function photoLayerSeen(document: Document): Layer | null {
  const seen = seenLayers(document, gridPoints(0, 0, document.width, document.height)).filter(({ layer, share }) => isPicture(layer) && share >= 0.05);
  return (seen.find(({ layer }) => fillsDocument(document, layer)) ?? seen[0])?.layer ?? null;
}

/** From this share of the points on, the chosen layer is the one a person means there. */
const CHOSEN = 0.25;

/** The picture layer whose own pixels are seen at the points: the chosen one where it is among them, else the one seen at most of them. What only tints or lies clear over the photo is none. */
export function pictureSeenAt(document: Document, points: readonly Point[]): Layer | null {
  const seen = seenLayers(document, points, 0.5).filter(({ layer, share }) => share > 0 && isPicture(layer) && layer.blendMode === 'normal');
  return (seen.find(({ layer, share }) => layer.id === document.activeLayerId && share >= CHOSEN) ?? seen.sort((a, b) => b.share - a.share)[0])?.layer ?? null;
}

/** The layer or group whose mask already cuts the visible photo out, so a new background only has to go under it. */
export function maskedPhotoLayer(document: Document): Layer | null {
  const seen = seenLayers(document, gridPoints(0, 0, document.width, document.height)).filter(({ layer, share }) => isPicture(layer) && share >= 0.05);
  const chosen = seen.find(({ layer }) => layer.id === document.activeLayerId) ?? seen.find(({ layer }) => fillsDocument(document, layer));
  const owner = chosen && lineage(document, chosen.layer).find(({ hasMask, maskEnabled }) => hasMask && maskEnabled);
  // A mask that still shows the whole layer has cut nothing out.
  return owner && (owner.type === 'group' || chosen.clear) ? owner : null;
}

/**
 * Selected points where the layer's own paint may be. A thin frame runs along the edge of its paint, outside even the
 * outermost point of the grid, so first come points from the middle of each side inwards, wherever the paint ends there.
 * Then the grid: a line or a thin shadow slips between the points spread over the selection.
 */
function paintPoints(layer: Layer, { bounds, data, width }: Selection): Point[][] {
  const paint = layerContentBounds(layer);
  const left = Math.floor(paint.x), top = Math.floor(paint.y), right = Math.ceil(paint.x + paint.w), bottom = Math.ceil(paint.y + paint.h);
  const x = Math.max(bounds!.x, left), y = Math.max(bounds!.y, top);
  const w = Math.min(bounds!.x + bounds!.w, right) - x, h = Math.min(bounds!.y + bounds!.h, bottom) - y;
  if (w <= 0 || h <= 0) return [];
  // `before` and `after`: how far the paint goes on past the two sides.
  const inwards = (length: number, before: number, after: number, place: (at: number) => Point): Point[] => {
    const gap = length / FINE_GRID / 2, steps = Array.from({ length: Math.ceil(gap / GAPLESS) }, (_, index) => Math.min(length - 1, (index + 0.5) * GAPLESS));
    return [...(before <= gap ? steps : []), ...(after <= gap ? steps.map((at) => length - 1 - at) : [])].map(place);
  };
  const sides = [...inwards(w, x - left, right - x - w, (at) => ({ x: x + at, y: y + Math.floor(h / 2) })),
    ...inwards(h, y - top, bottom - y - h, (at) => ({ x: x + Math.floor(w / 2), y: y + at }))];
  return [sides, gridPoints(x, y, w, h, FINE_GRID)].map((points) => points.filter((point) => data[point.y * width + point.x]! >= 0.5));
}

/** Whether a person sees any of this layer inside the selection. */
export function layerShowsInSelection(document: Document, layerId: string, selection: Selection): boolean {
  const showsAt = (points: readonly Point[]) => seenLayers(document, points, FAINT).some(({ layer, share }) => layer.id === layerId && share > 0);
  if (showsAt(subjectPoints(selection))) return true;
  const layer = findLayerById(document.layers, layerId);
  if (!layer || !selection.bounds || (isPicture(layer) && !layerHasPaint(layer))) return false;
  // Every point is a read from the graphics card for every layer above, so only those with something on them are asked about.
  return paintPoints(layer, selection).some((points) => showsAt(points.filter((point) => layerStrengthAt(document.layers, layer, point) >= FAINT)));
}

interface PhotoRun { readonly parts: readonly Layer[]; readonly parentId: string | null; readonly siblings: readonly Layer[]; readonly first: number; readonly last: number }

/**
 * The photo that shows the subject, as siblings from `first` to `last` in the innermost group that holds all its `parts`:
 * one layer, or several together (a retouch painted above it, an adjustment). Words, shapes and small pictures standing on
 * the photo stay out. Null where no layer shows the subject.
 */
function photoRun(document: Document, subject: Selection): PhotoRun | null {
  const seen = seenLayers(document, subjectPoints(subject));
  let parts = seen.filter(({ layer, share }) => isPicture(layer) && share >= PART).map(({ layer }) => layer);
  if (!parts.length) parts = seen.filter(({ share }) => share >= PART).map(({ layer }) => layer);
  if (!parts.length) return null;
  // Paint anywhere on a layer as large as the photo belongs to the photo, also where the subject is not.
  parts = seen.map(({ layer }) => layer).filter((layer) => parts.includes(layer)
    || (isPicture(layer) && fillsDocument(document, layer) && layerHasPaint(layer)));

  const lines = parts.map((layer) => lineage(document, layer).map(({ id }) => id));
  const parentId = lines[0]!.slice(1).find((id) => lines.every((line) => line.indexOf(id) > 0)) ?? null;
  const siblings = document.layers.filter((layer) => layer.parentId === parentId);
  const places = lines.map((line) => siblings.findIndex(({ id }) => line.includes(id)));
  const first = Math.min(...places);
  let last = Math.max(...places);
  // An adjustment right above would change a new background too: white would not stay white.
  for (let at = last + 1; at < siblings.length; at += 1) {
    const layer = siblings[at]!;
    if (layer.type === 'adjustment' || layer.clipToBelow) last = at;
    else if (layer.type !== 'raster' || !isPicture(layer) || layerHasPaint(layer)) break;
  }
  return { first, last, parentId, parts, siblings };
}

/** The layer or group that a change of the subject's look goes right over, or null where no layer shows the subject. */
export function topOfPhoto(document: Document, subject: Selection): Layer | null {
  const found = photoRun(document, subject);
  return found && found.siblings[found.last]!;
}

/** Where a mask that keeps `subject` goes: on the one layer that shows it, or on a new group when the photo is several layers together. */
export function photoMaskTarget(document: Document, subject: Selection, groupName: string, samePicture: (a: Layer, b: Layer) => boolean): PhotoMaskTargetResult {
  const found = photoRun(document, subject);
  if (!found) return { status: 'none' };
  const { first, last, parentId, parts, siblings } = found;
  const range = siblings.slice(first, last + 1);
  const locked = range.find((layer) => layerMaskEditLockedReason(document, layer));
  if (locked) return { status: 'locked', name: (lineage(document, locked).find((layer) => layer.locked) ?? locked).name };

  const base = range[0]!;
  const picture = parts[parts.length - 1]!;
  const copiesBelow = siblings.slice(0, first)
    .filter((layer) => layer.type === 'raster' && layer.visible && isPicture(layer) && samePicture(layer, picture)).map(({ id }) => id);
  if (base.type === 'raster' && !base.hasMask && !range.slice(1).some(({ clipToBelow }) => !clipToBelow)) {
    return { status: 'ready', target: { layer: base, document, copiesBelow } };
  }
  const group = createGroupLayer({ name: groupName, width: document.width, height: document.height, parentId, blendMode: 'normal' });
  const rootIds = range.map(({ id }) => id);
  const inside = (layer: Layer) => lineage(document, layer).some(({ id }) => rootIds.includes(id));
  const grouped = projectLayerGrouping(document, {
    rootIds, parentId, layerIndex: document.layers.reduce((top, layer, at) => (inside(layer) ? at : top), -1),
  }, group);
  return { status: 'ready', target: { layer: findLayerById(grouped.layers, group.id) ?? group, document: grouped, copiesBelow } };
}
