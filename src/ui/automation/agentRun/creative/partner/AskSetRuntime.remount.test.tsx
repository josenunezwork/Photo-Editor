// @vitest-environment jsdom
// What survives a remount of the set runtime. A real remount (a Suspense retry, an error boundary's reset) with the
// same request starts nothing: the request was taken by the first instance, and only a new press starts a set. A hot
// reload (React Refresh: every effect cleaned up and set up again, state kept) leaves a preparation in flight running.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';

// React Refresh must hook into React before react-dom loads, as the dev server's preamble does.
const refresh = await vi.hoisted(async () => {
  const runtime = await import('react-refresh/runtime');
  runtime.injectIntoGlobalHook(globalThis);
  return runtime;
});

const reads = vi.hoisted(() => ({ count: 0, hold: null as null | Promise<void> }));
vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return { ...actual, refsWithLibraryThumbnailDataUrls: async (refs: Parameters<typeof actual.refsWithLibraryThumbnailDataUrls>[0]) => {
    reads.count += 1;
    if (reads.hold) await reads.hold;
    return refs.map(ref => ({ ...ref, thumbnail: null }));
  } };
});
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

const { act, cleanup, waitFor } = await import('@testing-library/react');
const { readAskSetRequest } = await import('@/lib/automation/agent/creativePartner/setRequestCompiler');
const { useAgentWorkspaceStore } = await import('@/lib/shell/agentWorkspaceLayout');
const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
const { useEditorStore } = await import('@/state/editorStore');
const { useLibraryStore } = await import('@/state/libraryStore');
const { askProjectRepeatFix } = await import('./askProjectRepeatFix');
const { AskSetRuntime } = await import('./AskSetRuntime');
const { renderStrict } = await import('./testing/renderStrict');
type RuntimeProps = Parameters<typeof AskSetRuntime>[0];

const project: LibraryProject = {
  id: 'project-a', name: 'First drop', createdAt: 1, updatedAt: 1,
  documents: [1, 2, 3].map(index => ({
    id: `a-${index}`, title: `A ${index}`, width: 1600, height: 1200, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `a-tile-${index}` },
  })),
};

let revoked: string[] = [];
beforeEach(() => {
  reads.count = 0;
  reads.hold = null;
  hub.opened = [];
  revoked = [];
  useEditorStore.setState({ document: null, hubOpen: true });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id });
  useAgentWorkspaceStore.setState({ open: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0 });
  useAgentWorkspaceStore.getState().openHubProjectAsk(project.id);
  let seq = 0;
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { seq += 1; return `blob:preview-${seq}`; }
    static revokeObjectURL(url: string) { revoked.push(url); }
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const props = (request: RuntimeProps['request']): RuntimeProps => ({
  request, actions: null, visible: true, engineCost: null, onReply: vi.fn(), bind: vi.fn(),
  onOpenChange: vi.fn(), onStatusChange: vi.fn(), onScopeLabelChange: vi.fn(),
});
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const review = () => document.querySelector('[data-ask-set-review="true"]');

describe('AskSetRuntime remounts', () => {
  it('a real remount with the same request does not repeat without a press; a new press does', async () => {
    const plan = askProjectRepeatFix({ projectId: project.id, jobId: 'job', keptRefId: 'a-1', reason: 'overlay-text',
      held: [{ refId: 'a-2', reason: 'overlay-text' }], kept: { words: 'put every product on white', madeBy: 'device' } })!;
    const request = { id: 1, repeat: plan };
    const first = renderStrict(<AskSetRuntime {...props(request)} />);
    await settle();
    await waitFor(() => expect(hub.opened).toHaveLength(1));
    first.unmount();
    // The runtime mounts again with the request it had (a boundary reset, a Suspense retry).
    renderStrict(<AskSetRuntime {...props(request)} />);
    await settle();
    expect(hub.opened).toHaveLength(1);
    expect(reads.count).toBe(1);
    cleanup();
    renderStrict(<AskSetRuntime {...props({ id: 2, repeat: plan })} />);
    await settle();
    await waitFor(() => expect(hub.opened).toHaveLength(2));
  });

  it('a hot reload during the first read leaves the preparation running, and starts nothing again', async () => {
    let release = () => undefined as void;
    reads.hold = new Promise<void>(resolve => { release = resolve; });
    const request = { id: 1, intent: readAskSetRequest('make all photos warmer', { hasOpenDocument: false, availableSetCount: 3 })! };
    // The runtime's hooks run in this component, so reloading it cleans up and sets up every effect of the set.
    const version = () => function Host(hostProps: RuntimeProps) { return AskSetRuntime(hostProps); };
    const Host = version();
    refresh.register(Host, 'AskSetRuntime.remount.test/Host');
    renderStrict(<Host {...props(request)} />);
    await waitFor(() => expect(reads.count).toBe(1));
    refresh.register(version(), 'AskSetRuntime.remount.test/Host');
    await act(async () => { refresh.performReactRefresh(); });
    await act(async () => { release(); await Promise.resolve(); });
    await settle();
    await waitFor(() => expect(review()).not.toBeNull());
    expect(review()!.textContent).toContain('A 3');
    expect(reads.count).toBe(1);
  });

  it('known-wrong (dev only): a hot reload with a set on screen revokes its image URLs while its tiles stay', async () => {
    // The controller's unmount teardown runs at once on any cleanup (see askSetEffects.test's backlog). This pins it
    // until that teardown also goes through useRealUnmount.
    const request = { id: 1, intent: readAskSetRequest('make all photos warmer', { hasOpenDocument: false, availableSetCount: 3 })! };
    const version = () => function Host(hostProps: RuntimeProps) { return AskSetRuntime(hostProps); };
    const Host = version();
    refresh.register(Host, 'AskSetRuntime.remount.test/Known');
    renderStrict(<Host {...props(request)} />);
    await settle();
    await waitFor(() => expect(review()).not.toBeNull());
    expect(revoked).toEqual([]);
    refresh.register(version(), 'AskSetRuntime.remount.test/Known');
    await act(async () => { refresh.performReactRefresh(); });
    expect(review()).not.toBeNull();
    expect(revoked.length).toBeGreaterThan(0);
  });
});
