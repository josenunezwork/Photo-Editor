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

/** Copied badges that lie on others move to the next free place beside them: to the right, or below, or back. With anything else among the copies they all stay. */
export function besideOriginals(withCopies: Document, copyIds: CopyIds): Document {
  const { height, layers, width } = withCopies;
  const copied = new Set(copyIds.values());
  const badges = badgesIn(withCopies).map(({ group, shape }) => ({ copy: copied.has(group.id), box: layerContentBounds(shape) }));
  const copies = badges.filter(({ copy }) => copy).map(({ box }) => box), others = badges.filter(({ copy }) => !copy).map(({ box }) => box);
  const own = unionBox(copies);
  const free = (box: ContentBox) => others.every((other) => apart(box, other));
  if (!own || copies.length * 3 !== copied.size || free(own)) return withCopies;
  const gap = GAP * Math.min(...copies.flatMap(({ h, w }) => [h, w]));
  const at = ({ x, y }: Point): ContentBox => ({ ...own, x: own.x + x, y: own.y + y });
  // A badge that hangs over the edge of the photo may do so beside itself too.
  const inPhoto = ({ h, w, x, y }: ContentBox) => x >= Math.min(0, own.x) && y >= Math.min(0, own.y)
    && x + w <= Math.max(width, own.x + own.w) && y + h <= Math.max(height, own.y + own.h);
  const across = Math.round(own.w + gap), down = Math.round(own.h + gap), little = Math.max(1, Math.round(gap));
  const beside = [{ x: across, y: 0 }, { x: 0, y: down }, { x: -across, y: 0 }, { x: 0, y: -down }]
    .flatMap((way) => ROW.map((steps): Point => ({ x: way.x * steps, y: way.y * steps }))).filter((shift) => inPhoto(at(shift)));
  const { x, y } = beside.find((shift) => free(at(shift))) ?? beside[0]
    ?? { x: own.x + own.w / 2 < width / 2 ? little : -little, y: own.y + own.h / 2 < height / 2 ? little : -little };
  const moved = (layer: Layer) => mappedLayer(layer, { a: 1, b: 0, c: 0, d: 1, e: x, f: y }) ?? layer;
  return { ...withCopies, layers: layers.map((layer) => (copied.has(layer.id) && layer.type === 'raster' ? moved(layer) : layer)) };
}

/** Duplicate for badges, in one History step. */
export function duplicateBadges(groupIds: readonly string[]): void {
  useEditorStore.getState().duplicateActiveLayer({
    moved: { layerIds: groupIds, place: (withCopies, copyIds) => withNextNumbers(besideOriginals(withCopies, copyIds), copyIds) },
  });
}
