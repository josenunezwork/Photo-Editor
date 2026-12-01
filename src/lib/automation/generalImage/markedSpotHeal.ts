import type { Size } from '@/lib/marketplace/types';
import { blendHealChannel, healRegion } from '@/tools/paint/heal';
import {
  findSpotHealSource,
  SPOT_HEAL_MAX_CANDIDATES,
  spotHealAutomaticSearchPlan,
  spotHealDabRect,
  spotHealSearchRect,
  spotHealSourceRegionIsOpaque,
} from '@/tools/paint/spotHeal';
import { SPOT_HEAL_MAX_POINTS, type MarkedHealPoint, type SpotHealRect } from './markedSpotHealContract';

export interface SpotHealPatch extends SpotHealRect {
  /** Straight sRGB. Alpha is 255 only where RGB changed on the opaque source. */
  readonly rgba: Uint8Array;
}

export interface SpotHealComponentReceipt {
  readonly point: MarkedHealPoint;
  readonly status: 'changed' | 'unchanged' | 'duplicate' | 'refused';
  readonly reason?: 'edge' | 'outside-permission' | 'readback' | 'transparency' | 'no-source';
  readonly changedPixels: number;
  readonly readPixels: number;
  readonly solvePixels: number;
  readonly sourceCandidates: number;
}

export interface SpotHealResult {
  readonly components: readonly SpotHealComponentReceipt[];
  /** Every component must complete before any patch can be displayed or kept. */
  readonly patches: readonly SpotHealPatch[] | null;
}

export function sameHealPoint(a: MarkedHealPoint, b: MarkedHealPoint): boolean {
  return a.x === b.x && a.y === b.y && a.radius === b.radius;
}

export function applySpotHealPatches(bytes: Uint8Array, region: SpotHealRect, patches: readonly SpotHealPatch[]): void {
  for (const patch of patches) {
    const left = Math.max(patch.x, region.x);
    const right = Math.min(patch.x + patch.w, region.x + region.w);
    const top = Math.max(patch.y, region.y);
    const bottom = Math.min(patch.y + patch.h, region.y + region.h);
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) {
        const from = ((y - patch.y) * patch.w + x - patch.x) * 4;
        if (patch.rgba[from + 3] !== 255) continue;
        const into = ((y - region.y) * region.w + x - region.x) * 4;
        bytes[into] = patch.rgba[from]!;
        bytes[into + 1] = patch.rgba[from + 1]!;
        bytes[into + 2] = patch.rgba[from + 2]!;
      }
    }
  }
}

export function copySpotHealRegion(bytes: ArrayLike<number>, width: number, rect: SpotHealRect): Uint8Array {
  const result = new Uint8Array(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) {
    const start = ((rect.y + y) * width + rect.x) * 4;
    for (let i = 0; i < rect.w * 4; i += 1) result[y * rect.w * 4 + i] = bytes[start + i]!;
  }
  return result;
}

export function solveMarkedSpotHeal(input: Readonly<{
  size: Size;
  points: readonly MarkedHealPoint[];
  /** Returns a detached, top-origin read of committed pixels. */
  readRegion(rect: SpotHealRect): Uint8Array | null;
  coverageAt(x: number, y: number): number;
}>): SpotHealResult {
  const { points, size } = input;
  if (points.length === 0 || points.length > SPOT_HEAL_MAX_POINTS) return { components: [], patches: null };
  const patches: SpotHealPatch[] = [];
  const components: SpotHealComponentReceipt[] = [];
  const seen: MarkedHealPoint[] = [];

  for (const point of points) {
    const { radius } = point;
    const work = { changedPixels: 0, readPixels: 0, solvePixels: 0, sourceCandidates: 0 };
    const refuse = (reason: SpotHealComponentReceipt['reason']) => components.push({ point, status: 'refused', reason, ...work });
    if (seen.some(p => sameHealPoint(p, point))) {
      components.push({ point, status: 'duplicate', ...work });
      continue;
    }
    seen.push(point);
    const plan = spotHealAutomaticSearchPlan(radius);
    const space = { ...size, center: point };
    const target = spotHealDabRect(space, radius * 2);
    const search = plan && spotHealSearchRect(space, plan);
    if (!target || !search || !plan) { refuse('edge'); continue; }

    const coverage = new Float32Array(target.w * target.h);
    const holes = new Uint8Array(coverage.length);
    for (let y = 0; y < target.h; y += 1) {
      for (let x = 0; x < target.w; x += 1) {
        const px = target.x + x;
        const py = target.y + y;
        const distance = Math.hypot(px - point.x, py - point.y);
        if (distance >= radius) continue;
        const index = y * target.w + x;
        coverage[index] = Math.min(1, (radius - distance) / (0.2 * radius)) * input.coverageAt(px, py);
        if (coverage[index]! > 0) holes[index] = 1;
      }
    }
    if (!holes.includes(1)) { refuse('outside-permission'); continue; }

    work.readPixels = search.w * search.h;
    const pixels = input.readRegion(search);
    if (!pixels || pixels.length !== work.readPixels * 4) { refuse('readback'); continue; }
    applySpotHealPatches(pixels, search, patches);
    const localX = point.x - search.x;
    const localY = point.y - search.y;
    const original = copySpotHealRegion(pixels, search.w, { ...target, x: target.x - search.x, y: target.y - search.y });
    if (!spotHealSourceRegionIsOpaque({ width: target.w, height: target.h, data: original })) {
      refuse('transparency');
      continue;
    }

    // The complete donor square must miss every marked footprint, including
    // its ring reads. A later mark can otherwise reintroduce an earlier defect.
    work.sourceCandidates = SPOT_HEAL_MAX_CANDIDATES;
    const source = findSpotHealSource({ width: search.w, height: search.h, data: pixels }, { x: localX, y: localY },
      { radius, maxSearchRadius: plan.maxSearchRadius }, (x, y, footprint) => points.every(mark => {
        const dx = Math.max(0, Math.abs(x + search.x - mark.x) - footprint - 1);
        const dy = Math.max(0, Math.abs(y + search.y - mark.y) - footprint);
        return dx * dx + dy * dy >= mark.radius * mark.radius;
      }));
    if (!source) { refuse('no-source'); continue; }

    const donor = copySpotHealRegion(pixels, search.w, { ...target, x: target.x - point.x + source.x, y: target.y - point.y + source.y });
    work.solvePixels = holes.length;
    const healed = healRegion(donor, original, holes, target.w, target.h, { linearLight: true });
    const rgba = new Uint8Array(original.length);
    for (let i = 0; i < coverage.length; i += 1) {
      if (!holes[i]) continue;
      const offset = i * 4;
      let changed = false;
      for (let c = 0; c < 3; c += 1) {
        const before = original[offset + c]!;
        const value = blendHealChannel(before, healed[offset + c]!, coverage[i]!);
        rgba[offset + c] = value;
        if (value !== before) changed = true;
      }
      if (!changed) continue;
      rgba[offset + 3] = 255;
      work.changedPixels += 1;
    }
    if (work.changedPixels > 0) patches.push({ ...target, rgba });
    components.push({ point, status: work.changedPixels > 0 ? 'changed' : 'unchanged', ...work });
  }
  return { components, patches: components.some(component => component.status === 'refused') ? null : patches };
}
