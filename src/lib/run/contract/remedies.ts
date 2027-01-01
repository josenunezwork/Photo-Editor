import type { RunReasonCode } from './reasons';
import type { RunCost, RunPhoto } from './types';

/**
 * Who or what the next step needs.
 * - `free`: another choice for a command on this computer. Nothing is sent. `nextStep` never gives it to a photo that was sent
 *   before, because the same command would send it again. - `person`: a look, a mark, another photo or an answer.
 * - `sends`: a photo leaves this computer for the image engine, with the person's approval. - `set-up`: repair the computer, the
 *   tool or the recipe, then run again.
 */
export type RunRemedyKind = 'free' | 'person' | 'sends' | 'set-up';
export interface RunRemedy {
  readonly kind: RunRemedyKind;
  /** One plain sentence for a person. The wording may change; compare `kind`, or the photo's `code`. */
  readonly sentence: string;
}

const free = (sentence: string): RunRemedy => ({ kind: 'free', sentence });
const person = (sentence: string): RunRemedy => ({ kind: 'person', sentence });
const sends = (sentence: string): RunRemedy => ({ kind: 'sends', sentence });
const setUp = (sentence: string): RunRemedy => ({ kind: 'set-up', sentence });

/**
 * The one next step for each reason. A tool that knows the exact option for its own case says that instead. Each must also
 * be true for an original that a run only measured (`catalogue:consistency`): there is no picture yet, and no size was tried.
 */
export const RUN_REMEDIES: Readonly<Record<RunReasonCode, RunRemedy>> = {
  // The file
  'file-unreadable': person('Open the photo. If it is damaged, get a new copy of the file.'),
  'file-not-supported': person('Save the photo as a JPEG or PNG.'),
  'file-too-large': person('Save a smaller copy of the photo.'),
  'file-unsafe': person('Open the photo in an editor you trust and save it again as a JPEG or PNG.'),
  'color-unknown': person('Save the photo as an sRGB JPEG or PNG.'),
  'photo-changed': free('Run the same command again.'),
  // The tool
  'tool-error': free('Run the same command again. If it stops here again, leave this photo out.'),
  'tool-part-missing': setUp('Install or start the missing part, then run the same command again.'),
  'took-too-long': free('Run the same command again, with fewer photos at the same time.'),
  'not-reached': free('Run the same command again to go on.'),
  // Nothing may offer to run or send this one again: it may already be paid for.
  'outcome-unknown': person('Find out first whether this photo was made or charged. Do not send it again before you know.'),
  'result-not-saved': setUp('Make room on the disk or choose another output folder, then run the same command again.'),
  'recipe-invalid': setUp('Correct the Look or the settings, then run again.'),
  'check-unavailable': person('Look at this photo yourself. If a new picture was made, compare it with the original.'),
  // Finding the product
  'product-not-found': person('Mark the product, or use a clearer photo of it.'),
  'not-cut-out': person('Supply a mask of the product, or mark it in the app.'),
  'outline-uncertain': person('Look at the edge of the product. If it is wrong, supply a mask or mark the product.'),
  'more-than-one-product': person('Choose the product to keep, or use a photo of it on its own.'),
  'words-and-pictures': person('Leave it out, or use a photo of the product.'),
  'person-in-photo': person('Decide whether this photo belongs in the set.'),
  'scene-photo': person('Use a photo on a plain backdrop, or keep this one as it is.'),
  'backdrop-not-plain': sends('Ask the image engine for a plain backdrop. You approve before the photo is sent.'),
  'product-cut-off': person('Use a photo that shows the whole product, or accept that it is cut off.'),
  'needs-marks': person('Mark the product, or supply a mask or a box.'),
  'mask-unusable': person('Supply a mask with the same size as the photo.'),
  // Damage and leftovers
  'part-gone': person('Compare it with the original. If the part matters, use the original or supply a mask that covers it.'),
  'pale-turned-white': person('Compare it with the original. If a pale part is gone, use the original or supply a mask.'),
  'lettering-damaged': person('Read the lettering at full size. If it is ragged, use the original.'),
  'product-changed': person('Compare it with the original. If the product looks different, use the original.'),
  'color-changed': person('Compare the color with the original. If it is wrong, use the original.'),
  'backdrop-left': person('Look at the backdrop at full size. If a patch shows, supply a mask of the product.'),
  'backdrop-not-clean': person('Look at the backdrop at full size.'),
  'edge-rim': person('Look at the edge of the product at full size. If a rim shows, supply a mask.'),
  'loose-bits': person('Look beside the product. If something is left there, supply a mask of the product.'),
  'shadow-wrong': free('Run again with another shadow setting.'),
  // Size and framing
  'photo-too-small': free('Ask for a smaller size, allow a smaller product in the frame, or use a larger original.'),
  'enlarged': person('Look at the picture at full size. If it is soft, use a larger original.'),
  'made-smaller': person('Check that the smaller size is enough, or use a larger original.'),
  'stands-smaller': person('Accept the picture as it is, or use a larger original.'),
  'does-not-fit': free('Choose a shape or size that the product fits in.'),
  'wrong-size': free('Make the picture in the size and shape you want. If the photo cannot reach that, ask for another size.'),
  'wrong-position': person('Look at how the product sits in the frame.'),
  'crop-too-close': free('Choose a wider crop.'),
  // Logos and text
  'logo-or-text': person('Look at the logo or text. If it has to go, use a clean original or ask the image engine.'),
  'logo-not-removed': sends('If the photo has no old logo, run again with a look that removes none. Otherwise ask the image engine to remove it. You approve before the photo is sent.'),
  'logo-kept': person('Look at the logo that was kept. If it may not stay, use a clean original.'),
  'added-logo-problem': setUp('Check the logo file, its size and its corner, then run again.'),
  'clean-original-needed': person('Ask for a clean original.'),
  // The set and the recipe
  'light-not-matched': person('Compare the light with the other photos of this product.'),
  'unlike-the-rest': person('Compare it with the rest of the set.'),
  'corrected-in-part': person('Look at what was not corrected.'),
  'step-not-possible': person('Open the photo in the app and do this step there.'),
  'nothing-to-do': person('Keep the original, or choose a step that changes this photo.'),
  // Sending and paying
  'waiting-for-permission': sends('Approve sending this photo, or leave it out.'),
  'spending-limit': sends('Set a new limit to send this photo, or leave it out.'),
  'service-refused': sends('Change the words before you send it again, or do this photo by hand.'),
  'service-failed': sends('Check the connection, then send it again.'),
  'needs-an-answer': person('Answer the question.'),
  'engine-paused': person('Open the photo in the app and decide how it goes on.'),
  // When nothing finer is known
  'check-not-passed': person('Look at what the check found.'),
  'needs-a-look': person('Look at this photo and decide.'),
};

/**
 * The next step a reason code calls for, or null for a code that a newer tool added: then go by the verdict. It knows nothing
 * about the photo: `nextStep` does, and only that may say whether running again is free.
 */
export function runRemedy(code: string): RunRemedy | null {
  return Object.prototype.hasOwnProperty.call(RUN_REMEDIES, code) ? RUN_REMEDIES[code as RunReasonCode] : null;
}

/** These reasons, on a note or a step, only come from a command that sends, also when the tool gave no cost. */
const AFTER_SENDING: ReadonlySet<string | null> = new Set<RunReasonCode>(['service-refused', 'service-failed', 'engine-paused']);
const charged = (cost: RunCost | undefined): boolean => (cost?.requests ?? 0) > 0 || (cost?.usdMicros ?? 0) > 0;

/** Whether the photo's command sends it. An effect that a newer tool added counts: nobody here can call it free. */
const wasSent = ({ cost, notes = [], steps = [] }: Pick<RunPhoto, 'cost' | 'notes' | 'steps'>): boolean => charged(cost)
  || [...notes, ...steps].some(({ code }) => AFTER_SENDING.has(code))
  || steps.some(step => charged(step.cost) || !['none', 'files'].includes(step.effect ?? 'none'));

/**
 * The one next step for a photo, or null for one that passed. A photo of which nobody knows whether it was charged is never
 * offered again, for free or for money, whatever its own code would call for. For one that was sent before, a step that
 * runs the command again says that this can cost money again, and is `sends` instead of `free`.
 */
export function nextStep(photo: Pick<RunPhoto, 'verdict' | 'code' | 'notes' | 'steps' | 'cost'>): RunRemedy | null {
  if (photo.verdict === 'pass') return null;
  const unknown = [photo, ...photo.steps ?? []].some(({ code, cost }) => code === 'outcome-unknown' || (cost?.unsureUsdMicros ?? 0) > 0)
    || photo.notes?.some(({ code }) => code === 'outcome-unknown');
  if (unknown) return RUN_REMEDIES['outcome-unknown'];
  const own = runRemedy(photo.code ?? '') ?? RUN_REMEDIES['needs-a-look'];
  if (own.kind !== 'free' && own.kind !== 'set-up' || !wasSent(photo)) return own;
  const sentence = own.sentence + ' Running it again can send the photo and cost money again. You approve before it is sent.';
  return { kind: own.kind === 'free' ? 'sends' : own.kind, sentence };
}
