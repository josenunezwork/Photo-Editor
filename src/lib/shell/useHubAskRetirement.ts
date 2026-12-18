import { useLayoutEffect } from 'react';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';

/**
 * Ends Ask seated beside a project page once the hub closes or shows anything but that project's page, unless Ask's
 * own work holds the editor for a moment (a transient lease or automation isolation). The app shell mounts it once;
 * tests that move the app between the hub and a photo mount it too, so they retire hub Ask the way the app does.
 */
export function useHubAskRetirement(): void {
  const automationDocumentIsolationActive = useEditorStore(state => state.automationDocumentIsolationActive);
  const hubOpen = useEditorStore(state => state.hubOpen);
  const agentHubAskProjectId = useAgentWorkspaceStore(state => state.hubAskProjectId);
  const agentHubAskTransientLease = useAgentWorkspaceStore(state => state.hubAskTransientLeaseCount > 0);
  const hubProjectMatch = useLibraryStore(state =>
    state.hubSection === 'projects' && state.hubProjectId !== null && state.hubProjectId === agentHubAskProjectId);
  const hubTransientLease =
    agentHubAskProjectId !== null && (agentHubAskTransientLease || automationDocumentIsolationActive);
  useLayoutEffect(() => {
    if (agentHubAskProjectId === null || hubTransientLease) return;
    const library = useLibraryStore.getState();
    if (!hubOpen || library.hubSection !== 'projects' || library.hubProjectId !== agentHubAskProjectId) {
      useAgentWorkspaceStore.getState().retireHubProjectAsk();
    }
  }, [agentHubAskProjectId, hubOpen, hubProjectMatch, hubTransientLease]);
}
