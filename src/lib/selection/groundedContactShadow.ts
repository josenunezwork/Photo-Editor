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
export function traceComponentBaseSupports(labels: Int32Array, partId: number, box: Rect, width: number): ComponentBaseSupports {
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
  let rejectedBridges = 0;
  for (const segment of raw) {
    let left = -1, right = -1;
    for (const other of raw) {
      if (other.end <= segment.start) left = Math.max(left, other.bottom);
      if (other.start >= segment.end) right = Math.max(right, other.bottom);
    }
    if (Math.min(left, right) - segment.bottom > maxStep) rejectedBridges++;
    else if (deepest - segment.bottom <= scale * 0.18) segments.push(segment);
  }
  return { segments, rejectedBridges, multiSupport: segments.length >= 2 && rejectedBridges >= 1, deepest, scale };
}

export function traceAlphaBaseSupports(alpha: Float32Array, width: number, height: number) {
  const half = Uint8Array.from(alpha, value => value >= 0.5 ? 1 : 0);
  const { labels, components } = labelComponents(half, width, height, 8);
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
