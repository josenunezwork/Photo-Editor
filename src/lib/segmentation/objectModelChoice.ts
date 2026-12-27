// The person's recorded yes to the look model's one-time download, as every reader of it sees it: the question's own
// line, and the model worker's client, which passes it on so that the worker itself refuses a download without one.
// Written only by `src/ui/projects/away/objectModelAsk.ts`.
//
// No React, worker or model imports, so both sides can read it without loading the other.

export const OBJECT_MODEL_ALLOWED_KEY = 'gimpshop.objectModelAllowed.v1';

/** What the page tells the model worker, whose default without one is no. */
export interface ObjectModelChoiceMessage {
  readonly kind: 'download-choice';
  readonly allowed: boolean;
}

/** The worker's answer to an object request that would have had to download the model without the person's yes. */
export const OBJECT_MODEL_NOT_ALLOWED = 'The object model is not on this device, and its download has not been allowed.';

let refusals = 0;
/** How many requests from this page the worker has ended with `OBJECT_MODEL_NOT_ALLOWED`. */
export const objectModelRefusals = (): number => refusals;
export function noteObjectModelRefusal(): void {
  refusals += 1;
}

const answeredWithoutModel = new WeakSet<object>();
/**
 * Remembers that `evidence` was reached after the model could not answer, and says so. The evidence's own reason may not
 * name the model: a later route on this device replaces it with its own (`low-contrast` on a pale studio backdrop).
 */
export function noteAnsweredWithoutModel(evidence: object, attempts: readonly { readonly reason: string | null }[]): boolean {
  const without = attempts.some(attempt => attempt.reason === 'local-object-model-unavailable');
  if (without) answeredWithoutModel.add(evidence);
  return without;
}
export const wasAnsweredWithoutModel = (evidence: object): boolean => answeredWithoutModel.has(evidence);

/** The yes when this browser would not store it: it holds until the page closes, so a finished download is not asked for again. */
let allowedThisVisit = false;
const listeners = new Set<() => void>();
// Another tab's yes or Not Now is this device's too.
const onStorage = (event: StorageEvent) => { if (event.key === OBJECT_MODEL_ALLOWED_KEY || event.key === null) objectModelChoiceChanged(); };

export function storedObjectModelYes(): boolean {
  try {
    return globalThis.localStorage?.getItem(OBJECT_MODEL_ALLOWED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Whether the person said yes to the download on this device. Storage that cannot be read counts as no. */
export function objectModelAllowed(): boolean {
  return allowedThisVisit || storedObjectModelYes();
}

export function setObjectModelYesThisVisit(yes: boolean): void {
  allowedThisVisit = yes;
}

/** Tells every reader to read the choice again. */
export function objectModelChoiceChanged(): void {
  for (const listener of [...listeners]) listener();
}

export function subscribeObjectModelChoice(listener: () => void): () => void {
  if (listeners.size === 0 && typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** The object finder and the large fill are about 200 MB each: a visit that asked for one leaves the other for the next visit. */
let largeDownloadAskedFor: 'object-finder' | 'large-fill' | null = null;
export function claimLargeDownloadQuestion(model: 'object-finder' | 'large-fill'): boolean {
  largeDownloadAskedFor ??= model;
  return largeDownloadAskedFor === model;
}

/** Visit-scoped coordination shared by Ask and editor menus so the 176 MB cutout finder asks at most once per visit and never twice at once. */
let cutoutFinderDeclinedThisVisit = false;
let cutoutFinderAskedThisVisit = false;
let activeCutoutFinderPrompt: 'ask' | 'menu' | null = null;

/** Claims the single cutout-finder prompt seat for `'ask'` or `'menu'`. False when declined, already shown, or held by the other surface. */
export function claimCutoutFinderPrompt(surface: 'ask' | 'menu'): boolean {
  if (cutoutFinderDeclinedThisVisit) return false;
  if (activeCutoutFinderPrompt !== null && activeCutoutFinderPrompt !== surface) return false;
  if (cutoutFinderAskedThisVisit && activeCutoutFinderPrompt !== surface) return false;
  if (!claimLargeDownloadQuestion('object-finder')) return false;
  cutoutFinderAskedThisVisit = true;
  activeCutoutFinderPrompt = surface;
  return true;
}

export function isCutoutFinderDeclinedThisVisit(): boolean {
  return cutoutFinderDeclinedThisVisit;
}

export function releaseCutoutFinderPrompt(surface: 'ask' | 'menu'): void {
  if (activeCutoutFinderPrompt === surface) activeCutoutFinderPrompt = null;
}

export function declineCutoutFinderPromptThisVisit(): void {
  cutoutFinderDeclinedThisVisit = true;
  cutoutFinderAskedThisVisit = true;
  activeCutoutFinderPrompt = null;
}

export function resetCutoutFinderPromptForTests(): void {
  largeDownloadAskedFor = null;
  cutoutFinderDeclinedThisVisit = false;
  cutoutFinderAskedThisVisit = false;
  activeCutoutFinderPrompt = null;
}
