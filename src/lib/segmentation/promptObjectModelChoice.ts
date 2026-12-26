// The person's recorded yes to the object finder's one-time download (the model behind Ask's Point and Brush marks),
// and that download's size. The selector's client reads the yes on every request and passes it to the worker, which
// refuses to download without it. Written only by Ask's question (askAreaFinderQuestion.ts).
//
// No React, worker or model imports, so Ask can read it without loading the selector, and it names no URL.
import { modelYes } from './modelYes';

/** The three pinned files together, in bytes; promptObjectModel.test.ts holds it to the files' own lengths. */
export const PROMPT_OBJECT_MODEL_BYTES = 97_249_760;

const yes = /* @__PURE__ */ modelYes('gimpshop.objectFinderAllowed.v1');

export const promptObjectModelAllowed = yes.allowed;
export const rememberPromptObjectModelYes = yes.remember;
export const withdrawPromptObjectModelYes = yes.withdraw;
