import { countNoun } from '@/lib/shell/copyFormat';

/**
 * Words of the quiet composer. The placeholder is one fixed line per situation: it never rotates examples and never
 * shows key caps, so the box reads the same every time the person comes back to it.
 */
export const ASK_COMPOSER_COPY = Object.freeze({
  placeholder: 'Describe a change',
  /** With a photo open on Move and nothing marked, where a click on the photo marks the object under it. */
  placeholderClick: 'Describe a change, or click the photo',
  /** With a draft on the photo that Enter may keep. */
  placeholderKeepable: 'Change this draft, or press ↵ to keep it',
  /** With a draft on the photo that Enter cannot keep (Keep is busy, Before is showing, or no Keep is offered). */
  placeholderDraft: 'Change this draft',
  /** With one picture on the photo that waits for Keep. */
  placeholderPicture: 'Describe the next change',
  /** A project request with no photo open covers every photo in scope; the box says how many. */
  placeholderSet: (count: number) => count === 1 ? 'Describe a change for this photo' : `Describe a change for all ${countNoun(count, 'photo')}`,
  /** Ask's photo review is up: a change goes to the photos it lists. */
  placeholderListed: (count: number) => count === 1 ? 'Describe a change for this photo' : `Describe a change for these ${countNoun(count, 'photo')}`,
  /** A grid selection narrows the project request to the selected photos. */
  placeholderSelection: (count: number) => count === 1 ? 'Describe a change for the selected photo' : `Describe a change for the ${countNoun(count, 'selected photo')}`,
  /** A live set on the project grid: the words change its drafts. */
  placeholderDrafts: 'Change these drafts',
  ideas: 'Ideas',
  ideasTooltip: 'Things Ask can do with this photo',
  ideasTooltipSet: 'Things Ask can do with these photos',
  addImage: 'Add Image',
  /** The words' own Clear, spelled out so it is not a third × beside the area's and the image's. */
  clearWords: 'Clear',
  recallPosition: (n: number, of: number) => `${n} / ${of}`,
});
