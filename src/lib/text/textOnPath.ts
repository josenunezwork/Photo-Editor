import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { flattenVectorPath } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import type { Layer, TextPathBend } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { VectorAnchor, VectorPath, VectorSubpath } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';

/** First shape's path on a vector layer that has at least one segment (two or more points). */
export function vectorLayerPath(layer: Layer | null | undefined): VectorPath | null {
  if (!layer?.vector) return null;
  for (const shape of layer.vector.shapes) {
    if (shape.path.subpaths.some((sub) => sub.anchors.length >= 2)) return shape.path;
  }
  return null;
}

/** Projects a vector layer's source-space path into document pixels, keeping its bezier handles aligned with the photo. */
export function documentPathOfLayer(layer: Layer, path: VectorPath): VectorPath | null {
  const subpaths: VectorSubpath[] = [];
  for (const sub of path.subpaths) {
    if (sub.anchors.length < 2) continue;
    const anchors: VectorAnchor[] = [];
    for (const anchor of sub.anchors) {
      const point = trySourceToDocumentPoint(layer, anchor);
      const hIn = anchor.hIn ? trySourceToDocumentPoint(layer, anchor.hIn) : undefined;
      const hOut = anchor.hOut ? trySourceToDocumentPoint(layer, anchor.hOut) : undefined;
      if (!point || hIn === null || hOut === null) return null;
      anchors.push({ ...point, ...(hIn ? { hIn } : {}), ...(hOut ? { hOut } : {}) });
    }
    subpaths.push({ closed: sub.closed, anchors });
  }
  return subpaths.length ? { subpaths } : null;
}

/**
 * Turns a document-space path into a text layer's `(position, TextPathBend)`: the path is rebased to its own top-left
 * corner (relative to `text.x, text.y`), open right-to-left strokes flip automatically so the words read upright, and
 * the starting point places the initial words centered along the path (or across the top of a closed loop).
 */
export function buildTextPathBend(
  docPath: VectorPath,
  estimatedWordsWidth: number,
  bounds?: Readonly<{ width: number; height: number }>,
): { readonly position: Point; readonly bend: TextPathBend } | null {
  const flattened = flattenVectorPath(docPath, 0.5);
  let best: { points: Point[]; closed: boolean; length: number } | null = null;
  let minX = Infinity, minY = Infinity;
  for (const sub of flattened) {
    if (sub.points.length < 2) continue;
    const pts = sub.closed ? [...sub.points, sub.points[0]!] : [...sub.points];
    let length = 0;
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i]!;
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      if (i > 0) length += Math.hypot(p.x - pts[i - 1]!.x, p.y - pts[i - 1]!.y);
    }
    if (length > 1 && (!best || length > best.length)) best = { points: pts, closed: sub.closed, length };
  }
  if (!best || !Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  const origin = {
    x: bounds ? Math.max(0, Math.min(bounds.width - 1, Math.round(minX))) : Math.round(minX),
    y: bounds ? Math.max(0, Math.min(bounds.height - 1, Math.round(minY))) : Math.round(minY),
  };
  const shift = (point: Point): Point => ({ x: point.x - origin.x, y: point.y - origin.y });
  const localPath: VectorPath = {
    subpaths: docPath.subpaths.filter((sub) => sub.anchors.length >= 2).map((sub) => ({
      closed: sub.closed,
      anchors: sub.anchors.map((anchor) => ({
        ...shift(anchor),
        ...(anchor.hIn ? { hIn: shift(anchor.hIn) } : {}),
        ...(anchor.hOut ? { hOut: shift(anchor.hOut) } : {}),
      })),
    })),
  };

  // An open path drawn right-to-left flips so the letters start upright on top; a closed loop starts across its top.
  const first = best.points[0]!, last = best.points[best.points.length - 1]!;
  let flip = false;
  let start = 0;
  if (!best.closed) {
    flip = last.x < first.x;
    start = Math.max(0, Math.min(0.45, (1 - estimatedWordsWidth / best.length) / 2));
  } else {
    // Check signed area (screen y down: positive = clockwise, where the top reads left-to-right).
    let area = 0;
    for (let i = 0; i < best.points.length - 1; i += 1) {
      const a = best.points[i]!, b = best.points[i + 1]!;
      area += a.x * b.y - b.x * a.y;
    }
    flip = area < 0;
    const walked = flip ? [...best.points].reverse() : best.points;
    let cum = 0, topD = 0, topY = Infinity;
    for (let i = 0; i < walked.length; i += 1) {
      if (i > 0) cum += Math.hypot(walked[i]!.x - walked[i - 1]!.x, walked[i]!.y - walked[i - 1]!.y);
      if (walked[i]!.y < topY) { topY = walked[i]!.y; topD = cum; }
    }
    const half = Math.min(best.length * 0.45, estimatedWordsWidth / 2);
    start = (((topD - half) % best.length) + best.length) % best.length / best.length;
  }

  return {
    position: origin,
    bend: flip ? { style: 'path', path: localPath, start, flip: true } : { style: 'path', path: localPath, start },
  };
}

/** Creates a text layer following the selected vector path or active Pen draft, as one Undo step, and switches to Text. */
export function putTextOnPath(params: {
  readonly document: Document;
  readonly layer?: Layer | null;
  readonly draftPath?: VectorPath | null;
  readonly color: string;
}): boolean {
  const { document, layer, draftPath, color } = params;
  const docPath = draftPath ?? (layer && vectorLayerPath(layer) ? documentPathOfLayer(layer, vectorLayerPath(layer)!) : null);
  if (!docPath) return false;
  const state = useEditorStore.getState();
  const options = state.toolOptions;
  const content = options.textContent.trim() || 'Text on path';
  const fontSize = Math.max(12, options.textFontSize);
  const estimatedWidth = content.length * fontSize * 0.58;
  const built = buildTextPathBend(docPath, estimatedWidth, document);
  if (!built) return false;

  state.addTextLayer({
    align: options.textAlign,
    bend: built.bend,
    bold: options.textBold,
    color,
    content,
    fontFamily: options.textFontFamily,
    fontSize,
    italic: options.textItalic,
    letterSpacing: options.textLetterSpacing,
    lineHeight: options.textLineHeight,
    position: built.position,
  });
  state.setActiveTool('text');
  return true;
}
