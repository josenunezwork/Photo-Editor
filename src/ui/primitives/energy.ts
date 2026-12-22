/**
 * Energy: the one visual language for "Ask is doing something here" (docs/adr/0235-draft-adr-energy-light-only-where-ask-is-working-in-the.md).
 * This file is the pure half: which state is lit, how strongly, and which colours the light takes
 * from the photo. `energyEdge.tsx` draws it; `src/theme/energy.css` animates it on the compositor.
 */

/**
 * `rest` and `drained` draw nothing: a refusal, a stop or a stall must never leave light on screen.
 * They stay separate names so a caller says which one it means and a test can tell them apart.
 */
export type EnergyState = 'rest' | 'listening' | 'reading' | 'planning' | 'working' | 'proving' | 'keeping' | 'drained';

export interface EnergyView {
  readonly state: EnergyState;
  /** 0..1: how much of the edge is lit and how strong the halo is. It follows the real phase, not a clock. */
  readonly level: number;
  /** A measured fraction when one exists. Known progress is drawn still and filling; unknown progress travels. */
  readonly progress: number | null;
}

export const ENERGY_REST: EnergyView = { state: 'rest', level: 0, progress: null };
export const ENERGY_DRAINED: EnergyView = { state: 'drained', level: 0, progress: null };

const LEVEL: Readonly<Record<EnergyState, number>> = { rest: 0, drained: 0, listening: 0.25, reading: 0.35, planning: 0.5, working: 0.75, proving: 1, keeping: 1 };

/** A state at its phase's level. A known fraction is clamped; anything that is not a finite number is unknown. */
export function energyView(state: EnergyState, progress: number | null = null): EnergyView {
  if (state === 'rest') return ENERGY_REST;
  if (state === 'drained') return ENERGY_DRAINED;
  const known = typeof progress === 'number' && Number.isFinite(progress) && progress > 0 ? Math.min(1, progress) : null;
  return { state, level: LEVEL[state], progress: known };
}

export function energyIsLit(view: EnergyView): boolean {
  return view.level > 0;
}

export interface EnergyTints {
  /** The leading tone of the light. */
  readonly a: string;
  /** The trailing tone. */
  readonly b: string;
  /** A neutral 1px line under the light, or `transparent` when the tones already clear 3:1 on their own. */
  readonly key: string;
  /** `accent`: the photo had no usable colour (grey, empty or transparent), so the theme's own tones are used. */
  readonly source: 'photo' | 'accent';
  /** Measured contrast of tone `a` against the backdrop; reported so the rule can be tested. */
  readonly contrast: number;
}
