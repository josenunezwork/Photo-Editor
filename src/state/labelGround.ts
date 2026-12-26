import { sourceToDocumentPoint, tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { planPointTextLayerV1 } from '@/lib/text/pointTextSourcePlan';
import { measureTextInkBounds } from '@/lib/text/text';
import { growShapeLayer, type ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import type { Document } from '@/model/Document';
import { layerSourceSize, type Layer, type TextContent } from '@/model/Layer';
import type { ShapeWithWords } from '@/model/shapeWithWords';
import type { Point } from '@/model/types';
import type { VectorAnchor } from '@/model/VectorContent';

import { openWordSeat } from './textInShape';

// The ground of a label gets as long as its words need. A circle or a burst keeps its form, and its words get smaller.

/**
 * Clear space at either end of the words, as a share of the badge's height, on the designs that can be of any length.
 * They go by the design's name, which its shape's layer carries.
 */
export const LABEL_END_ROOM: Readonly<Partial<Record<string, number>>> = {
  'Block': 0.4, 'Pill': 0.5, 'Outlined pill': 0.5, 'Price tag': 0.56, 'Outlined price tag': 0.56,
};
/** The longest a label gets, as a share of the photo from side to side. */
export const LONGEST_LABEL = 0.92;
/** A label with up to this many times its usual room at the ends was made for its words, and gets shorter with them too. */
const SNUG = 1.25;
/** A label this close to a side of the photo keeps its place there, as a share of the photo's short side. */
const AT_THE_SIDE = 0.07;

export interface FittedLabel {
  readonly shape: Layer;
  readonly text: Layer;
  /** The room the shape's layer needed for it. */
  readonly growth: ShapeLayerGrowth | null;
}

const widthOf = (text: TextContent): number | null => {
  const ink = measureTextInkBounds(text, 0);
  return ink && ink.right > ink.left ? ink.right - ink.left : null;
};

/** `anchor` with everything left of `middle` moved by `-by`, everything right of it by `by`. */
function apart(anchor: VectorAnchor, middle: number, by: number): VectorAnchor {
  const dx = anchor.x < middle ? -by : by;
  const moved = ({ x, y }: Point): Point => ({ x: x + dx, y });
  return { ...anchor, x: anchor.x + dx, ...(anchor.hIn ? { hIn: moved(anchor.hIn) } : {}), ...(anchor.hOut ? { hOut: moved(anchor.hOut) } : {}) };
}

/** How far each of `corners` can go along `way` before it leaves the photo, for the one that leaves it first. */
const roomFor = (corners: readonly Point[], way: Point, { height, width }: Pick<Document, 'height' | 'width'>): number => Math.min(...corners.flatMap(({ x, y }) => [
  way.x === 0 ? Infinity : ((way.x > 0 ? width : 0) - x) / way.x,
  way.y === 0 ? Infinity : ((way.y > 0 ? height : 0) - y) / way.y,
]));

/** How far a label that got `by` longer at both ends slides: at a side of the photo that end stays, and elsewhere both ends stay on the photo. */
function slideOf(roomLeft: number, roomRight: number, by: number, near: number): number {
  if (roomLeft <= near && roomLeft <= roomRight) return by;
  if (roomRight <= near) return -by;
  return Math.max(0, by - roomLeft + near) - Math.max(0, by - roomRight + near);
}

/**
 * A label with other words: its ground as long as they need, and the words `size` large where there is room. Null when
 * the ground stays as it is: it has a form of its own, or these words need no other length.
 */
export function labelForWords({ group, shape, text }: ShapeWithWords, words: TextContent, size: number, document: Document, maxTextureSize: number): FittedLabel | null {
  const room = LABEL_END_ROOM[shape.name], [drawn] = shape.vector?.shapes ?? [], before = text.text;
  if (room === undefined || !drawn || shape.vector?.shapes.length !== 1 || shape.quad || !before || !words.content.trim()) return null;
  const ink = measureTextInkBounds(before, 0);
  const onPhoto = ink && trySourceToDocumentPoint(text, { x: (ink.left + ink.right) / 2, y: (ink.top + ink.bottom) / 2 });
  const middle = onPhoto && tryDocumentToSourcePoint(shape, onPhoto);
  if (!ink || !middle) return null;

  const anchors = drawn.path.subpaths.flatMap((subpath) => subpath.anchors), xs = anchors.map(({ x }) => x), ys = anchors.map(({ y }) => y);
  const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys), w = right - left, h = bottom - top;
  // One pixel of the shape on the photo, and one of the text in the shape's own.
  const scale = shape.size.w / layerSourceSize(shape).w, toShape = text.size.w / layerSourceSize(text).w / scale;
  // A turned label gets longer the way it lies.
  const way = { x: Math.cos(shape.rotation), y: Math.sin(shape.rotation) };
  const endAt = (x: number) => [top, bottom].map((y) => sourceToDocumentPoint(shape, { x, y }));
  const roomLeft = roomFor(endAt(left), { x: -way.x, y: -way.y }, document), roomRight = roomFor(endAt(right), way, document);
  const near = AT_THE_SIDE * Math.min(document.width, document.height);
  const longerBy = (by: number): FittedLabel | null => {
    const slide = Math.round(slideOf(roomLeft, roomRight, by * scale, near));
    const placed = (layer: Layer): Layer => (slide === 0 ? layer : { ...layer, offset: { x: layer.offset.x + way.x * slide, y: layer.offset.y + way.y * slide } });
    const path = { ...drawn.path, subpaths: drawn.path.subpaths.map((subpath) => ({ ...subpath, anchors: subpath.anchors.map((anchor) => apart(anchor, middle.x, by)) })) };
    const vector = { ...shape.vector, shapes: [{ ...drawn, path }] };
    const growth = growShapeLayer(placed(shape), vector, document, maxTextureSize);
    const longer = growth?.layer ?? { ...placed(shape), vector };
    const seated = openWordSeat({ group, shape: longer, text: placed(text) })?.settle(before, words, size);
    const plan = seated && planPointTextLayerV1(placed(text), seated, document.layers);
    return !plan || plan.kind === 'refused' ? null : { shape: longer, text: plan.layer, growth };
  };

  // In the longest label the words are as large as its height lets them be: two lines are smaller, and need less of it.
  const longest = Math.max(w, LONGEST_LABEL * (w + (roomLeft + roomRight) / scale));
  const roomy = longerBy(Math.ceil((longest - w) / 2))?.text.text, wordsWidth = roomy && widthOf(roomy);
  if (!wordsWidth) return null;
  const usual = 2 * room * h, free = w - (ink.right - ink.left) * toShape;
  const snug = free <= usual * SNUG;
  // Words that had been squeezed in left less at the ends than belongs there.
  const need = wordsWidth * toShape + (snug && free >= usual / SNUG ? free : usual);
  // Whole pixels at both ends, so the edges stay sharp.
  const by = Math.round((Math.min(longest, Math.max(h * 1.05, need)) - w) / 2);
  return by === 0 || (by < 0 && !snug) ? null : longerBy(by);
}
