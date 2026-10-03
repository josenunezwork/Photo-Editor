// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useState } from 'react';

import type { AgentOutputCoordinatorRuntime } from '@/automationRuntime/agentOutputCoordinator';
import * as outputCoordinator from '@/automationRuntime/agentOutputCoordinator';
import type { AgentExportRequestV1 } from '@/lib/automation/agent/agentExportRequest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { AgentExportRequestCard } from '@/ui/automation/agentRun/workspace/AgentExportRequestCard';
import type { AgentRunCoreV1 } from './agentRunCoreContext';
import { AGENT_INTAKE_PACE_CHOICES_V1 } from '@/ui/automation/agentRun/workspace/agentIntakePresentationCopy';
import { AgentRunCoreContext } from './agentRunCoreContext';
import {
  AgentRunIntakeRegion,
  type AgentRunIntakeRegionProps,
} from './AgentRunIntakeRegion';
import {
  AGENT_BROWSER_PROVIDER_KEY_FORGET_FAILED_COPY,
  AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY,
  CHECKPOINT_STATUS_COPY,
} from '@/ui/automation/agentRun/workspace/copy';
import { AUTOPILOT_BLOCKER_DESCRIPTION_ID, AUTOPILOT_PREREQUISITE_ACTION_COPY } from '@/ui/automation/agentRun/autopilot/autopilotCopy';
import {
  AGENT_LOOK_NO_DOCUMENT_COPY,
  AGENT_LOOK_TOOLTIP_COPY,
  AGENT_LOOK_UNAVAILABLE_COPY,
} from './agentLookEntry';

/*
  CR6 — the bridge is stubbed so this file can prove WHEN a fetch is scheduled
  without ever performing one. The real bridge has its own tests, and the
  boundary contract test proves this is the only edge into the root.
*/
const lookEntry = vi.hoisted(() => ({
  schedule: vi.fn(),
  resolveWith: vi.fn<() => unknown>(() => null),
}));

vi.mock('./agentLookEntry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./agentLookEntry')>()),
  defaultAgentLookSchedulerV1: () => (task: () => void) => { task(); return () => undefined; },
  scheduleAgentLookImportV1: (onResolved: (module: unknown) => void) => {
    lookEntry.schedule();
    queueMicrotask(() => { onResolved(lookEntry.resolveWith()); });
    return { cancel: () => undefined };
  },
}));

const providerKeyStore = vi.hoisted(() => ({
  forget: vi.fn(),
}));

vi.mock('@/lib/library/providerKeyStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/providerKeyStore')>()),
  forgetProviderKey: providerKeyStore.forget,
}));

vi.mock('../provider/browserProviderTransport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/automation/agentRun/provider/browserProviderTransport')>()),
  agentBrowserProviderTurnAvailable: () => true,
}));

// These two large, independently tested surfaces are immaterial to the provider
// control wiring under test. Keeping them inert also keeps this lane's pin on the
// one failure boundary it owns.
vi.mock('../GoalComposer', () => ({
  GoalComposer: () => null,
  GoalComposerHelpers: () => null,
}));
vi.mock('../../agentBrief/AgentBriefAttachmentStrip', () => ({
  AgentBriefAttachmentStrip: () => null,
}));

const focus = {
  afterFrame: vi.fn(),
  bind: vi.fn(() => () => undefined),
  now: vi.fn(() => false),
  peek: vi.fn(() => null),
  resolve: vi.fn(() => 'no-target'),
} as unknown as AgentRunCoreV1['focus'];

const core: AgentRunCoreV1 = {
  activeRunSource: 'openai-browser',
  controllerRef: { current: null },
  focus,
  pendingPlanReview: null,
  pendingProposalReview: null,
  rendererRecoveryRequired: false,
  runIdRef: { current: null },
  spatialGoal: false,
  stage: 'idle',
  statusCode: 'exact-preview-prepared',
};

function intakeProps(
  overrides: Partial<AgentRunIntakeRegionProps> = {},
): AgentRunIntakeRegionProps {
  return {
    activeRunBudget: {
      maxMutations: 4,
      maxTurns: 8,
      maxVisualObservations: 5,
    },
    agentExportRequest: null,
    browserProviderArmed: true,
    browserProviderKeyListing: {
      listingStatus: 'listed',
      storedSources: ['openai-browser'],
    },
    canPrepare: false,
    canRun: false,
    candidateGenerating: false,
    candidateSession: null,
    clearSegmentHandoff: vi.fn(),
    companionReady: false,
    continuationActionAvailable: false,
    continuationSeed: null,
    continuationUnservedClauses: null,
    draftRunSource: 'openai-browser',
    generateCandidates: vi.fn(async () => undefined),
    goal: '',
    goalLocked: false,
    historyStore: undefined,
    localPlannerIntent: null,
    localPlannerNotice: null,
    now: () => 0,
    outputRuntime: null,
    planPreviewConsentLive: false,
    prepareFromButton: vi.fn(),
    prepareReason: null,
    prepareTeachingVisible: false,
    providerSourceOffered: false,
    providerTransportKind: null,
    refreshStoredBrowserProviders: vi.fn(async () => undefined),
    renderedPreview: null,
    revokePlanPreviewConsent: vi.fn(),
    revokePreviewConsentGrants: vi.fn(),
    run: vi.fn(async () => undefined),
    runSourceChoice: 'openai-browser',
    runSourceLive: 'openai-browser',
    segmentPreviewConsentLive: false,
    segmentPreviewConsentRemaining: 0,
    setAgentExportRequest: vi.fn(),
    setBrowserProviderArmed: vi.fn(),
    setCandidateSession: vi.fn(),
    setCheckpointStatus: vi.fn(),
    setContinuationSeed: vi.fn(),
    setRunSourceChoice: vi.fn(),
    setStartersOpen: vi.fn(),
    setStatusCode: vi.fn(),
    starterRoute: null,
    startersOpen: false,
    storedBrowserProviders: ['openai-browser'],
    updateGoal: vi.fn(),
    ...overrides,
  };
}

function renderIntake(props: AgentRunIntakeRegionProps) {
  return render(
    <AgentRunCoreContext.Provider value={core}>
      <AgentRunIntakeRegion {...props} />
    </AgentRunCoreContext.Provider>,
  );
}

const exportRequest: AgentExportRequestV1 = {
  background: 'transparent',
  count: 1,
  filenamePattern: 'final-{index}.{format}',
  filenamePrefix: 'final-',
  format: 'png',
  maxBytes: 1_000_000,
  maxPixels: 1_000_000,
  quality: 0.92,
  scale: 1,
  scope: 'document',
};

function exportRuntime(handlePrefix = 'prepared-export') {
  const layer = createRasterLayer({ name: 'Export target', width: 20, height: 10 });
  const target = createDocument({ name: 'Export target', width: 20, height: 10, layers: [layer], activeLayerId: layer.id });
  target.revision = 2;
  const handles = new Set<string>();
  const filenames = new Map<string, string>();
  let preparedCount = 0;
  const preparedHandle = (index: number) => index === 1 ? handlePrefix : `${handlePrefix}-${index}`;
  const digest = 'a'.repeat(64);
  const runtime = {
    actions: {
      snapshotComposite: vi.fn<AgentOutputCoordinatorRuntime['actions']['snapshotComposite']>(async () => ({
        blob: new Blob(['pixels'], { type: 'image/png' }),
        dataUrl: 'data:image/png;base64,cGl4ZWxz',
        height: 10,
        sourceHeight: 10,
        sourceWidth: 20,
        width: 20,
      })),
      prepareReviewedExport: vi.fn<AgentOutputCoordinatorRuntime['actions']['prepareReviewedExport']>(async (request) => {
        const handle = preparedHandle(++preparedCount);
        const fileName = request.fileName ?? 'final-1.png';
        handles.add(handle);
        filenames.set(handle, fileName);
        return {
          byteLength: 6,
          digest,
          fileName,
          format: 'png',
          height: 10,
          preview: null,
          previewArtifactDigest: digest,
          previewKind: 'exact-artifact',
          receiptStatus: 'prepared',
          handle,
          width: 20,
        };
      }),
      downloadPreparedExport: vi.fn<AgentOutputCoordinatorRuntime['actions']['downloadPreparedExport']>(async (handle, before) => {
        if (!handles.delete(handle)) return { status: 'consumed' };
        const fileName = filenames.get(handle);
        filenames.delete(handle);
        if (!fileName) throw new Error('The fixture artifact filename is missing.');
        await before?.();
        return { status: 'download-requested', fileName, digest };
      }),
      discardPreparedExport: vi.fn<AgentOutputCoordinatorRuntime['actions']['discardPreparedExport']>((handle) => {
        handles.delete(handle);
        filenames.delete(handle);
      }),
      placeDocumentCompositeCopy: vi.fn<AgentOutputCoordinatorRuntime['actions']['placeDocumentCompositeCopy']>(),
    },
    currentTarget: vi.fn<AgentOutputCoordinatorRuntime['currentTarget']>(() => ({
      label: target.name,
      witness: { document: target, documentId: target.id, revision: target.revision, generation: 3 },
    })),
    openTabs: () => [],
  } satisfies AgentOutputCoordinatorRuntime;
  return { handles, preparedHandle, runtime, target };
}

function ExportIntake({ runtime }: { readonly runtime: AgentOutputCoordinatorRuntime }) {
  const [request, setRequest] = useState<AgentExportRequestV1 | null>(exportRequest);
  const [checkpointStatus, setCheckpointStatus] = useState<string | null>(null);
  return (
    <AgentRunCoreContext.Provider value={core}>
      <AgentRunIntakeRegion {...intakeProps({
        agentExportRequest: request,
        outputRuntime: runtime,
        setAgentExportRequest: setRequest,
        setCheckpointStatus,
      })} />
      <p data-testid="export-terminal-feedback">{checkpointStatus}</p>
    </AgentRunCoreContext.Provider>
  );
}

async function approveExportEncoding(
  subject: ReturnType<typeof exportRuntime>,
  preparationCount = 1,
  retainedHandles: readonly string[] = [],
) {
  const approve = await screen.findByRole('button', { name: 'Approve Encoding Locally' });
  await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
  expect(subject.runtime.actions.prepareReviewedExport).toHaveBeenCalledTimes(preparationCount - 1);
  expect(subject.runtime.actions.downloadPreparedExport).not.toHaveBeenCalled();
  fireEvent.click(approve);
  const download = await screen.findByRole('button', { name: 'Request Browser Download' });
  expect((download as HTMLButtonElement).disabled).toBe(false);
  expect(subject.runtime.actions.prepareReviewedExport).toHaveBeenCalledTimes(preparationCount);
  expect(subject.runtime.actions.downloadPreparedExport).not.toHaveBeenCalled();
  expect(subject.handles).toEqual(new Set([...retainedHandles, subject.preparedHandle(preparationCount)]));
  return download;
}

type ExportReplacement = 'run-id' | 'runtime' | 'request';

function exportReplacementContext(
  kind: ExportReplacement,
  subject: ReturnType<typeof exportRuntime>,
  replacement: ReturnType<typeof exportRuntime>,
) {
  return {
    request: kind === 'request'
      ? { ...exportRequest, filenamePattern: 'replacement-{index}.{format}', filenamePrefix: 'replacement-' }
      : exportRequest,
    runId: kind === 'run-id' ? 'export-run-b' : 'export-run-a',
    subject: kind === 'runtime' ? replacement : subject,
  };
}

async function waitForReplacementExportReview(
  kind: ExportReplacement,
  current: ReturnType<typeof exportRuntime>,
) {
  await waitFor(() => expect(current.runtime.actions.snapshotComposite).toHaveBeenCalledTimes(kind === 'runtime' ? 1 : 2));
  const approve = screen.getByRole('button', { name: 'Approve Encoding Locally' });
  await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
  expect(screen.queryByRole('button', { name: 'Request Browser Download' })).toBeNull();
  expect((screen.getByRole('button', { name: 'Reject and Remove Request' }) as HTMLButtonElement).disabled).toBe(false);
  return screen.getByRole('status').textContent;
}

describe('Agent-requested export terminal feedback', () => {
  it.each(['download-requested', 'refused', 'throw', 'stale-fence'] as const)(
    'retains the real coordinator outcome after removing the card (%s)',
    async (outcome) => {
      const subject = exportRuntime();
      let fencePassed = false;
      subject.runtime.actions.downloadPreparedExport.mockImplementationOnce(async (handle, before) => {
        if (!subject.handles.delete(handle)) return { status: 'consumed' };
        await before?.();
        fencePassed = true;
        if (outcome === 'throw') throw new Error('Fixture browser handoff failed.');
        if (outcome === 'refused') return { status: 'unavailable' };
        return { status: 'download-requested', fileName: 'final-1.png', digest: 'a'.repeat(64) };
      });
      render(<ExportIntake runtime={subject.runtime} />);
      const download = await approveExportEncoding(subject);
      if (outcome === 'stale-fence') {
        subject.runtime.currentTarget.mockReturnValue({
          label: subject.target.name,
          witness: { document: subject.target, documentId: subject.target.id, revision: subject.target.revision, generation: 4 },
        });
      }
      fireEvent.click(download);
      const expected = CHECKPOINT_STATUS_COPY[outcome === 'download-requested'
        ? 'export-download-requested' : 'export-download-uncertain'];
      await waitFor(() => expect(screen.getByTestId('export-terminal-feedback').textContent).toBe(expected));
      expect(screen.queryByRole('heading', { name: 'Review Export Request' })).toBeNull();
      expect(subject.runtime.actions.downloadPreparedExport).toHaveBeenCalledExactlyOnceWith('prepared-export', expect.any(Function));
      expect(subject.runtime.actions.discardPreparedExport).toHaveBeenCalledExactlyOnceWith('prepared-export');
      expect(subject.handles.size).toBe(0);
      expect(fencePassed).toBe(outcome !== 'stale-fence');
      expect(subject.target.revision).toBe(2);
      expect(subject.target.layers).toHaveLength(1);
      expect(subject.runtime.currentTarget()?.witness.document).toBe(subject.target);
      expect(subject.runtime.actions.placeDocumentCompositeCopy).not.toHaveBeenCalled();
    },
  );

  it.each([false, true])('rejects truthfully with prepared encoding=%s', async (encoded) => {
    const subject = exportRuntime();
    render(<ExportIntake runtime={subject.runtime} />);
    if (encoded) await approveExportEncoding(subject);
    const reject = await screen.findByRole('button', { name: 'Reject and Remove Request' });
    await waitFor(() => expect((reject as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(reject);
    await waitFor(() => expect(screen.getByTestId('export-terminal-feedback').textContent)
      .toBe(CHECKPOINT_STATUS_COPY['export-request-removed']));
    expect(screen.queryByRole('heading', { name: 'Review Export Request' })).toBeNull();
    expect(subject.runtime.actions.prepareReviewedExport).toHaveBeenCalledTimes(encoded ? 1 : 0);
    expect(subject.runtime.actions.discardPreparedExport).toHaveBeenCalledTimes(encoded ? 1 : 0);
    if (encoded) expect(subject.runtime.actions.discardPreparedExport).toHaveBeenCalledWith('prepared-export');
    expect(subject.runtime.actions.downloadPreparedExport).not.toHaveBeenCalled();
    expect(subject.handles.size).toBe(0);
    expect(subject.target.revision).toBe(2);
    expect(subject.target.layers).toHaveLength(1);
    expect(subject.runtime.currentTarget()?.witness.document).toBe(subject.target);
    expect(subject.runtime.actions.placeDocumentCompositeCopy).not.toHaveBeenCalled();
  });

  it.each(['unmount', 'run-id', 'runtime', 'request'] as const)(
    'retires a held download acknowledgment after %s cleanup',
    async (retirement) => {
      const subject = exportRuntime();
      const replacement = exportRuntime('replacement-export');
      let finishDownload: () => void = () => { throw new Error('The fixture download gate is not initialized.'); };
      const held = new Promise<void>((resolve) => { finishDownload = resolve; });
      let fencePassed = false;
      subject.runtime.actions.downloadPreparedExport.mockImplementationOnce(async (handle, before) => {
        if (!subject.handles.delete(handle)) return { status: 'consumed' };
        await before?.();
        fencePassed = true;
        await held;
        return { status: 'download-requested', fileName: 'final-1.png', digest: 'a'.repeat(64) };
      });
      const actualDownload = outputCoordinator.requestApprovedAgentExportDownload;
      const executions: Promise<outputCoordinator.AgentOutputResult>[] = [];
      vi.spyOn(outputCoordinator, 'requestApprovedAgentExportDownload').mockImplementation((runtime, prepared) => {
        const execution = actualDownload(runtime, prepared);
        executions.push(execution);
        return execution;
      });
      const resolved = vi.fn();
      const view = render(<AgentExportRequestCard
        request={exportRequest}
        runId="export-run-a"
        runtime={subject.runtime}
        onResolved={resolved}
      />);
      try {
        fireEvent.click(await approveExportEncoding(subject));
        await waitFor(() => expect(fencePassed).toBe(true));
        expect(subject.runtime.actions.downloadPreparedExport).toHaveBeenCalledExactlyOnceWith('prepared-export', expect.any(Function));
        expect((screen.getByRole('button', { name: 'Request Browser Download' }) as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByRole('button', { name: 'Reject and Remove Request' }) as HTMLButtonElement).disabled).toBe(true);
        expect(executions).toHaveLength(1);
        expect(resolved).not.toHaveBeenCalled();
        let replacementStatus: string | null = null;

        if (retirement === 'unmount') view.unmount();
        else {
          const next = exportReplacementContext(retirement, subject, replacement);
          view.rerender(<AgentExportRequestCard
            request={next.request}
            runId={next.runId}
            runtime={next.subject.runtime}
            onResolved={resolved}
          />);
          replacementStatus = await waitForReplacementExportReview(retirement, next.subject);
          expect(replacementStatus).toBeTruthy();
        }
        expect(subject.runtime.actions.discardPreparedExport).toHaveBeenCalledExactlyOnceWith('prepared-export');
        await act(async () => {
          finishDownload();
          const result = await executions[0];
          expect(result.code).toBe('download-requested');
        });
        expect(resolved).not.toHaveBeenCalled();
        if (retirement === 'unmount') expect(screen.queryByRole('status')).toBeNull();
        else expect(screen.getByRole('status').textContent).toBe(replacementStatus);
        expect(subject.runtime.actions.discardPreparedExport).toHaveBeenCalledTimes(2);
        expect(subject.runtime.actions.discardPreparedExport.mock.calls).toEqual([
          ['prepared-export'], ['prepared-export'],
        ]);
        expect(subject.handles.size).toBe(0);
        expect(replacement.handles.size).toBe(0);
        expect(subject.runtime.actions.prepareReviewedExport).toHaveBeenCalledOnce();
        expect(subject.runtime.actions.downloadPreparedExport).toHaveBeenCalledOnce();
        expect(replacement.runtime.actions.prepareReviewedExport).not.toHaveBeenCalled();
        expect(replacement.runtime.actions.downloadPreparedExport).not.toHaveBeenCalled();
        expect(subject.target.revision).toBe(2);
        expect(subject.target.layers).toHaveLength(1);
        expect(subject.runtime.currentTarget()?.witness.document).toBe(subject.target);
        expect(subject.runtime.actions.placeDocumentCompositeCopy).not.toHaveBeenCalled();
      } finally {
        await act(async () => { finishDownload(); await Promise.all(executions); });
      }
    },
  );

  it.each(['run-id', 'runtime', 'request'] as const)(
    'requires fresh encoding approval after replacing a prepared request (%s)',
    async (kind) => {
      const subject = exportRuntime();
      const replacement = exportRuntime('replacement-export');
      const resolved = vi.fn();
      const view = render(<AgentExportRequestCard
        request={exportRequest}
        runId="export-run-a"
        runtime={subject.runtime}
        onResolved={resolved}
      />);
      await approveExportEncoding(subject);
      const next = exportReplacementContext(kind, subject, replacement);
      view.rerender(<AgentExportRequestCard
        request={next.request}
        runId={next.runId}
        runtime={next.subject.runtime}
        onResolved={resolved}
      />);
      await waitForReplacementExportReview(kind, next.subject);
      expect(subject.runtime.actions.discardPreparedExport).toHaveBeenCalledExactlyOnceWith('prepared-export');
      expect(subject.handles.size).toBe(0);
      expect(resolved).not.toHaveBeenCalled();
      const preparationCount = kind === 'runtime' ? 1 : 2;
      const download = await approveExportEncoding(next.subject, preparationCount);
      expect(next.subject.runtime.actions.prepareReviewedExport).toHaveBeenLastCalledWith(expect.objectContaining({
        expectedDocument: next.subject.target,
        expectedRevision: 2,
        fileName: kind === 'request' ? 'replacement-1.png' : 'final-1.png',
      }));
      fireEvent.click(download);
      await waitFor(() => expect(resolved).toHaveBeenCalledExactlyOnceWith('approved'));
      const handle = next.subject.preparedHandle(preparationCount);
      expect(next.subject.runtime.actions.downloadPreparedExport).toHaveBeenCalledExactlyOnceWith(handle, expect.any(Function));
      expect(next.subject.runtime.actions.discardPreparedExport).toHaveBeenLastCalledWith(handle);
      expect(subject.handles.size).toBe(0);
      expect(replacement.handles.size).toBe(0);
      for (const candidate of [subject, replacement]) {
        expect(candidate.target.revision).toBe(2);
        expect(candidate.target.layers).toHaveLength(1);
        expect(candidate.runtime.currentTarget()?.witness.document).toBe(candidate.target);
        expect(candidate.runtime.actions.placeDocumentCompositeCopy).not.toHaveBeenCalled();
      }
    },
  );

  it.each(['run-id', 'runtime', 'request'] as const)(
    'releases a held encoding without replacing the new prepared review (%s)',
    async (kind) => {
      const subject = exportRuntime();
      const replacement = exportRuntime('replacement-export');
      let finishEncoding: () => void = () => { throw new Error('The fixture encoding gate is not initialized.'); };
      const held = new Promise<void>((resolve) => { finishEncoding = resolve; });
      const actualPrepare = subject.runtime.actions.prepareReviewedExport.getMockImplementation();
      if (!actualPrepare) throw new Error('The fixture encoding port is missing.');
      subject.runtime.actions.prepareReviewedExport.mockImplementationOnce(async (request) => {
        const artifact = await actualPrepare(request);
        await held;
        return artifact;
      });
      const actualApprove = outputCoordinator.approvePendingAgentExportReview;
      const executions: Promise<outputCoordinator.AgentOutputResult>[] = [];
      vi.spyOn(outputCoordinator, 'approvePendingAgentExportReview').mockImplementation((runtime, pending) => {
        const execution = actualApprove(runtime, pending);
        executions.push(execution);
        return execution;
      });
      const resolved = vi.fn();
      const view = render(<AgentExportRequestCard
        request={exportRequest}
        runId="export-run-a"
        runtime={subject.runtime}
        onResolved={resolved}
      />);
      try {
        const approve = await screen.findByRole('button', { name: 'Approve Encoding Locally' });
        await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
        expect(subject.runtime.actions.prepareReviewedExport).not.toHaveBeenCalled();
        fireEvent.click(approve);
        await waitFor(() => expect(subject.handles).toEqual(new Set(['prepared-export'])));
        expect(subject.runtime.actions.prepareReviewedExport).toHaveBeenCalledOnce();
        expect((approve as HTMLButtonElement).disabled).toBe(true);
        expect((screen.getByRole('button', { name: 'Reject and Remove Request' }) as HTMLButtonElement).disabled).toBe(true);
        expect(subject.runtime.actions.downloadPreparedExport).not.toHaveBeenCalled();
        expect(executions).toHaveLength(1);
        const next = exportReplacementContext(kind, subject, replacement);
        view.rerender(<AgentExportRequestCard
          request={next.request}
          runId={next.runId}
          runtime={next.subject.runtime}
          onResolved={resolved}
        />);
        await waitForReplacementExportReview(kind, next.subject);
        expect(subject.runtime.actions.discardPreparedExport).not.toHaveBeenCalled();
        const preparationCount = kind === 'runtime' ? 1 : 2;
        const retained = kind === 'runtime' ? [] : ['prepared-export'];
        const download = await approveExportEncoding(next.subject, preparationCount, retained);
        const replacementStatus = screen.getByRole('status').textContent;
        expect(executions).toHaveLength(2);
        await act(async () => {
          finishEncoding();
          const result = await executions[0];
          expect(result.code).toBe('prepared');
          if (result.code === 'prepared') expect(result.review.prepared[0]?.handle).toBe('prepared-export');
        });
        expect(subject.runtime.actions.discardPreparedExport).toHaveBeenCalledExactlyOnceWith('prepared-export');
        expect(resolved).not.toHaveBeenCalled();
        expect(screen.getByRole('status').textContent).toBe(replacementStatus);
        expect(screen.getByRole('button', { name: 'Request Browser Download' })).toBe(download);
        expect((download as HTMLButtonElement).disabled).toBe(false);
        const handle = next.subject.preparedHandle(preparationCount);
        expect(next.subject.handles).toEqual(new Set([handle]));
        expect(next.subject.runtime.actions.prepareReviewedExport).toHaveBeenLastCalledWith(expect.objectContaining({
          expectedDocument: next.subject.target,
          expectedRevision: 2,
          fileName: kind === 'request' ? 'replacement-1.png' : 'final-1.png',
        }));
        fireEvent.click(download);
        await waitFor(() => expect(resolved).toHaveBeenCalledExactlyOnceWith('approved'));
        expect(next.subject.runtime.actions.downloadPreparedExport).toHaveBeenCalledExactlyOnceWith(handle, expect.any(Function));
        expect(next.subject.runtime.actions.discardPreparedExport).toHaveBeenLastCalledWith(handle);
        expect(subject.handles.size).toBe(0);
        expect(replacement.handles.size).toBe(0);
        for (const candidate of [subject, replacement]) {
          expect(candidate.target.revision).toBe(2);
          expect(candidate.target.layers).toHaveLength(1);
          expect(candidate.runtime.currentTarget()?.witness.document).toBe(candidate.target);
          expect(candidate.runtime.actions.placeDocumentCompositeCopy).not.toHaveBeenCalled();
        }
      } finally {
        await act(async () => { finishEncoding(); await Promise.all(executions); });
      }
    },
  );
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

beforeEach(() => {
  providerKeyStore.forget.mockReset();
  lookEntry.schedule.mockReset();
  lookEntry.resolveWith.mockReset();
  lookEntry.resolveWith.mockReturnValue(null);
});

describe('Agent Run provider-key storage outcomes', () => {
  it('does not claim a failed Forget succeeded, then retires the failure after a confirmed retry', async () => {
    providerKeyStore.forget
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const setBrowserProviderArmed = vi.fn();
    const refreshStoredBrowserProviders = vi.fn(async () => undefined);
    const props = intakeProps({
      refreshStoredBrowserProviders,
      setBrowserProviderArmed,
    });
    renderIntake(props);

    const forget = screen.getByTestId(
      'agent-browser-provider-forget-openai-browser',
    );
    fireEvent.click(forget);

    await waitFor(() => expect(providerKeyStore.forget).toHaveBeenCalledOnce());
    expect(providerKeyStore.forget).toHaveBeenCalledWith('openai');
    expect(setBrowserProviderArmed).not.toHaveBeenCalled();
    expect(refreshStoredBrowserProviders).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toBe(
      AGENT_BROWSER_PROVIDER_KEY_FORGET_FAILED_COPY,
    );
    expect(
      (
        screen.getByTestId(
          'agent-browser-provider-arm-input',
        ) as HTMLInputElement
      ).checked,
    ).toBe(true);
    expect(
      screen.getByTestId('agent-browser-provider-state-openai-browser')
        .textContent,
    ).toBe('Key stored');
    expect(
      screen.getByTestId('agent-browser-provider-forget-openai-browser'),
    ).toBeTruthy();

    fireEvent.click(forget);

    await waitFor(() => expect(providerKeyStore.forget).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(refreshStoredBrowserProviders).toHaveBeenCalledOnce(),
    );
    expect(setBrowserProviderArmed).toHaveBeenCalledOnce();
    expect(setBrowserProviderArmed).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

/**
 * R6-H item 3 — the standing reason for a live run's lock.
 *
 * `goalLocked` makes the goal read-only and disables the pace, the run-source
 * fieldset, the provider control, the brief strip and every chip. Not one of
 * them carried a reason: no sentence, no describedby, no title. The sentence
 * itself already existed in the checkpoint table as a transient reaction to a
 * different gesture; it is now composed from one shared constant and stated
 * once, where the locked controls are.
 */
describe('the Ask region says why it is locked', () => {
  const LOCKED_REASON_ID = 'agent-run-goal-locked-reason';

  it('says nothing about a lock that is not in force', () => {
    renderIntake(intakeProps({ goalLocked: false }));
    expect(window.document.getElementById(LOCKED_REASON_ID)).toBeNull();
    expect(screen.queryByText(AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY)).toBeNull();
  });

  /*
    Eight controls go inert under `goalLocked`. The sentence is rendered ONCE:
    the standing paragraph for the column. (OAS M6 removed the Plan Mode
    checkbox, whose compact description used to be the one other place the
    sentence was allowed to appear.) A reason added to each chip would fail
    here.
  */
  it('states the reason for the column once, and nowhere else', () => {
    const { container } = renderIntake(intakeProps({ goalLocked: true }));
    const spoken = screen.getAllByText(AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY);
    expect(spoken).toHaveLength(1);
    expect(container.querySelectorAll(`#${LOCKED_REASON_ID}`)).toHaveLength(1);
    expect(
      window.document.getElementById(LOCKED_REASON_ID)?.textContent,
    ).toBe(AGENT_GOAL_LOCKED_BY_LIVE_RUN_COPY);
  });

  it('points the locked goal field at the sentence, keeping the references it already had', () => {
    renderIntake(intakeProps({ goalLocked: true }));
    const goal = window.document.getElementById('agent-run-goal');
    expect(goal, 'the goal field did not render').not.toBeNull();
    // A space-joined list, never a single id: asserting `toBe` here would
    // silently pass the day a second reference is added and dropped.
    const ids = (goal!.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids).toContain(LOCKED_REASON_ID);
    for (const id of ids) {
      expect(window.document.getElementById(id), `dangling describedby: ${id}`).not.toBeNull();
    }
  });

  /*
    OAS M6 (decision 18) — the pace replaced the Plan Mode checkbox as the
    tempo control the lock makes inert. Its three radios go disabled under the
    lock, and the goal field they sit beside is the one that names the reason.
  */
  it('makes the pace inert under the lock, beside the goal field that names the reason', () => {
    renderIntake(
      intakeProps({
        goalLocked: true,
        oneIntake: {
          admissionFailed: false,
          availability: { providerLabel: null, sourceDocumentName: null, unavailableReason: null },
          canMakeIt: false,
          entry: 'autopilot-task',
          makeIt: vi.fn(),
          outputLine: 'Output line',
          pace: 'dont-stop',
          proofRule: 'task',
          regionMarked: false,
          run: { kind: 'idle' },
          setPace: vi.fn(),
          startAnother: vi.fn(),
          stepsAdmitted: false,
          stop: vi.fn(),
          submitting: false,
        },
      }),
    );
    const radios = [...window.document.querySelectorAll<HTMLInputElement>('[data-agent-run-pace]')];
    expect(radios.map((radio) => radio.dataset['agentRunPace'])).toEqual(['dont-stop', 'plan', 'review']);
    for (const radio of radios) expect(radio.disabled).toBe(true);
    const goal = window.document.getElementById('agent-run-goal');
    expect((goal!.getAttribute('aria-describedby') ?? '').split(' ')).toContain(LOCKED_REASON_ID);
  });
});

/**
 * R6-H item 2 — the Prepare refusal, and the id its button names.
 *
 * `AgentRunPrepareGuidance` used to render the reason only when
 * `runSourceReady`, which is the exact condition under which the
 * connection-outage arm of `prepareReason` does NOT fire. The one published
 * sentence for an unready run source had therefore never been on screen, and
 * the button's `aria-describedby` resolved to a paragraph the render condition
 * suppressed. The gate is now "is this already described somewhere else", so
 * every reference resolves to an element that is actually in the document.
 */
describe('the disabled Prepare action states its reason exactly once', () => {
  const PREPARE_REASON_OPENAI =
    'Connect OpenAI before preparing a preview, or switch the run source to the local planner.';

  function prepareButton(): HTMLElement {
    const button = window.document.querySelector<HTMLElement>(
      '[data-agent-run-primary-action="true"]',
    );
    expect(button, 'the Prepare action did not render').not.toBeNull();
    return button!;
  }

  it('prints the BYO-key refusal and resolves the button’s description to it', () => {
    renderIntake(intakeProps({
      companionReady: false,
      prepareReason: PREPARE_REASON_OPENAI,
    }));
    expect(
      window.document.getElementById('agent-run-prepare-reason')?.textContent,
    ).toBe(PREPARE_REASON_OPENAI);
    const describedBy = prepareButton().getAttribute('aria-describedby');
    expect(describedBy).toBe('agent-run-prepare-reason');
    expect(window.document.getElementById(describedBy!)).not.toBeNull();
  });

  it('names the provider the run source actually reaches, not a fixed vendor', () => {
    renderIntake(intakeProps({
      companionReady: false,
      prepareReason: PREPARE_REASON_OPENAI,
    }));
    const reason = window.document.getElementById('agent-run-prepare-reason');
    expect(reason?.textContent).toContain('OpenAI');
    expect(reason?.textContent).not.toContain('Gemini');
  });

  it('defers to the connection banner on the Gemini companion outage, saying it once', () => {
    render(
      <AgentRunCoreContext.Provider value={{ ...core, activeRunSource: 'gemini' }}>
        <AgentRunIntakeRegion
          {...intakeProps({
            companionReady: false,
            prepareReason:
              'Connect Google Gemini before preparing a preview, or switch the run source to the local planner.',
            runSourceChoice: 'gemini',
            runSourceLive: 'gemini',
          })}
        />
      </AgentRunCoreContext.Provider>,
    );
    // Exactly one sentence: the banner owns this state, so the guidance
    // paragraph must not duplicate it.
    expect(window.document.getElementById('agent-run-prepare-reason')).toBeNull();
    expect(prepareButton().getAttribute('aria-describedby')).toBe(
      'agent-run-connection-status',
    );
  });
});

/**
 * OAS M6 (root's decision 18 review, finding 2) — the first screen.
 *
 * The DOM order IS the gesture: prompt, Mark and Steps beside it, the pace,
 * the one seat, the one blocker line and the disclosure directly under the
 * seat, then Look, then everything secondary. Root's browser review found the
 * prompt under two policy cards and a tab pair, the seat and its affordances
 * below the fold, and the blocker three screens from the seat under a section
 * titled "Autopilot"; this pins the order that review asked for, on a real
 * render with every element present so no comparison can pass vacuously.
 */
describe('the first screen (OAS M6)', () => {
  const idleKeylessCore: AgentRunCoreV1 = { ...core, activeRunSource: 'local-planner' };

  function firstScreenIntake(
    overrides: Partial<NonNullable<AgentRunIntakeRegionProps['oneIntake']>> = {},
  ): NonNullable<AgentRunIntakeRegionProps['oneIntake']> {
    return {
      admissionFailed: false,
      availability: {
        providerLabel: null,
        sourceDocumentName: 'Portrait',
        unavailableReason: 'Choose a configured model before pressing Make It.',
      },
      canMakeIt: false,
      entry: 'autopilot-task',
      makeIt: vi.fn(),
      markRegion: vi.fn(),
      openSteps: vi.fn(),
      outputLine: 'Output line',
      pace: 'dont-stop',
      proofRule: 'task',
      regionMarked: false,
      run: { kind: 'idle' },
      setPace: vi.fn(),
      startAnother: vi.fn(),
      stepsAdmitted: false,
      stop: vi.fn(),
      submitting: false,
      ...overrides,
    };
  }

  function renderFirstScreen(oneIntake = firstScreenIntake()) {
    return render(
      <AgentRunCoreContext.Provider value={idleKeylessCore}>
        <AgentRunIntakeRegion
          {...intakeProps({
            canPrepare: true,
            draftRunSource: 'local-planner',
            goal: '',
            lookAvailable: true,
            lookDocumentOpen: true,
            oneIntake,
            runSourceChoice: 'local-planner',
            runSourceLive: 'local-planner',
          })}
        />
      </AgentRunCoreContext.Provider>,
    );
  }

  /** Every named element, in document order, or a named failure for the one that is missing. */
  function documentOrder(container: HTMLElement, selectors: readonly (readonly [string, string])[]): string[] {
    const found = selectors.map(([name, selector]) => {
      const node = container.querySelector<HTMLElement>(selector);
      expect(node, `${name} (${selector}) did not render`).not.toBeNull();
      return [name, node!] as const;
    });
    return [...found]
      .sort(([, a], [, b]) =>
        a === b ? 0 : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
      )
      .map(([name]) => name);
  }

  it('reads prompt → Mark → Steps → pace → seat → blocker → disclosure → Look → run source → starters', () => {
    const { container } = renderFirstScreen();
    expect(
      documentOrder(container, [
        ['prompt', '#agent-run-goal'],
        ['mark', '[data-agent-intake-affordance="mark"]'],
        ['steps', '[data-agent-intake-affordance="steps"]'],
        ['pace', '[data-testid="agent-run-intake-pace"]'],
        ['seat', '[data-agent-run-primary-action="true"]'],
        ['blocker', '[data-autopilot-panel="true"] [role="status"]'],
        ['disclosure', '[data-autopilot-panel="true"] details'],
        ['look', '[data-agent-look-door="true"]'],
        ['run-source', '[data-testid="agent-run-source-selector"]'],
        ['starters', '[data-testid="agent-run-goal-help"]'],
      ]),
    ).toEqual([
      'prompt',
      'mark',
      'steps',
      'pace',
      'seat',
      'blocker',
      'disclosure',
      'look',
      'run-source',
      'starters',
    ]);
  });

  it('keeps the same order under the reviewed positions, where the seat is Prepare Exact Preview', () => {
    const { container } = renderFirstScreen(
      firstScreenIntake({
        availability: { providerLabel: null, sourceDocumentName: 'Portrait', unavailableReason: null },
        entry: 'reviewed-run',
        pace: 'plan',
        proofRule: 'each-mutation',
      }),
    );
    const seat = container.querySelector('[data-agent-run-primary-action="true"]');
    expect(seat?.textContent).toContain('Prepare Exact Preview');
    expect(
      documentOrder(container, [
        ['prompt', '#agent-run-goal'],
        ['pace', '[data-testid="agent-run-intake-pace"]'],
        ['seat', '[data-agent-run-primary-action="true"]'],
        ['disclosure', '[data-autopilot-panel="true"] details'],
        ['look', '[data-agent-look-door="true"]'],
        ['run-source', '[data-testid="agent-run-source-selector"]'],
      ]),
    ).toEqual(['prompt', 'pace', 'seat', 'disclosure', 'look', 'run-source']);
  });

  /*
   * OAS M6 (root's review, finding 6) — weight. The seat is the only
   * primary-styled control on the first screen; Look, Run source, Local
   * Reference Descriptions and Starters are one visual weight below it (12 px
   * secondary), and none of them is a second wide button under Make It.
   */
  it('gives the seat alone the primary weight, and the rest one weight below', () => {
    const { container } = renderFirstScreen(firstScreenIntake({ canMakeIt: true }));
    const primaryStyled = [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
      (button) => button.className.includes('bg-action'),
    );
    expect(primaryStyled.map((button) => button.textContent?.trim())).toEqual(['Make It']);
    const look = container.querySelector<HTMLElement>('[data-agent-look-door="true"]')!;
    expect(look.className).not.toContain('w-full');
    expect(look.className).not.toContain('bg-action');
    expect(look.className).toContain('text-secondary');
    // Local Reference Descriptions is mocked to null in this file; its summary
    // weight is pinned in `AgentBriefAttachmentStrip.test.tsx`.
    const secondaryTitles = [
      container.querySelector('[data-testid="agent-run-source-disclosure"] summary span span'),
      container.querySelector('[data-testid="agent-run-goal-help"] summary span span'),
    ];
    for (const title of secondaryTitles) {
      expect(title, 'a secondary disclosure title did not render').toBeTruthy();
      expect(title!.className).toContain('text-[12px]');
      expect(title!.className).toContain('text-secondary');
      expect(title!.className).not.toContain('text-primary');
    }
  });

  /*
   * OAS M6 (decision 18) / ADR 0070 decision 6 — the pace IS the exit while
   * an Instant window is live, so the live run's lock must not reach it. The
   * browser found this (jsdom never gets a window live): every pace radio was
   * disabled under `goalLocked`, and the exit was one press away from nobody.
   * "Don't stop" and "Review each edit" stay live; only "Review the plan,
   * then run" is inert, because arming ADR 0013 mid-run is the one change a
   * live run may not take.
   */
  it('keeps the pace operable as the exit while an Instant window is live, plan excepted', () => {
    render(
      <AgentRunCoreContext.Provider value={idleKeylessCore}>
        <AgentRunIntakeRegion
          {...intakeProps({
            draftRunSource: 'local-planner',
            goal: 'brighten the sky',
            goalLocked: true,
            oneIntake: firstScreenIntake({
              availability: { providerLabel: null, sourceDocumentName: 'Portrait', unavailableReason: null },
              entry: 'instant-run',
              instant: { admitting: false, refusal: null, windowLive: true },
            }),
            runSourceChoice: 'local-planner',
            runSourceLive: 'local-planner',
          })}
        />
      </AgentRunCoreContext.Provider>,
    );
    const radio = (pace: string) =>
      window.document.querySelector<HTMLInputElement>(`[data-agent-run-pace="${pace}"]`)!;
    expect(radio('review').disabled).toBe(false);
    expect(radio('dont-stop').disabled).toBe(false);
    expect(radio('plan').disabled).toBe(true);
    // The goal itself is still locked: only the exit is exempt.
    expect(window.document.getElementById('agent-run-goal')?.hasAttribute('readonly')).toBe(true);
  });

  it('asks about tempo once, and titles no section "Autopilot"', () => {
    const { container } = renderFirstScreen();
    expect(container.querySelectorAll('[data-testid="agent-run-intake-pace"]')).toHaveLength(1);
    expect(container.querySelector('[data-testid="agent-instant-posture"]')).toBeNull();
    expect(container.querySelector('[data-testid="agent-run-plan-mode-toggle"]')).toBeNull();
    for (const heading of container.querySelectorAll('h1, h2, h3, h4, summary'))
      expect(heading.textContent?.trim()).not.toBe('Autopilot');
    // ONE blocker line, under the seat, with no second warning anywhere.
    expect(screen.getAllByText('Choose a configured model before pressing Make It.')).toHaveLength(1);
  });

  it('renders Pace as three equal native-radio targets and keeps the full pace names available', () => {
    const { container } = renderFirstScreen();
    const segments = container.querySelector('[data-agent-run-pace-segments="true"]');
    expect(segments).not.toBeNull();
    expect(segments!.className).toContain('grid-cols-3');
    const labels = [...segments!.querySelectorAll('label')];
    expect(labels).toHaveLength(3);
    for (const label of labels) {
      expect(label.className).toContain('min-h-12');
      expect(label.querySelector('input[type="radio"]')).not.toBeNull();
    }
    const plan = AGENT_INTAKE_PACE_CHOICES_V1.find(choice => choice.pace === 'plan')!;
    expect(screen.getByLabelText(plan.label)).toBeTruthy();
    expect(screen.getByText(plan.visibleLabel).getAttribute('aria-hidden')).toBe('true');
  });
});

/**
 * CR6 — the Look door.
 *
 * The two things worth pinning here are exactly the two that a byte gate and a
 * behavioural test both miss: WHERE the control renders (after the primary
 * action, never above it — cr4 Half A's 245 px posture control pushed the goal
 * under the fold and broke the landed first-screen pin), and WHEN it renders at
 * all (absent, not disabled, until the seat is proven keyless).
 */
describe('the CR6 Look door', () => {
  const keylessCore: AgentRunCoreV1 = { ...core, activeRunSource: 'local-planner' };

  function renderKeyless(overrides: Partial<AgentRunIntakeRegionProps> = {}) {
    return render(
      <AgentRunCoreContext.Provider value={keylessCore}>
        <AgentRunIntakeRegion
          {...intakeProps({
            draftRunSource: 'local-planner',
            lookAvailable: true,
            lookDocumentOpen: true,
            runSourceChoice: 'local-planner',
            runSourceLive: 'local-planner',
            ...overrides,
          })}
        />
      </AgentRunCoreContext.Provider>,
    );
  }

  it('is absent on every seat that is not proven keyless', () => {
    renderIntake(intakeProps());
    expect(screen.queryByTestId('agent-look-door')).toBeNull();
    cleanup();
    renderKeyless({ lookAvailable: false });
    expect(screen.queryByTestId('agent-look-door')).toBeNull();
  });

  it('renders after the primary action and before the run source', () => {
    const { container } = renderKeyless();
    const order = [...container.querySelectorAll<HTMLElement>(
      '[data-agent-run-primary-action="true"], [data-agent-look-door="true"], [data-testid="agent-run-source-selector"]',
    )];
    const roles = order.map((node) => (node.dataset.agentLookDoor ? 'look' : node.dataset.agentRunPrimaryAction ? 'primary' : 'run-source'));
    // All three are on screen, so the ordering below cannot pass vacuously.
    expect(roles).toEqual(['primary', 'look', 'run-source']);
  });

  it('is absent once a goal has been typed, a run is live, or the goal is locked', () => {
    renderKeyless({ goal: 'warm this up' });
    expect(screen.queryByTestId('agent-look-door')).toBeNull();
    cleanup();
    renderKeyless({ goalLocked: true });
    expect(screen.queryByTestId('agent-look-door')).toBeNull();
    cleanup();
    render(
      <AgentRunCoreContext.Provider value={{ ...keylessCore, stage: 'executing' }}>
        <AgentRunIntakeRegion {...intakeProps({ draftRunSource: 'local-planner', lookAvailable: true, lookDocumentOpen: true })} />
      </AgentRunCoreContext.Provider>,
    );
    expect(screen.queryByTestId('agent-look-door')).toBeNull();
  });

  /**
   * UX9 G12 — the explanation is visible and described, never a `title`.
   *
   * A `title` reaches neither a touch pointer nor most assistive technology,
   * so the sentence is a rendered line that `aria-describedby` points at. The
   * "what it does" sentence and the "why it is refused" reason are separate
   * descriptions, and an open document must not take the first one away.
   */
  it('explains itself visibly, and refuses with a reason when no document is open', () => {
    renderKeyless({ lookDocumentOpen: false });
    const door = screen.getByTestId('agent-look-door');
    expect(door.hasAttribute('disabled')).toBe(true);
    expect(door.hasAttribute('title')).toBe(false);
    const described = (door.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    const texts = described.map((id) => window.document.getElementById(id)?.textContent);
    expect(texts).toContain(AGENT_LOOK_TOOLTIP_COPY);
    expect(texts).toContain(AGENT_LOOK_NO_DOCUMENT_COPY);
    // Visible, not `sr-only`: a sighted touch user reads the same sentence.
    const explanation = screen.getByText(AGENT_LOOK_TOOLTIP_COPY);
    expect(explanation.className).not.toContain('sr-only');
    expect(described).toContain(explanation.id);
  });

  it('keeps the visible explanation when a document is open and the door can run', () => {
    renderKeyless({ lookDocumentOpen: true });
    const door = screen.getByTestId('agent-look-door');
    expect(door.hasAttribute('disabled')).toBe(false);
    expect(door.hasAttribute('title')).toBe(false);
    const described = (door.getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean);
    const explanation = screen.getByText(AGENT_LOOK_TOOLTIP_COPY);
    expect(described).toEqual([explanation.id]);
    expect(screen.queryByText(AGENT_LOOK_NO_DOCUMENT_COPY)).toBeNull();
  });

  it('fetches nothing until the button is pressed, then exactly one scheduled import', () => {
    renderKeyless();
    expect(lookEntry.schedule).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('agent-look-door'));
    expect(lookEntry.schedule).toHaveBeenCalledTimes(1);
    // A second press while the first is in flight does not schedule again.
    fireEvent.click(screen.getByTestId('agent-look-door'));
    expect(lookEntry.schedule).toHaveBeenCalledTimes(1);
  });

  it('renders the local unavailable sentence for a rejected import, not an error boundary', async () => {
    lookEntry.resolveWith.mockReturnValue(null);
    renderKeyless();
    fireEvent.click(screen.getByTestId('agent-look-door'));
    await screen.findByTestId('agent-look-unavailable');
    expect(screen.getByTestId('agent-look-unavailable').textContent).toBe(AGENT_LOOK_UNAVAILABLE_COPY);
  });

  it('mounts the loaded host and hands focus back to the button when it is dismissed', async () => {
    lookEntry.resolveWith.mockReturnValue({ AgentLookHost: ({ onDismiss }: { onDismiss: () => void }) => (
      <button data-testid="look-host" onClick={onDismiss} type="button">host</button>
    ) });
    renderKeyless();
    fireEvent.click(screen.getByTestId('agent-look-door'));
    const host = await screen.findByTestId('look-host');
    fireEvent.click(host);
    await waitFor(() => { expect(screen.getByTestId('agent-look-door')).toBeTruthy(); });
    /*
      Focus, not merely presence. The host and the button are two branches of
      one ternary, so a `focus()` called beside `setModule(null)` runs while the
      button is still unmounted and its ref is null — the operator is left on
      `document.body`. A real browser caught that at 390 x 420
      (`tests/e2e/touch-agent-run.browser.spec.ts`, "Cancel hands focus back");
      the presence-only assertion above passed straight through it.
    */
    await waitFor(() => {
      expect(window.document.activeElement).toBe(screen.getByTestId('agent-look-door'));
    });
  });
});

/*
 * ── OAS M4 (ADR 0088, root's decisions 9 and 16) — the one seat, per rung ────
 *
 * The dispatcher's proof, at the place a person actually presses. Each case
 * builds ONE intake state, reads the label the one seat took for the rung that
 * state derives, presses it, and names which entry it reached. There is exactly
 * one `data-agent-run-primary-action` element in every case — the thing that
 * would go wrong if a rung grew its own button is the thing this counts.
 */
describe('the one intake seat dispatches by the derived rung', () => {
  function oneIntake(
    overrides: Partial<NonNullable<AgentRunIntakeRegionProps['oneIntake']>> = {},
  ): NonNullable<AgentRunIntakeRegionProps['oneIntake']> {
    return {
      admissionFailed: false,
      availability: {
        providerLabel: 'Configured model',
        sourceDocumentName: 'Portrait',
        unavailableReason: null,
      },
      canMakeIt: true,
      entry: 'autopilot-task',
      makeIt: vi.fn(),
      outputLine: 'Output line',
      pace: 'dont-stop',
      proofRule: 'task',
      regionMarked: false,
      run: { kind: 'idle' },
      setPace: vi.fn(),
      startAnother: vi.fn(),
      stepsAdmitted: false,
      stop: vi.fn(),
      submitting: false,
      ...overrides,
    };
  }

  const seat = (container: HTMLElement) => {
    const seats = container.querySelectorAll<HTMLButtonElement>(
      '[data-agent-run-primary-action]',
    );
    expect(seats.length).toBe(1);
    return seats[0]!;
  };

  it.each(['task', 'marked-region', 'checked-local'] as const)(
    'mints through the one site under %s: the seat is Make It',
    (proofRule) => {
      const makeIt = vi.fn();
      const prepareFromButton = vi.fn();
      const { container } = renderIntake(
        intakeProps({
          canPrepare: true,
          oneIntake: oneIntake({ makeIt, proofRule }),
          prepareFromButton,
        }),
      );
      const action = seat(container);
      expect(action.textContent).toContain('Make It');
      fireEvent.click(action);
      expect(makeIt).toHaveBeenCalledOnce();
      // Nothing about the reviewed tempo was reached.
      expect(prepareFromButton).not.toHaveBeenCalled();
    },
  );

  it('keeps the task pace composer chord inert while Continue is offered', () => {
    const makeIt = vi.fn();
    const prepareFromButton = vi.fn();
    const run = vi.fn(async () => undefined);
    renderIntake(
      intakeProps({
        canPrepare: true,
        canRun: true,
        continuationActionAvailable: true,
        goal: 'Continue improving the photo.',
        oneIntake: oneIntake({ makeIt, pace: 'dont-stop', proofRule: 'task' }),
        prepareFromButton,
        run,
      }),
    );
    expect(screen.queryByRole('button', { name: 'Make It' })).toBeNull();
    const goal = screen.getByRole('textbox', { name: 'Agent Run goal' });
    fireEvent.keyDown(goal, { code: 'Enter', key: 'Enter', metaKey: true });
    fireEvent.keyDown(goal, { code: 'Enter', ctrlKey: true, key: 'Enter' });
    expect(makeIt).not.toHaveBeenCalled();
    expect(prepareFromButton).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
  });

  it('leaves the reviewed tempo verbatim under each-mutation', () => {
    const makeIt = vi.fn();
    const prepareFromButton = vi.fn();
    const { container } = renderIntake(
      intakeProps({
        canPrepare: true,
        oneIntake: oneIntake({ entry: 'reviewed-run', makeIt, pace: 'review', proofRule: 'each-mutation' }),
        prepareFromButton,
      }),
    );
    const action = seat(container);
    // Decision 16: no label, gesture or assertion of the reviewed flow changes.
    expect(action.textContent).toContain('Prepare Exact Preview');
    fireEvent.click(action);
    expect(prepareFromButton).toHaveBeenCalledOnce();
    expect(makeIt).not.toHaveBeenCalled();
  });

  it('refuses the gesture rather than hiding it when the intake is blocked', () => {
    const makeIt = vi.fn();
    const { container } = renderIntake(
      intakeProps({
        oneIntake: oneIntake({ canMakeIt: false, makeIt }),
      }),
    );
    const action = seat(container);
    expect(action.disabled).toBe(true);
    fireEvent.click(action);
    expect(makeIt).not.toHaveBeenCalled();
  });

  it('passes a root-derived local prerequisite route through without invoking Make It', () => {
    const makeIt = vi.fn();
    const open = vi.fn();
    renderIntake(
      intakeProps({
        oneIntake: oneIntake({
          availability: {
            providerLabel: null,
            sourceDocumentName: 'Portrait',
            unavailableReason: 'Add this document to a Library project before starting an on-device run.',
          },
          canMakeIt: false,
          makeIt,
          prerequisiteAction: { kind: 'project', onOpen: open },
        }),
        prepareReason: 'Open or create a document before preparing an Agent Run preview.',
      }),
    );
    const action = screen.getByRole('button', {
      name: AUTOPILOT_PREREQUISITE_ACTION_COPY.project,
    });
    const makeItButton = screen.getByTestId('agent-run-make-it');
    expect(makeItButton.getAttribute('aria-describedby')).toContain(AUTOPILOT_BLOCKER_DESCRIPTION_ID);
    expect(action.compareDocumentPosition(makeItButton) & Node.DOCUMENT_POSITION_PRECEDING).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    expect(screen.getAllByText('Add this document to a Library project before starting an on-device run.')).toHaveLength(1);
    expect(document.getElementById('agent-run-prepare-reason')).toBeNull();
    fireEvent.click(action);
    expect(open).toHaveBeenCalledOnce();
    expect(makeIt).not.toHaveBeenCalled();
  });

  it('does not leave Make It pointing at a missing blocker after a terminal outcome', () => {
    renderIntake(intakeProps({ oneIntake: oneIntake({ availability: { providerLabel: null, sourceDocumentName: 'Portrait', unavailableReason: 'A local prerequisite is missing.' }, canMakeIt: false, prerequisiteAction: { kind: 'project', onOpen: vi.fn() }, run: { kind: 'terminal', outcome: 'failed', outputAvailable: false } }) }));
    expect(screen.getByTestId('agent-run-make-it').getAttribute('aria-describedby')).not.toContain(AUTOPILOT_BLOCKER_DESCRIPTION_ID);
    expect(document.getElementById(AUTOPILOT_BLOCKER_DESCRIPTION_ID)).toBeNull();
  });

  it('offers Mark and Steps beside the prompt, and says when a region is marked', () => {
    const markRegion = vi.fn();
    const openSteps = vi.fn();
    const { container } = renderIntake(
      intakeProps({ oneIntake: oneIntake({ markRegion, openSteps }) }),
    );
    const mark = container.querySelector<HTMLButtonElement>(
      '[data-agent-intake-affordance="mark"]',
    );
    const steps = container.querySelector<HTMLButtonElement>(
      '[data-agent-intake-affordance="steps"]',
    );
    fireEvent.click(mark!);
    fireEvent.click(steps!);
    expect(markRegion).toHaveBeenCalledOnce();
    expect(openSteps).toHaveBeenCalledOnce();
    expect(mark!.dataset['agentIntakeMarked']).toBeUndefined();
    cleanup();
    const marked = renderIntake(
      intakeProps({
        oneIntake: oneIntake({ markRegion, proofRule: 'marked-region', regionMarked: true }),
      }),
    );
    expect(
      marked.container.querySelector<HTMLButtonElement>(
        '[data-agent-intake-affordance="mark"]',
      )!.dataset['agentIntakeMarked'],
    ).toBe('true');

    cleanup();
    const reviewedSteps = renderIntake(
      intakeProps({ oneIntake: oneIntake({ openSteps, stepsAdmitted: true }) }),
    );
    expect(
      reviewedSteps.container.querySelector<HTMLButtonElement>(
        '[data-agent-intake-affordance="steps"]',
      )?.textContent,
    ).toBe('Review Steps');
  });

  it('renders no intake seat at all on a surface that is not the one intake', () => {
    const { container } = renderIntake(intakeProps({ canPrepare: true }));
    // Absent `oneIntake` is the honest "not the one Agent Run intake": the
    // reviewed control is exactly the one that was always here.
    expect(
      container.querySelector('[data-agent-one-intake]'),
    ).toBeNull();
    expect(seat(container).textContent).toContain('Prepare Exact Preview');
  });
});
