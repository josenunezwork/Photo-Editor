// What the page knows of the fill model (behindHole.ts) before anything of it loads: the size of its one-time download,
// the person's yes, and the day they last put the question off. It names no address.
import { modelYes } from './modelYes';

export const FILL_MODEL_BYTES = 16_312_640;

export const fillModelYes = /* @__PURE__ */ modelYes('gimpshop.fillModelAllowed.v1');

const PUT_OFF_KEY = 'gimpshop.fillModelPutOff.v1';
/** The day, when this browser would not store it. */
let putOffOn = '';

const today = (): string => new Date().toDateString();

/** Not Now: the question comes back on another day. */
export function putOffFillModel(): void {
  putOffOn = today();
  try { globalThis.localStorage?.setItem(PUT_OFF_KEY, putOffOn); } catch { /* Kept for this visit. */ }
}

export function fillModelPutOffToday(): boolean {
  if (putOffOn === today()) return true;
  try { return globalThis.localStorage?.getItem(PUT_OFF_KEY) === today(); } catch { return false; }
}
