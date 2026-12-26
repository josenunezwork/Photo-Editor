import type { ReadbackPixels } from '@/engine/Compositor';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { photoLayerRevisions } from '@/lib/selection/photoModelKey';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { isSizeLineShape } from '@/model/sizeLineIdentity';

export type SnapPoint = { readonly x: number; readonly y: number };

/** Below this change of brightness (0–255 across one pixel, Sobel) nothing counts as an edge and the end stays put. */
const EDGE_FLOOR = 36;
/** Edge strength floor along a receding box edge: quieter than a single-point click because many samples agree. */
const RAY_EDGE_FLOOR = 24;
/** Maximum angle (radians) a perspective edge-follower may turn from the pointer's drag (~13°). */
const MAX_FOLLOW_TURN = (13 * Math.PI) / 180;
/**
 * Longest side of the cached downscaled luma map for edge snapping and perspective ray following.
 * One read per photo state keeps 24 MP drags completely free of per-move GPU composites or readPixels.
 */
const EDGE_MAP_MAX_EDGE = 1280;

export interface MeasurePhotoSource {
  readonly renderer: SmallPhotoSource['renderer'] & {
    captureCompositeSampleAsync?(
      document: Document,
      maxEdge?: number,
      signal?: AbortSignal,
      beforeResolve?: () => boolean,
      averaged?: boolean,
    ): Promise<ReadbackPixels | null>;
  };
  readonly caughtUp?: (signal: AbortSignal) => Promise<void>;
}

interface CachedEdgeMap {
  readonly documentId: string;
  readonly width: number;
  readonly height: number;
  readonly photoLayers: readonly Layer[];
  readonly sourceRevs: string;
  readonly sampleWidth: number;
  readonly sampleHeight: number;
  readonly luma: Float32Array;
}

let cachedMap: CachedEdgeMap | null = null;
let inflightKey: string | null = null;

/** Clears the cached downscaled luma map (document switches, Measure unmount, and tests). */
export function clearMeasureEdgeCache(): void {
  cachedMap = null;
  inflightKey = null;
}

const rgbaLuma = (data: ArrayLike<number>, index: number) => 0.2126 * data[index]! + 0.7152 * data[index + 1]! + 0.0722 * data[index + 2]!;

/** Photo layers with all Measure Size line groups and their children removed so later drags feel photo edges, not size-line halos. */
function photoOnlyDocument(document: Document): { readonly bare: Document; readonly photoLayers: readonly Layer[] } {
  const sizeGroups = new Set<string>();
  const sizeChildren = new Set<string>();
  for (const layer of document.layers) {
    if (isSizeLineShape(layer)) {
      sizeChildren.add(layer.id);
      if (layer.parentId) sizeGroups.add(layer.parentId);
    }
  }
  const photoLayers = sizeGroups.size === 0 && sizeChildren.size === 0
    ? document.layers
    : document.layers.filter((layer) => !sizeGroups.has(layer.id) && !sizeChildren.has(layer.id) && !(layer.parentId && sizeGroups.has(layer.parentId)));
  const bare = photoLayers === document.layers
    ? document
    : { ...document, layers: photoLayers, revision: nextTransientRenderRevision(0) };
  return { bare, photoLayers };
}

function sameLayers(left: readonly Layer[], right: readonly Layer[]): boolean {
  if (left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] !== right[i]) return false;
  }
  return true;
}

function cacheMatches(
  document: Document,
  photoLayers: readonly Layer[],
  sourceRevs: string,
): CachedEdgeMap | null {
  if (
    cachedMap
    && cachedMap.documentId === document.id
    && cachedMap.width === document.width
    && cachedMap.height === document.height
    && cachedMap.sourceRevs === sourceRevs
    && sameLayers(cachedMap.photoLayers, photoLayers)
  ) {
    return cachedMap;
  }
  return null;
}

function storeEdgeMap(
  document: Document,
  photoLayers: readonly Layer[],
  sourceRevs: string,
  pixels: ReadbackPixels,
): CachedEdgeMap | null {
  if (pixels.width < 3 || pixels.height < 3) return null;
  const luma = new Float32Array(pixels.width * pixels.height);
  for (let i = 0; i < luma.length; i += 1) luma[i] = rgbaLuma(pixels.data, i * 4);
  cachedMap = {
    documentId: document.id,
    width: document.width,
    height: document.height,
    photoLayers,
    sourceRevs,
    sampleWidth: pixels.width,
    sampleHeight: pixels.height,
    luma,
  };
  return cachedMap;
}

/**
 * Warms the bounded downscaled luma map asynchronously via PBO readback when Measure opens or the photo changes,
 * so the very first pointer drag on a 24 MP photo does zero GPU work.
 */
export async function warmMeasureEdgeMap(
  document: Document,
  source: MeasurePhotoSource | null | undefined,
  signal: AbortSignal,
): Promise<void> {
  if (!source || signal.aborted) return;
  const { bare, photoLayers } = photoOnlyDocument(document);
  if (photoLayers.length === 0) return;
  const sourceRevs = photoLayerRevisions(bare, source.renderer);
  if (cacheMatches(document, photoLayers, sourceRevs)) return;

  const key = `${document.id}:${document.width}x${document.height}:${sourceRevs}:${photoLayers.length}`;
  if (inflightKey === key) return;
  inflightKey = key;
  try {
    await source.caughtUp?.(signal);
    if (signal.aborted) return;
    const pixels = source.renderer.captureCompositeSampleAsync
      ? await source.renderer.captureCompositeSampleAsync(bare, EDGE_MAP_MAX_EDGE, signal, undefined, true)
      : source.renderer.captureCompositeSample?.(bare, EDGE_MAP_MAX_EDGE, true) ?? null;
    if (!signal.aborted && pixels) storeEdgeMap(document, photoLayers, sourceRevs, pixels);
  } catch {
    /* A busy or lost GPU leaves snapping gracefully off until the next read. */
  } finally {
    if (inflightKey === key) inflightKey = null;
  }
}

/** Returns the cached downscaled luma map, populating it once synchronously if the user drags before async warm finishes. */
function ensureEdgeMap(document: Document, source: MeasurePhotoSource | null | undefined): CachedEdgeMap | null {
  if (!source) return null;
  const { bare, photoLayers } = photoOnlyDocument(document);
  if (photoLayers.length === 0) return null;
  const sourceRevs = photoLayerRevisions(bare, source.renderer);
  const hit = cacheMatches(document, photoLayers, sourceRevs);
  if (hit) return hit;

  try {
    const pixels = source.renderer.captureCompositeSample?.(bare, EDGE_MAP_MAX_EDGE, true) ?? null;
    return pixels ? storeEdgeMap(document, photoLayers, sourceRevs, pixels) : null;
  } catch {
    return null;
  }
}

function sobelAtLuma(luma: ArrayLike<number>, width: number, x: number, y: number): { gx: number; gy: number; strength: number } {
  const at = (dx: number, dy: number) => luma[(y + dy) * width + x + dx]!;
  const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1);
  const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1);
  return { gx, gy, strength: Math.hypot(gx, gy) / 4 };
}

/**
 * The pixel with the strongest edge in a luma patch, refined to sub-pixel accuracy along its gradient.
 * `(cx, cy)` is the pointer within the patch. Null when the patch holds no edge worth holding to.
 */
function strongestEdgeInLuma(
  luma: ArrayLike<number>,
  stride: number,
  ox: number,
  oy: number,
  width: number,
  height: number,
  cx: number,
  cy: number,
): SnapPoint | null {
  const reach = Math.max(width, height);
  let bestX = -1, bestY = -1, bestScore = 0, bestGx = 0, bestGy = 0, bestStrength = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const { gx, gy, strength } = sobelAtLuma(luma, stride, ox + x, oy + y);
      if (strength < EDGE_FLOOR) continue;
      // A near edge wins over a slightly stronger far one: the person pointed at it.
      const score = strength * (1 - 0.55 * Math.hypot(x - cx, y - cy) / reach);
      if (score > bestScore) {
        bestScore = score;
        bestX = x;
        bestY = y;
        bestGx = gx;
        bestGy = gy;
        bestStrength = strength;
      }
    }
  }
  if (bestX < 0) return null;

  // Parabolic sub-pixel refinement along the gradient normal when neighbors lie inside the patch.
  const norm = Math.hypot(bestGx, bestGy) || 1;
  const nx = Math.round(bestGx / norm), ny = Math.round(bestGy / norm);
  let sub = 0;
  if (bestX - nx >= 1 && bestX - nx < width - 1 && bestY - ny >= 1 && bestY - ny < height - 1
    && bestX + nx >= 1 && bestX + nx < width - 1 && bestY + ny >= 1 && bestY + ny < height - 1) {
    const minus = sobelAtLuma(luma, stride, ox + bestX - nx, oy + bestY - ny).strength;
    const plus = sobelAtLuma(luma, stride, ox + bestX + nx, oy + bestY + ny).strength;
    const denom = minus - 2 * bestStrength + plus;
    if (denom < -1e-3) sub = Math.max(-0.5, Math.min(0.5, (minus - plus) / (2 * denom)));
  }
  return { x: bestX + sub * (bestGx / norm), y: bestY + sub * (bestGy / norm) };
}

/**
 * The pixel with the strongest edge in an RGBA patch, preferring the near ones: `(cx, cy)` is the pointer within the
 * patch. Null when the patch holds no edge worth holding to (an even wall, a plain backdrop).
 */
export function strongestEdgeNear(data: ArrayLike<number>, width: number, height: number, cx: number, cy: number): SnapPoint | null {
  const luma = new Float32Array(width * height);
  for (let i = 0; i < luma.length; i += 1) luma[i] = rgbaLuma(data, i * 4);
  return strongestEdgeInLuma(luma, width, 0, 0, width, height, cx, cy);
}

/**
 * Follows a straight edge (such as a receding box edge in perspective) running from `start` roughly toward `end`
 * inside a luma buffer. Returns the projected endpoint along the detected edge when enough samples along the ray
 * agree on one crisp edge direction, or null when dragging across open space.
 */
export function followEdgeInLuma(
  luma: ArrayLike<number>,
  width: number,
  height: number,
  start: SnapPoint,
  end: SnapPoint,
  corridorRadius: number,
): SnapPoint | null {
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length < 20) return null;
  const ux = dx / length, uy = dy / length;
  const px = -uy, py = ux;
  const corridor = Math.max(4, Math.min(20, Math.ceil(corridorRadius)));
  const samples = Math.min(18, Math.max(10, Math.round(length / 18)));

  const positive: { s: number; d: number; strength: number }[] = [];
  const negative: { s: number; d: number; strength: number }[] = [];

  for (let i = 1; i <= samples; i += 1) {
    const t = 0.1 + (0.82 * i) / (samples + 1);
    const s = t * length;
    const bx = start.x + ux * s, by = start.y + uy * s;
    let bestPos: { d: number; strength: number } | null = null;
    let bestNeg: { d: number; strength: number } | null = null;

    for (let offset = -corridor; offset <= corridor; offset += 1) {
      const sx = Math.round(bx + px * offset), sy = Math.round(by + py * offset);
      if (sx < 1 || sx >= width - 1 || sy < 1 || sy >= height - 1) continue;
      const { gx, gy, strength } = sobelAtLuma(luma, width, sx, sy);
      if (strength < RAY_EDGE_FLOOR) continue;
      // Gradient must be nearly perpendicular to the ray (edge runs along the ray within ~28°).
      const gLen = Math.hypot(gx, gy) || 1;
      const align = (gx * px + gy * py) / gLen;
      if (Math.abs(align) < 0.88) continue;
      // Slightly prefer samples nearer the pointer's ray.
      const weighted = strength * (1 - 0.35 * Math.abs(offset) / corridor);
      if (align > 0) {
        if (!bestPos || weighted > bestPos.strength) bestPos = { d: offset, strength: weighted };
      } else if (!bestNeg || weighted > bestNeg.strength) {
        bestNeg = { d: offset, strength: weighted };
      }
    }
    if (bestPos) positive.push({ s, ...bestPos });
    if (bestNeg) negative.push({ s, ...bestNeg });
  }

  const chosen = positive.length >= negative.length ? positive : negative;
  if (chosen.length < Math.max(5, Math.ceil(samples * 0.5))) return null;

  // Median slope through start resists shadows or objects crossing part of the box edge.
  const slopes = chosen.map(({ d, s }) => d / s).sort((a, b) => a - b);
  const medianSlope = slopes[Math.floor(slopes.length / 2)]!;
  const turn = Math.atan(medianSlope);
  if (Math.abs(turn) > MAX_FOLLOW_TURN) return null;

  // Keep inliers close to the median ray and refine with weighted least squares through start.
  const inliers = chosen.filter(({ d, s }) => Math.abs(d - medianSlope * s) <= 2.5);
  if (inliers.length < Math.max(5, Math.ceil(samples * 0.45))) return null;

  let sumSS = 0, sumSD = 0;
  for (const { d, s, strength } of inliers) {
    sumSS += strength * s * s;
    sumSD += strength * s * d;
  }
  const slope = sumSS > 0 ? sumSD / sumSS : medianSlope;
  if (Math.abs(Math.atan(slope)) > MAX_FOLLOW_TURN) return null;

  const rayX = ux + px * slope, rayY = uy + py * slope;
  const rayLen = Math.hypot(rayX, rayY) || 1;
  const ex = rayX / rayLen, ey = rayY / rayLen;
  const along = (end.x - start.x) * ex + (end.y - start.y) * ey;
  if (along < 8) return null;
  return { x: start.x + ex * along, y: start.y + ey * along };
}

function snapPointInMap(map: CachedEdgeMap, point: SnapPoint, radius: number): SnapPoint {
  const scaleX = map.sampleWidth / map.width;
  const scaleY = map.sampleHeight / map.height;
  const mx = point.x * scaleX;
  const my = point.y * scaleY;
  const r = Math.max(3, Math.min(24, Math.ceil(radius * Math.max(scaleX, scaleY))));
  const x = Math.max(0, Math.floor(mx) - r);
  const y = Math.max(0, Math.floor(my) - r);
  const w = Math.min(map.sampleWidth, Math.floor(mx) + r + 1) - x;
  const h = Math.min(map.sampleHeight, Math.floor(my) + r + 1) - y;
  if (w < 3 || h < 3) return point;
  const edge = strongestEdgeInLuma(map.luma, map.sampleWidth, x, y, w, h, mx - x, my - y);
  return edge ? { x: (x + edge.x + 0.5) / scaleX, y: (y + edge.y + 0.5) / scaleY } : point;
}

/**
 * Where an end of a measured line settles: on the edge of the thing nearest the pointer, within `radius` photo pixels,
 * read from the cached downscaled photo map (excluding existing size lines).
 */
export function snapToEdge(
  document: Document,
  point: SnapPoint,
  radius: number,
  source?: MeasurePhotoSource | null,
): SnapPoint {
  const map = ensureEdgeMap(document, source);
  return map ? snapPointInMap(map, point, radius) : point;
}

/** Snaps to a nearby measured corner of an existing size line so width, height and depth share crisp corners. */
export function snapToExistingCorner(point: SnapPoint, corners: readonly SnapPoint[], radius: number): SnapPoint | null {
  let nearest: SnapPoint | null = null;
  let best = radius;
  for (const corner of corners) {
    const distance = Math.hypot(corner.x - point.x, corner.y - point.y);
    if (distance <= best) {
      best = distance;
      nearest = corner;
    }
  }
  return nearest;
}

/**
 * Guides the moving end of a drag along a visible edge (including a box's receding edge in perspective) when one runs
 * straight from `start` toward `pointer`, then refines the end against the local edge.
 */
export function snapMeasuredEndpoint(
  document: Document,
  start: SnapPoint,
  pointer: SnapPoint,
  radius: number,
  corners: readonly SnapPoint[] = [],
  source?: MeasurePhotoSource | null,
): { readonly point: SnapPoint; readonly edgeGuided: boolean } {
  const corner = snapToExistingCorner(pointer, corners, radius * 1.4);
  if (corner && Math.hypot(corner.x - start.x, corner.y - start.y) >= 4) {
    return { point: corner, edgeGuided: false };
  }
  const map = ensureEdgeMap(document, source);
  if (!map) return { point: pointer, edgeGuided: false };
  const snappedEnd = snapPointInMap(map, pointer, radius);
  const scaleX = map.sampleWidth / map.width;
  const scaleY = map.sampleHeight / map.height;
  const startInMap = { x: start.x * scaleX - 0.5, y: start.y * scaleY - 0.5 };
  const endInMap = { x: snappedEnd.x * scaleX - 0.5, y: snappedEnd.y * scaleY - 0.5 };
  const mapLength = Math.hypot(endInMap.x - startInMap.x, endInMap.y - startInMap.y);
  if (mapLength < 20) return { point: snappedEnd, edgeGuided: false };

  const corridor = Math.max(4, Math.min(18, Math.ceil(radius * 1.2 * Math.max(scaleX, scaleY))));
  const guided = followEdgeInLuma(map.luma, map.sampleWidth, map.sampleHeight, startInMap, endInMap, corridor);
  if (!guided) return { point: snappedEnd, edgeGuided: false };
  return { point: { x: (guided.x + 0.5) / scaleX, y: (guided.y + 0.5) / scaleY }, edgeGuided: true };
}
