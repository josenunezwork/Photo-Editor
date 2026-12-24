import { useCallback, useLayoutEffect, useRef } from 'react';

import type { Document } from '@/model/Document';
import { DOCUMENT_IO_ERROR_COPY } from './documentIoErrorCopy';
import type { ProjectSaveOutcomeObserver } from '@/lib/project/projectSaveOutcome';
import {
  projectSavePresentationOutcome,
  projectSavePresentationText,
  type ProjectSaveAttempt,
  type ProjectSaveDestination,
} from '@/lib/project/projectSavePresentation';
import { supportsSaveFilePicker } from '@/lib/platform/fsAccess';
import { documentsSharePublishedLineage, useEditorStore } from '@/state/editorStore';

interface SaveObservation {
  witness: WeakRef<Document>;
  attempt: Readonly<ProjectSaveAttempt>;
}

/** Weak, so an observed save never keeps an undone command's pixels alive. */
function unchangedSince(revision: number): () => boolean {
  const lastCommand = () => useEditorStore.getState().history.undoStack.at(-1);
  const command = lastCommand();
  const saved = command && new WeakRef(command);
  return () => useEditorStore.getState().document?.revision === revision && lastCommand() === saved?.deref();
}

function observationIsCurrent(observation: SaveObservation, destination: Readonly<ProjectSaveDestination>): boolean {
  const state = useEditorStore.getState();
  const witness = observation.witness.deref();
  const captured = observation.attempt.destination;
  const current = witness !== undefined && state.document !== null
    && captured.tabId === destination.tabId && captured.documentEpoch === destination.documentEpoch
    && captured.documentId === destination.documentId
    && (witness === state.document || documentsSharePublishedLineage(witness, state.document));
  if (current && state.document && witness !== state.document) observation.witness = new WeakRef(state.document);
  return current;
}

/** Observes the native transaction without postponing its synchronous permission gesture. */
export function useProjectSaveFeedback({ activeDocumentTabId, document, nativeSave, readDestination }: {
  readonly activeDocumentTabId: string;
  readonly document: Document | null;
  readonly nativeSave: (
    fileName?: string,
    expected?: undefined,
    onRefusal?: (reason: string) => void,
    onOutcome?: ProjectSaveOutcomeObserver,
  ) => Promise<boolean>;
  readonly readDestination: () => Readonly<ProjectSaveDestination>;
}) {
  const ownershipRef = useRef<{ mounted: boolean; latest: SaveObservation | null }>({ mounted: false, latest: null });

  useLayoutEffect(() => {
    const ownership = ownershipRef.current;
    ownership.mounted = true;
    return () => {
      ownership.mounted = false;
      ownership.latest = null;
    };
  }, []);

  useLayoutEffect(() => {
    const latest = ownershipRef.current.latest;
    if (latest && !observationIsCurrent(latest, readDestination())) ownershipRef.current.latest = null;
  }, [activeDocumentTabId, document, readDestination]);

  const readAttempt = useCallback((): Readonly<ProjectSaveAttempt> | null => {
    const latest = ownershipRef.current.latest;
    return ownershipRef.current.mounted && latest && observationIsCurrent(latest, readDestination()) ? latest.attempt : null;
  }, [readDestination]);

  const save = useCallback((fileName?: string, onRefusal?: (reason: string) => void,
    onOutcome?: ProjectSaveOutcomeObserver): Promise<boolean> => {
    // Save As owns its own terminal presentation and unlink disclosure.
    if (fileName !== undefined) return nativeSave(fileName, undefined, onRefusal, onOutcome);
    const currentDocument = useEditorStore.getState().document;
    if (!currentDocument || !ownershipRef.current.mounted) return nativeSave(fileName, undefined, onRefusal, onOutcome);
    const observation: SaveObservation = {
      witness: new WeakRef(currentDocument),
      attempt: Object.freeze({ destination: readDestination(), documentRevision: currentDocument.revision,
        pending: true, nativeResult: null, rejected: false, refusal: null, outcome: null,
        documentIsUnchanged: unchangedSince(currentDocument.revision) }),
    };
    const previous = ownershipRef.current.latest;
    ownershipRef.current.latest = observation;
    const ownsAttempt = () => ownershipRef.current.mounted && ownershipRef.current.latest === observation
      && observationIsCurrent(observation, readDestination());
    const settle = (nativeResult: boolean | null, rejected: boolean, reason?: string) => {
      if (!ownsAttempt()) return;
      // No reason and no file means the person cancelled the Save dialog, so there is no attempt to report.
      if (supportsSaveFilePicker() && nativeResult === false && !observation.attempt.refusal && !observation.attempt.outcome) {
        ownershipRef.current.latest = previous;
        return;
      }
      observation.attempt = Object.freeze({ ...observation.attempt, pending: false, nativeResult, rejected,
        refusal: reason === undefined ? observation.attempt.refusal : projectSavePresentationText(reason, 2048) });
    };
    try {
      // No await, scheduling, or presentation callback precedes native invocation.
      const result = nativeSave(fileName, undefined, (reason) => {
        if (ownsAttempt()) observation.attempt = Object.freeze({ ...observation.attempt, refusal: projectSavePresentationText(reason, 2048) });
        onRefusal?.(reason);
      }, (outcome) => {
        if (ownsAttempt() && observation.attempt.outcome === null) {
          observation.attempt = Object.freeze({ ...observation.attempt, outcome: projectSavePresentationOutcome(outcome) });
        }
        onOutcome?.(outcome);
      });
      return result.then((complete) => {
        settle(complete, false);
        return complete;
      }, (error: unknown) => {
        settle(null, true, observation.attempt.refusal ?? DOCUMENT_IO_ERROR_COPY.save);
        throw error;
      });
    } catch (error) {
      settle(null, true, observation.attempt.refusal ?? DOCUMENT_IO_ERROR_COPY.save);
      throw error;
    }
  }, [nativeSave, readDestination]);

  return { readAttempt, save };
}
