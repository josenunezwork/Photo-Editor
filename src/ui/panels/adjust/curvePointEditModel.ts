import { normalizedPoints } from '@/engine/ops/curveMath';
import { isCurveMap } from '@/engine/ops/registry';
import type { CurveChannel, CurveControlPoint, CurveMap } from '@/model/AdjustmentNode';

export type CurveCoordinate = 'x' | 'y';
export type CurveCandidate = { ok: true; curves: CurveMap }
  | { ok: false; reason: 'limit' | 'invalid' };

/** Normalize with the engine's rules, then admit the entire map before publication. */
export function admitCurvePoints(curves: CurveMap, channel: CurveChannel, points: CurveControlPoint[]): CurveCandidate {
  const normalized = normalizedPoints(points);
  if (normalized.length > 64) return { ok: false, reason: 'limit' };
  const candidate = { ...curves, [channel]: normalized };
  return isCurveMap(candidate) ? { ok: true, curves: candidate } : { ok: false, reason: 'invalid' };
}

/** Incomplete decimal/exponent text stays local until the user completes it. */
export function curveCoordinateValue(text: string): number | null {
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(text.trim())) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function curveMovement(key: string, point: CurveControlPoint, step: number): Partial<CurveControlPoint> | null {
  if (key === 'ArrowLeft') return { x: point.x - step };
  if (key === 'ArrowRight') return { x: point.x + step };
  if (key === 'ArrowDown') return { y: point.y - step };
  if (key === 'ArrowUp') return { y: point.y + step };
  return null;
}
