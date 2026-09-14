/**
 * Heal's two painted limits, mirrored for the pure readout modules.
 *
 * The Healing Brush applies one bounded spot per click: `useCanvasInteraction`'s
 * bounded-spot path clamps the painted radius to `Math.min(96, brushSize / 2)`
 * and the automatic source search only runs while the painted radius is at or
 * below 16 px — above it the click needs a manual Alt-click source. The Size
 * slider reaches 256, so both limits are reachable and both are things the
 * chrome has to state.
 *
 * The values are deliberately *copied* rather than imported from
 * `@/tools/paint/spotHeal`: `toolStatus.ts` and `brushCursor.ts` are pure string
 * and geometry modules that ship in the editor chrome, and importing the tool
 * module would drag its whole bounded-repair implementation into that chunk to
 * read two numbers. `healReadout.test.ts` imports both sides and asserts they
 * are equal, so the copy cannot drift.
 */

/** Mirrors `SPOT_HEAL_MAX_RADIUS`: the largest radius a single spot ever repairs. */
export const HEAL_MAX_RADIUS = 96;

/** Mirrors `SPOT_HEAL_AUTOMATIC_MAX_RADIUS`: the largest radius that finds its own source. */
export const HEAL_AUTOMATIC_MAX_RADIUS = 16;

/** The widest footprint a heal click can change, whatever the Size slider says. */
export const HEAL_MAX_DIAMETER = HEAL_MAX_RADIUS * 2;

/** At or below this diameter a heal click finds its own source; above it, Alt-click sets one. */
export const HEAL_AUTOMATIC_MAX_DIAMETER = HEAL_AUTOMATIC_MAX_RADIUS * 2;

/** The diameter a heal click actually repairs for the requested brush size. */
export function healEffectiveDiameter(brushSize: number): number {
  return Math.min(HEAL_MAX_DIAMETER, Math.max(1, brushSize));
}
