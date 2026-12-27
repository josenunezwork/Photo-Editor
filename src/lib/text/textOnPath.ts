import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { textLayerNameFromContent } from '@/lib/text/textLayerName';
import { vectorPathMapped } from '@/lib/vector/shapeSourcePlan';
import { flattenVectorPath } from '@/lib/vector/vector';
import { DEFAULT_TEXT_CONTENT, type Layer, type TextPathBend } from '@/model/Layer';
import type { Point, Size } from '@/model/types';
import type { VectorPath, VectorSubpath } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';

/** What a letter takes along the line on average, as a share of the size: close enough to guess how long the words are. */
const LETTER_WIDTH = 0.58;
/** How much of a short line the words may fill. */
const FILLS = 0.9;
const SMALLEST_SIZE = 12;
/** The room between a painted shape and the words around it, as a share of their size: without it they run into it. */
const GAP = 0.22;

/** The path of a shape layer in pixels of the photo, or null without one of two points or more. */
export function pathOnPhoto(layer: Layer): VectorPath | null {
  const path = layer.vector?.shapes.find((shape) => shape.path.subpaths.some(({ anchors }) => anchors.length >= 2))?.path;
  if (!path) return null;
  let lost = false;
  const placed = vectorPathMapped(path, (point) => {
    const at = trySourceToDocumentPoint(layer, point);
    lost ||= !at;
    return at ?? point;
  });
  return lost ? null : placed;
}

/**
 * A path on the photo as the place, the bend and the size of a centered text. The words follow the path's longest line,
 * counted from that line's own top left corner. A line drawn from right to left is turned round, so that the words stand
 * upright. They stand in its middle, on a closed line at its top, and are made small enough to fit on it. Around a
 * `painted` shape they keep a little off its edge.
 */
export function buildTextPathBend(
  path: VectorPath, words: Readonly<{ letters: number; fontSize: number }>, photo: Size, painted = false,
): { readonly position: Point; readonly bend: TextPathBend; readonly fontSize: number } | null {
  let longest: { length: number; line: VectorSubpath; points: readonly Point[] } | null = null;
  for (const line of path.subpaths) {
    const flat = flattenVectorPath({ subpaths: [line] }, 0.5)[0];
    if (!flat || flat.points.length < 2) continue;
    const points = flat.closed ? [...flat.points, flat.points[0]!] : flat.points;
    const length = points.reduce((sum, { x, y }, i) => (i ? sum + Math.hypot(x - points[i - 1]!.x, y - points[i - 1]!.y) : 0), 0);
    if (length > 1 && (!longest || length > longest.length)) longest = { length, line, points };
  }
  if (!longest) return null;
  let { length, line, points } = longest;
  const fontSize = Math.max(SMALLEST_SIZE, Math.min(words.fontSize, Math.floor((length * FILLS) / (words.letters * LETTER_WIDTH))));
  if (painted && line.closed) {
    const xs = points.map(({ x }) => x), ys = points.map(({ y }) => y);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const grow = 1 + (2 * GAP * fontSize) / Math.max(1, Math.min(right - left, bottom - top));
    const outward = ({ x, y }: Point): Point => ({ x: (left + right) / 2 + (x - (left + right) / 2) * grow, y: (top + bottom) / 2 + (y - (top + bottom) / 2) * grow });
    line = vectorPathMapped({ subpaths: [line] }, outward).subpaths[0]!;
    points = points.map(outward);
    length *= grow;
  }
  const edge = (of: (point: Point) => number, size: number) => Math.max(0, Math.min(size - 1, Math.round(points.reduce((least, point) => Math.min(least, of(point)), Infinity))));
  const position = { x: edge(({ x }) => x, photo.w), y: edge(({ y }) => y, photo.h) };

  // On the screen y runs down: a closed line whose area is negative runs against the clock, and its top from right to left.
  const flip = line.closed
    ? points.reduce((area, { x, y }, i) => (i ? area + points[i - 1]!.x * y - x * points[i - 1]!.y : 0), 0) < 0
    : points[points.length - 1]!.x < points[0]!.x;
  let start = 0.5;
  if (line.closed) {
    const way = flip ? [...points].reverse() : points;
    let along = 0, lowest = 0, walked = 0, highest = Infinity, from = 0;
    way.forEach(({ x, y }, i) => {
      if (i) along += Math.hypot(x - way[i - 1]!.x, y - way[i - 1]!.y);
      if (y > way[lowest]!.y) { lowest = i; walked = along; }
    });
    // Round once from the lowest point: a line that begins at its own top would meet that top twice, at both ends.
    [...way.slice(lowest), ...way.slice(1, lowest + 1)].forEach(({ x, y }, i, round) => {
      const before = round[i - 1];
      if (before) walked += Math.hypot(x - before.x, y - before.y);
      if (y < highest - 0.5) { highest = y; from = walked; start = walked / length; }
      // A flat top, as a rectangle has: its middle.
      else if (y <= highest + 0.5 && before && before.y <= highest + 0.5) start = (from + walked) / 2 / length;
    });
    start %= 1;
  }
  const local = vectorPathMapped({ subpaths: [line] }, ({ x, y }) => ({ x: x - position.x, y: y - position.y }));
  return { position, fontSize, bend: { style: 'path', path: local, start, ...(flip ? { flip } : {}) } };
}

/** Adds a text whose words follow a path of the photo, as one step of History, with the Text tool in hand. Null when nothing was added. */
export function putTextOnPath(path: VectorPath, color: string, painted: boolean): { readonly documentId: string; readonly layerId: string } | null {
  // Taking up the Text tool gives new text its size, by the size of the photo.
  useEditorStore.getState().setActiveTool('text');
  const { activeLayerId: before, addTextLayer, document, toolOptions } = useEditorStore.getState();
  if (!document) return null;
  const content = toolOptions.textContent.trim() || DEFAULT_TEXT_CONTENT;
  const placed = buildTextPathBend(path, { fontSize: toolOptions.textFontSize, letters: content.length }, { w: document.width, h: document.height }, painted);
  if (!placed) return null;
  addTextLayer({
    align: 'center', bend: placed.bend, bold: toolOptions.textBold, color, content, fontFamily: toolOptions.textFontFamily,
    fontSize: placed.fontSize, italic: toolOptions.textItalic, letterSpacing: toolOptions.textLetterSpacing, lineHeight: toolOptions.textLineHeight,
    // Named by its words, it takes the name of those typed next.
    name: textLayerNameFromContent(content),
    position: placed.position,
  });
  const { activeLayerId } = useEditorStore.getState();
  return activeLayerId && activeLayerId !== before ? { documentId: document.id, layerId: activeLayerId } : null;
}
