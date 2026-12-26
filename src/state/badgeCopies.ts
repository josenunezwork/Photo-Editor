import { layerContentBounds, unionBox, type ContentBox } from '@/lib/layer/layerContentBounds';
import { mappedLayer } from '@/lib/layer/layerSetTransform';
import { planPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { textLayerNameAfterEdit } from '@/lib/text/textLayerName';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { shapeWithWords, type ShapeWithWords } from '@/model/shapeWithWords';
import type { Point } from '@/model/types';

import { layerName } from './editorStateHelpers';
import { useEditorStore } from './editorStore';
import { openWordSeat } from './textInShape';

// The copy of a badge is the next one of its row: beside the first, with the next number in the picture and in the name.

/** Leads from a layer to its copy. */
type CopyIds = ReadonlyMap<string, string>;

/** The clear space between a badge and its copy, as a share of the shorter side. */
const GAP = 0.2;
/** How many places along a row are looked at. */
const ROW = [1, 2, 3, 4, 5, 6, 7, 8, 9];
/** Right, below, left, above. */
const WAYS: readonly Point[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 }];

/** The number of a badge that counts steps; a price or a year is none. */
function stepOf({ text }: Layer): number | null {
  const words = text?.content.trim() ?? '';
  return /^\d{1,2}$/u.test(words) ? Number(words) : null;
}

const badgesIn = (document: Document): readonly ShapeWithWords[] => (
  document.layers.flatMap((layer) => (layer.vector && shapeWithWords(document, layer)) || []));

function saying({ group, shape, text: layer }: ShapeWithWords, step: number, layers: readonly Layer[]): Layer {
  const text = layer.text!, content = String(step);
  const next = { ...text, content, runs: content.length === text.content.length ? text.runs : undefined };
  const plan = planPointTextLayerV1(layer, openWordSeat({ group, shape, text: layer })?.settle(text, next) ?? next, layers);
  return plan.kind === 'refused' ? layer : { ...plan.layer, name: textLayerNameAfterEdit(layer.name, text.content, content) };
}

/** Copies whose number is taken in this photo get the next one, and a name the app gave goes along. */
export function withNextNumbers(withCopies: Document, copyIds: CopyIds): Document {
  const copied = new Set(copyIds.values());
  const badges = badgesIn(withCopies);
  const taken = new Set(badges.filter(({ group }) => !copied.has(group.id)).map(({ text }) => stepOf(text)));
  let last = Math.max(0, ...badges.map(({ text }) => stepOf(text) ?? 0));
  const copies = badges.filter(({ group }) => copied.has(group.id)).sort((a, b) => (stepOf(a.text) ?? 0) - (stepOf(b.text) ?? 0));
  return copies.reduce((document, pair) => {
    const { group, text } = pair, was = stepOf(text);
    const step = was !== null && taken.has(was) ? (last += 1) : was;
    const others = { ...document, layers: document.layers.filter(({ id }) => id !== group.id) };
    const own = `Badge ${step}`;
    const name = !/^Badge \d+ copy( \d+)?$/u.test(group.name) ? group.name
      : step !== null && others.layers.every((layer) => layer.name !== own) ? own : layerName(others, 'Badge');
    return { ...document, layers: document.layers.map((layer) => (layer.id === group.id ? { ...layer, name }
      : layer.id === text.id && step !== null && step !== was ? saying(pair, step, document.layers) : layer)) };
  }, withCopies);
}

const apart = (a: ContentBox, b: ContentBox) => a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h;
const shifted = (box: ContentBox, { x, y }: Point): ContentBox => ({ ...box, x: box.x + x, y: box.y + y });

/**
 * Copied badges that lie on others move beside them: all alike, so that a row stays a row, or each beside its own where
 * no such place is free for all. With anything else among the copies they all stay.
 */
export function besideOriginals(withCopies: Document, copyIds: CopyIds): Document {
  const { height, layers, width } = withCopies;
  const copied = new Set(copyIds.values());
  const badges = badgesIn(withCopies).map(({ group, shape, text }) => ({ copy: copied.has(group.id), box: layerContentBounds(shape), ids: [shape.id, text.id] }));
  const copies = badges.filter(({ copy }) => copy), others = badges.filter(({ copy }) => !copy).map(({ box }) => box);
  const boxes = copies.map(({ box }) => box), row = unionBox(boxes);
  const free = (box: ContentBox, taken: readonly ContentBox[]) => taken.every((other) => apart(box, other));
  if (!row || copies.length * 3 !== copied.size || boxes.every((box) => free(box, others))) return withCopies;
  // A badge that hangs over the edge of the photo may do so beside itself too.
  const inPhoto = (box: ContentBox, { x, y }: Point) => box.x + x >= Math.min(0, box.x) && box.y + y >= Math.min(0, box.y)
    && box.x + box.w + x <= Math.max(width, box.x + box.w) && box.y + box.h + y <= Math.max(height, box.y + box.h);
  const gap = GAP * Math.min(...boxes.flatMap(({ h, w }) => [h, w]));
  const largest = { w: Math.max(...boxes.map(({ w }) => w)), h: Math.max(...boxes.map(({ h }) => h)) };
  // A set spread over the photo has room a badge further on, a close row only behind its last one.
  const along = (way: Point) => [largest, row].flatMap(({ h, w }) => ROW.map((steps): Point => (
    { x: way.x * steps * Math.round(w + gap), y: way.y * steps * Math.round(h + gap) }))).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
  const together = WAYS.flatMap(along).find((shift) => boxes.every((box) => inPhoto(box, shift) && free(shifted(box, shift), others)));
  const taken = [...others], shifts = new Map<string, Point>();
  for (const { box, ids } of copies) {
    const own = GAP * Math.min(box.h, box.w), little = Math.max(1, Math.round(own));
    const beside = ROW.flatMap((steps) => WAYS.map((way): Point => ({ x: way.x * steps * Math.round(box.w + own), y: way.y * steps * Math.round(box.h + own) })))
      .filter((shift) => inPhoto(box, shift));
    const shift = together ?? [{ x: 0, y: 0 }, ...beside].find((place) => free(shifted(box, place), taken)) ?? beside[0]
      ?? { x: box.x + box.w / 2 < width / 2 ? little : -little, y: box.y + box.h / 2 < height / 2 ? little : -little };
    taken.push(shifted(box, shift));
    for (const id of ids) shifts.set(id, shift);
  }
  return { ...withCopies, layers: layers.map((layer) => {
    const { x, y } = shifts.get(layer.id) ?? { x: 0, y: 0 };
    return mappedLayer(layer, { a: 1, b: 0, c: 0, d: 1, e: x, f: y }) ?? layer;
  }) };
}

/** Duplicate for badges, in one History step. */
export function duplicateBadges(groupIds: readonly string[]): void {
  useEditorStore.getState().duplicateActiveLayer({
    moved: { layerIds: groupIds, place: (withCopies, copyIds) => withNextNumbers(besideOriginals(withCopies, copyIds), copyIds) },
  });
}
