/**
 * What a person can choose in the windows that find something and repair it. The windows and the values a program gives
 * the same commands (`automation/recipe/commandValues/repair.ts`) read it here, so neither can offer what the other lacks.
 */

/** Every slider of these windows runs over this. */
export const REPAIR_AMOUNT = { min: 0, max: 100 } as const;

/** What can be wrong with an old photo, from the lowest repair to the one on top. */
export const RESTORE_FAULTS = ['angle', 'dust', 'lines', 'faintLines', 'torn', 'stains', 'contrast', 'faded', 'yellowing', 'soft', 'toning'] as const;

/** How a cleaned page looks. */
export const CLEAN_PAGE_MODES = ['color', 'gray', 'bw', 'photo'] as const;

/** Touch Up Portrait, as its window lists them, and from the lowest layer to the top one. */
export const TOUCH_UPS = ['spots', 'shine', 'eyes'] as const;

/** What covers a private detail. */
export const HIDE_PRIVATE_STYLES = ['blocks', 'blur', 'solid'] as const;
