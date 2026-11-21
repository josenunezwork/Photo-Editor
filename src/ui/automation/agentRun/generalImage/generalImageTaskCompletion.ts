import type { GeneralImageKeptUndoBefore } from './useGeneralImageKeptUndo';

/** Only a proven Keep carries the history needed for an Undo offer after the panel closes. */
export type GeneralImageTaskCompletion = Readonly<{ outcome: 'discarded' }>
  | Readonly<{ outcome: 'kept'; before: GeneralImageKeptUndoBefore; layerId: string; upscale?: true }>;
