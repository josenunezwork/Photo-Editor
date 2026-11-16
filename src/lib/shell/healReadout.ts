/** Painted limits shared by Healing Brush readouts; parity is checked against spotHeal. */

/** Mirrors `SPOT_HEAL_MAX_RADIUS`: the largest radius a healing dab repairs. */
export const HEAL_MAX_RADIUS = 96;

/** Mirrors `SPOT_HEAL_AUTOMATIC_MAX_RADIUS`: the largest radius that finds its own source. */
export const HEAL_AUTOMATIC_MAX_RADIUS = 48;

/** The widest footprint a healing dab can change, whatever the Size slider says. */
export const HEAL_MAX_DIAMETER = HEAL_MAX_RADIUS * 2;

/** At or below this diameter a healing dab finds its own source; above it, Alt-click sets one. */
export const HEAL_AUTOMATIC_MAX_DIAMETER = HEAL_AUTOMATIC_MAX_RADIUS * 2;

/** The diameter a healing dab actually repairs for the requested brush size. */
export function healEffectiveDiameter(brushSize: number, automatic = false): number {
  return Math.min(automatic ? HEAL_AUTOMATIC_MAX_DIAMETER : HEAL_MAX_DIAMETER, Math.max(1, brushSize));
}
