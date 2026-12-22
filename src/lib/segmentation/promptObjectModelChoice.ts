// The person's recorded yes to the object finder's one-time download (the model behind Ask's Point and Brush marks),
// and that download's size. The selector's client reads the yes on every request and passes it to the worker, which
// refuses to download without it. Written only by Ask's question (askAreaFinderQuestion.ts).
//
// No React, worker or model imports, so Ask can read it without loading the selector, and it names no URL.

/** The three pinned files together, in bytes; promptObjectModel.test.ts holds it to the files' own lengths. */
export const PROMPT_OBJECT_MODEL_BYTES = 97_249_760;

const ALLOWED_KEY = 'gimpshop.objectFinderAllowed.v1';

/** The yes when this browser would not store it: it holds until the page closes. */
let allowedThisVisit = false;

function storedYes(): boolean {
  try {
    return globalThis.localStorage?.getItem(ALLOWED_KEY) === '1';
  } catch {
    return false;
  }
}

/** Whether the person said yes on this device. Storage that cannot be read counts as no. */
export function promptObjectModelAllowed(): boolean {
  return allowedThisVisit || storedYes();
}

/** Call only from the person's press on Download (or Try Again). */
export function rememberPromptObjectModelYes(): void {
  try {
    globalThis.localStorage?.setItem(ALLOWED_KEY, '1');
  } catch {
    // Unwritable storage only means the question is asked again on the next visit.
  }
  allowedThisVisit = !storedYes();
}

/** The person's Not Now or Cancel: nothing downloads the model until they are asked and press Download again. */
export function withdrawPromptObjectModelYes(): void {
  allowedThisVisit = false;
  try {
    globalThis.localStorage?.removeItem(ALLOWED_KEY);
  } catch {
    // Storage that cannot be written held no yes to take back.
  }
}
