// What the page knows of the large fill model (largeFillClient.ts) before anything of it loads: the size of its
// one-time download and the person's yes. It names no address.
import { modelYes } from './modelYes';

export const LARGE_FILL_BYTES = 204_342_884;

export const largeFillYes = /* @__PURE__ */ modelYes('gimpshop.largeFillAllowed.v1');

/** It did not run on this computer after all: fills go on without it until the page is opened again. */
let isOff = false;
export const turnLargeFillOff = (): void => { isOff = true; };

/** Whether fills ask the large model first. */
export const fillsLarge = (): boolean => !isOff && typeof navigator !== 'undefined' && 'gpu' in navigator && largeFillYes.allowed();

/** How much around a hole it wants to see: 512 pixels each way at least, and as much again as a long hole is long. */
export const largeMargin = (width: number, height: number): number => Math.max(Math.ceil((512 - Math.min(width, height)) / 2), Math.min(1024, Math.ceil(Math.max(width, height) / 2)));
