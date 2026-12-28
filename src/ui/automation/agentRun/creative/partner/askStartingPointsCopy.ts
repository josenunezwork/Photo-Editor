import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';

/** What Ask suggests for a photo a look held: a starter it already offers, or a line saying what to do. */
export type AskHeldPhotoAnswer = Readonly<{ reason: string; starterId?: string; line?: string }>;

/** Matches `ASK_CLEAN_UP_TEXT_STARTER.id` in askCopy (a test pins it). */
export const CLEAN_UP_TEXT_ID = 'clean-up-text';

const POINT_AND_SAY = 'Click the product on the photo, then say what to keep.';

/**
 * Ask opened from "Fix with Ask" on one held photo: the reason in the strip's own words and the starting point that
 * answers it. A starter is named only when Ask's set starters have it; the rest get a line or the reason alone.
 * The switch is exhaustive over the need-a-check group kinds, so a new kind cannot ship without words here.
 */
export function askHeldPhotoAnswer(kind: ProjectMethodNeedCheckGroupKind): AskHeldPhotoAnswer {
  switch (kind) {
    case 'busy-background': return { reason: 'background is too busy', starterId: 'set-white-background' };
    case 'outline-uncertain': return { reason: 'product outline wasn’t clear', line: POINT_AND_SAY };
    case 'ragged-edge': return { reason: 'edge looks ragged', line: POINT_AND_SAY };
    case 'no-product-found': return { reason: 'no single product found', line: POINT_AND_SAY };
    case 'multiple-products': return { reason: 'more than one product in the photo', line: 'Click the one product to keep on the photo.' };
    case 'words-and-pictures': return { reason: 'words and pictures, not a product photo' };
    // Text and marks are answered by Clean up text, which uses the removal route (paid, with its own consent).
    case 'overlay-text': return { reason: 'text over the product', starterId: CLEAN_UP_TEXT_ID };
    case 'possible-overlay-text': return { reason: 'possible text over the product', starterId: CLEAN_UP_TEXT_ID };
    case 'margin-text': return { reason: 'text beside the product', starterId: CLEAN_UP_TEXT_ID };
    case 'edge-text-or-marks': return { reason: 'text or marks at the edge of the photo', starterId: CLEAN_UP_TEXT_ID };
    case 'adjacent-text-or-marks': return { reason: 'text or marks beside the product', starterId: CLEAN_UP_TEXT_ID };
    case 'low-contrast': return { reason: 'product blends into the background' };
    case 'person-or-animal': return { reason: 'may show a person or animal' };
    case 'would-enlarge': return { reason: 'too small for this size' };
    case 'cropped-at-edge': return { reason: 'product touches the edge of the photo' };
    case 'framing-check': return { reason: 'product framing needs you' };
    case 'background-check': return { reason: 'some of the old background still shows' };
    case 'tone-check': return { reason: 'light or dark detail could be lost' };
    case 'output-size-check': return { reason: 'result came out at the wrong size' };
    case 'logo-overlap': return { reason: 'the product would overlap the logo' };
    case 'logo-check': return { reason: 'corner logo needs you' };
    case 'source-changed': return { reason: 'edited since the run' };
    case 'not-processed': return { reason: 'not reached before the run stopped' };
    case 'source-unreadable': return { reason: 'couldn’t prepare a result' };
    case 'uncertain': return { reason: 'interrupted while saving' };
    case 'peer-busy': return { reason: 'being changed in another tab' };
    case 'storage-full': return { reason: 'no room left to prepare it' };
    case 'capability-held': return { reason: 'held by a step' };
    case 'other-check': return { reason: 'needs a closer look' };
  }
}

export const askHeldPhotoReason = (reason: string): string => `This photo needs you: ${reason}.`;
