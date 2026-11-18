/**
 * The worker's deterministic check of an image-service result, made before any paid review. Every number is measured from
 * the source and result pixels; nothing here is a model opinion.
 */
export const GENERAL_IMAGE_LOCAL_CRITIC_FEATURE = 'general-image-local-critic-v1' as const;

/** Advertised in the worker status only when the page asks for it, so an older page never sees an unknown field. */
export interface GeneralImageLocalCriticCapability { readonly version: typeof GENERAL_IMAGE_LOCAL_CRITIC_FEATURE; readonly ready: boolean }

/** A defect the check measured, whether or not a local repair then removed it. */
export type GeneralImageLocalCriticDefect = 'frame' | 'checkerboard' | 'transparent' | 'blank' | 'outside-change' | 'cast-drift' | 'softness';
/** A repair made on the worker before the result left it. */
export type GeneralImageLocalCriticRepair = 'frame-cropped' | 'outside-restored';

export const GENERAL_IMAGE_LOCAL_CRITIC_DEFECTS: readonly GeneralImageLocalCriticDefect[] = ['frame', 'checkerboard', 'transparent', 'blank', 'outside-change', 'cast-drift', 'softness'];
export const GENERAL_IMAGE_LOCAL_CRITIC_REPAIRS: readonly GeneralImageLocalCriticRepair[] = ['frame-cropped', 'outside-restored'];
export const GENERAL_IMAGE_LOCAL_CRITIC_SUMMARY_CHARACTERS = 600;
export const GENERAL_IMAGE_LOCAL_CRITIC_MEASUREMENTS = 24;

/**
 * `broken` means a defect no prompt intends (a baked transparency checkerboard, a blank frame, a frame whose content no longer
 * lines up with the photo), so the result can be refused without a paid review. `clean` means nothing measurable is wrong;
 * it says nothing about whether the goal was met, so a clean result still goes to the paid critic. `uncertain` is everything
 * between.
 */
export interface GeneralImageLocalCriticReport {
  readonly verdict: 'clean' | 'uncertain' | 'broken';
  readonly defects: readonly GeneralImageLocalCriticDefect[];
  readonly repairs: readonly GeneralImageLocalCriticRepair[];
  readonly measurements: Readonly<Record<string, number>>;
  readonly summary: string;
}
