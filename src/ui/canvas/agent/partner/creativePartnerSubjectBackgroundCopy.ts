import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

export const SUBJECT_BACKGROUND_REFUSAL_COPY = Object.freeze({
  'no-subject': 'I couldn’t find the subject in this photo. Mark it with Brush, then ask again.',
  'more-than-one-product': 'I found more than one product. Click the one you want on the photo.',
  'too-large': 'This photo is too large for me to find its subject. Mark it with Brush, then ask again.',
  layered: 'I couldn’t find the subject through this photo’s layers. Mark it with Brush, then ask again.',
  'faded-product': 'Every part of this product is see-through, so I can’t tell it from its background. Raise its opacity in Layers, then ask again.',
  translucent: 'There is nothing visible in this photo to work on. Show a layer in Layers, then ask again.',
  'hard-to-tell': 'It’s hard to tell the product from its background here. Mark the product with Brush, then ask again.',
  unsupported: 'I couldn’t read this photo to find its subject. Mark it with Brush, then ask again.',
  unavailable: 'Finding the subject failed on this device. Try again.',
  'needs-draft': 'Show a draft before choosing a subject or background region.',
  'stale-source': 'The photo changed while I was finding its subject. Try again.',
});

export const PRODUCT_DRAFT_COPY = Object.freeze({
  noSubject: 'I couldn’t find the product in this photo. Try a photo with a plainer background.',
  enlargement: 'The product is too small for that size and margin. Try a smaller square or more margin.',
  noFloor: 'There isn’t enough room beneath the product for a contact shadow.',
  layered: 'I can only do this on one photo layer without a mask. Use Flatten Image and Continue From This Photo, then ask again.',
  besideDraft: 'I can only do this on one photo layer without a mask. Keep this draft, use Flatten Image and Continue From This Photo, then ask again.',
  besideNoise: 'I can only do this on its own. Keep this draft, then ask again.',
  besideProduct: 'This can’t join a draft that centers the product or adds a floor shadow. Keep that draft, then ask again.',
  invalidFrame: 'Choose a square size up to 8192 × 8192 px and a margin between 2% and 35%.',
  backgroundLayer: 'Background',
  whiteLayer: 'White Background',
  shadowLayer: 'Contact Shadow',
});

/**
 * What stopped a request the canvas host answers with the plain `unsupported` code. It is said in place of the general
 * sentence and decides nothing else: whether the engine is offered still reads the code alone.
 */
export const ASK_REFUSAL_CAUSE_COPY = Object.freeze({
  'no-product': PRODUCT_DRAFT_COPY.noSubject,
  'product-too-large': 'This photo is too large for me to find the product. Make it smaller with Image Size, then ask again.',
  'busy-background': 'The background isn’t plain enough for this. Mark the product with Brush and ask for a white background, then ask for this again.',
  'marked-area': 'This works on the whole photo, not on a marked area. Clear the area, then ask again.',
  'nothing-visible': SUBJECT_BACKGROUND_REFUSAL_COPY.translucent,
  'detection-failed': SUBJECT_BACKGROUND_REFUSAL_COPY.unavailable,
  'needs-connection': MODEL_START_COPY.message,
  'shadow-with-part': 'A shadow and a change to one part can’t share a draft. Keep this draft first, then ask for the next change.',
  'crop-with-product-frame': 'A crop and a shadow or new margin can’t share a draft. Keep this draft first, then ask for the next change.',
  'margins-with-part': 'New margins and a change to one part can’t share a draft. Keep this draft first, then ask for the next change.',
  'crop-with-part': 'A crop, a whole-photo look and a change to one part can’t all share a draft. Keep this draft first, then ask for the next change.',
  'too-many-places': 'This draft already works in three places. Keep this draft first, then ask for the next change.',
  'person-color-only': 'I can change the color of clothes and hair, but not take clothes off or color skin.',
});

/** `project`: the project's own instructions block the change, and the project's sentence says so. */
export type AskRefusalCause = keyof typeof ASK_REFUSAL_CAUSE_COPY | 'project';
