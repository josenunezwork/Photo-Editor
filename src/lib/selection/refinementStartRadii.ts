import type { RefinementKind } from './refinementMask';

/** The radius each selection adjustment opens with, in pixels; a double-click on its slider goes back to it. */
export const REFINEMENT_START_RADII: Readonly<Record<RefinementKind, number>> = { feather: 12, grow: 8, shrink: 8, border: 6, smooth: 3, edge: 8 };
export const REFINEMENT_KINDS = Object.freeze(Object.keys(REFINEMENT_START_RADII)) as readonly RefinementKind[];
/** The slider's ends, in pixels, and the least radius that changes anything: Apply is off below it. */
export const REFINEMENT_RADIUS = { min: 0, least: 1, max: 1024 } as const;
