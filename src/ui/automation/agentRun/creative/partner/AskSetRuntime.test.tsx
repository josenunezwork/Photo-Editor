// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { AskSetRuntime } from './AskSetRuntime';

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 16, height: 16, data: new Uint8Array(1024).fill(140) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const projectA: LibraryProject = {
  id: 'project-a',
  name: 'First drop',
  createdAt: 1,
  updatedAt: 1,
  documents: [1, 2].map(index => ({
    id: `a-${index}`,
    title: `A ${index}`,
    width: 1600,
    height: 1200,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `a-tile-${index}` },
  })),
};

const projectB: LibraryProject = {
  id: 'project-b',
  name: 'Second drop',
  createdAt: 2,
  updatedAt: 2,
  documents: [1, 2].map(index => ({
    id: `b-${index}`,
    title: `B ${index}`,
    width: 1600,
    height: 1200,
    layerCount: 1,
    thumbnail: null,
    addedAt: 2,
    source: { kind: 'snapshot' as const, tileDocumentId: `b-tile-${index}` },
  })),
};

beforeEach(() => {
  useEditorStore.setState({ document: null, hubOpen: true });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [projectA, projectB], hubSection: 'projects', hubProjectId: projectA.id });
  useAgentWorkspaceStore.setState({ open: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0 });
  useAgentWorkspaceStore.getState().openHubProjectAsk(projectA.id);
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:preview'; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AskSetRuntime project binding', () => {
  it('does not reopen a previous project’s set review when Ask opens on a newly dropped project', async () => {
    const intent = readAskSetRequest('Make it warmer', { hasOpenDocument: false, availableSetCount: 2 })!;
    const request = { id: 1, intent };
    const onOpenChange = vi.fn();
    const bind = vi.fn();

    const mounted = render(
      <AskSetRuntime
        request={request}
        actions={null}
        visible
        engineCost={null}
        onReply={vi.fn()}
        bind={bind}
        onOpenChange={onOpenChange}
        onStatusChange={vi.fn()}
        onScopeLabelChange={vi.fn()}
      />,
    );

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    expect(document.querySelector('[data-ask-set-review="true"]')).not.toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(true, false);

    // Close Hub Ask, return to the Projects grid, then drop photos to open Ask on project B.
    act(() => {
      useAgentWorkspaceStore.getState().retireHubProjectAsk();
      useLibraryStore.setState({ hubProjectId: null });
    });
    mounted.rerender(
      <AskSetRuntime
        request={request}
        actions={null}
        visible={false}
        engineCost={null}
        onReply={vi.fn()}
        bind={bind}
        onOpenChange={onOpenChange}
        onStatusChange={vi.fn()}
        onScopeLabelChange={vi.fn()}
      />,
    );

    act(() => {
      useLibraryStore.setState({ hubProjectId: projectB.id });
      useAgentWorkspaceStore.getState().openHubProjectAsk(projectB.id);
    });
    mounted.rerender(
      <AskSetRuntime
        request={request}
        actions={null}
        visible
        engineCost={null}
        onReply={vi.fn()}
        bind={bind}
        onOpenChange={onOpenChange}
        onStatusChange={vi.fn()}
        onScopeLabelChange={vi.fn()}
      />,
    );

    expect(document.querySelector('[data-ask-set-review="true"]')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false, false);
  });
});
