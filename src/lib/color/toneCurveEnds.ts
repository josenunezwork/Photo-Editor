import { linearToSrgbChannel, srgbToLinearChannel } from './color';

/**
 * Black above 0 and white below 0 pull the ends of Ask's tone curve in. Haze and a faded print need the other direction: black
 * below 0 is the share of light that becomes black, white above 0 the share under full white that becomes white. Both count in
 * linear light, because haze is light added to every pixel alike. Null when neither end is stretched.
 */
export function stretchedToneEnds(op: Readonly<{ blackPermille: number; whitePermille: number }>): Readonly<{ black: number; white: number }> | null {
  if (op.blackPermille >= 0 && op.whitePermille <= 0) return null;
  const black = Math.max(0, -op.blackPermille) / 1000;
  return { black, white: Math.min(1, Math.max(black + 0.05, 1 - Math.max(0, op.whitePermille) / 1000)) };
}

/** The curve of a channel that loses `permille` of light more than the others, before the curve all of them share. */
export const withoutOwnBlack = (permille: number, value: number): number =>
  linearToSrgbChannel(Math.max(0, Math.min(1, (srgbToLinearChannel(value) - permille / 1000) / (1 - permille / 1000))));

/** An encoded value 0..1 after the ends are stretched, before the curve between them. */
export function stretchToneEnds({ black, white }: Readonly<{ black: number; white: number }>, value: number): number {
  return linearToSrgbChannel(Math.max(0, Math.min(1, (srgbToLinearChannel(value) - black) / (white - black))));
}
