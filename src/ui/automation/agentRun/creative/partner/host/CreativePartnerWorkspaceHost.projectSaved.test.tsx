// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { AgentWorkspacePeekProvider } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1, CreativePartnerProtectionControlsV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { ASK_PROJECT_COPY } from './askProjectCopy';
import { askProjectConversationKey, clearAskProjectConversation, readAskProjectConversation } from './askProjectConversations';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

const actions = vi.hoisted(() => ({
  createCreativePartnerSession: vi.fn(),
  openFilePicker: vi.fn(),
  sampleMergedPixels: vi.fn(),
  generalImage: { capture: vi.fn(async () => null) },
}));
const absentConn = vi.hoisted(() => ({ phase: 'absent' as const, worker: null }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));
vi.mock('./afterNextPaint', () => ({ afterNextPaint: (work: () => void) => work() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ probeEngineOnAskOpen: async () => {},
  generalImageConnection: {
    get: () => absentConn,
    probing: () => false,
    subscribe: () => () => undefined,
    discover: vi.fn(async () => {}),
    connect: vi.fn(async () => {}),
  },
}));
vi.mock('@/ui/automation/agentRun/creative/partner/AskSetRuntime', () => ({
  AskSetRuntime: () => <output data-testid="set-draft">ok</output>,
}));
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: { listSeriesDraftRecordsV1: vi.fn(async () => []) },
}));

function makeProject(id: string, createdAt: number) {
  return {
    id, name: `Project ${id}`, createdAt, updatedAt: createdAt,
    documents: [1, 2].map(n => ({
      id: `${id}-photo-${n}`, title: `Photo ${n}`, width: 4000, height: 3000,
      layerCount: 1, thumbnail: null, addedAt: createdAt,
      source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}-${n}` },
    })),
  };
}

function setupSession() {
  const baseView = creativeAssignmentViewFixtureV1({ brief: null, source: null, sourceStatus: 'unavailable', inputContext: null });
  const view = { ...baseView, actions: { ...baseView.actions, submit: { enabled: false, reason: 'needs-source' as const }, steer: { enabled: false, reason: 'needs-source' as const } } };
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const protectionView = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area' as const, failure: null, working: false };
  const protection: CreativePartnerProtectionControlsV1 = {
    getView: () => protectionView, subscribe: () => () => undefined, protect: vi.fn(async () => false),
    proposeUpdate: vi.fn(async () => false), acceptUpdate: vi.fn(async () => false), cancelUpdate: vi.fn(), release: vi.fn(() => false),
  };
  const providerView = { route: 'local' as const, provider: 'openai' as const, model: 'test', available: false, status: 'idle' as const, failure: null, review: null };
  const contextRecoveryView = Object.freeze({ retirement: null, busy: false, failure: null, notice: null });
  const session: CreativePartnerCanvasSessionV1 = {
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: { admission: { begin: () => null }, recovery: { getView: () => contextRecoveryView, subscribe: () => () => undefined, startFresh: async () => false }, getConsumed: () => null, install: vi.fn(() => false), invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null },
    demonstration: createCreativePartnerDemonstrationAdapterV1({ native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false, assignment: { client: { getReviewedRegions: () => null, getView: () => view, subscribe: () => () => undefined, dispatch }, host: { notify: vi.fn(), dispose: vi.fn() } } }),
    provider: { getView: () => providerView, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: vi.fn(() => false), cancel: vi.fn() },
    protection,
    client: { getReviewedRegions: () => null, getView: () => view, subscribe: () => () => undefined, dispatch },
    admitSource: vi.fn(async () => ({ code: 'admitted' as const })),
    keep: vi.fn(async review => ({ code: 'refused' as const, reviewId: review.reviewId, reason: 'publication-refused' as const })),
    audition: vi.fn(async () => ({ code: 'auditioning' as const, isShowing: () => true, clear: vi.fn(async () => 'cleared' as const) })),
    captureBeforeImage: vi.fn(async () => ({ code: 'refused' as const, reason: 'unsupported' as const })),
    createRegionReview: vi.fn(() => null), markRegion: vi.fn(async () => false), cancelRegionReview: vi.fn(), cancelRegionMark: vi.fn(() => false),
    dispose: vi.fn(),
  };
  actions.createCreativePartnerSession.mockResolvedValue(session);
}

function renderHost() {
  return render(
    <HostedAccessGate>
      <EditorCommandRegistryProvider>
        <AgentWorkspacePeekProvider value={{ effectiveSheetMode: 'review', sheetPresentation: false, peekHost: null, registerPeek: () => () => undefined }}>
          <CreativePartnerWorkspaceHost active presentation="column" />
        </AgentWorkspacePeekProvider>
      </EditorCommandRegistryProvider>
    </HostedAccessGate>,
  );
}

beforeEach(() => {
  localStorage.clear();
  setupSession();
  useEditorStore.setState({ document: null, hubOpen: true });
  useLibraryStore.setState({ projects: [], hubProjectId: null, hubSection: 'projects' });
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, hubAskTransientLeaseCount: 0 });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); });

it('clears the project save warning when a later set request in the project thread saves', async () => {
  const project = makeProject('saved-clear-via-thread', 1);
  const key = askProjectConversationKey(project.id, project.createdAt);
  clearAskProjectConversation(key);
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });

  const setItemSpy = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => {
    throw new DOMException('Quota', 'QuotaExceededError');
  });

  renderHost();
  const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(box, { target: { value: 'export everything for my shop' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  expect(await screen.findByText(ASK_PROJECT_COPY.storageFailed)).toBeTruthy();
  expect(localStorage.getItem(key)).toBeNull();

  setItemSpy.mockRestore();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'make these consistent' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));

  await waitFor(() => expect(localStorage.getItem(key)).toContain('make these consistent'));
  expect(localStorage.getItem(key)).toContain('export everything for my shop');
  expect(screen.queryByText(ASK_PROJECT_COPY.storageFailed)).toBeNull();
  expect(screen.queryByText('Conversation saved on this device')).toBeNull();
});

it('shows the project save warning when a set request in the project thread fails to save', async () => {
  const project = makeProject('saved-fail-via-thread', 2);
  const key = askProjectConversationKey(project.id, project.createdAt);
  clearAskProjectConversation(key);
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });

  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('Quota', 'QuotaExceededError');
  });

  renderHost();
  const box = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(box, { target: { value: 'make these consistent' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));

  await screen.findByTestId('set-draft');
  expect(readAskProjectConversation(key).map(m => m.text)).toContain('make these consistent');
  expect(localStorage.getItem(key)).toBeNull();
  expect(screen.getByText(ASK_PROJECT_COPY.storageFailed)).toBeTruthy();
  expect(screen.queryByText('Conversation saved on this device')).toBeNull();
});

it('keeps project A\'s save warning after project B saves', async () => {
  const projectA = makeProject('saved-proj-a', 10);
  const projectB = makeProject('saved-proj-b', 20);
  const keyA = askProjectConversationKey(projectA.id, projectA.createdAt);
  const keyB = askProjectConversationKey(projectB.id, projectB.createdAt);
  clearAskProjectConversation(keyA);
  clearAskProjectConversation(keyB);
  useLibraryStore.setState({ projects: [projectA, projectB], hubProjectId: projectA.id });

  const realSetItem = localStorage.setItem.bind(localStorage);
  vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
    if (k === keyA) throw new DOMException('Quota', 'QuotaExceededError');
    return realSetItem(k, v);
  });

  renderHost();
  const boxA = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(boxA, { target: { value: 'export everything for my shop' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  expect(await screen.findByText(ASK_PROJECT_COPY.storageFailed)).toBeTruthy();
  expect(localStorage.getItem(keyA)).toBeNull();

  act(() => useLibraryStore.setState({ hubProjectId: projectB.id }));
  expect(screen.queryByText(ASK_PROJECT_COPY.storageFailed)).toBeNull();
  const boxB = await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  fireEvent.change(boxB, { target: { value: 'export everything for my shop' } });
  fireEvent.click(screen.getByRole('button', { name: ASK_COPY.submit }));
  await waitFor(() => expect(localStorage.getItem(keyB)).toContain('export everything for my shop'));

  act(() => useLibraryStore.setState({ hubProjectId: projectA.id }));
  expect(await screen.findByText('export everything for my shop')).toBeTruthy();
  expect(localStorage.getItem(keyA)).toBeNull();
  expect(screen.getByText(ASK_PROJECT_COPY.storageFailed)).toBeTruthy();
});
