export function isStructuralRemovalFill(fill: unknown): fill is 'continue-seam' | 'extrude-rail' {
  return fill === 'continue-seam' || fill === 'extrude-rail';
}
