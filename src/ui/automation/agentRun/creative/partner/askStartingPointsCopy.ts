import type { ProjectMethodNeedCheckGroupKind } from '@/ui/projects/project-methods-lazy/projectMethodNeedCheckModel';

/** Copy for Ask's empty state: the starting-point grid, its chips and the blank-canvas line. */
export const ASK_STARTING_POINTS_COPY = Object.freeze({
  intro: 'Say what you’d like, or start here. Nothing changes until you choose Keep.',
  areaIntro: 'Say what you’d like for your selected area, or start here. Nothing changes until you choose Keep.',
  // A blank canvas has nothing for a look to change, so the panel says what Ask can do there instead.
  blankIntro: 'Say what you’d like. Nothing changes until you choose Keep.',
  blankLine: 'Starting points appear once the canvas has a photo on it.',
  moreStartingPoints: 'More starting points',
  fewerStartingPoints: 'Fewer starting points',
  // Read with every look tile: hovering or focusing one shows its draft on the photo; Keep is still the only write.
  tileDescription: 'Shows a draft on your photo. Nothing changes until Keep.',
  // Over a look tile under a fine pointer, only while the full canvas really previews that look.
  tilePreviewCaption: 'Previewing',
});

/** What Ask suggests for a photo a look held: a starter it already offers, or a line saying what to do. */
export type AskHeldPhotoAnswer = Readonly<{ reason: string; starterId?: string; line?: string }>;

/** Matches `ASK_CLEAN_UP_TEXT_STARTER.id` in askCopy (a test pins it). */
export const CLEAN_UP_TEXT_ID = 'clean-up-text';

const POINT_AND_SAY = 'Use Point on the product, then say what to keep.';

/**
 * Ask opened from "Fix with Ask" on one held photo: the reason in the strip's own words and the starting point that
 * answers it. A starter is named only when Ask's set starters have it; the rest get a line or the reason alone.
 * The switch is exhaustive over the need-a-check group kinds, so a new kind cannot ship without words here.
 */
export function askHeldPhotoAnswer(kind: ProjectMethodNeedCheckGroupKind): AskHeldPhotoAnswer {
  switch (kind) {
    case 'busy-background': return { reason: 'background is too busy', starterId: 'set-white-background' };
    case 'outline-uncertain': return { reason: 'product outline wasn’t clear', line: POINT_AND_SAY };
    case 'no-product-found': return { reason: 'no single product found', line: POINT_AND_SAY };
    case 'multiple-products': return { reason: 'more than one product in the photo', line: 'Use Point on the one product to keep.' };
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
    case 'framing-check': return { reason: 'product framing needs a check' };
    case 'background-check': return { reason: 'some of the old background still shows' };
    case 'tone-check': return { reason: 'light or dark detail could be lost' };
    case 'output-size-check': return { reason: 'result came out at the wrong size' };
    case 'logo-overlap': return { reason: 'the product would overlap the logo' };
    case 'logo-check': return { reason: 'corner logo needs a check' };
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

export const askHeldPhotoReason = (reason: string): string => `The look held this photo: ${reason}.`;
export const ASK_HELD_PHOTO_SUGGESTED = 'Suggested';
