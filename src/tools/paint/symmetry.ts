import { documentToSourcePoint, sourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layerTransform';
import type { Point } from '@/model/types';

import type { BrushSample } from './brush';

/**
 * Symmetry painting mode. The axes pass through the document centre:
 *  - `vertical`   → one vertical mirror line (reflects left ↔ right),
 *  - `horizontal` → one horizontal mirror line (reflects top ↔ bottom),
 *  - `both`       → both lines (a dab plus its 3 mirror images = 4-way kaleidoscope).
 * `radial-N` is intentionally omitted for now; it does not fall out of the two
 * reflection axes cleanly (it needs rotational copies), so it is deferred.
 */
export type SymmetryMode = 'off' | 'vertical' | 'horizontal' | 'both';

/** The reflection centre, in the space of the points being mirrored (document space). */
export interface SymmetryAxis {
  cx: number;
  cy: number;
}

/** Reflect `x` across the vertical line at `cx`: x → 2·cx − x. */
function reflectAcross(value: number, centre: number): number {
  return 2 * centre - value;
}

/**
 * Every mirror image of `point` for `mode`, EXCLUDING the original point.
 * Reflection is an isometry, so mirrored strokes preserve dab spacing exactly.
 * Works for even and odd document sizes because the centre is a real coordinate
 * (`size / 2`), not a pixel index — the reflection formula `2·c − v` is exact at
 * and around the centre regardless of parity.
 */
export function mirrorPoints(point: Point, mode: SymmetryMode, axis: SymmetryAxis): Point[] {
  const mx = reflectAcross(point.x, axis.cx);
  const my = reflectAcross(point.y, axis.cy);

  switch (mode) {
    case 'off':
      return [];
    case 'vertical':
      return [{ x: mx, y: point.y }];
    case 'horizontal':
      return [{ x: point.x, y: my }];
    case 'both':
      return [
        { x: mx, y: point.y },
        { x: point.x, y: my },
        { x: mx, y: my },
      ];
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
}

/** The number of mirror images (excluding the original) a mode produces. */
export function mirrorImageCount(mode: SymmetryMode): number {
  switch (mode) {
    case 'off':
      return 0;
    case 'vertical':
    case 'horizontal':
      return 1;
    case 'both':
      return 3;
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
}

/**
 * Mirror a source/layer-space brush sample about the document centre, returning the
 * mirrored samples in source space (EXCLUDING the original). The sample is lifted to
 * document space, reflected there (so the axis is the true canvas centre irrespective
 * of layer offset/rotation), then projected back to source space. Pressure is carried
 * through unchanged.
 */
export function mirrorSourceSamples(
  layer: RasterLayerGeometry,
  documentWidth: number,
  documentHeight: number,
  sample: BrushSample,
  mode: SymmetryMode,
): BrushSample[] {
  if (mode === 'off') {
    return [];
  }

  const docPoint = sourceToDocumentPoint(layer, { x: sample.x, y: sample.y });
  const axis: SymmetryAxis = { cx: documentWidth / 2, cy: documentHeight / 2 };

  return mirrorPoints(docPoint, mode, axis).map((mirror) => {
    const source = documentToSourcePoint(layer, mirror);
    return { x: source.x, y: source.y, pressure: sample.pressure };
  });
}
