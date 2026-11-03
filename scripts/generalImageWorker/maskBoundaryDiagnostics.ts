/**
 * Node-only measurements of candidate changes at permission and image boundaries.
 * Contact is an inspection cue, never a quality verdict or permission to edit.
 * Permission contours do not establish semantic object edges or matte weights;
 * source contrast is numeric evidence, not object identity or boundary correctness.
 * Mask alpha follows measureGeneralImageCandidate: zero protects, nonzero permits.
 * Inputs must already belong to the same admitted task and native pixel grid;
 * dimensions and byte lengths are rechecked here. No input pixels are retained.
 */
import { createHash } from 'node:crypto';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

export interface MaskBoundaryRaster {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}
type BoundaryKind = 'permission' | 'image-frame';
type Direction = 'top' | 'bottom' | 'left' | 'right';
interface Rect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface MaskBoundaryContact {
  readonly kind: BoundaryKind;
  readonly direction: Direction;
  readonly contact: Rect;
  readonly inspection: Rect;
  readonly pixels: number;
  readonly meanVisibleDelta: number;
  readonly meanSourceCrossEdgeContrast: number | null;
  readonly meanCandidateCrossEdgeContrast: number | null;
  readonly meanPositiveContrastIncrease: number | null;
  /** Changed contacts with source contrast at least 16; existing edges are not a quality exemption. */
  readonly sourceEdgeOverlapPixels: number;
  /** Changed contacts with source contrast below 16 and candidate contrast at least 16. */
  readonly introducedEdgePixels: number;
}
export interface MaskBoundaryCounts {
  /** Directed pixel edges: corners may contribute in two directions. */
  readonly edges: number;
  readonly changedAt1: number;
  readonly changedAt8: number;
  readonly changedAt24: number;
  readonly sourceEdgeOverlapAt16: number;
  readonly introducedEdgeAt16: number;
}
export interface MaskBoundaryDiagnostics {
  readonly schema: 'mask-boundary-diagnostics-v1';
  readonly advisoryOnly: true;
  readonly width: number;
  readonly height: number;
  readonly binding: { readonly sourceRgbaSha256: string; readonly candidateRgbaSha256: string; readonly maskRgbaSha256: string | null };
  readonly thresholds: { readonly visibleChange: 8; readonly crossEdgeContrast: 16; readonly segmentMaxPixels: 480; readonly maxContactsPerKind: 12; readonly contextPixels: 16 };
  readonly permissionPixels: number;
  readonly partialMaskAlphaPixels: number;
  readonly byteChangedPixels: number;
  readonly visibleChangedPixelsAt8: number;
  readonly protectedByteChangedPixels: number;
  readonly permissionBoundary: MaskBoundaryCounts;
  readonly imageFrame: MaskBoundaryCounts;
  readonly totalContactSegments: number;
  readonly omittedContactSegments: number;
  /** Longest straight runs per kind, not exhaustive contour coverage or severity ordering. */
  readonly contacts: readonly MaskBoundaryContact[];
}

const CHANGE = 8; const EDGE = 16; const SEGMENT = 480; const KEEP = 12; const CONTEXT = 16;
const directions: readonly Direction[] = ['top', 'bottom', 'left', 'right'];
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
function checkedRaster(image: MaskBoundaryRaster, width: number, height: number): void {
  if (!Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width < 1 || image.height < 1
    || image.width * image.height > GENERAL_IMAGE_LIMITS.maxPixels || image.width !== width || image.height !== height
    || !(image.rgba instanceof Uint8Array) || image.rgba.byteLength !== width * height * 4
    || !(image.rgba.buffer instanceof ArrayBuffer)) throw new Error('Invalid boundary diagnostic raster.');
}
/** Premultiplied byte-space contrast ignores hidden RGB; it is not perceptual or linear-light color distance. */
function visibleDifference(a: Uint8Array, ai: number, b: Uint8Array, bi: number): number {
  const aa = a[ai + 3]! / 255; const ba = b[bi + 3]! / 255;
  return Math.max(Math.abs(a[ai]! * aa - b[bi]! * ba), Math.abs(a[ai + 1]! * aa - b[bi + 1]! * ba),
    Math.abs(a[ai + 2]! * aa - b[bi + 2]! * ba), Math.abs(a[ai + 3]! - b[bi + 3]!));
}
function newCounts(): { -readonly [K in keyof MaskBoundaryCounts]: MaskBoundaryCounts[K] } {
  return { edges: 0, changedAt1: 0, changedAt8: 0, changedAt24: 0, sourceEdgeOverlapAt16: 0, introducedEdgeAt16: 0 };
}
const rounded = (value: number): number => Math.round(value * 1000) / 1000;

export function measureMaskBoundaryDiagnostics(source: MaskBoundaryRaster, candidate: MaskBoundaryRaster, mask: MaskBoundaryRaster | null): MaskBoundaryDiagnostics {
  const { width, height } = source;
  checkedRaster(source, width, height); checkedRaster(candidate, width, height);
  if (mask) checkedRaster(mask, width, height);
  const before = source.rgba; const after = candidate.rgba; const support = mask?.rgba;
  const pixels = width * height;
  const delta = new Float32Array(pixels);
  let permissionPixels = 0; let partialMaskAlphaPixels = 0; let byteChangedPixels = 0;
  let visibleChangedPixelsAt8 = 0; let protectedByteChangedPixels = 0;
  for (let p = 0; p < pixels; p += 1) {
    const i = p * 4; const alpha = support ? support[i + 3]! : 255;
    if (alpha > 0) permissionPixels += 1;
    if (alpha > 0 && alpha < 255) partialMaskAlphaPixels += 1;
    if (before[i] !== after[i] || before[i + 1] !== after[i + 1] || before[i + 2] !== after[i + 2] || before[i + 3] !== after[i + 3]) {
      byteChangedPixels += 1;
      if (alpha === 0) protectedByteChangedPixels += 1;
    }
    const difference = visibleDifference(before, i, after, i);
    delta[p] = difference;
    if (difference >= CHANGE) visibleChangedPixelsAt8 += 1;
  }
  const permissionBoundary = newCounts(); const imageFrame = newCounts();
  const permissionContacts: MaskBoundaryContact[] = []; const frameContacts: MaskBoundaryContact[] = [];
  let totalContactSegments = 0;
  // Straight runs preserve a reviewable native rectangle. Bounded retention avoids allocating one record per contour pixel.
  for (const direction of directions) {
    const horizontal = direction === 'top' || direction === 'bottom';
    const lines = horizontal ? height : width; const positions = horizontal ? width : height;
    const dx = direction === 'left' ? -1 : direction === 'right' ? 1 : 0;
    const dy = direction === 'top' ? -1 : direction === 'bottom' ? 1 : 0;
    let line = 0;
    let start = -1; let count = 0; let runKind: BoundaryKind = 'permission';
    let sumDelta = 0; let sourceContrast = 0; let candidateContrast = 0; let increase = 0; let overlap = 0; let introduced = 0;
    const flush = (): void => {
      if (start < 0) return;
      totalContactSegments += 1;
      const retained = runKind === 'permission' ? permissionContacts : frameContacts;
      // Length ranks inspection coverage only; equal lengths retain scan order and do not imply severity.
      if (retained.length < KEEP || count > retained[retained.length - 1]!.pixels) {
        const x = horizontal ? start : line; const y = horizontal ? line : start;
        const w = horizontal ? count : 1; const h = horizontal ? 1 : count;
        const left = Math.max(0, x - CONTEXT); const top = Math.max(0, y - CONTEXT);
        const internal = runKind === 'permission';
        const item: MaskBoundaryContact = {
          kind: runKind, direction, contact: { x, y, width: w, height: h },
          inspection: { x: left, y: top, width: Math.min(width, x + w + CONTEXT) - left, height: Math.min(height, y + h + CONTEXT) - top },
          pixels: count, meanVisibleDelta: rounded(sumDelta / count),
          meanSourceCrossEdgeContrast: internal ? rounded(sourceContrast / count) : null,
          meanCandidateCrossEdgeContrast: internal ? rounded(candidateContrast / count) : null,
          meanPositiveContrastIncrease: internal ? rounded(increase / count) : null,
          sourceEdgeOverlapPixels: overlap, introducedEdgePixels: introduced,
        };
        retained.push(item); retained.sort((a, b) => b.pixels - a.pixels);
        if (retained.length > KEEP) retained.pop();
      }
      start = -1; count = 0; sumDelta = 0; sourceContrast = 0; candidateContrast = 0; increase = 0; overlap = 0; introduced = 0;
    };
    for (line = 0; line < lines; line += 1) {
      for (let position = 0; position < positions; position += 1) {
        const x = horizontal ? position : line; const y = horizontal ? line : position;
        const p = y * width + x; const i = p * 4;
        const nx = x + dx; const ny = y + dy;
        const frame = nx < 0 || ny < 0 || nx >= width || ny >= height;
        const neighbor = ny * width + nx;
        const permitted = !support || support[i + 3] !== 0;
        const boundary = permitted && (frame || !!support && support[neighbor * 4 + 3] === 0);
        if (!boundary) { flush(); continue; }
        const kind: BoundaryKind = frame ? 'image-frame' : 'permission';
        const counts = frame ? imageFrame : permissionBoundary;
        const change = delta[p]!;
        const sc = frame ? 0 : visibleDifference(before, i, before, neighbor * 4);
        const cc = frame ? 0 : visibleDifference(after, i, after, neighbor * 4);
        counts.edges += 1;
        if (change >= 1) counts.changedAt1 += 1;
        if (change >= 24) counts.changedAt24 += 1;
        if (change < CHANGE) { flush(); continue; }
        counts.changedAt8 += 1;
        const existingEdge = !frame && sc >= EDGE;
        const newEdge = !frame && sc < EDGE && cc >= EDGE;
        if (existingEdge) counts.sourceEdgeOverlapAt16 += 1;
        if (newEdge) counts.introducedEdgeAt16 += 1;
        if (start >= 0 && (runKind !== kind || count === SEGMENT)) flush();
        if (start < 0) { start = position; runKind = kind; }
        count += 1; sumDelta += change; sourceContrast += sc; candidateContrast += cc; increase += Math.max(0, cc - sc);
        if (existingEdge) overlap += 1;
        if (newEdge) introduced += 1;
      }
      flush();
    }
  }
  const contacts = [...permissionContacts, ...frameContacts];
  return {
    schema: 'mask-boundary-diagnostics-v1', advisoryOnly: true, width, height,
    binding: { sourceRgbaSha256: sha256(before), candidateRgbaSha256: sha256(after), maskRgbaSha256: support ? sha256(support) : null },
    thresholds: { visibleChange: CHANGE, crossEdgeContrast: EDGE, segmentMaxPixels: SEGMENT, maxContactsPerKind: KEEP, contextPixels: CONTEXT },
    permissionPixels, partialMaskAlphaPixels, byteChangedPixels, visibleChangedPixelsAt8, protectedByteChangedPixels,
    permissionBoundary, imageFrame, totalContactSegments, omittedContactSegments: totalContactSegments - contacts.length, contacts,
  };
}
