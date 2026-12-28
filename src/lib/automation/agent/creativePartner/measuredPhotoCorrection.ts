import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { setMatchRedrawOf, type SetCropOperation } from './setPhotoGeometry';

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
export const MAX_MEASURED_BRIGHTNESS_PERMILLE = 250;
export const MAX_MEASURED_CONTRAST_PERMILLE = 300;
export const MAX_MEASURED_SATURATION_PERMILLE = 700;
/** The most a curve may raise shadows and middle where an exposure would cut the light parts off; black and white stay. */
export const MAX_MEASURED_RAISE_PERMILLE = 400;
/** The most a product is turned to stand like the others of its set. */
export const MAX_MEASURED_TURN_MILLIDEGREES = 5000;
const MAX_MEASURED_EDGE_PIXELS = 16_384;

const whole = (value: unknown, limit: number): value is number => Number.isInteger(value) && Math.abs(value as number) <= limit;

/** The correction with nothing but one each of exposure, temperature, raising curve, contrast, color strength and frame inside their limits, or null: never a clamped guess. */
export function readMeasuredPhotoCorrection(value: MeasuredPhotoCorrection | undefined): MeasuredPhotoCorrection | null {
  if (!value || typeof value.sourceKey !== 'string' || !value.sourceKey || !Array.isArray(value.operations)
    || value.operations.length < 1 || value.operations.length > 5) return null;
  const operations: CreativeAssignmentOperationValueV1[] = [];
  for (const op of value.operations as MeasuredPhotoCorrection['operations']) {
    if (operations.some(other => other.kind === op.kind)) return null;
    if (op.kind === 'exposure' && whole(op.exposureMilliEv, MAX_MEASURED_MILLI_EV)) operations.push({ kind: 'exposure', exposureMilliEv: op.exposureMilliEv });
    else if (op.kind === 'temperature' && whole(op.temperaturePermille, MAX_MEASURED_TEMPERATURE_PERMILLE) && whole(op.tintPermille, MAX_MEASURED_TINT_PERMILLE)) {
      operations.push({ kind: 'temperature', temperaturePermille: op.temperaturePermille, tintPermille: op.tintPermille });
    } else if (op.kind === 'brightness-contrast' && whole(op.brightnessPermille, MAX_MEASURED_BRIGHTNESS_PERMILLE) && whole(op.contrastPermille, MAX_MEASURED_CONTRAST_PERMILLE)) {
      operations.push({ kind: 'brightness-contrast', brightnessPermille: op.brightnessPermille, contrastPermille: op.contrastPermille });
    } else if (op.kind === 'curves' && op.blackPermille === 0 && op.whitePermille === 0 && [op.toePermille, op.midPermille, op.shoulderPermille].every(raise => whole(raise, MAX_MEASURED_RAISE_PERMILLE) && raise >= 0)) {
      operations.push({ kind: 'curves', blackPermille: 0, toePermille: op.toePermille, midPermille: op.midPermille, shoulderPermille: op.shoulderPermille, whitePermille: 0 });
    } else if (op.kind === 'vibrance' && op.vibrancePermille === 0 && whole(op.saturationPermille, MAX_MEASURED_SATURATION_PERMILLE)) {
      operations.push({ kind: 'vibrance', vibrancePermille: 0, saturationPermille: op.saturationPermille });
    } else if (op.kind === 'crop' && [op.leftPixels, op.topPixels, op.rightPixels, op.bottomPixels].every(edge => whole(edge, MAX_MEASURED_EDGE_PIXELS))) {
      const redraw = setMatchRedrawOf(op);
      if (redraw && !(whole(redraw.turnMillidegrees, MAX_MEASURED_TURN_MILLIDEGREES) && [redraw.aboutX, redraw.aboutY].every(at => at >= 0 && at <= 1)
        && (redraw.paper === null || redraw.paper.length === 3 && redraw.paper.every(channel => whole(channel, 255) && channel >= 0)))) return null;
      const frame: SetCropOperation = { kind: 'crop', leftPixels: op.leftPixels, topPixels: op.topPixels, rightPixels: op.rightPixels, bottomPixels: op.bottomPixels, aspectWidth: 0, aspectHeight: 0, ...(redraw ? { redraw } : {}) };
      operations.push(frame);
    } else return null;
  }
  return { sourceKey: value.sourceKey, operations };
}
