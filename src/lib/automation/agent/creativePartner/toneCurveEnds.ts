import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

export type ToneCurveOperation = Extract<CreativeAssignmentOperationValueV1, { kind: 'curves' }>;

/**
 * Black above 0 and white below 0 pull the ends of Ask's tone curve in. Haze and a faded print need the other direction: black
 * below 0 is the share of light that becomes black, white above 0 the share under full white that becomes white. Both count in
 * linear light, because haze is light added to every pixel alike. Null when neither end is stretched.
 */
export function stretchedToneEnds(op: ToneCurveOperation): Readonly<{ black: number; white: number }> | null {
  if (op.blackPermille >= 0 && op.whitePermille <= 0) return null;
  const black = Math.max(0, -op.blackPermille) / 1000;
  return { black, white: Math.min(1, Math.max(black + 0.05, 1 - Math.max(0, op.whitePermille) / 1000)) };
}

/** An encoded value 0..1 after the ends are stretched, before the curve between them. */
export function stretchToneEnds({ black, white }: Readonly<{ black: number; white: number }>, value: number): number {
  return linearToSrgbChannel(Math.max(0, Math.min(1, (srgbToLinearChannel(value) - black) / (white - black))));
}
