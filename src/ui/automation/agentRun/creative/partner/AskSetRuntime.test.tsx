// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askProjectRepeatFix } from './askProjectRepeatFix';
import { AskSetRuntime } from './AskSetRuntime';
import type { useAskSetController } from './useAskSetController';

vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 16, height: 16, data: new Uint8Array(1024).fill(140) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));

const hub = vi.hoisted(() => ({ opened: [] as unknown[] }));
vi.mock('@/lib/shell/projectHub', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/shell/projectHub')>(),
  openProjectHub: (request: unknown) => { hub.opened.push(request); },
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
    expect(onOpenChange).toHaveBeenLastCalledWith(true, false, false);
    const localUnload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(localUnload);
    expect(localUnload.defaultPrevented).toBe(false);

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
    expect(onOpenChange).toHaveBeenLastCalledWith(false, false, false);
  });
});

describe('AskSetRuntime after-Keep repeat', () => {
  it('asks before the window closes on the unkept drafts of a large set, also from another project, and not once they are gone', async () => {
    const large: LibraryProject = { ...projectA, documents: Array.from({ length: 12 }, (_, i) => ({ ...projectA.documents[0]!, id: `l-${i}`, title: `L ${i}`, source: { kind: 'snapshot' as const, tileDocumentId: `l-tile-${i}` } })) };
    useLibraryStore.setState({ projects: [large, projectB] });
    const bind = vi.fn();
    const asksFirst = () => { const event = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); return event.defaultPrevented; };
    const set = () => bind.mock.calls.map(([controller]) => controller as ReturnType<typeof useAskSetController> | null).filter(Boolean).at(-1)!;
    render(<AskSetRuntime request={{ id: 91, intent: readAskSetRequest('Make it warmer', { hasOpenDocument: false, availableSetCount: 12 })! }} actions={null} visible engineCost={null}
      onReply={vi.fn()} bind={bind} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />);
    await waitFor(() => expect(set().view.sample?.three).toBeTruthy());
    await waitFor(() => expect(set().view.preparing).toBe(false));
    expect(asksFirst()).toBe(false);
    act(() => { set().finishSample(); });
    await waitFor(() => expect(set().view.tiles.filter(tile => tile.status === 'ready')).toHaveLength(12));
    expect(asksFirst()).toBe(true);
    act(() => { useLibraryStore.setState({ hubProjectId: projectB.id }); useAgentWorkspaceStore.getState().openHubProjectAsk(projectB.id); });
    expect(asksFirst()).toBe(true);
    act(() => { set().close(); });
    expect(asksFirst()).toBe(false);
  });

  it('a repeat request drafts exactly the plan\'s photos, once, and a re-render with the same request starts nothing', async () => {
    hub.opened = [];
    const plan = askProjectRepeatFix({ projectId: projectA.id, jobId: 'job', keptRefId: 'a-1', reason: 'overlay-text',
      held: [{ refId: 'a-2', reason: 'overlay-text' }], kept: { words: 'put every product on white', madeBy: 'device' } })!;
    const request = { id: 1, repeat: plan };
    let controller: { view: { tiles: readonly { projectRefId: string | null }[] } } | null = null;
    const bind = vi.fn((next: typeof controller) => { if (next) controller = next; });
    const runtime = () => <AskSetRuntime request={request} actions={null} visible engineCost={null} onReply={vi.fn()}
      bind={bind as never} onOpenChange={vi.fn()} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />;
    const mounted = render(runtime());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    await waitFor(() => expect(hub.opened).toEqual([{ section: 'projects', projectId: projectA.id }]));
    expect(controller!.view.tiles.map(tile => tile.projectRefId)).toEqual(['a-2']);
    mounted.rerender(runtime());
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    expect(hub.opened).toHaveLength(1);
  });
});

describe('AskSetRuntime: a repeat that starts nothing', () => {
  it('says again that no set is open, so the host is not left open with a dead Keep', async () => {
    const onOpenChange = vi.fn();
    const missing = (id: number) => ({ id, repeat: askProjectRepeatFix({ projectId: 'gone', jobId: 'job', keptRefId: 'x-1', reason: 'overlay-text',
      held: [{ refId: 'x-2', reason: 'overlay-text' }], kept: { words: 'put every product on white', madeBy: 'device' } })! });
    const runtime = (request: ReturnType<typeof missing>) => <AskSetRuntime request={request} actions={null} visible engineCost={null} onReply={vi.fn()}
      bind={vi.fn()} onOpenChange={onOpenChange} onStatusChange={vi.fn()} onScopeLabelChange={vi.fn()} />;
    const mounted = render(runtime(missing(1)));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
    // The runtime stays mounted for the next press; the host has marked the set open again as it asked.
    onOpenChange.mockClear();
    mounted.rerender(runtime(missing(2)));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false, false, false));
  });
});
