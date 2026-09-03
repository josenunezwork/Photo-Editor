/**
 * The inspector is deliberately a one-shot, primary-button action. Keeping
 * this guard pure lets the pointer contract be tested without mounting the
 * WebGL canvas: hover and drag motion may never start an inspection.
 */
export function shouldEvaluatePixelProvenance(
  armed: boolean,
  pointerPhase: 'down' | 'move',
  button: number,
): boolean {
  return armed && pointerPhase === 'down' && button === 0;
}
