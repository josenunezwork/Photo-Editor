import { labelComponents } from '@/lib/marketplace/morphology';
import type { Rect } from '@/lib/marketplace/types';

export interface GroundedSupportSegment {
  readonly start: number;
  readonly end: number;
  readonly bottom: number;
  readonly columns: Int32Array;
}

export interface ComponentBaseSupports {
  readonly segments: readonly GroundedSupportSegment[];
  readonly rejectedBridges: number;
  readonly multiSupport: boolean;
  readonly deepest: number;
  readonly scale: number;
}

/** Abramowitz & Stegun 7.1.26, used to integrate a soft shadow across a foot's width. */
export function erfApprox(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly = (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t;
  return sign * (1 - poly * Math.exp(-ax * ax));
}

/** Raised spans between deeper supports distinguish legs from a continuous plinth. */
function traceComponentBaseSupports(labels: Int32Array, partId: number, box: Rect, width: number): ComponentBaseSupports {
  const scale = Math.min(box.width, box.height);
  if (box.width < 8 || box.height < 8) return { segments: [], rejectedBridges: 0, multiSupport: false, deepest: -1, scale };
  const depth = Math.max(2, Math.round(scale * 0.012));
  const maxStep = Math.max(2, Math.round(scale * 0.015));
  const minWidth = Math.max(3, Math.round(scale * 0.024));
  const traced = new Int32Array(box.width).fill(-1);
  for (let x = 0; x < box.width; x++) {
    let run = 0;
    for (let y = box.y + box.height - 1; y >= box.y; y--) {
      run = labels[y * width + box.x + x] === partId ? run + 1 : 0;
      if (run >= depth) { traced[x] = y + depth - 1; break; }
    }
  }
  const raw: GroundedSupportSegment[] = [];
  let deepest = -1;
  for (let x = 0; x < traced.length;) {
    const start = x++;
    let bottom = traced[start]!;
    if (bottom < 0) continue;
    while (x < traced.length && traced[x]! >= 0 && Math.abs(traced[x]! - traced[x - 1]!) <= maxStep) {
      bottom = Math.max(bottom, traced[x]!);
      x++;
    }
    if (x - start < minWidth) continue;
    raw.push({ start: box.x + start, end: box.x + x, bottom, columns: traced.slice(start, x) });
    deepest = Math.max(deepest, bottom);
  }
  const segments: GroundedSupportSegment[] = [];
  const bridges: GroundedSupportSegment[] = [];
  for (const segment of raw) {
    let left = -1, right = -1;
    for (const other of raw) {
      if (other.end <= segment.start) left = Math.max(left, other.bottom);
      if (other.start >= segment.end) right = Math.max(right, other.bottom);
    }
    if (Math.min(left, right) - segment.bottom > maxStep) bridges.push(segment);
    else if (deepest - segment.bottom <= scale * 0.18) segments.push(segment);
  }
  // Only a raised span standing between two kept supports shows the silhouette rests on separate feet;
  // a dropped span elsewhere on the contour says nothing about the supports that remain.
  const spanned = bridges.some(bridge =>
    segments.some(segment => segment.end <= bridge.start) && segments.some(segment => segment.start >= bridge.end));
  return { segments, rejectedBridges: bridges.length, multiSupport: segments.length >= 2 && spanned, deepest, scale };
}

/** `1` where the matte is at least half covered: the silhouette the supports and shadows are traced on. */
function solidHalf(alpha: Float32Array): Uint8Array {
  const half = new Uint8Array(alpha.length);
  for (let i = 0; i < half.length; i += 1) if (alpha[i]! >= 0.5) half[i] = 1;
  return half;
}

const GAP_REACH_SHARE = 0.35;

/**
 * How far a foot's shadow may spread toward its neighbour: a fixed share of the gap, so shadows of
 * adjacent supports never meet across the open floor between them, however close the feet stand.
 */
export function supportReachLimits(segments: readonly GroundedSupportSegment[], index: number): { left: number; right: number } {
  const segment = segments[index]!;
  const previous = segments[index - 1], following = segments[index + 1];
  return {
    left: previous ? Math.max(0, Math.floor((segment.start - previous.end) * GAP_REACH_SHARE)) : Number.POSITIVE_INFINITY,
    right: following ? Math.max(0, Math.floor((following.start - segment.end) * GAP_REACH_SHARE)) : Number.POSITIVE_INFINITY,
  };
}

/** Reports how many silhouettes were shadowed foot by foot instead of as one slab. */
export interface RebuiltShadowStats {
  multiSupportComponents: number;
}

/**
 * Synthesises contact-shadow darkening (`0..peak`) under each sizeable silhouette of `alpha` (`0..1`):
 * one soft pool per foot where the base stands on separate supports, one slab-wide pool otherwise.
 * Pixels the subject covers (`alpha >= 0.5`) and the frame's border band stay at zero.
 */
export function buildRebuiltShadowField(
  alpha: Float32Array,
  width: number,
  height: number,
  shadowStrength = 1,
  allowNearBottom = false,
  stats?: RebuiltShadowStats,
): Float32Array {
  if (stats) stats.multiSupportComponents = 0;
  const peak = Math.max(0.05, Math.min(0.65, 0.26 * (Number.isFinite(shadowStrength) ? shadowStrength : 1)));
  const n = width * height;
  const { labels, components } = labelComponents(solidHalf(alpha), width, height, 8);
  const darkening = new Float32Array(n);
  if (components.length === 0) return darkening;
  const maxPixels = components.reduce((best, part) => Math.max(best, part.pixels), 0);
  const borderBand = Math.max(8, Math.round(Math.min(width, height) * 0.045));
  const bottomSkipBand = allowNearBottom ? Math.min(borderBand, 4) : borderBand;

  for (const part of components) {
    if (part.pixels < maxPixels * 0.02) continue;
    const bottom = part.box.y + part.box.height - 1;
    if (bottom >= height - bottomSkipBand) continue;
    const trace = traceComponentBaseSupports(labels, part.id, part.box, width);
    if (trace.multiSupport) {
      if (stats) stats.multiSupportComponents++;
      const soft = Math.max(4, Math.min(48, part.box.height * 0.016));
      const sigmaX = soft;
      const invDenom = 1 / (Math.SQRT2 * sigmaX);
      const reachX = Math.ceil(sigmaX * 2.8), reachY = Math.ceil(soft * 2.2);
      const sigmaUp = Math.min(1.5, soft * 0.2), upMargin = Math.ceil(sigmaUp * 2);
      const yMax = height - 1 - (allowNearBottom ? 0 : borderBand);
      const segments = trace.segments;
      const bx0 = Math.max(borderBand, segments[0]!.start - reachX);
      const bx1 = Math.min(width - 1 - borderBand, segments[segments.length - 1]!.end - 1 + reachX);
      let by0 = height, by1 = -1;
      for (const segment of segments) {
        for (const floor of segment.columns) by0 = Math.min(by0, floor - upMargin);
        by1 = Math.max(by1, segment.bottom + reachY);
      }
      by0 = Math.max(borderBand, by0);
      by1 = Math.min(yMax, by1);
      if (bx1 < bx0 || by1 < by0) continue;
      const boxWidth = bx1 - bx0 + 1;
      // The feet of one silhouette add up; the silhouette then meets other components by maximum, as a
      // single-support shadow does, so a detached part keeps exactly the shadow it had.
      const own = new Float32Array(boxWidth * (by1 - by0 + 1));
      segments.forEach((segment, index) => {
        const limit = supportReachLimits(segments, index);
        const x0 = Math.max(bx0, segment.start - Math.min(reachX, limit.left));
        const x1 = Math.min(bx1, segment.end - 1 + Math.min(reachX, limit.right));
        for (let x = x0; x <= x1; x++) {
          const coverage = 0.5 * (erfApprox((x + 0.5 - segment.start) * invDenom) - erfApprox((x + 0.5 - segment.end) * invDenom));
          if (coverage <= 1e-4) continue;
          // Beside a foot the shadow lies on the floor at the foot's lowest contact, never up its side.
          const floor = x >= segment.start && x < segment.end ? segment.columns[x - segment.start]! : segment.bottom;
          const y0 = Math.max(by0, Math.floor(floor - upMargin));
          const y1 = Math.min(by1, floor + reachY);
          for (let y = y0; y <= y1; y++) {
            const i = y * width + x;
            if (alpha[i]! >= 0.5) continue;
            const dy = (y - floor) / (y < floor ? sigmaUp : soft);
            const climb = y < floor ? Math.max(0, 1 + (y - floor) / (sigmaUp * 2)) : 1;
            const j = (y - by0) * boxWidth + (x - bx0);
            own[j] = Math.min(peak, own[j]! + peak * coverage * Math.exp(-0.5 * dy * dy) * climb * (1 - alpha[i]!));
          }
        }
      });
      for (let y = by0; y <= by1; y++) {
        for (let x = bx0; x <= bx1; x++) {
          const value = own[(y - by0) * boxWidth + (x - bx0)]!;
          const i = y * width + x;
          if (value > darkening[i]!) darkening[i] = value;
        }
      }
      continue;
    }
    const slabHeight = Math.max(3, Math.round(part.box.height * 0.035));
    const slabTop = Math.max(part.box.y, bottom - slabHeight);
    let minCol = width, maxCol = -1;
    for (let y = slabTop; y <= bottom; y += 1) {
      for (let x = part.box.x; x < part.box.x + part.box.width; x += 1) {
        if (labels[y * width + x] === part.id) {
          if (x < minCol) minCol = x;
          if (x > maxCol) maxCol = x;
        }
      }
    }
    if (maxCol < minCol) continue;
    const soft = Math.max(4, Math.min(48, part.box.height * 0.016));
    const reachX = Math.ceil(soft * 3.2), reachY = Math.ceil(soft * 2.2);
    const y0 = Math.max(borderBand, Math.floor(slabTop - soft));
    const y1 = Math.min(height - 1 - (allowNearBottom ? 0 : borderBand), bottom + reachY);
    const x0 = Math.max(borderBand, minCol - reachX), x1 = Math.min(width - 1 - borderBand, maxCol + reachX);
    const cx = (minCol + maxCol) / 2, halfSpan = Math.max(2, (maxCol - minCol) / 2);
    for (let y = y0; y <= y1; y += 1) {
      const climb = y < slabTop ? Math.max(0, 1 - (slabTop - y) / soft) : 1;
      const dy = (y - bottom) / soft;
      for (let x = x0; x <= x1; x += 1) {
        const i = y * width + x;
        if (alpha[i]! >= 0.5) continue;
        const dx = Math.max(0, Math.abs(x - cx) - halfSpan * 0.85) / (soft * 1.6);
        const d2 = dx * dx + dy * dy;
        const val = peak * Math.exp(-0.5 * d2) * climb * (1 - alpha[i]!);
        if (val > darkening[i]!) darkening[i] = val;
      }
    }
  }
  return darkening;
}

export function traceAlphaBaseSupports(alpha: Float32Array, width: number, height: number) {
  const { labels, components } = labelComponents(solidHalf(alpha), width, height, 8);
  const maxPixels = components.reduce((best, part) => Math.max(best, part.pixels), 0);
  const byComponentId = new Map<number, ComponentBaseSupports>();
  let multiSupportComponents = 0;
  for (const part of components) {
    if (part.pixels < maxPixels * 0.02) continue;
    const trace = traceComponentBaseSupports(labels, part.id, part.box, width);
    byComponentId.set(part.id, trace);
    if (trace.multiSupport) multiSupportComponents++;
  }
  return { labels, components, maxPixels, byComponentId, multiSupportComponents };
}
