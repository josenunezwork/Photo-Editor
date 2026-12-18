import type { GeneralImageKeptUndoBefore } from './useGeneralImageKeptUndo';

/**
 * Only a proven Keep carries the history needed for an Undo offer after the panel closes. `request` is the kept fix's
 * own words (no pointer note) and whether it was tied to a place on this photo; absent for an upscale.
 */
export type GeneralImageTaskCompletion = Readonly<{ outcome: 'discarded' }>
  | Readonly<{ outcome: 'kept'; before: GeneralImageKeptUndoBefore; layerId: string; upscale?: true;
    request?: Readonly<{ words: string; markedArea: boolean }> }>;
