import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import type { Size } from '@/lib/marketplace/types';
import { SPOT_HEAL_AUTOMATIC_MAX_RADIUS } from '@/tools/paint/spotHeal';

export const SPOT_HEAL_MAX_POINTS = 12;

export interface MarkedHealPoint {
  readonly x: number;
  readonly y: number;
  readonly radius: number;
}

export interface SpotHealRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface MarkedSpotHealOperation {
  readonly kind: 'heal-spots';
  readonly points: readonly MarkedHealPoint[];
  readonly exclude?: readonly SpotHealRect[];
}

/** Detached, caller-marked operation. It is outside the planner's operation registry and worker wire. */
export function parseMarkedSpotHealOperation(value: unknown, size: Size): MarkedSpotHealOperation | null {
  const operation = readExactDataRecord(value, { required: ['kind', 'points'], optional: ['exclude'] });
  if (operation?.kind !== 'heal-spots') return null;
  const rawPoints = readDenseDataArray(operation.points, SPOT_HEAL_MAX_POINTS);
  const rawExclusions = operation.exclude === undefined ? [] : readDenseDataArray(operation.exclude, SPOT_HEAL_MAX_POINTS);
  if (!rawPoints?.length || !rawExclusions) return null;
  const isInt = (v: unknown, min: number, max: number): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
  const points: MarkedHealPoint[] = [];
  for (const raw of rawPoints) {
    const p = readExactDataRecord(raw, { required: ['x', 'y', 'radius'] });
    if (!p || !isInt(p.x, 0, size.width - 1) || !isInt(p.y, 0, size.height - 1)
      || !isInt(p.radius, 1, SPOT_HEAL_AUTOMATIC_MAX_RADIUS)) return null;
    points.push({ x: p.x, y: p.y, radius: p.radius });
  }
  const exclude: SpotHealRect[] = [];
  for (const raw of rawExclusions) {
    const r = readExactDataRecord(raw, { required: ['x', 'y', 'w', 'h'] });
    if (!r || !isInt(r.x, 0, size.width - 1) || !isInt(r.y, 0, size.height - 1)
      || !isInt(r.w, 1, size.width - r.x) || !isInt(r.h, 1, size.height - r.y)) return null;
    exclude.push({ x: r.x, y: r.y, w: r.w, h: r.h });
  }
  return { kind: 'heal-spots', points, ...(operation.exclude === undefined ? {} : { exclude }) };
}
