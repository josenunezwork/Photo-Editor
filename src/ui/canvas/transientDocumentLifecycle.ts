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

/** Source-document raster sessions must finish before a transient document replaces their resources. */
export function sourceRasterEditSessionBlocksTransientDocument(
  stroke: { layerId: string } | null,
  clone: { layerId: string } | null,
  liquify: { layerId: string } | null,
): boolean {
  return stroke !== null || clone !== null || liquify !== null;
}

/**
 * Source snapshots/drafts must not survive a transient-document tab switch. A recovery copy (`forCopy`) waits for those
 * that have changed the photo's own state, not for open text: its words are only on the screen, for as long as somebody
 * writes, and waiting for them would leave everything applied before without a copy.
 */
export function sourceDocumentDraftBlocksTransientDocument(input: {
  effectDraft: boolean;
  move: boolean;
  opacityDraft: boolean;
  openText?: boolean;
  transform: boolean;
}, forCopy = false): boolean {
  return (input.openText === true && !forCopy) || input.move || input.transform || input.opacityDraft || input.effectDraft;
}

/** Never dispose the live session unless it is provably the transient document. */
export function liveSessionIsTransientDocument(
  liveDocumentId: string | null | undefined,
  transientDocumentId: string,
): boolean {
  return liveDocumentId === transientDocumentId;
}
