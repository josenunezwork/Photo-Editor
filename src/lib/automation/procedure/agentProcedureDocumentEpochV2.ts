import type { Document } from '@/model/Document';

/**
 * The tiny store surface needed by the V2 authority boundary.  It deliberately
 * observes object identity instead of document IDs or revisions: either may be
 * reused by undo/redo, imports, or a replacement publication.
 */
export interface AgentProcedureDocumentEpochSource<State extends { readonly document: Document | null }> {
  getState(): State;
  subscribe(listener: (state: State, previousState: State) => void): () => void;
}

export interface AgentProcedureDocumentEpochSnapshot {
  readonly document: Document | null;
  readonly epoch: number;
}

export interface AgentProcedureDocumentEpochTracker {
  snapshot(): AgentProcedureDocumentEpochSnapshot;
  isActive(): boolean;
  dispose(): void;
}

export const MAX_AGENT_PROCEDURE_DOCUMENT_EPOCH_V2 = Number.MAX_SAFE_INTEGER;

/** Test and recovery seam; production callers use the zero default. */
export interface AgentProcedureDocumentEpochTrackerOptions {
  readonly startingEpoch?: number;
}

/**
 * Publishes a local, monotonically increasing generation for an exact document
 * object.  This closes A -> B -> A ABA without serializing or exposing a local
 * document identifier.  Once disposed (or exhausted), it is inert forever.
 */
export function createAgentProcedureDocumentEpochTracker<State extends { readonly document: Document | null }>(
  source: AgentProcedureDocumentEpochSource<State>,
  options: AgentProcedureDocumentEpochTrackerOptions = {},
): AgentProcedureDocumentEpochTracker {
  let document = source.getState().document;
  const startingEpoch = options.startingEpoch ?? 0;
  if (!Number.isSafeInteger(startingEpoch) || startingEpoch < 0 || startingEpoch > MAX_AGENT_PROCEDURE_DOCUMENT_EPOCH_V2) {
    throw new Error('Agent document epoch must be a safe non-negative integer.');
  }
  let epoch = startingEpoch;
  let active = true;
  let unsubscribe: (() => void) | null = null;

  const deactivate = (): void => {
    if (!active) return;
    active = false;
    const release = unsubscribe;
    unsubscribe = null;
    release?.();
  };

  const countPublication = (state: State, previousState: State): void => {
    if (!active) return;
    // Count the notified transition, not a comparison with the current store.
    // An earlier subscriber may synchronously publish A -> B -> A before this
    // callback runs; source.getState() would then conceal both publications.
    if (state.document !== previousState.document && epoch >= MAX_AGENT_PROCEDURE_DOCUMENT_EPOCH_V2) {
      // A wrapped generation would reopen ABA; fail closed instead.
      deactivate();
      return;
    }
    if (state.document !== previousState.document) epoch += 1;
    // Keep the snapshot aligned to the final authority state when nested
    // notification delivery is out of order.
    document = source.getState().document;
  };

  unsubscribe = source.subscribe(countPublication);
  // A source is permitted to publish while subscribe installs the listener.
  const subscribedDocument = source.getState().document;
  if (subscribedDocument !== document) {
    if (epoch >= MAX_AGENT_PROCEDURE_DOCUMENT_EPOCH_V2) deactivate();
    else { document = subscribedDocument; epoch += 1; }
  }
  if (!active) {
    unsubscribe();
    unsubscribe = null;
  }

  return Object.freeze({
    snapshot: (): AgentProcedureDocumentEpochSnapshot => Object.freeze({ document, epoch }),
    isActive: (): boolean => active,
    dispose: deactivate,
  });
}
