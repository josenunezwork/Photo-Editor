import type { DocumentTabTransitionOutcome } from '@/lib/document/documentTabTransitionOutcome';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { getProjectDocumentLink } from './projectDocumentLinkState';
import { projectEditorSession } from './projectEditorSession';

export interface OpenProjectPhotoTab {
  readonly tabId: string;
  readonly documentId: string;
  /** Makes this the active tab. It never records a link: a new one would restate the tab's unsaved edits as opened. */
  readonly show: () => Promise<ShowProjectPhotoTabResult>;
}
export type ShowProjectPhotoTabResult = { readonly shown: true }
  /** `busy` is the one refusal native switching leaves unsaid; every other one has already told the person why. */
  | { readonly shown: false; readonly busy: boolean };

/**
 * The tab already holding this project photo, or null. Every "open this photo" asks here first, before the tab limit,
 * so an open photo is shown with its edits and History instead of opened again from the saved copy.
 */
export function openProjectPhotoTab(
  project: { readonly id: string; readonly createdAt: number },
  refId: string,
  actions: Pick<CanvasActions, 'switchDocumentTab'>,
): OpenProjectPhotoTab | null {
  const { tabs, activeTabId } = useDocumentTabsStore.getState();
  const session = projectEditorSession(project.id, refId, tabs, activeTabId, useEditorStore.getState().document);
  if (!session) return null;
  const linkedCreatedAt = getProjectDocumentLink(session.document.id)?.projectCreatedAt;
  if (linkedCreatedAt !== undefined && linkedCreatedAt !== project.createdAt) return null;
  const { tabId, document } = session;
  const active = () => useDocumentTabsStore.getState().activeTabId === tabId && useEditorStore.getState().document?.id === document.id;
  return {
    tabId, documentId: document.id,
    show: async () => {
      if (active()) return { shown: true };
      const settled: { outcome?: DocumentTabTransitionOutcome } = {};
      await actions.switchDocumentTab(tabId, observation => {
        if (observation.phase === 'settled') settled.outcome = observation.outcome;
      });
      return active() ? { shown: true } : { shown: false, busy: settled.outcome?.code === 'busy' };
    },
  };
}
