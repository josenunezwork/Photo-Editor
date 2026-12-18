// @vitest-environment jsdom
// One scope watcher. The controller's scope hook decides whether a set stays, for both halves of the shipped rule;
// the runtime only hides the review on the controller's word.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { acquireHubAskTransientLease, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { renderHookStrict } from './testing/renderStrict';
import { useAskSetController } from './useAskSetController';

vi.mock('@/lib/library/libraryDb', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return { ...actual, refsWithLibraryThumbnailDataUrls: async (refs: Parameters<typeof actual.refsWithLibraryThumbnailDataUrls>[0]) =>
    refs.map(ref => ({ ...ref, thumbnail: null })) };
});
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(20 * 20 * 4).fill(150) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const partner = resolve(process.cwd(), 'src/ui/automation/agentRun/creative/partner');
const source = (file: string) => readFileSync(resolve(partner, file), 'utf8');

const makeProject = (id: string, count: number): LibraryProject => ({
  id, name: id, createdAt: 1, updatedAt: 1,
  documents: Array.from({ length: count }, (_, index) => ({
    id: `${id}-photo-${index + 1}`, title: `${id} ${index + 1}`, width: 4000, height: 3000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `${id}-tile-${index + 1}` },
  })),
});
const P = makeProject('project-p', 3);
const Q = makeProject('project-q', 2);
const compile = (text: string) => readAskSetRequest(text, { hasOpenDocument: false, availableSetCount: 6 })!;

beforeEach(() => {
  useEditorStore.setState({ document: null, hubOpen: true, automationDocumentIsolationActive: false });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useLibraryStore.setState({ projects: [P, Q], hubSection: 'projects', hubProjectId: P.id });
  useAgentWorkspaceStore.setState({ open: false, projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, hubAskTransientLeaseCount: 0 });
  rememberProjectPhotoSelection(P.id, []);
  rememberProjectPhotoSelection(Q.id, []);
  vi.stubGlobal('URL', class extends URL { static createObjectURL() { return 'blob:preview'; } static revokeObjectURL() {} });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('one scope watcher', () => {
  it('the runtime holds no scope logic: it reads no scope fact, retires nothing and hides only on the controller\'s word', () => {
    const runtime = source('AskSetRuntime.tsx');
    for (const banned of ['askProjectContext', 'askSetScope', 'askScopeFacts', 'useAskSetScope', 'getProjectDocumentLink', 'useEditorStore',
      'useAgentWorkspaceStore', 'hubProjectId', 'projectScopeId', 'Transient', 'transient', 'targetMatches', 'retire']) {
      expect(runtime.includes(banned), banned).toBe(false);
    }
    expect(runtime).toContain('view.outOfScope');
  });

  it('the controller has one watcher, and decides scope only through the rule module', () => {
    const controller = source('useAskSetController.ts');
    const scopeHook = source('useAskSetScope.ts');
    expect(controller.match(/useAskSetScopeWatcher\(/gu)).toHaveLength(1);
    for (const banned of ['resolveLiveSetProjectId', 'resolveAskScope', 'readEffectiveAskProjectScopeId', 'useEffectiveAskProjectScopeId',
      'sessionProjectIdRef', 'sessionStartedInProjectRef', 'repeatBesideDocRef', 'stableLinkedProjectIdRef', 'currentTargetProjectId']) {
      expect(controller.includes(banned), banned).toBe(false);
    }
    // Every verdict in the hook is the module's.
    expect(scopeHook.match(/useLayoutEffect\(/gu)).toHaveLength(1);
    expect(scopeHook).not.toMatch(/hubOpen &&|seatedProjectId ===|projectId ===/u);
  });

  it('retires a hub set the runtime alone used to retire: hub Ask held for Ask\'s own work while the hub remembers another project', async () => {
    useAgentWorkspaceStore.getState().openHubProjectAsk(P.id);
    const hook = renderHookStrict(() => useAskSetController({ actions: null }));
    await act(() => hook.result.current.startSetDraft(compile('make all photos warmer')));
    expect(hook.result.current.view.open).toBe(true);
    expect(hook.result.current.view.outOfScope).toBe(false);
    const release = acquireHubAskTransientLease();
    try {
      // The lease keeps Ask seated on P, so the controller's half keeps the set; the runtime's half reads the hub's
      // remembered project, which now names Q.
      act(() => { useLibraryStore.setState({ hubProjectId: Q.id }); });
      await waitFor(() => expect(hook.result.current.view.open).toBe(false));
      expect(hook.result.current.view.intent).toBeNull();
      expect(hook.result.current.view.outOfScope).toBe(true);
    } finally {
      release();
    }
  });

  it('keeps a scope change to a project that finds none, as the controller did; the runtime used to retire it (unreachable from the review)', async () => {
    // The review disables Project and Selection without a project; this reaches the cell through the controller.
    useEditorStore.setState({ hubOpen: false, document: null });
    useLibraryStore.setState({ hubProjectId: null });
    const document = createBlankDocument(20, 20, 'Loose photo');
    useEditorStore.setState({ document });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState({ activeTabId: 'tab-1', tabs: [1, 2].map(i => ({ ...createEmptyDocumentTab(`tab-${i}`),
      kind: 'document' as const, title: `Photo ${i}`, session })) });
    const hook = renderHookStrict(() => useAskSetController({ actions: null }));
    await act(() => hook.result.current.startSetDraft(compile('make all open photos warmer')));
    await waitFor(() => expect(hook.result.current.view.preparing).toBe(false));
    expect(hook.result.current.view.scope).toBe('tabs');
    await act(async () => { hook.result.current.changeScope('project'); await new Promise(settle => setTimeout(settle, 10)); });
    expect(hook.result.current.view.scope).toBe('project');
    expect(hook.result.current.view.projectId).toBeNull();
    expect(hook.result.current.view.open).toBe(true);
    expect(hook.result.current.view.outOfScope).toBe(false);
  });
});
