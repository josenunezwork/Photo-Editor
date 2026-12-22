export const SUBJECT_BACKGROUND_REFUSAL_COPY = Object.freeze({
  'no-subject': 'I couldn’t find a clear subject in this photo; use Point or Brush to choose the part to change.',
  'more-than-one-product': 'Needs a check: more than one product was found. Click the product you want on the photo, or use Point or Brush.',
  'too-large': 'This device can’t prepare a subject mask for this photo.',
  layered: 'Ask can’t separate the subject through this photo’s layers yet.',
  translucent: 'This layer has no visible subject to separate.',
  unsupported: 'Subject and background drafts aren’t available for this photo.',
  unavailable: 'Subject detection is unavailable. Try again.',
  'needs-draft': 'Show a draft before choosing a subject or background region.',
  'stale-source': 'The photo changed. Ask again to find its subject.',
});

export const PRODUCT_DRAFT_COPY = Object.freeze({
  noSubject: 'I couldn’t cleanly separate the product from the background in this photo.',
  enlargement: 'The product is too small for that size and margin. Try a smaller square or more margin.',
  noFloor: 'There isn’t enough room beneath the product for a contact shadow.',
  layered: 'I can only centre the product or add a floor shadow on one flat photo layer. Choose Flatten Image, then ask again.',
  besideDraft: 'I can only centre the product or add a floor shadow on one flat photo layer. Keep this draft, choose Flatten Image, then ask again.',
  besideProduct: 'This can’t join a draft that centres the product or adds a floor shadow. Keep that draft, then ask again.',
  invalidFrame: 'Choose a square size up to 8192 × 8192 px and a margin between 2% and 35%.',
  backgroundLayer: 'Background',
  whiteLayer: 'White Background',
  shadowLayer: 'Contact Shadow',
});

/** Refusals whose answer is a next step on the photo or the draft, never a better subject mark. */
export const PRODUCT_DRAFT_NEXT_STEPS: ReadonlySet<string> = new Set([
  PRODUCT_DRAFT_COPY.layered, PRODUCT_DRAFT_COPY.besideDraft, PRODUCT_DRAFT_COPY.besideProduct,
]);

/** The reply under a subject or background draft Ask made with the subject it found itself; a click corrects it. */
export const SUBJECT_BACKGROUND_DRAFT_COPY = Object.freeze({
  keptSubject: (subject = 'subject') => `Kept the ${subject.trim() || 'subject'}. Wrong object? Click the right one.`,
});
