import { useCallback, useMemo, type MutableRefObject } from 'react';

import type { AgentOutputCoordinatorRuntime } from '@/automationRuntime/agentOutputCoordinator';
import { agentRunDocumentGeneration } from '@/automationRuntime/agentRunDocumentWitness';
import {
  createActiveLayerOpacityCandidateSession,
  type ActiveLayerOpacityCandidateSession,
} from '@/automationRuntime/parameterCandidateCoordinator';
import type { Document as EditorDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import { CHECKPOINT_STATUS_COPY } from '@/ui/automation/agentRun/workspace/copy';

/** The workspace state the candidate/output surfaces read and write. */
export interface ParameterCandidatesInputsV1 {
  readonly actions: CanvasActions | null;
  readonly candidateGenerating: boolean;
  readonly candidateGenerationRef: MutableRefObject<number>;
  readonly candidateSession: ActiveLayerOpacityCandidateSession | null;
  readonly mountedRef: MutableRefObject<boolean>;
  readonly setCandidateGenerating: (generating: boolean) => void;
  readonly setCandidateSession: (
    session: ActiveLayerOpacityCandidateSession | null,
  ) => void;
  readonly setCheckpointStatus: (message: string | null) => void;
}

export interface ParameterCandidatesV1 {
  readonly generateCandidates: () => Promise<void>;
  readonly outputRuntime: AgentOutputCoordinatorRuntime | null;
}

/**
 * The output-coordinator runtime and the opacity candidate generator,
 * extracted verbatim from `AgentRunWorkspace.tsx` (IMP61D E3).
 *
 * Invariants this module owns: the output runtime reads both stores at
 * **authority time**, never through rendered closures (a tab switch or an
 * undo ABA transition can make those stale); and a candidate sheet is offered
 * only when the generation that requested it is still current and the
 * workspace is still mounted — a stale session is discarded, never surfaced.
 */
export function useParameterCandidates(
  inputs: ParameterCandidatesInputsV1,
): ParameterCandidatesV1 {
  const {
    actions,
    candidateGenerating,
    candidateGenerationRef,
    candidateSession,
    mountedRef,
    setCandidateGenerating,
    setCandidateSession,
    setCheckpointStatus,
  } = inputs;
  const outputRuntime = useMemo<AgentOutputCoordinatorRuntime | null>(() => {
    if (!actions) return null;
    // Deliberately read both stores at authority time. Rendered tab closures
    // can be stale during a tab switch or an undo ABA transition.
    const liveTabs = () => useDocumentTabsStore.getState();
    const tabFor = (document: EditorDocument) =>
      liveTabs().tabs.find(
        (tab) => tab.session?.document?.id === document.id,
      ) ?? null;
    const toTarget = (document: EditorDocument) => {
      const tab = tabFor(document);
      return tab
        ? {
            label: tab.title,
            witness: {
              document,
              documentId: document.id,
              revision: document.revision,
              generation: agentRunDocumentGeneration(document),
            },
          }
        : null;
    };
    return {
      actions,
      currentTarget: () => {
        const editor = useEditorStore.getState().document;
        const tabs = liveTabs();
        const tab = tabs.tabs.find(
          (candidate) => candidate.id === tabs.activeTabId,
        );
        // The tab route is presentation state and can lag one React tick
        // behind a checked Canvas commit. The current editor object remains
        // the authority; require only the stable tab/document identity here.
        if (!editor || tab?.session?.document?.id !== editor.id) return null;
        return toTarget(editor);
      },
      openTabs: () =>
        liveTabs().tabs.flatMap((tab) =>
          tab.session?.document
            ? [toTarget(tab.session.document)].filter(
                (value): value is NonNullable<typeof value> => value !== null,
              )
            : [],
        ),
    };
  }, [actions]);

  const generateCandidates = useCallback(async () => {
    if (!actions || candidateSession || candidateGenerating) return;
    const generation = ++candidateGenerationRef.current;
    setCandidateGenerating(true);
    try {
      const session = await createActiveLayerOpacityCandidateSession(
        {
          actions,
          readGeneration: () => {
            const document = useEditorStore.getState().document;
            return document ? agentRunDocumentGeneration(document) : -1;
          },
        },
        { values: [0.7, 0.8, 0.9, 1] },
      );
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCandidateSession(session);
      else session.discard();
    } catch {
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCheckpointStatus(CHECKPOINT_STATUS_COPY['candidates-unavailable']);
    } finally {
      if (mountedRef.current && generation === candidateGenerationRef.current)
        setCandidateGenerating(false);
    }
    // The refs and setters below are stable; they are listed only because a
    // hook parameter is not statically recognisable as a ref or a useState
    // setter (IMP61D — mechanical, identities never change).
  }, [
    actions,
    candidateGenerating,
    candidateGenerationRef,
    candidateSession,
    mountedRef,
    setCandidateGenerating,
    setCandidateSession,
    setCheckpointStatus,
  ]);

  return { generateCandidates, outputRuntime };
}
