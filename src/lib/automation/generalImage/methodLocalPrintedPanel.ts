import { erode } from '@/lib/marketplace/morphology';
import { smoothBackdropCutout, type SmoothBackdropCutout } from '@/lib/marketplace/smoothBackdropCutout';
import { sourceGradient, SUBJECT_MATTE_ADMISSION } from './methodLocalSubject';

/**
 * A printed product (book, box, card, framed print) and the thing pictured on it. The object model answers "the most
 * salient object", which on a cover is the object in the picture: its contour is a real edge and it lies wholly inside
 * the classical outline, so every matte check passes and the product around it is thrown away. The evidence it is
 * printed is the larger object off the backdrop that holds the whole outline and is itself four-sided.
 */
export const PRINTED_PANEL = Object.freeze({
  /** Least share of the model's outline inside the larger object. */
  minimumInside: 0.95,
  /** Most of the larger object the outline may cover. Above this the two are the same product, a shadow apart. */
  maximumShare: 0.8,
  /**
   * Largest quadrilateral on the object's convex hull, as a share of the hull: 1 for a flat face at any angle, 0.64 for
   * a disc. A photographed book measured 0.99 and drawn cards at least 0.935. Of 350 shop photos no other object with a
   * smooth-backdrop outline passed both this and `minimumHullFill`.
   */
  minimumQuadFill: 0.93,
  /** Share of its hull the larger object fills; a ragged or many-armed product does not. */
  minimumHullFill: 0.93,
  /** The face around the outline is printed when at least this share of it is edge. A mat, tray or plinth is plain. */
  minimumPrintedShare: 0.02,
  /** Pixels (768 px working grid) by which that face is measured clear of both contours. */
  faceInset: 8,
  /**
   * With no outline of the larger object that holds, the classical matte's hull still says where its sides are. Three of
   * the four must lie on photographic edges for this share of their length: drawn cards measured 0.85 or more on the
   * second weakest side, whole products whose hull merely looks four-sided at most 0.46.
   */
  minimumSideSupport: 0.8, sideTolerance: 3, maximumHullShare: 0.7,
});

type Working = { readonly width: number; readonly height: number; readonly data: Uint8Array };
type Point = readonly [number, number];

/** Convex hull of the mask's pixel corners, counter-clockwise from the leftmost point. */
function maskHull(mask: Uint8Array, width: number, height: number): Point[] {
  const points: Point[] = [];
  for (let y = 0; y < height; y++) {
    let first = -1, last = -1;
    for (let x = 0; x < width; x++) if (mask[y * width + x]! >= 128) { if (first < 0) first = x; last = x + 1; }
    if (first >= 0) points.push([first, y], [first, y + 1], [last, y], [last, y + 1]);
  }
  points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const chain = (ordered: readonly Point[]) => {
    const out: Point[] = [];
    for (const p of ordered) {
      while (out.length > 1) {
        const a = out[out.length - 2]!, b = out[out.length - 1]!;
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return points.length ? [...chain(points), ...chain([...points].reverse())] : [];
}

function polygonArea(points: readonly Point[]): number {
  let twice = 0;
  for (let i = 0; i < points.length; i++) { const a = points[i]!, b = points[(i + 1) % points.length]!; twice += a[0] * b[1] - b[0] * a[1]; }
  return Math.abs(twice) / 2;
}

/** Hull vertices tried as corners; a photographed straight side carries many near-collinear ones. */
const MAXIMUM_CORNERS = 80;

/** The largest quadrilateral with its corners on the mask's hull, and how four-sided that makes the mask. */
export function measureFourSided(mask: Uint8Array, width: number, height: number): { corners: readonly Point[]; quadFill: number; hullFill: number } | null {
  const whole = maskHull(mask, width, height), hullArea = polygonArea(whole);
  if (whole.length < 4 || !hullArea) return null;
  const hull = whole.length <= MAXIMUM_CORNERS ? whole
    : Array.from({ length: MAXIMUM_CORNERS }, (_, i) => whole[Math.floor(i * whole.length / MAXIMUM_CORNERS)]!);
  let corners: Point[] = [], best = 0;
  // For each diagonal the best other two corners are the farthest vertex on either side of it.
  for (let i = 0; i < hull.length; i++) for (let k = i + 2; k < hull.length; k++) {
    const a = hull[i]!, b = hull[k]!;
    let one = 0, oneAt = -1, two = 0, twoAt = -1;
    for (let j = 0; j < hull.length; j++) {
      if (j === i || j === k) continue;
      const p = hull[j]!, off = Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]));
      if (j > i && j < k) { if (off > one) { one = off; oneAt = j; } } else if (off > two) { two = off; twoAt = j; }
    }
    if (oneAt >= 0 && twoAt >= 0 && (one + two) / 2 > best) { best = (one + two) / 2; corners = [a, hull[oneAt]!, b, hull[twoAt]!]; }
  }
  if (!corners.length) return null;
  let area = 0;
  for (const value of mask) if (value >= 128) area++;
  return { corners, quadFill: best / hullArea, hullFill: area / hullArea };
}

/** Share of each side of a quadrilateral that runs along a photographic edge, weakest first. Corners are not asked. */
function sideSupport(corners: readonly Point[], gradient: Float32Array, width: number, height: number): number[] {
  const { sideTolerance } = PRINTED_PANEL;
  return corners.map((a, side) => {
    const b = corners[(side + 1) % 4]!, length = Math.hypot(b[0] - a[0], b[1] - a[1]), steps = Math.max(8, Math.round(length / 2));
    const nx = (b[1] - a[1]) / Math.max(1, length), ny = (a[0] - b[0]) / Math.max(1, length);
    let hits = 0;
    for (let s = 0; s < steps; s++) {
      const t = 0.04 + 0.92 * s / (steps - 1);
      for (let d = -sideTolerance; d <= sideTolerance; d++) {
        const x = Math.max(0, Math.min(width - 1, Math.floor(a[0] + (b[0] - a[0]) * t + nx * d)));
        const y = Math.max(0, Math.min(height - 1, Math.floor(a[1] + (b[1] - a[1]) * t + ny * d)));
        if (gradient[y * width + x]! >= SUBJECT_MATTE_ADMISSION.edgeGradient) { hits++; break; }
      }
    }
    return hits / steps;
  }).sort((p, q) => p - q);
}

function insideCorners(corners: readonly Point[], x: number, y: number): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = corners[i]!, b = corners[(i + 1) % 4]!, cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (cross && sign && Math.sign(cross) !== sign) return false;
    if (cross) sign = Math.sign(cross);
  }
  return true;
}

/** How much of `outline` a larger region holds, and how much of the region the outline covers. */
function held(outline: Uint8Array, region: (i: number) => boolean) {
  let area = 0, own = 0, shared = 0;
  for (let i = 0; i < outline.length; i++) {
    const inside = region(i), on = outline[i]! >= 128;
    if (inside) area++;
    if (on) own++;
    if (inside && on) shared++;
  }
  return { inside: own ? shared / own : 0, share: area ? shared / area : 1 };
}

export type PrintedPanelReading =
  /** Nothing larger and four-sided holds the outline. */
  | { readonly kind: 'none' }
  /** The outline is part of the print on this larger object, whose own outline holds. */
  | { readonly kind: 'panel'; readonly cut: SmoothBackdropCutout }
  /** A larger four-sided object holds the outline, but whether it is the product, or where it ends, cannot be told. */
  | { readonly kind: 'unsure' };

/** Asks whether an outline the object model chose is only what is printed on a larger product. All planes are on the working grid. */
export function readPrintedPanel(working: Working, outline: Uint8Array, classical: Uint8Array | null): PrintedPanelReading {
  const { width, height } = working, limits = PRINTED_PANEL;
  const cut = smoothBackdropCutout(working);
  if (!('refusal' in cut)) {
    const { inside, share } = held(outline, i => cut.alpha[i]! >= 128);
    const shape = inside >= limits.minimumInside && share <= limits.maximumShare ? measureFourSided(cut.alpha, width, height) : null;
    if (shape && shape.quadFill >= limits.minimumQuadFill && shape.hullFill >= limits.minimumHullFill) {
      const inset = Math.max(1, Math.round(limits.faceInset * Math.max(width, height) / 768));
      const object = erode(Uint8Array.from(cut.alpha, v => (v >= 128 ? 1 : 0)), width, height, inset);
      const around = erode(Uint8Array.from(outline, v => (v >= 128 ? 0 : 1)), width, height, inset);
      const gradient = sourceGradient(working);
      let face = 0, edges = 0;
      for (let i = 0; i < object.length; i++) if (object[i] && around[i]) { face++; if (gradient[i]! >= SUBJECT_MATTE_ADMISSION.edgeGradient) edges++; }
      return face && edges >= face * limits.minimumPrintedShare ? { kind: 'panel', cut } : { kind: 'unsure' };
    }
  }
  const shape = classical ? measureFourSided(classical, width, height) : null;
  if (!shape || shape.quadFill < limits.minimumQuadFill) return { kind: 'none' };
  const { inside, share } = held(outline, i => insideCorners(shape.corners, (i % width) + 0.5, Math.floor(i / width) + 0.5));
  if (inside < limits.minimumInside || share > limits.maximumHullShare) return { kind: 'none' };
  return sideSupport(shape.corners, sourceGradient(working), width, height)[1]! >= limits.minimumSideSupport ? { kind: 'unsure' } : { kind: 'none' };
}
