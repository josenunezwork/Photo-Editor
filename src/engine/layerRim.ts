import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import type { Point } from '@/model/types';

/** An edge whose ends differ by less than this on either axis runs along the pixel grid: it has no steps to smooth. */
const ALONG_GRID_PX = 1 / 32;
/** Edges of two layers this close to one line belong together: the layers were cut from, or set as, one picture. */
const SHARED_EDGE_PX = 1 / 16;
/** Past the end of a shared edge, so the pixel in which it ends is still divided between the two layers. */
const SHARED_EDGE_MARGIN_PX = 1;

/** `x` and `y` point into the layer and have length 1, so `x * px + y * py + offset` is the distance from the edge. */
interface EdgeLine { readonly x: number; readonly y: number; readonly offset: number }

interface RimEdge {
  readonly line: EdgeLine;
  /** Where the edge begins and ends, counted along it. */
  readonly from: number;
  readonly to: number;
  /** False along the pixel grid. */
  readonly slanted: boolean;
}

interface LayerRim {
  /** Top, right, bottom and left. */
  readonly edges: readonly RimEdge[];
  /** The stretch of each edge that another layer continues. Both sides divide its pixels by the same line. */
  readonly shared: readonly (RimEdge | null)[];
  /** Edges of a clipped layer that lie on its base's own: the base alone fades there, or its colour would show between. */
  readonly onBase: readonly boolean[];
}

interface DocumentRims {
  readonly rims: WeakMap<Layer, LayerRim | null>;
  drawn: readonly { readonly id: string; readonly edges: readonly RimEdge[] }[] | null;
}

const rimsByDocument = new WeakMap<Document, DocumentRims>();

const along = (line: EdgeLine, point: Point): number => line.x * point.y - line.y * point.x;
const distance = (line: EdgeLine, point: Point): number => line.x * point.x + line.y * point.y + line.offset;
const facing = (a: EdgeLine, b: EdgeLine): number => a.x * b.x + a.y * b.y;

/** Of the two layers that meet at an edge, the one that takes the pixels centred exactly on it; the other one says no. */
const takesCentres = (line: EdgeLine): boolean => line.x + 0.618 * line.y > 0;

export function isTurned(layer: Layer): boolean {
  return Boolean(layer.quad) || Math.abs(layer.rotation) > 1e-12;
}

function rimEdges(layer: Layer): RimEdge[] {
  const corners = layerDocumentCorners(layer);
  const [a, b, c] = corners;
  // A mirrored quad runs the other way round.
  const turn = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) < 0 ? -1 : 1;
  return corners.map((start, index) => {
    const end = corners[(index + 1) % 4]!;
    const dx = end.x - start.x, dy = end.y - start.y;
    const length = Math.hypot(dx, dy) * turn;
    const x = -dy / length, y = dx / length;
    const line = { x, y, offset: -(x * start.x + y * start.y) };
    const ends = [along(line, start), along(line, end)] as const;
    return { line, from: Math.min(...ends), to: Math.max(...ends), slanted: Math.abs(dx) >= ALONG_GRID_PX && Math.abs(dy) >= ALONG_GRID_PX };
  });
}

function drawnEdges(document: Document): NonNullable<DocumentRims['drawn']> {
  const byId = new Map(document.layers.map((layer) => [layer.id, layer]));
  const shows = (layer: Layer): boolean => {
    // Bounded by the layer count, so a cyclic parentId from an untrusted file ends too.
    let at: Layer | undefined = layer;
    for (let steps = byId.size; at && steps > 0; steps -= 1) {
      if (!at.visible || at.opacity <= 0) return false;
      at = at.parentId === null ? undefined : byId.get(at.parentId);
    }
    return true;
  };
  return document.layers.filter((layer) => layer.type === 'raster' && isTurned(layer) && shows(layer))
    .map((layer) => ({ id: layer.id, edges: rimEdges(layer).filter((edge) => edge.slanted) }));
}

/** Whether the points of `edge` at `from` and `to` lie on `line`. */
function onLine({ line: own }: RimEdge, line: EdgeLine, from: number, to: number): boolean {
  return [from, to].every((t) => Math.abs(distance(line, {
    x: -own.y * t - own.x * own.offset, y: own.x * t - own.y * own.offset,
  })) <= SHARED_EDGE_PX);
}

function sharedStretch(edge: RimEdge, layerId: string, drawn: NonNullable<DocumentRims['drawn']>): RimEdge | null {
  const { line } = edge;
  let found = null as RimEdge | null;
  for (const other of drawn) {
    if (other.id === layerId) continue;
    for (const { line: theirs, from: theirFrom, to: theirTo } of other.edges) {
      if (facing(line, theirs) > -0.99) continue;
      // Their edge runs the other way, so its ends change places.
      const from = Math.max(edge.from, -theirTo), to = Math.min(edge.to, -theirFrom);
      if (to - from <= SHARED_EDGE_PX || !onLine(edge, theirs, from, to)) continue;
      // One of the two lines serves both layers: every pixel then falls to exactly one of them.
      const common = found?.line ?? (takesCentres(line) ? line : { x: -theirs.x, y: -theirs.y, offset: -theirs.offset });
      found = { line: common, from: Math.min(found?.from ?? from, from), to: Math.max(found?.to ?? to, to), slanted: true };
    }
  }
  return found;
}

function layerRim(layer: Layer, document: Document): LayerRim | null {
  if (!isTurned(layer)) return null;
  let known = rimsByDocument.get(document);
  if (!known) rimsByDocument.set(document, known = { rims: new WeakMap(), drawn: null });
  let rim = known.rims.get(layer);
  if (rim === undefined) {
    const edges = rimEdges(layer);
    const drawn = known.drawn ??= drawnEdges(document);
    const base = layer.clipToBelow ? clippingBaseForLayer(document.layers, layer.id) : null;
    const baseEdges = base && isTurned(base) ? rimEdges(base) : [];
    rim = edges.some((edge) => edge.slanted) && edges.every((edge) => Number.isFinite(edge.line.offset)) ? {
      edges,
      shared: edges.map((edge) => edge.slanted ? sharedStretch(edge, layer.id, drawn) : null),
      onBase: edges.map((edge) => baseEdges.some(({ line }) => facing(edge.line, line) > 0.99 && onLine(edge, line, edge.from, edge.to))),
    } : null;
    known.rims.set(layer, rim);
  }
  return rim;
}

/** What a layer's own fields do not say about its rim: where other layers meet it. Part of every key that keeps its drawing. */
export function sharedRimKey(layer: Layer, document: Document): string {
  const rim = layerRim(layer, document);
  return rim ? rim.shared.map((edge, index) => `${rim.onBase[index] ? 'base' : ''}${
    edge ? [edge.line.x, edge.line.y, edge.line.offset, edge.from, edge.to].join(',') : ''}`).join(';') : '';
}

/** The window of the photo that a preview draws. Its origin counts from the bottom, as GL does. */
export interface PhotoWindow { readonly glOriginX: number; readonly glOriginY: number; readonly fullWidth: number; readonly fullHeight: number }

/** Whether every pixel of the photo lies inside the edge. The layer then fills the photo there and stays opaque to its border. */
function clearsPhoto(line: EdgeLine, document: Document, window: PhotoWindow | null): boolean {
  const left = window ? -window.glOriginX : 0, right = left + (window?.fullWidth ?? document.width);
  const bottom = document.height + (window?.glOriginY ?? 0), top = bottom - (window?.fullHeight ?? document.height);
  return [left + 0.5, right - 0.5].every((x) => [top + 0.5, bottom - 0.5].every((y) => distance(line, { x, y }) >= 0));
}

export interface RimUniforms {
  /** One column per edge: its line, then 1 where it fades over a pixel, 2 where it fills every pixel it crosses, or 0. */
  readonly lines: Float32Array;
  /** Where another layer continues the edge: from, to, whether centres on the line are this layer's, and 1 when set. */
  readonly shared: Float32Array;
}

/**
 * How a turned, skewed or warped layer ends: each edge fades over one document pixel. Edges along the pixel grid, beyond
 * the photo or continued by another layer keep whole pixels. Null when all four do, and the layer's own box cuts it.
 */
export function layerRimUniforms(layer: Layer, document: Document, window: PhotoWindow | null): RimUniforms | null {
  const rim = layerRim(layer, document);
  if (!rim) return null;
  const smooth = rim.edges.map((edge) => edge.slanted && !clearsPhoto(edge.line, document, window));
  if (!smooth.some(Boolean)) return null;
  const lines = new Float32Array(16), shared = new Float32Array(16);
  rim.edges.forEach((edge, index) => {
    const stretch = smooth[index] ? rim.shared[index] : null;
    const line = stretch?.line ?? edge.line;
    lines.set([line.x, line.y, line.offset, !smooth[index] ? 0 : rim.onBase[index] ? 2 : 1], index * 4);
    const from = stretch ? stretch.from - SHARED_EDGE_MARGIN_PX : 0, to = stretch ? stretch.to + SHARED_EDGE_MARGIN_PX : 0;
    shared.set([from, to, takesCentres(line) ? 1 : 0, stretch ? 1 : 0], index * 4);
  });
  return { lines, shared };
}

/** `RimUniforms` in GLSL. `uRimSize` is the size of the drawing in document pixels. */
export const layerRimGLSL = `
uniform mat4 uRimLines;
uniform mat4 uRimShared;
uniform vec2 uRimSize;

// How much of the pixel at uv the layer covers.
float layer_rim(vec2 uv) {
  vec2 px = vec2(uv.x, 1.0 - uv.y) * uRimSize;
  vec4 inward = vec4(px, 1.0, 0.0) * uRimLines;
  if (all(greaterThanEqual(inward, vec4(0.5)))) return 1.0;
  if (any(lessThanEqual(inward, vec4(-0.5)))) return 0.0;
  vec4 reach;
  for (int i = 0; i < 4; i++) {
    vec4 line = uRimLines[i];
    vec4 meets = uRimShared[i];
    float along = line.x * px.y - line.y * px.x;
    // Two part-covered pixels never add up to a full one, so where two layers meet each pixel goes to one of them.
    if (line.w == 0.0 || (meets.w == 1.0 && along >= meets.x && along <= meets.y)) {
      reach[i] = (meets.z == 1.0 ? inward[i] >= 0.0 : inward[i] > 0.0) ? 0.5 : -0.5;
    } else {
      reach[i] = line.w == 2.0 ? 0.5 : clamp(inward[i], -0.5, 0.5);
    }
  }
  return max(reach.x + reach.z, 0.0) * max(reach.y + reach.w, 0.0);
}
`;
