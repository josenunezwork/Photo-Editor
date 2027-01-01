import type { RunVerdict } from './types';

interface Reason {
  /** The verdicts this code may explain. Whatever allows `look` allows `held` too, so no code can soften a hold. */
  readonly verdicts: readonly Exclude<RunVerdict, 'pass'>[];
  readonly sentence: string;
}

const FAILED = ['failed'] as const, UNFIT = ['held', 'look'] as const, ANY = ['held', 'look', 'failed'] as const;
const reason = (verdicts: Reason['verdicts'], sentence: string): Reason => ({ verdicts, sentence });

/**
 * The one list of reason codes. A code is an identifier that callers store and compare: never rename one or give it a new
 * meaning. Add a code only when a caller would act differently on it; the tool's own finer word goes in `detail`.
 */
export const RUN_REASONS = {
  // The file
  'file-unreadable': reason(FAILED, 'The photo file is damaged or could not be read.'),
  'file-not-supported': reason(FAILED, 'This kind of file is not supported.'),
  'file-too-large': reason(FAILED, 'The photo file is too large.'),
  'file-unsafe': reason(FAILED, 'The file asks for far more memory or time than a photo needs, so it was not opened.'),
  'color-unknown': reason(FAILED, 'The colors in this file cannot be read reliably. Save it as an sRGB JPEG or PNG.'),
  'photo-changed': reason(FAILED, 'The photo file changed during the run.'),
  // The tool
  'tool-error': reason(FAILED, 'Something went wrong in the tool, so this photo was not judged.'),
  'tool-part-missing': reason(FAILED, 'A part this tool needs is not installed or did not start.'),
  'took-too-long': reason(FAILED, 'This photo took too long, so it was not judged.'),
  'not-reached': reason(FAILED, 'The run stopped before it got to this photo.'),
  'outcome-unknown': reason(FAILED, 'It is not known whether this photo finished. Check it before you run it again.'),
  'result-not-saved': reason(FAILED, 'The result could not be saved.'),
  'recipe-invalid': reason(FAILED, 'The Look or settings cannot be used, so this photo was not judged.'),
  'check-unavailable': reason(ANY, 'A check could not run, so a person should see this photo.'),
  // Finding the product
  'product-not-found': reason(UNFIT, 'No product was found in the photo.'),
  'not-cut-out': reason(UNFIT, 'The product could not be separated from its backdrop.'),
  'outline-uncertain': reason(UNFIT, 'It is not certain where the product ends.'),
  'more-than-one-product': reason(UNFIT, 'There is more than one product in the photo.'),
  'words-and-pictures': reason(UNFIT, 'Words and pictures, not a product photo.'),
  'person-in-photo': reason(UNFIT, 'There is a person or an animal in the photo.'),
  'scene-photo': reason(UNFIT, 'The product is in a room or a busy scene, not on a plain backdrop.'),
  'backdrop-not-plain': reason(UNFIT, 'The backdrop is not plain enough to continue or replace.'),
  'product-cut-off': reason(UNFIT, 'The product reaches the edge of the photo and may be cut off.'),
  'needs-marks': reason(UNFIT, 'Nothing says where the product is. Mark it, or supply a mask or a box.'),
  'mask-unusable': reason(UNFIT, 'The supplied mask or box is missing or does not fit this photo.'),
  // Damage and leftovers
  'part-gone': reason(UNFIT, 'A line of text or another part of the product is gone.'),
  'pale-turned-white': reason(UNFIT, 'Pale parts of the product turned white.'),
  'lettering-damaged': reason(UNFIT, 'Lettering or another fine outline got ragged.'),
  'product-changed': reason(UNFIT, 'The product itself was changed.'),
  'color-changed': reason(UNFIT, 'The color of the product changed.'),
  'backdrop-left': reason(UNFIT, 'Patches of the old backdrop are left.'),
  'backdrop-not-clean': reason(UNFIT, 'The backdrop is not clean and even.'),
  'edge-rim': reason(UNFIT, 'A rim or a color cast shows around the product.'),
  'loose-bits': reason(UNFIT, 'Loose specks or pieces are left beside the product.'),
  'shadow-wrong': reason(UNFIT, 'The shadow does not look right or breaks the rule.'),
  // Size and framing
  'photo-too-small': reason(UNFIT, 'The photo is too small for the size asked for.'),
  'enlarged': reason(UNFIT, 'The photo was enlarged a lot, so it may look soft.'),
  'made-smaller': reason(UNFIT, 'The picture is smaller than asked, because the photo is small.'),
  'stands-smaller': reason(UNFIT, 'The product stands smaller in the frame than in the other photos, because the photo is small.'),
  'does-not-fit': reason(UNFIT, 'The product does not fit in the shape or size asked for.'),
  'wrong-size': reason(UNFIT, 'The picture does not have the size or shape asked for.'),
  'wrong-position': reason(UNFIT, 'The product is off center or not the usual size in the frame.'),
  'crop-too-close': reason(UNFIT, 'The crop runs close to or through something.'),
  // Logos and text
  'logo-or-text': reason(UNFIT, 'There is a logo, a watermark or added text on the photo.'),
  'logo-not-removed': reason(UNFIT, 'A logo or text could not be removed cleanly.'),
  'logo-kept': reason(UNFIT, 'A logo was kept, because removing it was not safe.'),
  'added-logo-problem': reason(UNFIT, 'The logo to add does not fit, cannot be seen well or came out different.'),
  'clean-original-needed': reason(UNFIT, 'What is behind the mark cannot be recovered. Ask for a clean original.'),
  // The set and the recipe
  'light-not-matched': reason(UNFIT, 'Light or color could not be matched to the other photos.'),
  'unlike-the-rest': reason(UNFIT, 'This photo stands out from the rest of the set.'),
  'corrected-in-part': reason(UNFIT, 'Only some of the corrections could be made.'),
  'step-not-possible': reason(UNFIT, 'A step cannot be done on this photo here. Open the photo in the app.'),
  'nothing-to-do': reason(UNFIT, 'Nothing in this run changes this photo.'),
  // Sending and paying
  'waiting-for-permission': reason(UNFIT, 'This photo needs your permission before it is sent.'),
  'spending-limit': reason(UNFIT, 'The spending limit or photo limit was reached before this photo.'),
  'service-refused': reason(UNFIT, 'The outside service gave no answer that could be used.'),
  'service-failed': reason(FAILED, 'The outside service could not be reached or failed.'),
  'needs-an-answer': reason(UNFIT, 'There is a question about this photo that a person has to answer first.'),
  'engine-paused': reason(UNFIT, 'The image engine paused on this photo and waits for a person.'),
  // When nothing finer is known
  'check-not-passed': reason(UNFIT, 'The result did not pass a check.'),
  'needs-a-look': reason(UNFIT, 'A person should look at this photo.'),
} as const satisfies Readonly<Record<string, Reason>>;

export type RunReasonCode = keyof typeof RUN_REASONS;

/** What this version knows about a code, or null for one a newer tool added: then go by the verdict on the line. */
export function runReason(code: string): Reason | null {
  return Object.prototype.hasOwnProperty.call(RUN_REASONS, code) ? RUN_REASONS[code as RunReasonCode] : null;
}
