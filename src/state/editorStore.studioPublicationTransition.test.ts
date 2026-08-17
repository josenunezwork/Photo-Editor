import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';

import { editorDocumentSessionsEqual, useEditorStore, type DocumentTransitionToken } from './editorStore';

afterEach(() => {
  const state = useEditorStore.getState();
  // Each test either releases or recovers its real capability. This defensive
  // cleanup intentionally has no token fabrication path.
  if (state.studioPublicationTransitionQuarantine !== null) {
    throw new Error('Studio publication test left a quarantined transition behind.');
  }
});

describe('Studio publication transition quarantine', () => {
  it('makes replacement epochs an exact monotonic witness, including restore and replace-away', () => {
    const source = createBlankDocument(12, 8, 'Source');
    useEditorStore.getState().setDocument(source);
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    const afterSource = useEditorStore.getState().documentReplacementEpoch;

    const token = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().setDocument(createBlankDocument(8, 12, 'Published'), { transitionToken: token });
    const afterAway = useEditorStore.getState().documentReplacementEpoch;
    expect(afterAway).toBe(afterSource + 1);

    useEditorStore.getState().restoreDocumentSession(sourceSession, undefined, token);
    expect(useEditorStore.getState().documentReplacementEpoch).toBe(afterAway + 1);
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    useEditorStore.getState().releaseDocumentTransition(token);
  });

  it('refuses all document mutations while quarantined and only releases through exact session recovery', () => {
    const source = createBlankDocument(12, 8, 'Source');
    useEditorStore.getState().setDocument(source);
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    const token = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().setDocument(createBlankDocument(8, 12, 'Published'), { transitionToken: token });
    const epochBeforeRecovery = useEditorStore.getState().documentReplacementEpoch;

    useEditorStore.getState().quarantineStudioPublicationTransition(token, 'restoring', 'restore-integrity-failed');
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toEqual({
      kind: 'studio-publication',
      phase: 'restoring',
      reason: 'restore-integrity-failed',
      documentId: useEditorStore.getState().document?.id ?? null,
      documentReplacementEpoch: epochBeforeRecovery,
    });
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
    expect(() => useEditorStore.getState().previewDocument(createBlankDocument(3, 3, 'Blocked')))
      .toThrow('Studio publication recovery is required');
    expect(() => useEditorStore.getState().setDocument(createBlankDocument(3, 3, 'Blocked')))
      .toThrow('Studio publication recovery is required');
    expect(() => useEditorStore.getState().releaseDocumentTransition(token))
      .toThrow('Studio publication recovery is required');

    const arbitraryCurrentSession = useEditorStore.getState().captureDocumentSession();
    expect(editorDocumentSessionsEqual(arbitraryCurrentSession, sourceSession)).toBe(false);
    useEditorStore.getState().recoverStudioPublicationTransition(token);
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toBeNull();
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(useEditorStore.getState().documentReplacementEpoch).toBe(epochBeforeRecovery + 1);
  });

  it('rejects wrong and stale transition tokens without clearing the held quarantine', () => {
    useEditorStore.getState().setDocument(createBlankDocument(12, 8, 'Source'));
    const stale = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().releaseDocumentTransition(stale);
    const token = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().quarantineStudioPublicationTransition(token, 'publishing', 'publication-integrity-failed');
    const forged = Object.freeze({}) as DocumentTransitionToken;

    expect(() => useEditorStore.getState().recoverStudioPublicationTransition(stale))
      .toThrow('capability is not active');
    expect(() => useEditorStore.getState().recoverStudioPublicationTransition(forged))
      .toThrow('capability is not active');
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine?.kind).toBe('studio-publication');

    useEditorStore.getState().recoverStudioPublicationTransition(token);
  });

  it('keeps the quarantine authoritative when a subscriber throws after it is published', () => {
    useEditorStore.getState().setDocument(createBlankDocument(12, 8, 'Source'));
    const token = useEditorStore.getState().acquireDocumentTransition();
    let threw = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!threw && state.studioPublicationTransitionQuarantine !== null) {
        threw = true;
        throw new Error('observer failure');
      }
    });

    expect(() => useEditorStore.getState().quarantineStudioPublicationTransition(
      token,
      'publishing',
      'subscriber-notification-failed',
    )).not.toThrow();
    unsubscribe();
    expect(threw).toBe(true);
    expect(() => useEditorStore.getState().markDocumentDirty()).toThrow('Studio publication recovery is required');
    useEditorStore.getState().recoverStudioPublicationTransition(token);
  });

  it('re-quarantines on clear-time subscriber reentrancy and restores only the captured rollback session', () => {
    const source = createBlankDocument(12, 8, 'Source');
    const rogue = createBlankDocument(8, 12, 'Subscriber drift');
    useEditorStore.getState().setDocument(source);
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    const token = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().setDocument(createBlankDocument(4, 4, 'Published'), { transitionToken: token });
    useEditorStore.getState().quarantineStudioPublicationTransition(token, 'restoring', 'restore-integrity-failed');
    const staleQuarantine = useEditorStore.getState().studioPublicationTransitionQuarantine!;
    let reentered = false;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!reentered && state.studioPublicationTransitionQuarantine === null) {
        reentered = true;
        useEditorStore.setState({ document: rogue, studioPublicationTransitionQuarantine: staleQuarantine });
      }
    });

    expect(() => useEditorStore.getState().recoverStudioPublicationTransition(token))
      .toThrow('recovery changed while its release was being published');
    unsubscribe();
    expect(reentered).toBe(true);
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toBe(staleQuarantine);
    expect(useEditorStore.getState().document).toBe(rogue);
    expect(() => useEditorStore.getState().markDocumentDirty()).toThrow('Studio publication recovery is required');

    useEditorStore.getState().recoverStudioPublicationTransition(token);
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
  });

  it('blocks session/history disposal and automation-isolation acquisition throughout a transition', () => {
    const source = createBlankDocument(12, 8, 'Source');
    useEditorStore.getState().setDocument(source);
    const session = useEditorStore.getState().captureDocumentSession();
    const dispose = vi.fn();
    session.history.undoStack.push({ label: 'Retained', do: () => undefined, undo: () => undefined, dispose });
    const token = useEditorStore.getState().acquireDocumentTransition();

    expect(() => useEditorStore.getState().disposeDocumentSession(session)).toThrow('document tab is still loading');
    expect(dispose).not.toHaveBeenCalled();
    expect(() => useEditorStore.getState().acquireDocumentIsolation(source.id)).toThrow('document tab is still loading');

    useEditorStore.getState().quarantineStudioPublicationTransition(token, 'publishing', 'publication-integrity-failed');
    expect(() => useEditorStore.getState().disposeDocumentSession(session)).toThrow('Studio publication recovery is required');
    expect(() => useEditorStore.getState().acquireDocumentIsolation(source.id)).toThrow('Studio publication recovery is required');
    expect(() => useEditorStore.getState().quarantineStudioPublicationTransition(token, 'publishing', 'publication-integrity-failed'))
      .toThrow('Studio publication recovery is required');
    expect(dispose).not.toHaveBeenCalled();

    useEditorStore.getState().recoverStudioPublicationTransition(token);
  });

  it('permits only exact-token cleanup of a detached failed-open session, never the rollback session', () => {
    const source = createBlankDocument(12, 8, 'Source');
    useEditorStore.getState().setDocument(source);
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    const token = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().setDocument(createBlankDocument(8, 12, 'Failed open'), { transitionToken: token });
    const failedSession = useEditorStore.getState().captureDocumentSession();

    expect(() => useEditorStore.getState().disposeDocumentSession(sourceSession, token))
      .toThrow('rollback session cannot be disposed');
    expect(() => useEditorStore.getState().disposeDocumentSession(failedSession)).toThrow('document tab is still loading');
    expect(() => useEditorStore.getState().disposeDocumentSession(failedSession, token)).not.toThrow();
    useEditorStore.getState().restoreDocumentSession(sourceSession, undefined, token);
    useEditorStore.getState().releaseDocumentTransition(token);
  });

  it('refuses reverse automation overlap and acquisition from a command subscriber midpoint', () => {
    const source = createBlankDocument(12, 8, 'Source');
    useEditorStore.getState().setDocument(source);
    const isolation = useEditorStore.getState().acquireDocumentIsolation(source.id);
    expect(() => useEditorStore.getState().acquireDocumentTransition())
      .toThrow('automation variant is still restoring');
    useEditorStore.getState().releaseDocumentIsolation(isolation, () => true);

    let armed = false;
    let midpointError: unknown;
    const unsubscribe = useEditorStore.subscribe(() => {
      if (armed && midpointError === undefined) {
        try {
          useEditorStore.getState().acquireDocumentTransition();
        } catch (error) {
          midpointError = error;
        }
      }
    });
    armed = true;
    const before = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Rename', before, { ...before, name: 'Changed' });
    unsubscribe();
    expect(midpointError).toBeInstanceOf(Error);
    expect((midpointError as Error).message).toBe('An undo or redo transition is already running.');
  });

  it('does not serialize publication quarantine or make it part of session/automation authority', () => {
    useEditorStore.getState().setDocument(createBlankDocument(12, 8, 'Source'));
    const session = useEditorStore.getState().captureDocumentSession();
    const token = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().quarantineStudioPublicationTransition(token, 'publishing', 'publication-integrity-failed');

    expect(Object.keys(session)).not.toContain('documentReplacementEpoch');
    expect(Object.keys(session)).not.toContain('studioPublicationTransitionQuarantine');
    expect(JSON.stringify(session)).not.toContain('studio-publication');
    expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(false);
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();

    useEditorStore.getState().recoverStudioPublicationTransition(token);
  });
});
