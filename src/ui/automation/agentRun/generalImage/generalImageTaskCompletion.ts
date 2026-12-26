import type { GeneralImageKeepAgain } from './generalImageKeepAgainCanvas';
import type { GeneralImageKeptUndoBefore } from './useGeneralImageKeptUndo';

/**
 * Only a proven Keep carries the history needed for an Undo offer after the panel closes. `request` is the kept fix's
 * own words (no pointer note) and whether it was tied to a place on this photo; absent for an upscale.
 */
export type GeneralImageTaskCompletion = Readonly<{ outcome: 'discarded' }>
  | Readonly<{ outcome: 'kept'; before: GeneralImageKeptUndoBefore; layerId: string; upscale?: true;
    request?: Readonly<{ words: string; markedArea: boolean }>;
    /** One picture made at once: no planner holds its request, so the next words are a request of their own. */
    onePicture?: true;
    /** Puts this result back after its Undo from the pixels already received; absent when its Keep cannot be repeated. */
    keepAgain?: GeneralImageKeepAgain;
    /** This Keep put an undone result back: it answers no request, so nothing the person typed since is cleared. */
    again?: true }>;
