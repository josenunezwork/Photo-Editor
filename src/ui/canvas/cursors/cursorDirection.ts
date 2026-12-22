const TURN_STEP = 15;

function steppedDegrees(radians: number, period: number): number {
  const degrees = Math.round((radians * 180) / Math.PI / TURN_STEP) * TURN_STEP;
  return ((degrees % period) + period) % period;
}

const NAMED_RESIZE: Readonly<Record<number, string>> = {
  0: 'cursor-crop-ew', 45: 'cursor-crop-nwse', 90: 'cursor-crop-ns', 135: 'cursor-crop-nesw',
};

/** The two-headed arrow along a direction, in radians with y down. */
export function resizeCursorClass(radians: number): string {
  const degrees = steppedDegrees(radians, 180);
  return NAMED_RESIZE[degrees] ?? 'cursor-resize-' + degrees.toString();
}

/** The turning arrow round a corner that points along `radians` from the middle of the box. */
export function rotateCursorClass(radians: number): `cursor-rotate-${string}` {
  return `cursor-rotate-${steppedDegrees(radians, 360).toString()}`;
}
