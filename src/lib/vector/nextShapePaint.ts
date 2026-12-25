import type { ToolOptionsState } from '@/model/EditorValueTypes';
import { createVectorFill, createVectorStroke, type VectorFill, type VectorShape, type VectorStroke } from '@/model/VectorContent';

import { normalizeVectorHexColor } from './vectorLayer';

/** The Shape and Pen row's paint. */
type PaintOptions = Pick<ToolOptionsState, 'vectorFillColor' | 'vectorFillEnabled' | 'vectorStrokeColor' | 'vectorStrokeEnabled' | 'vectorStrokeWidth'>;
interface AppColors { readonly backgroundColor: string; readonly foregroundColor: string }

/** What the row's Width slider reaches. */
export const MAX_ROW_STROKE_WIDTH = 128;

/** A line or an arrow: two points and nothing between them to fill. */
export const isLineShape = ({ path: { subpaths } }: VectorShape): boolean => subpaths.length === 1 && !subpaths[0]!.closed && subpaths[0]!.anchors.length === 2;

/** The colors the row shows and the next shape takes: the last ones used, and the app's before there were any. */
export function nextShapeColors(options: PaintOptions, { backgroundColor, foregroundColor }: AppColors): { fill: string; line: string; stroke: string } {
  const fill = options.vectorFillColor ?? foregroundColor;
  // An outline alone is the whole shape; round a fill it has to differ from it.
  const stroke = options.vectorStrokeColor ?? (options.vectorFillEnabled ? backgroundColor : foregroundColor);
  // A line has one paint: the fill's color where Fill is on, else the outline's.
  return { fill, line: options.vectorFillEnabled ? fill : stroke, stroke };
}

/** A color for the next shape, put where `nextShapeColors` reads it; null goes back to the app's. */
export function pickedShapeColor(paint: 'fill' | 'line' | 'stroke', color: string | null, { vectorFillEnabled }: PaintOptions): Partial<PaintOptions> {
  return paint === 'fill' || (paint === 'line' && vectorFillEnabled) ? { vectorFillColor: color } : { vectorStrokeColor: color };
}

/** The paint of the next shape; `line` is what an arrow or a line gets, whatever the two switches say. */
export function nextShapePaint(options: PaintOptions, app: AppColors): { fill: VectorFill; line: VectorStroke; stroke: VectorStroke } {
  const colors = nextShapeColors(options, app);
  const width = Math.max(0, options.vectorStrokeWidth);
  // The store drops a whole gesture over a color it cannot read, so an odd one falls back here.
  return {
    fill: createVectorFill({ color: normalizeVectorHexColor(colors.fill, createVectorFill().color), enabled: options.vectorFillEnabled }),
    line: createVectorStroke({ color: normalizeVectorHexColor(colors.line, createVectorStroke().color), enabled: true, width: Math.max(1, width) }),
    stroke: createVectorStroke({ color: normalizeVectorHexColor(colors.stroke, createVectorStroke().color), enabled: options.vectorStrokeEnabled, width }),
  };
}

/** The row's options with this shape in hand, so that the next one is drawn like it. */
export function paintOptionsLike(shape: VectorShape, options: PaintOptions): Partial<PaintOptions> {
  const { fill, stroke } = shape;
  const width = { vectorStrokeWidth: Math.min(MAX_ROW_STROKE_WIDTH, stroke.width) };
  if (isLineShape(shape)) return stroke.enabled ? { ...pickedShapeColor('line', stroke.color, options), ...width } : {};
  if (!fill.enabled && !stroke.enabled) return {};
  return {
    vectorFillEnabled: fill.enabled,
    vectorStrokeEnabled: stroke.enabled,
    // A gradient has no one color to hand on.
    ...(fill.enabled && !fill.gradient ? { vectorFillColor: fill.color } : {}),
    ...(stroke.enabled ? { vectorStrokeColor: stroke.color, ...width } : {}),
  };
}
