import { editorDocumentSessionsEqual, type EditorDocumentSession } from '@/state/editorStore';

export interface TransientSourceRestorationInput {
  currentSession: EditorDocumentSession;
  sourceSession: EditorDocumentSession;
  activeTabId: string;
  sourceTabId: string;
  sourceTabPresent: boolean;
  hubOpen: boolean;
  expectedHubOpen: boolean;
  automationDocumentIsolationActive: boolean;
}

export function transientSourceRestorationHolds(input: TransientSourceRestorationInput): boolean {
  return editorDocumentSessionsEqual(input.currentSession, input.sourceSession)
    && input.activeTabId === input.sourceTabId
    && input.sourceTabPresent
    && input.hubOpen === input.expectedHubOpen
    && input.automationDocumentIsolationActive === false;
}

/**
 * True while the automation layer's disposable reverted-document branch owns
 * the published editor document (the store raises the flag around exactly the
 * `withRevertedDocumentState` window, covering proposal previews, strength
 * variants, and parameter-candidate rendering). The transient branch publishes
 * a different document object that must not read as an operator document
 * switch; identity watchers skip these publications and re-check fail-closed
 * once the branch settles.
 */
export function automationTransientBranchActive(
  state: Readonly<{ automationDocumentIsolationActive: boolean }>,
): boolean {
  return state.automationDocumentIsolationActive;
}

export type TransientReleaseOutcome = 'not-required' | 'not-attempted' | 'succeeded' | 'failed';

export function transientRecoveryCheckpointDisposition(outcome: TransientReleaseOutcome): 'clear-once' | 'retain' {
  return outcome === 'not-required' || outcome === 'succeeded' ? 'clear-once' : 'retain';
}

/** DOM/WebGL layout may continue during recovery; editor workspace mutation may not. */
export function shouldPublishCanvasSizeDuringRecovery(isQuarantined: boolean): boolean {
  return !isQuarantined;
}
