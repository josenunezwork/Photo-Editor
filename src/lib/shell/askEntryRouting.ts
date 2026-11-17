import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { takeEngineLinkArrival } from './engineOffer';

/** Navigation only. Opening Ask captures no photo and submits no request. */
export function openAskEntry(available: boolean): boolean {
  const workspace = useAgentWorkspaceStore.getState();
  if (!available || workspace.liveRunGuard) return false;
  useAgentWorkspaceStore.setState({ projectScopeId: useEditorStore.getState().hubOpen ? useLibraryStore.getState().hubProjectId : null });
  workspace.setSurface('ask');
  workspace.openWorkspace();
  return true;
}

/**
 * UX10 F2 — the image worker's printed link lands in Ask (ADR 0097): the same navigation as Open Ask, once per
 * arrival. It reads no token and checks, captures, chooses and starts nothing; the engine panel's own offer does
 * the one prefill. Returns whether Ask opened, so the caller can leave the Start screen the way Open Ask does.
 */
export function openAskOnEngineLinkArrival(available: boolean): boolean {
  return takeEngineLinkArrival() && openAskEntry(available);
}
