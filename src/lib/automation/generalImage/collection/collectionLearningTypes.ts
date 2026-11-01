import type { DocumentTabTransitionOwner } from '@/lib/document/documentTabTransitionOutcome';
import type { GeneralImageCapture } from '@/lib/automation/generalImage/types';

declare const draftLifecycleBrand: unique symbol;
declare const learningRequestBrand: unique symbol;
export interface CollectionLearningDraftLifecycle { readonly [draftLifecycleBrand]: true }
export interface CollectionLearningSourceRequest { readonly [learningRequestBrand]: true }
export interface CollectionLearningSourceContext {
  readonly projectId: string;
  readonly goal: string;
  readonly visualRequirements: readonly Readonly<{ id: string; text: string }>[];
}
export type CollectionLearningOpenReason = 'busy' | 'source-unavailable' | 'source-changed' | 'open-failed' | 'capture-unavailable' | 'document-changed' | 'capture-mismatch';
export type OpenCollectionLearningSourceResult =
  | Readonly<{ status: 'ready'; owner: DocumentTabTransitionOwner; capture: GeneralImageCapture; context: CollectionLearningSourceContext; isCurrent: () => boolean; validateCurrent: () => Promise<boolean> }>
  | Readonly<{ status: 'opened-without-capture'; owner: DocumentTabTransitionOwner; reason: CollectionLearningOpenReason }>
  | Readonly<{ status: 'not-opened'; reason: CollectionLearningOpenReason }>;
