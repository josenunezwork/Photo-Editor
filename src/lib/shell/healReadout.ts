/** Painted limits shared by Healing Brush readouts; parity is checked against spotHeal. */

/** Mirrors `SPOT_HEAL_MAX_RADIUS`: the largest radius a healing dab repairs. */
export const HEAL_MAX_RADIUS = 96;

/** Mirrors `SPOT_HEAL_AUTOMATIC_MAX_RADIUS`: the largest radius that finds its own source. */
export const HEAL_AUTOMATIC_MAX_RADIUS = 48;

/** The widest footprint a healing dab can change, whatever the Size slider says. */
export const HEAL_MAX_DIAMETER = HEAL_MAX_RADIUS * 2;

/** At or below this diameter a healing dab finds its own source; above it, Alt-click sets one. */
export const HEAL_AUTOMATIC_MAX_DIAMETER = HEAL_AUTOMATIC_MAX_RADIUS * 2;

/** The largest Size a healing dab honours in the given mode; anything above it is clamped. */
export function healMaxDiameter(automatic = false): number {
  return automatic ? HEAL_AUTOMATIC_MAX_DIAMETER : HEAL_MAX_DIAMETER;
}

/** The diameter a healing dab actually repairs for the requested brush size. */
export function healEffectiveDiameter(brushSize: number, automatic = false): number {
  return Math.min(healMaxDiameter(automatic), Math.max(1, brushSize));
}

/** The softest edge automatic healing uses; mirrors the `hard` clamp in `useCanvasInteraction.ts`. */
export const HEAL_HARDNESS_MIN_AUTOMATIC = 80;

/** The crispest edge a healing dab uses, whatever the Hardness slider says (the `hard` clamp in `useCanvasInteraction.ts`). */
export const HEAL_HARDNESS_MAX = 95;

/** The hardness (0-100) a healing dab actually paints with for the shared brush hardness. */
export function healEffectiveHardness(hardness: number, automatic = false): number {
  return Math.max(automatic ? HEAL_HARDNESS_MIN_AUTOMATIC : 0, Math.min(HEAL_HARDNESS_MAX, hardness));
}
