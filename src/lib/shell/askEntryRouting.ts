import { useAgentWorkspaceStore } from './agentWorkspaceLayout';

/** Navigation only. Opening Ask captures no photo and submits no request. */
export function openAskEntry(available: boolean): boolean {
  const workspace = useAgentWorkspaceStore.getState();
  if (!available || workspace.liveRunGuard) return false;
  workspace.setSurface('ask');
  workspace.openWorkspace();
  return true;
}
