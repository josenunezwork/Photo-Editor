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

export type TransientReleaseOutcome = 'not-required' | 'not-attempted' | 'succeeded' | 'failed';

export function transientRecoveryCheckpointDisposition(outcome: TransientReleaseOutcome): 'clear-once' | 'retain' {
  return outcome === 'not-required' || outcome === 'succeeded' ? 'clear-once' : 'retain';
}

/** DOM/WebGL layout may continue during recovery; editor workspace mutation may not. */
export function shouldPublishCanvasSizeDuringRecovery(isQuarantined: boolean): boolean {
  return !isQuarantined;
}
