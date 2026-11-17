// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PROJECT_AUTOMATION_LOCAL_COPY } from './projectAutomationWorkspaceCopy';
import type { AiTreatmentCanaryResult } from '@/lib/automation/project/aiTreatmentCanary';
import {
  createAiTreatmentPlanArtifact,
  type AiTreatmentPlanArtifact,
} from '@/lib/automation/project/aiTreatmentPlan';
import type { LibraryProject } from '@/lib/library/types';
import type {
  ProjectAutomationSubmission,
  ProjectAutomationJobReceipt,
} from './projectAutomationModel';

const childMocks = vi.hoisted(() => ({
  adaptiveProps: null as Record<string, unknown> | null,
  aiProps: null as Record<string, unknown> | null,
  intentProps: null as Record<string, unknown> | null,
  projects: [] as LibraryProject[],
}));

const executionGateMock = vi.hoisted(() => ({
  assertAvailable: vi.fn(),
  getCapability: vi.fn(() => ({ available: true as const, mode: 'test-fifo' as const })),
}));

vi.mock('@/state/libraryStore', () => ({
  useLibraryStore: (selector: (state: { projects: LibraryProject[] }) => unknown) =>
    selector({ projects: childMocks.projects }),
}));
vi.mock('@/lib/automation/recipe/executionGate', () => ({
  automationExecutionGate: executionGateMock,
}));
vi.mock('@/automationRuntime/useAutomationRuntime', () => ({
  useAutomationRuntime: () => ({}),
}));
vi.mock('@/lib/automation/agent/local/agentLocalRegionHandoff', () => ({
  consumeAgentLocalRegionHandoffV1: vi.fn(),
  peekAgentLocalRegionHandoffV1: vi.fn(() => null),
}));
vi.mock('@/ui/automation/jobs/AutomationCurrentRun', () => ({
  AutomationCurrentRun: () => null,
}));

vi.mock('@/ui/automation/aiTreatment/AiTreatmentWorkspace', () => ({
  AiTreatmentWorkspace: (props: Record<string, unknown>) => {
    childMocks.aiProps = props;
    const [approvalError, setApprovalError] = useState<string | null>(null);
    const [approving, setApproving] = useState(false);
    const onApprove = props.onApprove;
    const onUseRecipe = props.onUseRecipe;
    const onUseFullProjectRequest = props.onUseFullProjectRequest;
    const onReturnToProject = props.onReturnToProject;
    return createElement(
      'section',
      { 'data-testid': 'mock-ai-treatment' },
      createElement('p', null, props.active === false ? 'AI hidden' : 'AI active'),
      createElement(
        'button',
        { onClick: () => typeof onUseRecipe === 'function' && onUseRecipe(), type: 'button' },
        'Use Recipe',
      ),
      createElement(
        'button',
        { onClick: () => typeof onUseFullProjectRequest === 'function' && onUseFullProjectRequest(), type: 'button' },
        'Use Full Project Request',
      ),
      createElement(
        'button',
        { onClick: () => typeof onReturnToProject === 'function' && onReturnToProject(), type: 'button' },
        'Return to Project',
      ),
      createElement(
        'button',
        {
          disabled: approving,
          onClick: () => {
            if (typeof onApprove !== 'function' || approving) return;
            setApproving(true);
            setApprovalError(null);
            void Promise.resolve()
              .then(() => onApprove(aiArtifact, aiCanary, aiContext))
              .catch((error: unknown) => {
                setApprovalError(error instanceof Error ? error.message : 'Approval failed.');
              })
              .finally(() => setApproving(false));
          },
          type: 'button',
        },
        approving ? 'Queueing…' : 'Approve AI Treatment',
      ),
      approvalError ? createElement('p', { role: 'alert' }, approvalError) : null,
    );
  },
}));

vi.mock('@/ui/automation/projectMission/FullProjectRequestWorkspace', () => ({
  FullProjectRequestWorkspace: (props: Record<string, unknown>) => {
    childMocks.intentProps = props;
    const onBack = props.onBack;
    const onLocalWorkChange = props.onLocalWorkChange;
    return createElement(
      'section',
      { 'data-testid': 'mock-project-intent' },
      createElement('p', null, props.active === false ? 'Intent hidden' : 'Intent active'),
      createElement(
        'button',
        { onClick: () => typeof onLocalWorkChange === 'function' && onLocalWorkChange(true), type: 'button' },
        'Make Intent Dirty',
      ),
      createElement(
        'button',
        { onClick: () => typeof onBack === 'function' && onBack(), type: 'button' },
        'Back to AI Treatment',
      ),
    );
  },
}));

vi.mock('@/ui/automation/jobs/AdaptiveBatchWorkspace', () => ({
  AdaptiveBatchWorkspace: (props: Record<string, unknown>) => {
    childMocks.adaptiveProps = props;
    const [approvalPending, setApprovalPending] = useState(false);
    const onApprovalStart = props.onApprovalStart;
    const onApprove = props.onApprove;
    return createElement(
      'section',
      { 'data-testid': 'mock-adaptive' },
      createElement(
        'button',
        {
          disabled: approvalPending,
          onClick: () => {
            if (typeof onApprovalStart === 'function' && onApprovalStart()) setApprovalPending(true);
          },
          type: 'button',
        },
        'Seal Adaptive Approval',
      ),
      createElement(
        'button',
        {
          disabled: approvalPending,
          onClick: () => {
            if (typeof onApprove !== 'function') return;
            void onApprove({} as ProjectAutomationSubmission);
          },
          type: 'button',
        },
        'Submit Adaptive Approval',
      ),
      createElement('button', { disabled: approvalPending, type: 'button' }, 'Adaptive Target Configuration'),
    );
  },
}));

vi.mock('@/ui/primitives/ConfirmDialog', () => ({
  ConfirmDialog: (props: {
    body: string;
    cancelLabel: string;
    confirmLabel: string;
    onConfirm: () => void | Promise<void>;
    onOpenChange: (open: boolean) => void;
    open: boolean;
    title: string;
  }) => {
    if (!props.open) return null;
    return createElement(
      'div',
      { role: 'alertdialog' },
      createElement('h2', null, props.title),
      createElement('p', null, props.body),
      createElement(
        'button',
        { onClick: () => props.onOpenChange(false), type: 'button' },
        props.cancelLabel,
      ),
      createElement(
        'button',
        {
          onClick: () => {
            void Promise.resolve(props.onConfirm()).then(() => props.onOpenChange(false));
          },
          type: 'button',
        },
        props.confirmLabel,
      ),
    );
  },
}));

import { ProjectAutomationWorkspace } from './ProjectAutomationWorkspace';

const project: LibraryProject = {
  id: 'project-mounted-lifecycle',
  name: 'Mounted lifecycle project',
  createdAt: 1,
  updatedAt: 2,
  documents: [
    {
      id: 'document-mounted-lifecycle',
      title: 'source.png',
      width: 100,
      height: 100,
      layerCount: 1,
      thumbnail: 'data:image/png;base64,AA==',
      source: { kind: 'snapshot', tileDocumentId: 'tile-mounted-lifecycle' },
      addedAt: 1,
    },
  ],
};

const receipt: ProjectAutomationJobReceipt = {
  dedupeKey: 'dedupe-mounted-lifecycle',
  jobId: 'job-mounted-lifecycle',
  status: 'created',
  durableStatus: 'queued',
};

const aiArtifact: AiTreatmentPlanArtifact = createAiTreatmentPlanArtifact({
  goal: 'Apply a bounded local treatment.',
  modelLabel: 'Local companion',
  projectId: project.id,
  projectUpdatedAt: project.updatedAt,
  providerLabel: 'Local companion',
  recipeSnapshot: {
    id: 'mounted-ai-treatment',
    name: 'Mounted AI Treatment',
    description: 'A bounded mounted test treatment.',
    loop: 'product-cleanup',
    tags: ['test'],
    steps: [
      { type: 'apply-photo-action', action: 'denoise' },
        { type: 'export', export: { fileSuffix: 'ai-treatment', format: 'png' } },
    ],
  },
  selectedProjectRefIds: [project.documents[0]!.id],
  toolCallSummaries: [{ command: 'run-recipe-json', stepCount: 2, tool: 'test' }],
});

const aiCanary: AiTreatmentCanaryResult = {
  after: { dataUrl: 'data:image/png;base64,AA==', height: 1, sourceHeight: 1, sourceWidth: 1, width: 1 },
  before: { dataUrl: 'data:image/png;base64,AA==', height: 1, sourceHeight: 1, sourceWidth: 1, width: 1 },
  document: {
    documentId: 'document-mounted-canary',
    documentRefId: project.documents[0]!.id,
    leaseId: 'lease-mounted-canary',
    sourceDocumentId: null,
    sourceTabId: 'source-tab-mounted-canary',
    tabId: 'tab-mounted-canary',
    title: 'source.png',
  },
  mutations: [],
  sourceWitness: null,
  steps: [],
};

const aiContext = {
  intentMode: 'describe-goal' as const,
  planSource: 'local-companion' as const,
  plannerRole: 'unknown' as const,
};

function renderWorkspace(onSubmit: (submission: ProjectAutomationSubmission) => Promise<ProjectAutomationJobReceipt>) {
  childMocks.projects = [project];
  const onClose = vi.fn();
  render(createElement(ProjectAutomationWorkspace, { onClose, onSubmit, projectId: project.id }));
  fireEvent.click(screen.getByRole('button', { name: PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning }));
  return { onClose };
}

function childCallback(name: string): (...args: unknown[]) => unknown {
  const callback = childMocks.aiProps?.[name];
  if (typeof callback !== 'function') throw new Error(`AI child callback ${name} was not mounted.`);
  return callback as unknown as (...args: unknown[]) => unknown;
}

function intentCallback(name: string): (...args: unknown[]) => unknown {
  const callback = childMocks.intentProps?.[name];
  if (typeof callback !== 'function') throw new Error(`Intent child callback ${name} was not mounted.`);
  return callback as unknown as (...args: unknown[]) => unknown;
}

function adaptiveCallback(name: string): (...args: unknown[]) => unknown {
  const callback = childMocks.adaptiveProps?.[name];
  if (typeof callback !== 'function') throw new Error(`Adaptive child callback ${name} was not mounted.`);
  return callback as unknown as (...args: unknown[]) => unknown;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });
  return { promise, reject, resolve };
}

afterEach(() => {
  cleanup();
  childMocks.adaptiveProps = null;
  childMocks.aiProps = null;
  childMocks.intentProps = null;
  childMocks.projects = [];
  vi.clearAllMocks();
});

describe('ProjectAutomationWorkspace mounted lifecycle', () => {
  it('keeps close, back, and adaptive configuration fenced during deferred approval sealing, then releases them after queue settlement', async () => {
    const submit = deferred<ProjectAutomationJobReceipt>();
    const onSubmit = vi.fn(() => submit.promise);
    renderWorkspace(onSubmit);

    act(() => childCallback('onUseRecipe')());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Adaptive Batch Treatment…' })).toBeTruthy());
    act(() => screen.getByRole('button', { name: 'Adaptive Batch Treatment…' }).click());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Seal Adaptive Approval' })).toBeTruthy());

    act(() => screen.getByRole('button', { name: 'Seal Adaptive Approval' }).click());
    expect((screen.getByRole('button', { name: 'Back to Recipe Plan' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByRole('button', { name: /close/i }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    expect((screen.getByRole('button', { name: 'Adaptive Target Configuration' }) as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      const approval = adaptiveCallback('onApprove');
      const pendingSubmission = approval({} as ProjectAutomationSubmission) as unknown as Promise<void>;
      await Promise.resolve();
      expect(onSubmit).toHaveBeenCalledTimes(1);
      submit.resolve(receipt);
      await pendingSubmission;
    });
    expect(await screen.findByRole('heading', { name: 'Batch Treatment Submitted' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /close/i }).every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);
  });

  it('releases the adaptive close fence after a failed submit so the operator can leave', async () => {
    const onSubmit = vi.fn(async () => { throw new Error('queue failed'); });
    renderWorkspace(onSubmit);
    act(() => childCallback('onUseRecipe')());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Adaptive Batch Treatment…' })).toBeTruthy());
    act(() => screen.getByRole('button', { name: 'Adaptive Batch Treatment…' }).click());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Seal Adaptive Approval' })).toBeTruthy());
    act(() => screen.getByRole('button', { name: 'Seal Adaptive Approval' }).click());
    await act(async () => {
      const pendingSubmission = adaptiveCallback('onApprove')({} as ProjectAutomationSubmission) as unknown as Promise<void>;
      await pendingSubmission.catch(() => undefined);
    });
    expect(screen.getAllByRole('button', { name: /close/i }).every((button) => !(button as HTMLButtonElement).disabled)).toBe(true);
    expect((screen.getByRole('button', { name: 'Back to Recipe Plan' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('retains dirty Project Intent on Back and requires an explicit discard for Return and Use Recipe', async () => {
    const onSubmit = vi.fn(async () => receipt);
    const { onClose } = renderWorkspace(onSubmit);
    act(() => childCallback('onUseFullProjectRequest')());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make Intent Dirty' })).toBeTruthy());
    act(() => intentCallback('onLocalWorkChange')(true));
    act(() => intentCallback('onBack')());
    expect(screen.getByTestId('mock-project-intent').textContent).toContain('Intent hidden');

    act(() => childCallback('onReturnToProject')());
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    act(() => screen.getByRole('button', { name: 'Keep Editing' }).click());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    act(() => childCallback('onUseRecipe')());
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    act(() => screen.getByRole('button', { name: /Discard Project Intent Work|Discard Local Work/ }).click());
    await waitFor(() => expect(screen.getByRole('heading', { name: '2. Recipe' })).toBeTruthy());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('combines local-region and Project Intent copy, and a cancelled AI approval is retryable without an implicit drop', async () => {
    const submit = deferred<ProjectAutomationJobReceipt>();
    const onSubmit = vi.fn(() => submit.promise);
    const { onClose } = renderWorkspace(onSubmit);
    const localCleanup = childMocks.aiProps?.onLocalCleanupStateChange;
    if (typeof localCleanup !== 'function') throw new Error('AI local cleanup callback was not mounted.');
    act(() => localCleanup({ active: true, busy: false, dirty: true, remotePreviewSuggestionAvailable: false, remoteSuggestionBusy: false }));
    act(() => childCallback('onUseFullProjectRequest')());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make Intent Dirty' })).toBeTruthy());
    act(() => intentCallback('onLocalWorkChange')(true));
    act(() => intentCallback('onBack')());
    act(() => childCallback('onUseRecipe')());
    expect(screen.getByRole('alertdialog').textContent).toContain('local Project Intent draft');
    expect(screen.getByRole('alertdialog').textContent).toContain('treatment regions');
    act(() => screen.getByRole('button', { name: 'Keep Editing' }).click());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();

    act(() => screen.getByRole('button', { name: 'Approve AI Treatment' }).click());
    await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy());
    expect((screen.getByRole('button', { name: 'Queueing…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(onSubmit).not.toHaveBeenCalled();
    act(() => screen.getByRole('button', { name: 'Keep Editing' }).click());
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve AI Treatment' })).toBeTruthy());
    expect((screen.getByRole('button', { name: 'Approve AI Treatment' }) as HTMLButtonElement).disabled).toBe(false);
    expect(onSubmit).not.toHaveBeenCalled();

    act(() => screen.getByRole('button', { name: 'Approve AI Treatment' }).click());
    await waitFor(() => expect(screen.getByRole('alertdialog')).toBeTruthy());
    expect((screen.getByRole('button', { name: 'Queueing…' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => screen.getByRole('button', { name: 'Discard Local Work' }).click());
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    submit.resolve(receipt);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Batch Treatment Submitted' })).toBeTruthy());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('clears a cancelled Queue Automation discard before Escape can reuse it as an implicit submit', async () => {
    const onSubmit = vi.fn(async () => receipt);
    const { onClose } = renderWorkspace(onSubmit);
    const localCleanup = childMocks.aiProps?.onLocalCleanupStateChange;
    if (typeof localCleanup !== 'function') throw new Error('AI local cleanup callback was not mounted.');
    act(() => localCleanup({ active: true, busy: false, dirty: true, remotePreviewSuggestionAvailable: false, remoteSuggestionBusy: false }));

    act(() => screen.getByRole('button', { name: 'Use Recipe' }).click());
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    act(() => screen.getByRole('button', { name: 'Discard Local Work' }).click());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Queue Automation' })).toBeTruthy());

    act(() => screen.getByRole('button', { name: 'Queue Automation' }).click());
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    act(() => screen.getByRole('button', { name: 'Keep Editing' }).click());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    act(() => screen.getByRole('button', { name: 'Discard Local Work' }).click());
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

it('opens on local recipes and selected scope before mounting provider planning', () => {
  childMocks.projects = [project];
  childMocks.aiProps = null;
  const onSubmit = vi.fn(async () => receipt);
  render(createElement(ProjectAutomationWorkspace, { onClose: vi.fn(), onSubmit, projectId: project.id }));
  expect(screen.getByRole('heading', { name: '2. Recipe' })).toBeTruthy();
  expect(screen.getByRole('button', { name: PROJECT_AUTOMATION_LOCAL_COPY.providerPlanning })).toBeTruthy();
  expect(screen.queryByTestId('mock-ai-treatment')).toBeNull();
  expect(childMocks.aiProps).toBeNull();
  expect(onSubmit).not.toHaveBeenCalled();
});
