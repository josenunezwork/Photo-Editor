/**
 * Words of the quiet composer. The placeholder is one fixed line per situation: it never rotates examples and never
 * shows key caps, so the box reads the same every time the person comes back to it.
 */
export const ASK_COMPOSER_COPY = Object.freeze({
  placeholder: 'Describe a change',
  /** With a draft on the photo that Enter may keep. */
  placeholderKeepable: 'Change this draft, or press ↵ to keep it',
  /** With a draft on the photo that Enter cannot keep (Keep is busy, Before is showing, or no Keep is offered). */
  placeholderDraft: 'Change this draft',
  ideas: 'Ideas',
  ideasTooltip: 'Things Ask can do with this photo',
  addImage: 'Add image',
  recallPosition: (n: number, of: number) => `${n} / ${of}`,
});
