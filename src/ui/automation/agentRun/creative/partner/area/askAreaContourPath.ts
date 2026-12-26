import {
  MASK_CONTOUR_MAX_EDGE,
  maskContourRingPathData,
  traceMaskContourRings,
  type MaskContourOptions,
  type MaskContourPath,
  type MaskContourRing,
} from '@/lib/selection/maskContourPath';

/**
 * An Ask mark's cached outline as vector rings (marching squares + Chaikin from `maskContourPath.ts`), in document
 * units. The overlay strokes them with a non-scaling hairline, so the edge stays thin at every zoom.
 */
export type AskAreaContourPath = MaskContourPath;
export type AskAreaContourRing = MaskContourRing;
export type AskAreaContourOptions = MaskContourOptions;

export const ASK_AREA_CONTOUR_MAX_EDGE = MASK_CONTOUR_MAX_EDGE;

interface CachedRings {
  readonly width: number;
  readonly height: number;
  readonly maxEdge: number;
  readonly docWidth: number;
  readonly docHeight: number;
  readonly rings: readonly AskAreaContourRing[];
}

const ringCache = new WeakMap<Float32Array, CachedRings>();

/** The rings already traced for this mask at this size, or null when they still need tracing. */
export function cachedAskAreaContourRings(
  weights: Float32Array,
  width: number,
  height: number,
  maxEdge = ASK_AREA_CONTOUR_MAX_EDGE,
  docWidth = width,
  docHeight = height,
): readonly AskAreaContourRing[] | null {
  const cached = ringCache.get(weights);
  return cached && cached.width === width && cached.height === height && cached.maxEdge === maxEdge
    && cached.docWidth === docWidth && cached.docHeight === docHeight ? cached.rings : null;
}

/** Traces (once per mask and size) the closed rings of `weights` at the 0.5 level, in document units. */
export function askAreaContourRings(
  weights: Float32Array,
  width: number,
  height: number,
  maxEdge = ASK_AREA_CONTOUR_MAX_EDGE,
  docWidth = width,
  docHeight = height,
): readonly AskAreaContourRing[] {
  const cached = cachedAskAreaContourRings(weights, width, height, maxEdge, docWidth, docHeight);
  if (cached) return cached;
  const rings = traceMaskContourRings(weights, width, height, maxEdge, docWidth, docHeight);
  ringCache.set(weights, { width, height, maxEdge, docWidth, docHeight, rings });
  return rings;
}

/**
 * The same trace with no cache, for a caller that builds its own small grid and keeps the answer itself (the composer
 * chip's silhouette): it must not take the place of the photo outline's cached rings for the same mask.
 */
export function traceAskAreaContourRings(weights: Float32Array, width: number, height: number, docWidth = width, docHeight = height): AskAreaContourRing[] {
  return traceMaskContourRings(weights, width, height, Math.max(width, height), docWidth, docHeight);
}

/** The mask's outline as SVG path data per closed ring, in document units (viewBox `0 0 docWidth docHeight`). */
export function askAreaContourPaths(
  weights: Float32Array,
  width: number,
  height: number,
  maxEdge = ASK_AREA_CONTOUR_MAX_EDGE,
  options: AskAreaContourOptions = {},
): AskAreaContourPath[] {
  const rings = askAreaContourRings(weights, width, height, maxEdge, options.docWidth ?? width, options.docHeight ?? height);
  return rings.map((ring) => ({ d: maskContourRingPathData(ring, options.from ?? null), length: ring.length }));
}

/** A ring as closed path data, starting at its vertex nearest `from` so a trace-on begins where the person clicked. */
export const askAreaRingPathData = maskContourRingPathData;
