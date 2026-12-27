import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

/** One photo's light and color correction, and the frame that puts its product where the set has it, measured for exactly the photo version `sourceKey` names. */
export interface MeasuredPhotoCorrection {
  /** `photoMeasurementSourceKey` (and the file key of a linked photo) at the measurement. */
  readonly sourceKey: string;
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
}

/** More than two stops, or a stronger tint than this, is a different photograph and not a correction. */
export const MAX_MEASURED_MILLI_EV = 2000;
export const MAX_MEASURED_TEMPERATURE_PERMILLE = 600;
export const MAX_MEASURED_TINT_PERMILLE = 250;
const MAX_MEASURED_EDGE_PIXELS = 16_384;

const whole = (value: unknown, limit: number): value is number => Number.isInteger(value) && Math.abs(value as number) <= limit;

/** The correction with nothing but one exposure, one temperature and one frame inside their limits, or null: never a clamped guess. */
export function readMeasuredPhotoCorrection(value: MeasuredPhotoCorrection | undefined): MeasuredPhotoCorrection | null {
  if (!value || typeof value.sourceKey !== 'string' || !value.sourceKey || !Array.isArray(value.operations)
    || value.operations.length < 1 || value.operations.length > 3) return null;
  const operations: CreativeAssignmentOperationValueV1[] = [];
  for (const op of value.operations as MeasuredPhotoCorrection['operations']) {
    if (operations.some(other => other.kind === op.kind)) return null;
    if (op.kind === 'exposure' && whole(op.exposureMilliEv, MAX_MEASURED_MILLI_EV)) operations.push({ kind: 'exposure', exposureMilliEv: op.exposureMilliEv });
    else if (op.kind === 'temperature' && whole(op.temperaturePermille, MAX_MEASURED_TEMPERATURE_PERMILLE) && whole(op.tintPermille, MAX_MEASURED_TINT_PERMILLE)) {
      operations.push({ kind: 'temperature', temperaturePermille: op.temperaturePermille, tintPermille: op.tintPermille });
    } else if (op.kind === 'crop' && [op.leftPixels, op.topPixels, op.rightPixels, op.bottomPixels].every(edge => whole(edge, MAX_MEASURED_EDGE_PIXELS))) {
      operations.push({ kind: 'crop', leftPixels: op.leftPixels, topPixels: op.topPixels, rightPixels: op.rightPixels, bottomPixels: op.bottomPixels, aspectWidth: 0, aspectHeight: 0 });
    } else return null;
  }
  return { sourceKey: value.sourceKey, operations };
}
