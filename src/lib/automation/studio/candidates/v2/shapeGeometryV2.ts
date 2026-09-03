/**
 * Design Spec V2 shape geometry: a V2 shape element as live `VectorContent`.
 *
 * The output is the shipped vector sidecar, not a private drawing format, so a
 * prepared shape layer is editable with the ordinary path tools the moment it
 * reaches a document — which is the difference between "the Studio produced a
 * picture of a rectangle" and "the Studio produced a rectangle".
 *
 * Two things the sidecar cannot express are handled here rather than hidden:
 * gradient fills and non-centre / dashed strokes. Both are recorded by the
 * compiler as `substrate-pending` and rendered with a stated fallback. Silently
 * dropping either would make a candidate that measures well and looks wrong.
 */
import {
  VECTOR_ELLIPSE_KAPPA,
  shapePathFromRect,
  type VectorContent,
  type VectorPath,
} from '@/model/VectorContent';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { DesignShapeGeometryV2 } from '@/lib/automation/studio/grammar/designSpecV2';

/**
 * What `radiusPm` is permille OF: half the frame's short edge.
 *
 * Half, not whole, so that the grammar's maximum (10000) is exactly the largest
 * corner a rectangle can carry — a stadium, or a circle when the frame is
 * square. Any other reference would admit radii the geometry has to clamp, and a
 * clamp is a repair.
 */
export const DESIGN_CORNER_RADIUS_REFERENCE_V2 = 'frame-half-min-edge' as const;

/** Corner radius in layer-local px for a frame of this size. */
export function designCornerRadiusPixelsV2(radiusPm: number, width: number, height: number): number {
  return (radiusPm * Math.min(width, height)) / 20_000;
}

function channels(hex: string): readonly [number, number, number] {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

/**
 * A resolved token as straight-sRGB RGBA bytes — the form the background layer
 * is filled with. Straight, not premultiplied, because that is what every raster
 * layer in this editor carries and what `renderTextToPixels` produces.
 */
export function designColorBytesV2(hex: string, alphaBp: number): readonly [number, number, number, number] {
  const [red, green, blue] = channels(hex);
  return [red, green, blue, Math.round((Math.max(0, Math.min(10_000, alphaBp)) * 255) / 10_000)];
}

/**
 * The midpoint of two colours in linear light.
 *
 * This is the honest single colour to stand in for a two-stop gradient: it is
 * what the gradient averages to, so a contrast or palette measurement taken over
 * the fallback lands where the real gradient's mean would. Mixing the sRGB bytes
 * instead would come out visibly dark, which would make the fallback look like a
 * third colour nobody chose.
 */
export function mixDesignColorsInLinearV2(from: string, to: string): string {
  const a = channels(from);
  const b = channels(to);
  let out = '#';
  for (let index = 0; index < 3; index += 1) {
    const linear = (srgbToLinearChannel(a[index]! / 255) + srgbToLinearChannel(b[index]! / 255)) / 2;
    const byte = Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(linear))) * 255);
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * A rounded rectangle as eight anchors: four straight edges and four cubic
 * quarter-arcs whose handles use the same circle constant the shipped ellipse
 * builder uses, so a fully-rounded square and an ellipse of the same box agree
 * to within the approximation both already accept.
 */
function roundedRectPath(width: number, height: number, radius: number): VectorPath {
  const r = Math.min(radius, width / 2, height / 2);
  const k = r * VECTOR_ELLIPSE_KAPPA;
  return {
    subpaths: [{
      closed: true,
      anchors: [
        { x: r, y: 0, hIn: { x: r - k, y: 0 } },
        { x: width - r, y: 0, hOut: { x: width - r + k, y: 0 } },
        { x: width, y: r, hIn: { x: width, y: r - k } },
        { x: width, y: height - r, hOut: { x: width, y: height - r + k } },
        { x: width - r, y: height, hIn: { x: width - r + k, y: height } },
        { x: r, y: height, hOut: { x: r - k, y: height } },
        { x: 0, y: height - r, hIn: { x: 0, y: height - r + k } },
        { x: 0, y: r, hOut: { x: 0, y: r - k } },
      ],
    }],
  };
}

export interface DesignShapePaintV2 {
  /** `#rrggbb`; a gradient has already been reduced to its stated fallback. */
  readonly color: string;
  /** 0..1, the palette token's alpha folded with the fill's own. */
  readonly alpha: number;
}

export interface DesignShapeStrokeV2 {
  readonly color: string;
  readonly alpha: number;
  readonly widthPx: number;
}

/**
 * Build the layer-local sidecar for one shape element.
 *
 * Coordinates are layer-local, so the frame's position lives on the layer offset
 * and the geometry is `0,0 → width,height` — the same convention `TextContent`
 * and every shipped shape tool use, which is what keeps the layer transform
 * (including ADR 0012's quad) working on a Studio-authored shape.
 */
export function designShapeVectorContentV2(input: Readonly<{
  readonly id: string;
  readonly geometry: DesignShapeGeometryV2;
  readonly sides: number | null;
  readonly width: number;
  readonly height: number;
  readonly radiusPx: number;
  readonly fill: DesignShapePaintV2;
  readonly stroke: DesignShapeStrokeV2 | null;
}>): VectorContent {
  const rect = { x: 0, y: 0, w: input.width, h: input.height };
  const path = input.geometry === 'rect' && input.radiusPx > 0
    ? roundedRectPath(input.width, input.height, input.radiusPx)
    : shapePathFromRect(input.geometry, rect, input.sides ?? undefined);
  // A line has no interior, so painting a fill under it would be a no-op at
  // best; declaring the fill disabled says that rather than relying on the
  // nonzero winding rule of an open path to come out empty.
  const fillEnabled = input.geometry !== 'line' && input.fill.alpha > 0;
  return {
    shapes: [{
      id: `${input.id}-path`,
      path,
      fill: { color: input.fill.color, alpha: input.fill.alpha, enabled: fillEnabled },
      stroke: input.stroke
        ? { color: input.stroke.color, alpha: input.stroke.alpha, width: input.stroke.widthPx, enabled: input.stroke.widthPx > 0 && input.stroke.alpha > 0 }
        : { color: input.fill.color, alpha: 1, width: 0, enabled: false },
    }],
  };
}
