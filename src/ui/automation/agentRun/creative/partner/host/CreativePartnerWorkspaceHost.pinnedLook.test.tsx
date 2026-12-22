// @vitest-environment jsdom
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { AgentWorkspacePeekProvider } from '@/ui/automation/agentRun/workspace/AgentWorkspacePeekContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1, CreativePartnerProtectionControlsV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { recordContextNote } from '@/lib/automation/project/context/contextNotesStore';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { provideAskProjectLook } from './askProjectLookPort';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import { renderStrict } from '@/ui/automation/agentRun/creative/partner/testing/renderStrict';

const mocks = vi.hoisted(() => ({
  readProjectLookLabels: vi.fn<(projectIds: readonly string[]) => Promise<ReadonlyMap<string, readonly ProjectLookLabel[]>>>(),
  actions: {
    createCreativePartnerSession: vi.fn(),
    openFilePicker: vi.fn(),
    sampleMergedPixels: vi.fn(),
    generalImage: { capture: vi.fn(async () => null) },
  },
  absentConn: { phase: 'absent' as const, worker: null },
  listJobs: vi.fn(async (): Promise<{ jobs: unknown[] }> => ({ jobs: [] })),
}));

vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/libraryDb')>()),
  readProjectLookLabels: mocks.readProjectLookLabels,
}));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => mocks.actions }));
vi.mock('./afterNextPaint', () => ({ afterNextPaint: (work: () => void) => work() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({
  probeEngineOnAskOpen: async () => {},
  generalImageConnection: {
    get: () => mocks.absentConn,
    probing: () => false,
    subscribe: () => () => undefined,
    discover: vi.fn(async () => {}),
    connect: vi.fn(async () => {}),
  },
}));
vi.mock('@/ui/automation/agentRun/creative/partner/AskSetRuntime', () => ({
  AskSetRuntime: () => null,
}));
vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: { listSeriesDraftRecordsV1: vi.fn(async () => []), list: mocks.listJobs },
}));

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
  mocks.actions.createCreativePartnerSession.mockResolvedValue(session);
}

function renderHost() {
  return renderStrict(
    <HostedAccessGate>
      <EditorCommandRegistryProvider>
        <AgentWorkspacePeekProvider value={{ effectiveSheetMode: 'review', sheetPresentation: false, peekHost: null, registerPeek: () => () => undefined }}>
          <CreativePartnerWorkspaceHost active presentation="column" />
        </AgentWorkspacePeekProvider>
      </EditorCommandRegistryProvider>
    </HostedAccessGate>,
  );
}

const project = {
  id: 'proj-look',
  name: 'Ceramic Mugs',
  createdAt: 1,
  updatedAt: 1,
  documents: [{
    id: 'photo-1',
    title: 'Mug.jpg',
    width: 4000,
    height: 3000,
    layerCount: 1,
    thumbnail: null,
    addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: 'tile-1' },
  }],
};

beforeEach(() => {
  localStorage.clear();
  setupSession();
  mocks.readProjectLookLabels.mockReset();
  mocks.readProjectLookLabels.mockResolvedValue(new Map());
  mocks.listJobs.mockReset();
  mocks.listJobs.mockResolvedValue({ jobs: [] });
  const doc = createBlankDocument(4000, 3000, 'Mug.jpg');
  useEditorStore.setState({ document: doc, hubOpen: false });
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id, hubSection: 'projects' });
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, hubAskTransientLeaseCount: 0 });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, busy: false });
  rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: 'photo-1' });
});

afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('shows the project saved Look name in AskProjectPinnedRow when askProjectLookPort is unmounted', async () => {
  mocks.readProjectLookLabels.mockResolvedValue(new Map([
    [project.id, [
      { methodId: 'stale-1', name: 'Old Look', stale: true },
      { methodId: 'live-1', name: 'Clean White Studio', stale: false, contentDigest: 'digest-1' },
    ]],
  ]));

  renderHost();
  const pinned = await screen.findByRole('button', { name: /Ceramic Mugs/ });
  await waitFor(() => expect(pinned.textContent).toContain('Clean White Studio'));
  expect(pinned.textContent).not.toContain('Old Look');
});

it('prefers a mounted askProjectLookPort summary over the saved Look fallback and ignores stale-only Looks', async () => {
  mocks.readProjectLookLabels.mockResolvedValue(new Map([
    [project.id, [{ methodId: 'stale-1', name: 'Outdated Look', stale: true }]],
  ]));

  const view = renderHost();
  const pinned = await screen.findByRole('button', { name: /Ceramic Mugs/ });
  await waitFor(() => expect(mocks.readProjectLookLabels).toHaveBeenCalledWith([project.id]));
  expect(pinned.textContent).not.toContain('Outdated Look');

  const withdraw = provideAskProjectLook({
    projectId: project.id,
    route: () => null,
    revise: () => false,
    summary: () => 'White · Square',
  });
  try {
    act(() => view.rerender(
      <HostedAccessGate>
        <EditorCommandRegistryProvider>
          <AgentWorkspacePeekProvider value={{ effectiveSheetMode: 'review', sheetPresentation: false, peekHost: null, registerPeek: () => () => undefined }}>
            <CreativePartnerWorkspaceHost active presentation="column" />
          </AgentWorkspacePeekProvider>
        </EditorCommandRegistryProvider>
      </HostedAccessGate>,
    ));
    expect(screen.getByRole('button', { name: /Ceramic Mugs/ }).textContent).toContain('White · Square');
  } finally {
    withdraw();
  }
});

it('says how many photos of the run still need the person on the pinned row, the open photo included before Keep', async () => {
  const refs = ['photo-1', 'photo-2', 'photo-3'];
  mocks.listJobs.mockResolvedValue({ jobs: [{
    id: 'run', createdAt: 5, plan: {
      kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look', target: { kind: 'project', projectId: project.id },
      projectMethod: { projectCreatedAt: project.createdAt, targets: refs.map(documentRefId => ({ documentRefId })) },
    },
  }] });
  for (const ordinal of [0, 1, 2]) {
    recordContextNote(project.id, { jobId: 'run', ordinal, holdReason: 'source-enlargement-required', wouldApply: 'none',
      why: { sentence: '', evidence: { outcome: 'keep-size', reason: 'source-enlargement-required', photos: 0, runs: 0 } } }, 10);
  }

  renderHost();
  const pinned = await screen.findByRole('button', { name: /Ceramic Mugs/ });
  await waitFor(() => expect(pinned.textContent).toContain('3 need you'));
});

it('says no count on the pinned row when no run held the open photo', async () => {
  renderHost();
  const pinned = await screen.findByRole('button', { name: /Ceramic Mugs/ });
  await waitFor(() => expect(mocks.listJobs).toHaveBeenCalled());
  await act(async () => { await Promise.resolve(); });
  expect(pinned.textContent).not.toMatch(/need/u);
});

it('orders the starters by the project’s own Look and instructions, and by nothing for a photo with no project', async () => {
  const rows = () => [...document.querySelectorAll<HTMLElement>('[data-ask-job-row]')].map(row => row.dataset.askJobRow);
  const usual = ['clean-up', 'white-background', 'remove', 'blur-background', 'shadow', 'looks'];
  mocks.readProjectLookLabels.mockResolvedValue(new Map([[project.id, [{ methodId: 'live-1', name: 'White background', stale: false, contentDigest: 'd' }]]]));
  const view = renderHost();
  await waitFor(() => expect(rows()).toEqual(['white-background', 'clean-up', 'remove', 'blur-background', 'shadow', 'looks']));
  const brief = { objective: '', keep: ['Never change label colours'], avoid: [], successChecks: [], updatedAt: 1 };
  act(() => { useLibraryStore.setState({ projects: [{ ...project, brief }] as never }); });
  await waitFor(() => expect(rows()).toEqual(['remove', 'shadow']));
  view.unmount();

  clearProjectDocumentLinks();
  useLibraryStore.setState({ projects: [project], hubProjectId: null });
  renderHost();
  await waitFor(() => expect(rows()).toEqual(usual));
});
