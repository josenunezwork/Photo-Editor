import type { Document } from '@/model/Document';

/** Presentation evidence only; no transition, Save or disposal capability is carried. */
export interface DocumentTabTransitionOwner {
  readonly tabId: string;
  readonly document: WeakRef<Document> | null;
  readonly epoch: number;
}

export interface DocumentTabTransitionOutcome {
  readonly disposition: 'completed' | 'cancelled' | 'refused' | 'completed-with-cleanup' | 'unconfirmed';
  readonly code: 'none' | 'busy' | 'edit' | 'missing' | 'changed' | 'save' | 'failure' | 'cleanup' | 'quarantined';
  readonly reason?: string;
  readonly owner?: DocumentTabTransitionOwner;
}

export type DocumentTabTransitionObservation =
  | { readonly phase: 'publication'; readonly owner: DocumentTabTransitionOwner }
  | { readonly phase: 'switch-to-save' | 'settled'; readonly outcome: DocumentTabTransitionOutcome };

export type DocumentTabTransitionObserver = (observation: DocumentTabTransitionObservation) => void;

/** Even constructing optional evidence must not change a native return or rejection. */
export function observeDocumentTabTransition(
  observer: DocumentTabTransitionObserver | undefined,
  evidence: () => DocumentTabTransitionObservation,
): void {
  if (!observer) return;
  try { observer(evidence()); } catch { /* Native settlement owns the result. */ }
}
