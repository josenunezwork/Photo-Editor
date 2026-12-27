import type { CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import {
  ASK_REFUSAL_CAUSE_COPY, PRODUCT_DRAFT_COPY, SUBJECT_BACKGROUND_REFUSAL_COPY, type AskRefusalCause,
} from '@/ui/canvas/agent/partner/creativePartnerSubjectBackgroundCopy';
import type { ProductDraftRefusal } from '@/ui/canvas/agent/partner/creativePartnerProductDraft';
import type { LayerFromAreaRefusalV1 } from '@/ui/canvas/agent/creativePartnerLayerFromArea';
import { ASK_LAYER_FROM_AREA_REFUSAL_COPY, ASK_PHOTO_TOO_LARGE, ASK_REFUSAL_COPY } from './askCopy';

/**
 * The one step a refusal offers as a button. `null`: the sentence says what to do and no single control does it, or
 * another control already answers it (Continue, Mark Area, the answer buttons).
 */
export type AskRefusalStep = 'brush' | 'try-again' | 'edit-words' | 'ideas' | 'clear-area' | 'white-background'
  | 'image-size' | 'flatten-image' | 'apply-layer-mask';

/** The editor command behind a step, run by the same button as every other editor tool Ask names. */
export const ASK_REFUSAL_STEP_COMMAND: Partial<Record<AskRefusalStep, string>> = {
  'image-size': 'editor.image.image-size',
  'flatten-image': 'editor.image.flatten-image',
  'apply-layer-mask': 'editor.layer.apply-layer-mask',
};

/** Every refusal code has a row: a new code does not compile until its step is decided. */
export const ASK_REFUSAL_STEPS: Readonly<Record<CreativeAssignmentRefusalV1, AskRefusalStep | null>> = {
  'invalid-input': null, unsupported: 'ideas', 'mark-removal-not-isolated': null, 'mask-hides-photo': 'apply-layer-mask',
  'turn-hides-backdrop': null, 'needs-source': null, 'needs-target': null, 'needs-clarification': null, 'stale-source': null,
  'stale-attempt': null, 'stale-frame': null, 'stale-region': null, 'stale-context': null, 'ownership-changed': null,
  'proof-unavailable': null, capacity: null, 'clause-budget': null, cancelled: 'try-again', busy: null,
  'permission-required': null, 'allowance-exhausted': null, 'provider-unavailable': 'try-again', 'recovery-required': null,
  'publication-refused': null, 'invalid-plan': 'edit-words', 'internal-failure': 'try-again',
};

export const ASK_SUBJECT_REFUSAL_STEPS: Readonly<Record<keyof typeof SUBJECT_BACKGROUND_REFUSAL_COPY, AskRefusalStep | null>> = {
  'no-subject': 'brush', 'too-large': 'brush', layered: 'brush', 'hard-to-tell': 'brush', unsupported: 'brush',
  // The click is already armed on the photo, with its own button.
  'more-than-one-product': null,
  'faded-product': null, translucent: null, unavailable: 'try-again', 'needs-draft': null, 'stale-source': 'try-again',
};

export const ASK_PRODUCT_REFUSAL_STEPS: Readonly<Record<ProductDraftRefusal | 'besideDraft' | 'besideNoise' | 'besideProduct', AskRefusalStep | null>> = {
  noSubject: null, enlargement: null, noFloor: null, layered: 'flatten-image',
  // Keep is the next step, and the draft already has that button.
  besideDraft: null, besideNoise: null, besideProduct: null,
};

export const ASK_REFUSAL_CAUSE_STEPS: Readonly<Record<Exclude<AskRefusalCause, 'project'>, AskRefusalStep | null>> = {
  'no-product': null, 'product-too-large': 'image-size', 'busy-background': 'white-background', 'marked-area': 'clear-area',
  'nothing-visible': null, 'detection-failed': 'try-again', 'needs-connection': 'try-again',
  'shadow-with-part': null, 'crop-with-product-frame': null, 'margins-with-part': null, 'crop-with-part': null, 'too-many-places': null, 'person-color-only': null,
};

export const ASK_LAYER_FROM_AREA_STEPS: Readonly<Record<LayerFromAreaRefusalV1, AskRefusalStep | null>> = {
  'photo-layer': 'flatten-image', 'photo-effects': 'flatten-image', 'clipped-above': 'flatten-image', 'see-through-copy': null,
};

function rows<K extends string>(copy: Readonly<Record<K, string>>, steps: Readonly<Record<K, AskRefusalStep | null>>) {
  return (Object.keys(steps) as K[]).map(code => [copy[code], steps[code]] as const);
}

/** The view carries the sentence, not the code, so the step is read back from the sentence. */
const STEP_OF_SENTENCE: ReadonlyMap<string, AskRefusalStep | null> = new Map([
  ...rows(ASK_REFUSAL_COPY, ASK_REFUSAL_STEPS),
  ...rows(ASK_LAYER_FROM_AREA_REFUSAL_COPY, ASK_LAYER_FROM_AREA_STEPS),
  ...rows(PRODUCT_DRAFT_COPY, ASK_PRODUCT_REFUSAL_STEPS),
  ...rows(SUBJECT_BACKGROUND_REFUSAL_COPY, ASK_SUBJECT_REFUSAL_STEPS),
  ...rows(ASK_REFUSAL_CAUSE_COPY, ASK_REFUSAL_CAUSE_STEPS),
  [MODEL_START_COPY.message, 'try-again'],
  [ASK_PHOTO_TOO_LARGE, 'image-size'],
]);

export const askRefusalStep = (sentence: string | null | undefined): AskRefusalStep | null =>
  sentence ? STEP_OF_SENTENCE.get(sentence) ?? null : null;
