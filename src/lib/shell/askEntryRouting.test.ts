import { beforeEach, describe, expect, it } from 'vitest';
import { useAgentWorkspaceStore } from './agentWorkspaceLayout';
import { openAskEntry } from './askEntryRouting';

beforeEach(() => useAgentWorkspaceStore.setState({ open: false, surface: 'legacy', liveRunGuard: false, editorPanelsVisible: false }));

describe('Ask entry routing', () => {
  it('opens the existing Ask surface without requiring a document', () => {
    expect(openAskEntry(true)).toBe(true);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', editorPanelsVisible: false });
  });

  it('leaves the current surface intact for absent artifacts or a live legacy run', () => {
    expect(openAskEntry(false)).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, surface: 'legacy' });
    useAgentWorkspaceStore.setState({ open: true, liveRunGuard: true });
    expect(openAskEntry(true)).toBe(false);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'legacy' });
  });
});
