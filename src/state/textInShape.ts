import { tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { measureTextInkBounds } from '@/lib/text/text';
import { flattenVectorPath } from '@/lib/vector/vector';
import { layerSourceSize, type TextContent } from '@/model/Layer';
import type { ShapeWithWords } from '@/model/shapeWithWords';
import type { Point } from '@/model/types';
import type { VectorPath } from '@/model/VectorContent';

import { MAX_TEXT_FONT_SIZE, MIN_TEXT_FONT_SIZE, scaleTextContentUniformly } from './textStateHelpers';

// Words in the middle of a shape: they keep that middle while they are typed, and get smaller before they leave it.

/** How tall capitals are, as a share of the way from their middle to the nearest edge. */
const CAPITALS = 0.76;
/** The clear space between the words and the edge, as a share of the same distance. */
const CLEARANCE = 0.2;

type Edge = readonly [Point, Point];

/** What a shape leaves for words, in the text's own pixels. */
export interface WordRoom {
  readonly center: Point;
  /** The shape's edges, counted from the middle of the words. */
  readonly edges: readonly Edge[];
  /** From the middle to the nearest edge. */
  readonly reach: number;
  readonly clear: number;
}

function distanceToEdge([a, b]: Edge): number {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  const along = length === 0 ? 0 : Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / length));
  return Math.hypot(a.x + dx * along, a.y + dy * along);
}

/** How many times larger a box `halfW` by `halfH` round the middle may get before it meets this edge. */
function boxScaleAtEdge([a, b]: Edge, halfW: number, halfH: number): number {
  const at = (t: number) => Math.max(Math.abs(a.x + (b.x - a.x) * t) / halfW, Math.abs(a.y + (b.y - a.y) * t) / halfH);
  const u0 = a.x / halfW, u1 = b.x / halfW, v0 = a.y / halfH, v1 = b.y / halfH;
  // The nearest point is an end, where the edge crosses an axis, or where it crosses a diagonal of the box.
  const turns = [[u0, u1], [v0, v1], [u0 - v0, u1 - v1], [u0 + v0, u1 + v1]]
    .map(([from, to]) => from! / (from! - to!)).filter((t) => t > 0 && t < 1);
  return Math.min(at(0), at(1), ...turns.map(at));
}

function isInside(edges: readonly Edge[]): boolean {
  let inside = false;
  for (const [a, b] of edges) {
    if ((a.y > 0) !== (b.y > 0) && a.x + ((b.x - a.x) * -a.y) / (b.y - a.y) > 0) inside = !inside;
  }
  return inside;
}

/** The room round `center` in a shape whose points `place` puts in the text's pixels; null when the middle lies outside it. */
export function wordRoom(path: VectorPath, center: Point, outline: number, place: (point: Point) => Point | null = (point) => point): WordRoom | null {
  if (path.subpaths.length === 0 || path.subpaths.some((subpath) => !subpath.closed)) return null;
  const edges: Edge[] = [];
  for (const { points } of flattenVectorPath(path)) {
    const placed = points.map((point) => { const at = place(point); return at && { x: at.x - center.x, y: at.y - center.y }; });
    if (!placed.every((point) => point !== null)) return null;
    placed.forEach((point, index) => edges.push([point, placed[(index + 1) % placed.length]!]));
  }
  const reach = Math.min(...edges.map(distanceToEdge));
  return isInside(edges) && reach > 1 ? { center, edges, reach, clear: reach * CLEARANCE + outline } : null;
}

interface WordsBox { readonly x: number; readonly y: number; readonly halfW: number; readonly halfH: number; readonly capitals: number }

/** The words' own middle and reach. Up and down it is the middle of the capitals, so a tail or a comma does not lift the line. */
function measureWords(text: TextContent): WordsBox | null {
  const lines = text.content.trim() ? text.content : 'H';
  const caps = measureTextInkBounds({ ...text, content: lines.replace(/[^\n]/gu, (letter) => 'H'.repeat(letter.length)) }, 0);
  const line = measureTextInkBounds({ ...text, content: 'H', runs: undefined, paragraphs: undefined }, 0);
  const ink = text.content.trim() ? measureTextInkBounds(text, 0) : caps;
  if (!caps || !line || !ink || !(ink.right > ink.left) || !(caps.bottom > caps.top)) return null;
  const y = (caps.top + caps.bottom) / 2;
  return {
    x: (ink.left + ink.right) / 2, y, halfW: (ink.right - ink.left) / 2,
    halfH: Math.max(y - Math.min(ink.top, caps.top), Math.max(ink.bottom, caps.bottom) - y), capitals: line.bottom - line.top,
  };
}

function fits(words: WordsBox, room: WordRoom): boolean {
  const halfW = words.halfW + room.clear, halfH = words.halfH + room.clear;
  return room.edges.every((edge) => boxScaleAtEdge(edge, halfW, halfH) >= 1);
}

const atSize = (text: TextContent, size: number): TextContent | null => (size === text.fontSize ? text : scaleTextContentUniformly(text, size / text.fontSize));

/** The size a line of words has in this room when nothing is too long. */
export function naturalWordSize(text: TextContent, room: WordRoom): number {
  const words = measureWords(text);
  const size = words ? (text.fontSize * CAPITALS * room.reach) / words.capitals : text.fontSize;
  return Math.max(MIN_TEXT_FONT_SIZE, Math.min(MAX_TEXT_FONT_SIZE, Math.round(size)));
}

/** `text` as large as `largest` allows and the room holds, with its middle on the room's. */
export function wordsInRoom(text: TextContent, room: WordRoom, largest: number): TextContent {
  let low = MIN_TEXT_FONT_SIZE, high = Math.max(low, Math.round(largest));
  const holds = (size: number) => {
    const sized = atSize(text, size), words = sized && measureWords(sized);
    return Boolean(words && fits(words, room));
  };
  if (holds(high)) low = high;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (holds(middle)) low = middle; else high = middle - 1;
  }
  const sized = atSize(text, low) ?? text, words = measureWords(sized);
  if (!words) return text;
  // Text begins on a whole pixel, so finished words lie exactly where they were typed.
  return { ...sized, x: Math.round(sized.x + room.center.x - words.x), y: Math.round(sized.y + room.center.y - words.y) };
}

/** Where the letters of `text` stand, for drawing it with SVG. */
export function wordsBaseline(text: TextContent): number {
  return measureTextInkBounds({ ...text, content: 'H' }, 0)?.bottom ?? text.y + text.fontSize;
}

/** Keeps the words of an open text edit in their shape. */
export interface WordSeat {
  /** `before` is the text the change started from. `size` is one just picked, which becomes the largest. */
  readonly settle: (before: TextContent, after: TextContent, size?: number) => TextContent;
  /** How large the words are wherever they have the room. */
  readonly largest: () => number;
}

/** Null unless the text is centered words in the middle of a closed shape: text set to one side keeps that side. */
export function openWordSeat({ shape, text: layer }: ShapeWithWords): WordSeat | null {
  const { text } = layer, content = shape.vector;
  if (!text || !content || text.align !== 'center' || text.boxWidth || text.paragraphs?.length || content.shapes.length !== 1) return null;
  const opened = measureWords(text);
  const [drawn] = content.shapes;
  if (!opened || !drawn) return null;
  const place = (point: Point): Point | null => {
    const onPhoto = trySourceToDocumentPoint(shape, point);
    return onPhoto && tryDocumentToSourcePoint(layer, onPhoto);
  };
  const thickness = drawn.stroke.enabled ? drawn.stroke.width * (shape.size.w / layerSourceSize(shape).w) * (layerSourceSize(layer).w / layer.size.w) : 0;
  const room = wordRoom(drawn.path, { x: opened.x, y: opened.y }, thickness, place);
  if (!room) return null;
  const natural = naturalWordSize(text, room);
  // Words that were made smaller to fit may grow again; a size somebody chose stays the largest.
  const larger = atSize(text, Math.min(MAX_TEXT_FONT_SIZE, Math.ceil(text.fontSize * 1.05) + 1));
  const largerWords = larger && measureWords(larger);
  let largest = natural > text.fontSize && largerWords && !fits(largerWords, room) ? natural : text.fontSize;
  return {
    settle: (before, after, size) => {
      largest = size ?? Math.max(largest, before.fontSize);
      return wordsInRoom(after, room, largest);
    },
    largest: () => largest,
  };
}
