type MathModule = typeof import('./wandSelectionMath');
let loaded: MathModule | null = null;

export async function loadWandSelectionMath(): Promise<MathModule> {
  return loaded ??= await import('./wandSelectionMath');
}

/** Pointer callbacks use the already loaded maths without yielding in a selection publication. */
export function wandSelectionMathIfLoaded(): MathModule | null {
  return loaded;
}
