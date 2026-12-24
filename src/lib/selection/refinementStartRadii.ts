import type { RefinementKind } from './refinementMask';

/** The radius each selection adjustment opens with, in pixels; a double-click on its slider goes back to it. */
export const REFINEMENT_START_RADII: Readonly<Record<RefinementKind, number>> = { feather: 12, grow: 8, shrink: 8, border: 6, smooth: 3, edge: 8 };
