import {
  documentToSourcePoint,
  rotatePointAround,
  sourceToDocumentPoint,
  type RasterLayerGeometry,
} from '@/lib/layer/layerTransform';
import type { SymmetryMode } from '@/model/EditorValueTypes';
import type { Point } from '@/model/types';

import type { BrushOptions, BrushSample } from './brush';

export type { SymmetryMode } from '@/model/EditorValueTypes';

/**
 * Symmetry painting mode. The axes pass through the document centre:
 *  - `vertical`   → one vertical mirror line (reflects left ↔ right),
 *  - `horizontal` → one horizontal mirror line (reflects top ↔ bottom),
 *  - `both`       → both lines (a dab plus its 3 mirror images = 4-way kaleidoscope).
 *  - `radial`     → N rotational copies, optionally with a reflected N-copy orbit.
 *
 * Reflections and rotations are isometries in document space, so every sibling
 * stroke preserves the primary stroke's dab spacing exactly. Radial reflection
 * uses the vertical line through the document centre as the base mirror, then
 * rotates that reflected point through the same N positions (classic mandala).
 */
export const MIN_RADIAL_SYMMETRY_SEGMENTS = 2;
export const MAX_RADIAL_SYMMETRY_SEGMENTS = 16;
export const DEFAULT_RADIAL_SYMMETRY_SEGMENTS = 6;

export interface RadialSymmetryOptions {
  readonly mirror: boolean;
  readonly segments: number;
}

const DEFAULT_RADIAL_OPTIONS: RadialSymmetryOptions = {
  mirror: false,
  segments: DEFAULT_RADIAL_SYMMETRY_SEGMENTS,
};

/** The reflection centre, in the space of the points being mirrored (document space). */
export interface SymmetryAxis {
  cx: number;
  cy: number;
}

/** Reflect `x` across the vertical line at `cx`: x → 2·cx − x. */
function reflectAcross(value: number, centre: number): number {
  return 2 * centre - value;
}

/** Clamp a UI/session segment count; normalized values ≤1 disable radial copies. */
export function normalizeRadialSymmetrySegments(segments: number): number {
  if (!Number.isFinite(segments)) {
    return 1;
  }

  const rounded = Math.round(segments);
  if (rounded <= 1) {
    return 1;
  }

  return Math.min(MAX_RADIAL_SYMMETRY_SEGMENTS, Math.max(MIN_RADIAL_SYMMETRY_SEGMENTS, rounded));
}

function radialImages(
  point: Point,
  axis: SymmetryAxis,
  options: RadialSymmetryOptions,
): Point[] {
  const segments = normalizeRadialSymmetrySegments(options.segments);
  if (segments <= 1) {
    return [];
  }

  const candidates: Point[] = [];
  const turn = Math.PI * 2 / segments;
  const centre = { x: axis.cx, y: axis.cy };

  // Rotational siblings first, in increasing positive canvas-space angle.
  for (let index = 1; index < segments; index += 1) {
    candidates.push(rotatePointAround(point, centre, turn * index));
  }

  if (options.mirror) {
    const reflected = { x: reflectAcross(point.x, axis.cx), y: point.y };
    for (let index = 0; index < segments; index += 1) {
      candidates.push(rotatePointAround(reflected, centre, turn * index));
    }
  }

  return candidates;
}

/**
 * Every transformed image of `point` for `mode`, EXCLUDING the identity
 * transform. Fixed points can coincide geometrically with the original; their
 * stable transform slots are retained so sibling stroke indexing cannot change
 * while a drag crosses the centre or a symmetry axis.
 * Reflection is an isometry, so mirrored strokes preserve dab spacing exactly.
 * Works for even and odd document sizes because the centre is a real coordinate
 * (`size / 2`), not a pixel index — the reflection formula `2·c − v` is exact at
 * and around the centre regardless of parity.
 */
export function mirrorPoints(
  point: Point,
  mode: SymmetryMode,
  axis: SymmetryAxis,
  radial: RadialSymmetryOptions = DEFAULT_RADIAL_OPTIONS,
): Point[] {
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
    case 'radial':
      return radialImages(point, axis, radial);
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
}

/** One slot of `mirrorPoints`: reflect left to right if `reflected`, then turn by `turn` degrees. */
interface SymmetrySlot {
  readonly reflected: boolean;
  readonly turn: number;
}

function symmetrySlots(mode: SymmetryMode, radial: RadialSymmetryOptions): SymmetrySlot[] {
  switch (mode) {
    case 'off':
      return [];
    case 'vertical':
      return [{ reflected: true, turn: 0 }];
    case 'horizontal':
      return [{ reflected: true, turn: 180 }];
    case 'both':
      return [{ reflected: true, turn: 0 }, { reflected: true, turn: 180 }, { reflected: false, turn: 180 }];
    case 'radial': {
      const segments = normalizeRadialSymmetrySegments(radial.segments);
      if (segments <= 1) return [];
      const turns = Array.from({ length: segments }, (_, index) => 360 * index / segments);
      return [
        ...turns.slice(1).map((turn) => ({ reflected: false, turn })),
        ...(radial.mirror ? turns.map((turn) => ({ reflected: true, turn })) : []),
      ];
    }
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
}

/**
 * The brush each symmetry copy paints with, in `mirrorPoints` order: an image tip turns with a
 * radial copy and is turned over in a reflected one. While the tip follows the drag, the copy's
 * own direction already carries its turn. `firstDab` is for the press, which has no direction yet.
 */
export function mirrorBrushOptions(
  options: BrushOptions,
  mode: SymmetryMode,
  radial: RadialSymmetryOptions = DEFAULT_RADIAL_OPTIONS,
  firstDab = false,
): BrushOptions[] {
  return symmetrySlots(mode, radial).map(({ reflected, turn }) => {
    if (!options.tip) return options;
    const angle = options.tipAngle ?? 0;
    const follows = options.tipFollowDirection === true && !firstDab;
    return {
      ...options,
      tipFollowDirection: follows,
      tipFlip: reflected,
      tipAngle: follows ? (reflected ? 0 - angle : angle) : turn + (reflected ? 180 - angle : angle),
    };
  });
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
  radial: RadialSymmetryOptions = DEFAULT_RADIAL_OPTIONS,
): BrushSample[] {
  const docPoint = sourceToDocumentPoint(layer, { x: sample.x, y: sample.y });
  const axis: SymmetryAxis = { cx: documentWidth / 2, cy: documentHeight / 2 };

  // Which axes each image reflects, for the 1 px pixel pick (see BrushSample.mirroredX).
  // Only an unrotated, unwarped layer maps a document reflection onto a source one.
  const affine = layer.rotation === 0 && !layer.quad;
  const reflected: ReadonlyArray<readonly [boolean, boolean]> = !affine ? []
    : mode === 'vertical' ? [[true, false]]
    : mode === 'horizontal' ? [[false, true]]
    : mode === 'both' ? [[true, false], [false, true], [true, true]]
    : [];
  return mirrorPoints(docPoint, mode, axis, radial).map((mirror, index) => {
    const source = documentToSourcePoint(layer, mirror);
    const [mirroredX, mirroredY] = reflected[index] ?? [false, false];
    return {
      x: source.x,
      y: source.y,
      pressure: sample.pressure,
      ...(mirroredX ? { mirroredX: true } : {}),
      ...(mirroredY ? { mirroredY: true } : {}),
    };
  });
}
