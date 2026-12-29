import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import type { AiTreatmentCanaryResult } from '@/lib/automation/project/aiTreatmentCanary';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { LookPresetSnapshotV1 } from '@/lib/automation/project/lookPresetSnapshots';
import type { AutomationJobSubmission, AutomationJobSubmitResult } from '@/lib/automation/project/jobs/index';
import { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { projectAutomationPlanFingerprint, type ProjectAutomationSubmission } from '@/ui/automation/applyRecordedSteps/projectAutomationModel';
import { captureLookPresetSnapshotV1 } from '@/lib/automation/project/captureLookPresetSnapshot';
import { OP_PRESETS } from '@/engine/ops/presets';
import { captureSourceFileContentWitness } from '@/lib/automation/core/sourceFileWitness';
import { createProjectMissionScopeV1 } from '@/lib/automation/project/validateProjectMissionScope';

import {
  createCoordinatorHeartbeatTimer,
  preflightProjectBatchSources,
  queryOnlyReadPermission,
  runReviewedProjectAiTreatmentCanary,
  persistJobControlWithResumeLock,
  submitReviewedProjectBatch,
  type ProjectAiTreatmentCanaryDeps,
} from './AutomationJobCoordinatorProvider';
import { findProjectMethodAutoResumeBlocker, runtimeWhenExecutionAvailable } from './AutomationJobCoordinatorProvider';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { createRunPresence, DESKTOP_QUIT_ANSWERED_EVENT, DESKTOP_QUIT_WITHDRAWN_EVENT, runningHereProgress, runProgressTitle } from './AutomationJobCoordinatorProvider';
import { hasActiveAutomationJobInTab } from './automationJobCoordinatorStore';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/index';

function project(documents: LibraryProject['documents']): Pick<LibraryProject, 'documents'> {
  return { documents };
}

describe('preflightProjectBatchSources', () => {
  it('persists resume only after acquiring Web Locks and leaves a paused job unchanged when acquisition rejects', async () => {
    const rejectedGate = new AutomationExecutionGate({
      lockManager: { request: async () => { throw new Error('lock request rejected'); } },
    });
    const rejectedRequestControl = vi.fn(async () => 'resumed');

    await expect(persistJobControlWithResumeLock('resume', rejectedRequestControl, rejectedGate)).rejects.toMatchObject({
      code: 'cross_tab_coordination_unavailable',
      reason: 'web-locks-rejected',
    });
    expect(rejectedRequestControl).not.toHaveBeenCalled();
    expect(rejectedGate.getCapability()).toEqual({ available: false, reason: 'web-locks-rejected' });

    const grantedGate = new AutomationExecutionGate({
      lockManager: { request: async (_name, _options, callback) => callback() },
    });
    const normalRequestControl = vi.fn(async () => 'resumed');
    await expect(persistJobControlWithResumeLock('resume', normalRequestControl, grantedGate)).resolves.toBe('resumed');
    expect(normalRequestControl).toHaveBeenCalledTimes(1);
  });

  it('leaves pause and cancel controls usable without an execution lock', async () => {
    const unavailableGate = new AutomationExecutionGate({ lockManager: null });
    const persist = vi.fn(async () => 'updated');

    await expect(persistJobControlWithResumeLock('pause', persist, unavailableGate)).resolves.toBe('updated');
    await expect(persistJobControlWithResumeLock('cancel', persist, unavailableGate)).resolves.toBe('updated');
    expect(persist).toHaveBeenCalledTimes(2);
  });

  it('withholds the runtime from queued Jobs when execution coordination is unavailable', () => {
    const runtime = { id: 'runtime' };
    expect(runtimeWhenExecutionAvailable({ available: false, reason: 'web-locks-missing' }, runtime)).toBeNull();
    expect(runtimeWhenExecutionAvailable({ available: true, mode: 'web-locks' }, runtime)).toBe(runtime);
  });
  it('prompts only selected handle sources and accepts an available snapshot', async () => {
    const request = vi.fn(async () => true);
    await expect(preflightProjectBatchSources(project([
      { id: 'snapshot', title: 'saved.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-1' } },
      { id: 'handle', title: 'original.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle: {} as FileSystemFileHandle } },
    ]), ['snapshot'], request)).resolves.toEqual({});
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects a selected set when every handle or placeholder is unavailable', async () => {
    const request = vi.fn(async () => false);
    await expect(preflightProjectBatchSources(project([
      { id: 'handle', title: 'original.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle: {} as FileSystemFileHandle } },
      { id: 'remote', title: 'remote.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'placeholder', reason: 'remote-handle' } },
    ]), ['handle', 'remote'], request)).rejects.toThrow('None of the selected project documents are available');
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('checks multiple selected handles in document order instead of racing native prompts', async () => {
    const requested: FileSystemFileHandle[] = [];
    const first = { getFile: async () => new File(['first'], 'first.png') } as unknown as FileSystemFileHandle;
    const second = { getFile: async () => new File(['second'], 'second.png') } as unknown as FileSystemFileHandle;
    const witnesses = await preflightProjectBatchSources(project([
      { id: 'first', title: 'first.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle: first } },
      { id: 'second', title: 'second.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle: second } },
    ]), ['first', 'second'], async (handle) => {
      requested.push(handle);
      return handle === second;
    });
    expect(witnesses.second).toMatchObject({ kind: 'file-content-v2', byteLength: 6 });
    expect(requested).toEqual([first, second]);
  });

  it('query-only mode never requests handle permission and accepts granted handles', async () => {
    const request = vi.fn(async () => true);
    const queryPermission = vi.fn(async () => 'granted' as PermissionState);
    const handle = { getFile: async () => new File(['source'], 'source.png'), queryPermission, requestPermission: request } as unknown as FileSystemFileHandle;
    await expect(preflightProjectBatchSources(project([
      { id: 'handle', title: 'original.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle } },
    ]), ['handle'], request, { requestHandlePermission: false })).resolves.toMatchObject({ handle: { kind: 'file-content-v2', byteLength: 6 } });
    expect(queryPermission).toHaveBeenCalledTimes(1);
    expect(request).not.toHaveBeenCalled();
  });

  it('query-only mode rejects prompt-state handles without requesting permission', async () => {
    const request = vi.fn(async () => true);
    const handle = {
      queryPermission: vi.fn(async () => 'prompt' as PermissionState),
      requestPermission: request,
    } as unknown as FileSystemFileHandle;
    await expect(preflightProjectBatchSources(project([
      { id: 'handle', title: 'original.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle } },
    ]), ['handle'], request, { requestHandlePermission: false })).rejects.toThrow('None of the selected project documents are available');
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects a same-size, same-mtime canary source replacement before queueing', async () => {
    const reviewed = new File(['aaaa'], 'original.png', { lastModified: 42 });
    const replacement = new File(['bbbb'], 'original.png', { lastModified: 42 });
    const handle = { getFile: async () => replacement } as unknown as FileSystemFileHandle;
    await expect(preflightProjectBatchSources(project([
      { id: 'handle', title: 'original.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle } },
    ]), ['handle'], async () => true, {}, {
      documentRefId: 'handle',
      witness: await captureSourceFileContentWitness(reviewed),
    })).rejects.toThrow(/canary source changed/i);
  });

  it('captures an approved canary source once, verifies it, and persists that exact witness', async () => {
    const reviewed = new File(['approved'], 'original.png', { lastModified: 42 });
    const expected = await captureSourceFileContentWitness(reviewed);
    const reopened = new File(['approved'], 'original.png', { lastModified: 42 });
    const arrayBuffer = vi.spyOn(reopened, 'arrayBuffer');
    const handle = { getFile: async () => reopened } as unknown as FileSystemFileHandle;

    const witnesses = await preflightProjectBatchSources(project([
      { id: 'handle', title: 'original.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle } },
    ]), ['handle'], async () => true, {}, { documentRefId: 'handle', witness: expected });

    expect(arrayBuffer).toHaveBeenCalledTimes(1);
    expect(witnesses).toEqual({ handle: expected });
  });

  it('rejects forged or stale canary bindings before permission work', async () => {
    const request = vi.fn(async () => true);
    const handle = { getFile: async () => new File(['source'], 'source.png') } as unknown as FileSystemFileHandle;
    const documents: LibraryProject['documents'] = [
      { id: 'handle', title: 'original.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle } },
      { id: 'snapshot', title: 'saved.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-1' } },
    ];

    await expect(preflightProjectBatchSources(project(documents), ['handle'], request, {}, { documentRefId: 'handle' }))
      .rejects.toThrow('missing its source witness');
    await expect(preflightProjectBatchSources(project(documents), ['snapshot'], request, {}, {
      documentRefId: 'snapshot',
      witness: { kind: 'file-metadata-v1', byteLength: 6, lastModified: 1 },
    })).rejects.toThrow('no longer matches this project');
    await expect(preflightProjectBatchSources(project(documents), ['snapshot'], request, {}, { documentRefId: 'handle' }))
      .rejects.toThrow('not one of the selected project targets');
    expect(request).not.toHaveBeenCalled();
  });

  it('background resolver only accepts an already-granted handle and never prompts', async () => {
    const requestPermission = vi.fn(async () => 'granted' as PermissionState);
    const prompt = { queryPermission: vi.fn(async () => 'prompt' as PermissionState), requestPermission } as unknown as FileSystemFileHandle;
    const granted = { queryPermission: vi.fn(async () => 'granted' as PermissionState), requestPermission } as unknown as FileSystemFileHandle;
    expect(await queryOnlyReadPermission(prompt)).toBe(false);
    expect(await queryOnlyReadPermission(granted)).toBe(true);
    expect(requestPermission).not.toHaveBeenCalled();
  });
});

function handleBatchProject(handle: FileSystemFileHandle): LibraryProject {
  return {
    createdAt: 1,
    documents: [{
      addedAt: 1,
      height: 1,
      id: 'handle-document',
      layerCount: 1,
      source: { kind: 'handle', handle },
      thumbnail: null,
      title: 'Original image',
      width: 1,
    }],
    id: 'handle-project',
    name: 'Handle project',
    updatedAt: 10,
  };
}

function handleBatchSubmission(canarySource?: ProjectAutomationSubmission['canarySource']): ProjectAutomationSubmission {
  const base = {
    documentRefIds: ['handle-document'],
    projectId: 'handle-project',
    projectUpdatedAt: 10,
    recipe: {
    description: 'Apply a reviewed action.',
    id: 'handle-batch',
    loop: 'product-cleanup',
    name: 'Handle batch',
    steps: [{ action: 'denoise', type: 'apply-photo-action' }],
    tags: [],
    },
    variables: {},
    ...(canarySource ? { canarySource } : {}),
  } satisfies Pick<ProjectAutomationSubmission, 'documentRefIds' | 'projectId' | 'projectUpdatedAt' | 'recipe' | 'variables' | 'canarySource'>;
  const planFingerprint = projectAutomationPlanFingerprint(base);
  const dedupeKey = `project-enqueue-handlebatch--${planFingerprint}`;
  return { ...base, dedupeKey, idempotencyKey: dedupeKey, planFingerprint };
}

function createdSubmitResult(): AutomationJobSubmitResult {
  return { status: 'created', job: { id: 'job-1', status: 'queued' } as never };
}

function missionBatchProject(): LibraryProject {
  return {
    createdAt: 1,
    documents: [{
      addedAt: 1,
      flag: 'pick',
      height: 1,
      id: 'library-doc-ref-batch-test',
      layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-mission-batch' },
      thumbnail: 'data:image/png;base64,AA==',
      title: 'Mission batch image',
      width: 1,
    }],
    id: 'mission-batch-project',
    name: 'Mission batch project',
    updatedAt: 10,
  };
}

function missionBatchSubmission(current: LibraryProject): ProjectAutomationSubmission {
  const scope = createProjectMissionScopeV1(
    { match: 'all', predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }], order: 'project-order', take: null },
    'library-doc-ref-batch-test',
    current.documents,
  );
  const base = {
    documentRefIds: ['library-doc-ref-batch-test'],
    projectId: current.id,
    projectUpdatedAt: current.updatedAt,
    recipe: { description: 'Apply a reviewed AI action.', id: 'mission-batch', loop: 'product-cleanup' as const, name: 'Mission batch', steps: [{ action: 'denoise' as const, type: 'apply-photo-action' as const }, { export: { fileSuffix: 'ai-treatment', format: 'png' as const }, type: 'export' as const }], tags: ['ai-treatment'] },
    variables: {},
    canarySource: { documentRefId: 'library-doc-ref-batch-test' },
    plannerProvenance: { kind: 'ai-treatment-plan-v1' as const, providerLabel: 'Gemini', modelLabel: 'gemini-3.5-flash-lite', planFingerprint: 'fnv1a64:0123456789abcdef', plannedAt: '2026-07-30T00:00:00.000Z', planSource: 'local-companion' as const, intentMode: 'describe-goal' as const, plannerRole: 'fast' as const },
    reviewedLookPresetSnapshots: [] as LookPresetSnapshotV1[],
    projectMissionScope: scope,
  };
  const planFingerprint = projectAutomationPlanFingerprint(base);
  const dedupeKey = `project-enqueue-mission-batch-123--${planFingerprint}`;
  return { ...base, dedupeKey, idempotencyKey: dedupeKey, planFingerprint };
}

describe('submitReviewedProjectBatch', () => {
  it('forwards a sealed Mission scope into the reviewed and durable batch before permission, and rejects invalid scope before preflight', async () => {
    const current = missionBatchProject();
    const submission = missionBatchSubmission(current);
    const preflight = vi.fn(async () => ({}));
    const submitted: AutomationJobSubmission[] = [];
    await submitReviewedProjectBatch(submission, {}, {
      assertExecutionAvailable: vi.fn(), loadProject: vi.fn(async () => current), preflight,
      reviewedProjects: [current], resolveLookPreset: () => undefined,
      submit: vi.fn(async (value) => { submitted.push(value); return createdSubmitResult(); }),
    });
    expect(preflight).toHaveBeenCalledTimes(1);
    expect(submitted[0]?.plan.projectMissionScope).toEqual(submission.projectMissionScope);

    const malformed = { ...submission, projectMissionScope: { ...submission.projectMissionScope!, selectedTargetCount: 2 } };
    const rejectedPreflight = vi.fn(async () => ({}));
    await expect(submitReviewedProjectBatch(malformed, {}, {
      assertExecutionAvailable: vi.fn(), loadProject: vi.fn(async () => current), preflight: rejectedPreflight,
      reviewedProjects: [current], resolveLookPreset: () => undefined, submit: vi.fn(async () => createdSubmitResult()),
    })).rejects.toThrow(/scope/i);
    expect(rejectedPreflight).not.toHaveBeenCalled();

    const adaptivePreflight = vi.fn(async () => ({}));
    const adaptiveSubmission = {
      ...submission,
      adaptiveEnvelope: {
        envelope: {
          version: 'adaptive-goal-envelope-v1' as const, profileId: 'project-l' as const, goalDigest: 'a'.repeat(64),
          operations: [{ operation: 'set-layer-opacity' as const, parameterBounds: [{ key: 'opacityBps' as const, min: 1, max: 9_999, unit: 'basis-points' as const }] }],
          requiredPostconditions: [{ metric: 'opacity-basis-points' as const, comparator: 'gte' as const, value: 1, tolerance: 0 }],
          measurement: { scope: 'active-layer' as const, metrics: ['opacity-basis-points' as const], maxSamples: 1 },
          maxTargets: 1, maxMutationsPerTarget: 1,
        },
        fingerprint: 'b'.repeat(64),
        reviewedAt: 1,
      },
    };
    await expect(submitReviewedProjectBatch(adaptiveSubmission, {}, {
      assertExecutionAvailable: vi.fn(), loadProject: vi.fn(async () => current), preflight: adaptivePreflight,
      reviewedProjects: [current], resolveLookPreset: () => undefined, submit: vi.fn(async () => createdSubmitResult()),
    })).rejects.toThrow(/Adaptive Goal Envelope/i);
    expect(adaptivePreflight).not.toHaveBeenCalled();
  });

  it('requests one initially-ungranted handle permission, hashes it once, then creates the witnessed durable job', async () => {
    const file = new File(['exact bytes'], 'original.png', { lastModified: 42 });
    const getFile = vi.fn(async () => file);
    const requestPermission = vi.fn(async () => true);
    const current = handleBatchProject({ getFile } as unknown as FileSystemFileHandle);
    const submit = vi.fn(async (_submission: AutomationJobSubmission) => createdSubmitResult());
    const submitted: AutomationJobSubmission[] = [];
    submit.mockImplementation(async (submission) => {
      submitted.push(submission);
      return createdSubmitResult();
    });

    await expect(submitReviewedProjectBatch(handleBatchSubmission(), {}, {
      assertExecutionAvailable: vi.fn(),
      loadProject: vi.fn(async () => current),
      preflight: (reviewed, ids, options, canary) => preflightProjectBatchSources(reviewed, ids, requestPermission, options, canary),
      reviewedProjects: [current],
      resolveLookPreset: () => undefined,
      submit,
    })).resolves.toMatchObject({ jobId: 'job-1', status: 'created' });

    expect(requestPermission).toHaveBeenCalledTimes(1);
    expect(getFile).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submitted[0]?.plan.attachments[0]).toMatchObject({
      documentRefId: 'handle-document',
      sourceWitness: { kind: 'file-content-v2', byteLength: 11 },
    });
  });

  it('queues the ordinary look snapshot reviewed before async preflight, not a later resolver result', async () => {
    const current: LibraryProject = {
      createdAt: 1,
      documents: [{
        addedAt: 1,
        height: 1,
        id: 'snapshot-document',
        layerCount: 1,
        source: { kind: 'snapshot', tileDocumentId: 'tile-reviewed' },
        thumbnail: null,
        title: 'Reviewed image',
        width: 1,
      }],
      id: 'snapshot-project',
      name: 'Snapshot project',
      updatedAt: 10,
    };
    const reviewedLook = {
      id: 'custom-look',
      label: 'Reviewed Look',
      nodes: [{ type: 'brightness-contrast' as const, params: { contrast: 0.1 } }],
    };
    const changedLook = {
      id: 'custom-look',
      label: 'Changed During Preflight',
      nodes: [{ type: 'brightness-contrast' as const, params: { contrast: 0.7 } }],
    };
    let resolverValue = reviewedLook;
    const submitted: AutomationJobSubmission[] = [];
    const submissionBase = {
      documentRefIds: ['snapshot-document'],
      projectId: current.id,
      projectUpdatedAt: current.updatedAt,
      recipe: {
        description: 'Apply the reviewed custom look.',
        id: 'ordinary-look',
        loop: 'product-cleanup',
        name: 'Ordinary Look',
        steps: [{ type: 'apply-look-preset', presetId: 'custom-look' }],
        tags: [],
      },
      variables: {},
    } satisfies Pick<ProjectAutomationSubmission, 'documentRefIds' | 'projectId' | 'projectUpdatedAt' | 'recipe' | 'variables'>;
    const planFingerprint = projectAutomationPlanFingerprint(submissionBase);
    const submission: ProjectAutomationSubmission = {
      ...submissionBase,
      dedupeKey: `project-enqueue-ordinary-look--${planFingerprint}`,
      idempotencyKey: `project-enqueue-ordinary-look--${planFingerprint}`,
      planFingerprint,
    };

    await submitReviewedProjectBatch(submission, {}, {
      assertExecutionAvailable: vi.fn(),
      loadProject: vi.fn(async () => current),
      preflight: vi.fn(async () => {
        resolverValue = changedLook;
        return {};
      }),
      reviewedProjects: [current],
      resolveLookPreset: () => resolverValue,
      submit: vi.fn(async (durableSubmission) => {
        submitted.push(durableSubmission);
        return createdSubmitResult();
      }),
    });

    expect(submitted).toHaveLength(1);
    expect(submitted[0]?.plan.lookPresetSnapshots).toEqual([captureLookPresetSnapshotV1(reviewedLook)]);
  });

  it('does not let async preflight mutate the sealed target array carried to the durable submission', async () => {
    const current = missionBatchProject();
    const submission = missionBatchSubmission(current);
    const submitted: AutomationJobSubmission[] = [];
    await submitReviewedProjectBatch(submission, {}, {
      assertExecutionAvailable: vi.fn(), loadProject: vi.fn(async () => current), reviewedProjects: [current], resolveLookPreset: () => undefined,
      preflight: vi.fn(async (_project, targetIds) => { (targetIds as string[]).push('injected-after-review'); return {}; }),
      submit: vi.fn(async (value) => { submitted.push(value); return createdSubmitResult(); }),
    });
    expect(submitted[0]?.plan.attachments.filter((attachment) => attachment.kind === 'project-document').map((attachment) => attachment.documentRefId)).toEqual(['library-doc-ref-batch-test']);
    expect(submission.documentRefIds).toEqual(['library-doc-ref-batch-test']);
  });

  it('does not create a job when permission is denied or a reviewed canary witness mismatches', async () => {
    const deniedProject = handleBatchProject({ getFile: vi.fn() } as unknown as FileSystemFileHandle);
    const deniedSubmit = vi.fn(async () => createdSubmitResult());
    await expect(submitReviewedProjectBatch(handleBatchSubmission(), {}, {
      assertExecutionAvailable: vi.fn(),
      loadProject: vi.fn(async () => deniedProject),
      preflight: (reviewed, ids, options, canary) => preflightProjectBatchSources(reviewed, ids, async () => false, options, canary),
      reviewedProjects: [deniedProject],
      resolveLookPreset: () => undefined,
      submit: deniedSubmit,
    })).rejects.toThrow(/none of the selected project documents are available/i);
    expect(deniedSubmit).not.toHaveBeenCalled();

    const reviewed = await captureSourceFileContentWitness(new File(['before'], 'original.png', { lastModified: 42 }));
    const mismatchProject = handleBatchProject({ getFile: async () => new File(['after!'], 'original.png', { lastModified: 42 }) } as unknown as FileSystemFileHandle);
    const mismatchSubmit = vi.fn(async () => createdSubmitResult());
    await expect(submitReviewedProjectBatch(handleBatchSubmission({ documentRefId: 'handle-document', witness: reviewed }), {}, {
      assertExecutionAvailable: vi.fn(),
      loadProject: vi.fn(async () => mismatchProject),
      preflight: (project, ids, options, canary) => preflightProjectBatchSources(project, ids, async () => true, options, canary),
      reviewedProjects: [mismatchProject],
      resolveLookPreset: () => undefined,
      submit: mismatchSubmit,
    })).rejects.toThrow(/canary source changed/i);
    expect(mismatchSubmit).not.toHaveBeenCalled();
  });
});

function canaryProject(updatedAt = 10): LibraryProject {
  return {
    createdAt: 1,
    documents: [{
      addedAt: 1,
      height: 1,
      id: 'document-1',
      layerCount: 1,
      source: { kind: 'snapshot', tileDocumentId: 'tile-1' },
      thumbnail: null,
      title: 'Reviewed image',
      width: 1,
    }],
    id: 'project-1',
    name: 'Reviewed project',
    updatedAt,
  };
}

function missionCanaryProject(flag: LibraryProject['documents'][number]['flag'] = 'pick'): LibraryProject {
  return {
    ...canaryProject(),
    documents: [{
      ...canaryProject().documents[0]!,
      id: 'library-doc-ref-mission-test',
      flag,
      thumbnail: 'data:image/png;base64,AA==',
    }],
  };
}

const canaryRequest = {
  documentRefId: 'document-1',
  lookPresetSnapshots: [] as LookPresetSnapshotV1[],
  projectId: 'project-1',
  projectUpdatedAt: 10,
  recipe: {
    description: 'Produce a reviewed canary.',
    id: 'reviewed-canary',
    loop: 'product-cleanup',
    name: 'Reviewed Canary',
    steps: [
      { action: 'adaptive-equalize', type: 'apply-photo-action' },
      { export: { fileSuffix: 'ai-treatment', format: 'png' }, type: 'export' },
    ],
    tags: [],
  } satisfies AutomationRecipe,
};

function canaryResult(): AiTreatmentCanaryResult {
  return {
    after: { dataUrl: 'data:image/png;base64,after', height: 1, sourceHeight: 1, sourceWidth: 1, width: 1 },
    before: { dataUrl: 'data:image/png;base64,before', height: 1, sourceHeight: 1, sourceWidth: 1, width: 1 },
    document: { documentId: 'doc', documentRefId: 'document-1', leaseId: 'lease', sourceDocumentId: null, sourceTabId: 'source', tabId: 'tab', title: 'Reviewed image' },
    sourceWitness: null,
    mutations: [],
    steps: [],
  };
}

function canaryDeps(overrides: Partial<ProjectAiTreatmentCanaryDeps> = {}): ProjectAiTreatmentCanaryDeps {
  const reviewedProject = canaryProject();
  return {
    assertExecutionAvailable: vi.fn(),
    loadProject: vi.fn(async () => reviewedProject),
    materialization: { ensureReadPermission: vi.fn(async () => true) },
    preflight: vi.fn(async () => ({})),
    reviewedProjects: [reviewedProject],
    runCanaryInSession: vi.fn(async () => canaryResult()),
    withSession: vi.fn(async (work: (session: never) => Promise<AiTreatmentCanaryResult>) => work({} as never)),
    runtime: {} as never,
    ...overrides,
  };
}

describe('runReviewedProjectAiTreatmentCanary', () => {
  it('fails before project or permission work when execution coordination is unavailable', async () => {
    const deps = canaryDeps({ assertExecutionAvailable: vi.fn(() => { throw new Error('unavailable'); }) });
    await expect(runReviewedProjectAiTreatmentCanary(canaryRequest, deps)).rejects.toThrow('unavailable');
    expect(deps.loadProject).not.toHaveBeenCalled();
    expect(deps.preflight).not.toHaveBeenCalled();
  });

  it('rejects invalid reviewed recipe or look snapshots before permission preflight', async () => {
    const invalidRecipe = canaryDeps();
    await expect(runReviewedProjectAiTreatmentCanary({ ...canaryRequest, recipe: {} as AutomationRecipe }, invalidRecipe))
      .rejects.toThrow(/recipe is invalid/i);
    expect(invalidRecipe.preflight).not.toHaveBeenCalled();
    expect(invalidRecipe.loadProject).not.toHaveBeenCalled();

    const invalidSnapshot = canaryDeps();
    await expect(runReviewedProjectAiTreatmentCanary({
      ...canaryRequest,
      lookPresetSnapshots: [{} as LookPresetSnapshotV1],
    }, invalidSnapshot)).rejects.toThrow(/snapshot/i);
    expect(invalidSnapshot.preflight).not.toHaveBeenCalled();
    expect(invalidSnapshot.loadProject).not.toHaveBeenCalled();
  });

  it('rejects generic-valid but canary-unsafe grammar and closed-policy looks before preflight', async () => {
    const unsafeGrammar = canaryDeps();
    await expect(runReviewedProjectAiTreatmentCanary({
      ...canaryRequest,
      recipe: { ...canaryRequest.recipe, steps: [
        { type: 'operator-note', note: 'This is structurally valid but has no receipt.' },
        canaryRequest.recipe.steps[1]!,
      ] },
    }, unsafeGrammar)).rejects.toThrow(/not replay-safe/i);
    expect(unsafeGrammar.preflight).not.toHaveBeenCalled();
    expect(unsafeGrammar.loadProject).not.toHaveBeenCalled();
    expect(unsafeGrammar.withSession).not.toHaveBeenCalled();
    expect(unsafeGrammar.runCanaryInSession).not.toHaveBeenCalled();

    const closedLook = canaryDeps();
    const policyMismatchedLookSnapshot: LookPresetSnapshotV1 = {
      schemaVersion: 1,
      opEngineVersion: 'op-registry-v1',
      id: 'clarity-pop',
      label: 'Not A Portable Look',
      nodes: [{ type: 'brightness-contrast', params: { brightness: 0, contrast: 0.2 }, opacity: 1, enabled: true }],
    };
    await expect(runReviewedProjectAiTreatmentCanary({
      ...canaryRequest,
      lookPresetSnapshots: [policyMismatchedLookSnapshot],
      recipe: { ...canaryRequest.recipe, steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }, canaryRequest.recipe.steps[1]!] },
    }, closedLook)).rejects.toThrow(/closed audited policy/i);
    expect(closedLook.preflight).not.toHaveBeenCalled();
    expect(closedLook.loadProject).not.toHaveBeenCalled();
    expect(closedLook.withSession).not.toHaveBeenCalled();
    expect(closedLook.runCanaryInSession).not.toHaveBeenCalled();

    const unsupportedLook = canaryDeps();
    const vivid = OP_PRESETS.find((preset) => preset.id === 'vivid');
    if (!vivid) throw new Error('Missing audited Vivid fixture.');
    const unsupportedLookSnapshot: LookPresetSnapshotV1 = {
      ...captureLookPresetSnapshotV1(vivid),
      id: 'not-a-portable-look',
    };
    await expect(runReviewedProjectAiTreatmentCanary({
      ...canaryRequest,
      lookPresetSnapshots: [unsupportedLookSnapshot],
      recipe: { ...canaryRequest.recipe, steps: [{ type: 'apply-look-preset', presetId: 'not-a-portable-look' }, canaryRequest.recipe.steps[1]!] },
    }, unsupportedLook)).rejects.toThrow(/supported portable look/i);
    expect(unsupportedLook.preflight).not.toHaveBeenCalled();
    expect(unsupportedLook.loadProject).not.toHaveBeenCalled();
    expect(unsupportedLook.withSession).not.toHaveBeenCalled();
    expect(unsupportedLook.runCanaryInSession).not.toHaveBeenCalled();
  });

  it('fails closed on a stale reviewed project or missing reviewed ref before permission work', async () => {
    const stale = canaryDeps({ reviewedProjects: [canaryProject(11)] });
    await expect(runReviewedProjectAiTreatmentCanary(canaryRequest, stale)).rejects.toThrow('changed after the AI treatment was reviewed');
    expect(stale.preflight).not.toHaveBeenCalled();

    const missing = canaryDeps({ reviewedProjects: [{ ...canaryProject(), documents: [] }] });
    await expect(runReviewedProjectAiTreatmentCanary(canaryRequest, missing)).rejects.toThrow('document is no longer available');
    expect(missing.preflight).not.toHaveBeenCalled();
  });

  it('validates a supplied Mission scope before foreground permission and rechecks it after reload', async () => {
    const reviewed = missionCanaryProject();
    const scope = createProjectMissionScopeV1(
      { match: 'all', predicates: [{ field: 'flag', operator: 'eq', value: 'pick' }], order: 'project-order', take: null },
      'library-doc-ref-mission-test',
      reviewed.documents,
    );
    const request = { ...canaryRequest, documentRefId: 'library-doc-ref-mission-test', projectMissionScope: scope };
    const mismatchProject = {
      ...reviewed,
      documents: [...reviewed.documents, { ...reviewed.documents[0]!, id: 'library-doc-ref-other-test', flag: undefined }],
    };
    const mismatch = canaryDeps({ reviewedProjects: [mismatchProject] });
    await expect(runReviewedProjectAiTreatmentCanary({ ...request, documentRefId: 'library-doc-ref-other-test' }, mismatch))
      .rejects.toThrow(/representative/i);
    expect(mismatch.preflight).not.toHaveBeenCalled();

    const changed = missionCanaryProject('reject');
    const drift = canaryDeps({
      reviewedProjects: [reviewed],
      loadProject: vi.fn(async () => changed),
    });
    await expect(runReviewedProjectAiTreatmentCanary(request, drift)).rejects.toThrow(/no longer matches/i);
    expect(drift.preflight).toHaveBeenCalledTimes(1);
    expect(drift.runCanaryInSession).not.toHaveBeenCalled();
  });

  it('preflights from the click before strict loading, then executes one query-only disposable canary exclusively', async () => {
    const order: string[] = [];
    const result = canaryResult();
    const deps = canaryDeps({
      loadProject: vi.fn(async () => { order.push('strict-load'); return canaryProject(); }),
      preflight: vi.fn(async () => { order.push('preflight'); return {}; }),
      runCanaryInSession: vi.fn(async () => { order.push('canary'); return result; }),
      withSession: vi.fn(async (work: (session: never) => Promise<AiTreatmentCanaryResult>) => { order.push('session'); return work({} as never); }),
    });
    await expect(runReviewedProjectAiTreatmentCanary(canaryRequest, deps)).resolves.toBe(result);
    expect(order).toEqual(['preflight', 'strict-load', 'session', 'strict-load', 'canary']);
    expect(deps.preflight).toHaveBeenCalledWith(expect.objectContaining({ id: 'project-1' }), ['document-1']);
    expect(deps.withSession).toHaveBeenCalledTimes(1);
    expect(deps.runCanaryInSession).toHaveBeenCalledWith(expect.objectContaining({
      document: expect.objectContaining({ id: 'document-1' }),
      lookPresetSnapshots: [],
      materialization: expect.objectContaining({ handleWitnesses: {}, requireHandleWitness: false }),
    }), {});
  });

  it('forwards the exact reviewed portable-look snapshot into canary execution', async () => {
    const vivid = OP_PRESETS.find((preset) => preset.id === 'vivid');
    if (!vivid) throw new Error('Missing audited Vivid fixture.');
    const snapshot: LookPresetSnapshotV1 = captureLookPresetSnapshotV1(vivid);
    const deps = canaryDeps();
    await runReviewedProjectAiTreatmentCanary({
      ...canaryRequest,
      lookPresetSnapshots: [snapshot],
      recipe: { ...canaryRequest.recipe, steps: [{ type: 'apply-look-preset', presetId: 'vivid' }, canaryRequest.recipe.steps[1]!] },
    }, deps);
    expect(deps.runCanaryInSession).toHaveBeenCalledWith(expect.objectContaining({
      lookPresetSnapshots: [snapshot],
    }), {});
  });

  it('detaches the reviewed recipe and snapshots before an awaited permission preflight', async () => {
    const vivid = OP_PRESETS.find((preset) => preset.id === 'vivid');
    if (!vivid) throw new Error('Missing audited Vivid fixture.');
    const snapshot: LookPresetSnapshotV1 = captureLookPresetSnapshotV1(vivid);
    const request = {
      ...canaryRequest,
      lookPresetSnapshots: [snapshot],
      recipe: {
        ...canaryRequest.recipe,
        steps: [{ type: 'apply-look-preset' as const, presetId: 'vivid' }, canaryRequest.recipe.steps[1]!],
      },
    };
    const deps = canaryDeps({
      preflight: vi.fn(async () => {
        request.recipe.steps[0] = { action: 'adaptive-equalize', type: 'apply-photo-action' };
        request.lookPresetSnapshots[0]!.label = 'Mutated after review';
        request.lookPresetSnapshots[0]!.nodes[0]!.params.contrast = 0.9;
        return {};
      }),
    });

    await runReviewedProjectAiTreatmentCanary(request, deps);
    const canaryCall = vi.mocked(deps.runCanaryInSession).mock.calls[0]?.[0];
    expect(canaryCall?.recipe.steps[0]).toEqual({ type: 'apply-look-preset', presetId: 'vivid' });
    expect(canaryCall?.lookPresetSnapshots[0]?.label).toBe('Vivid');
    expect(canaryCall?.lookPresetSnapshots[0]?.nodes[0]?.params).toEqual(captureLookPresetSnapshotV1(vivid).nodes[0]?.params);
  });

  it('revalidates inside the exclusive boundary and does not materialize a changed ref', async () => {
    const first = canaryProject();
    const changed = canaryProject(11);
    const loadProject = vi.fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(changed);
    const deps = canaryDeps({ loadProject });
    await expect(runReviewedProjectAiTreatmentCanary(canaryRequest, deps)).rejects.toThrow('changed after the AI treatment was reviewed');
    expect(deps.runCanaryInSession).not.toHaveBeenCalled();
  });

  it('binds the foreground canary witness into the exclusive materialization recheck', async () => {
    const witness = { kind: 'file-metadata-v1' as const, byteLength: 12, lastModified: 34 };
    const handleProject = {
      ...canaryProject(),
      documents: [{ ...canaryProject().documents[0]!, source: { kind: 'handle' as const, handle: {} as FileSystemFileHandle } }],
    };
    const deps = canaryDeps({
      reviewedProjects: [handleProject],
      loadProject: vi.fn(async () => handleProject),
      preflight: vi.fn(async () => ({ 'document-1': witness })),
    });
    await runReviewedProjectAiTreatmentCanary(canaryRequest, deps);
    expect(deps.runCanaryInSession).toHaveBeenCalledWith(expect.objectContaining({
      materialization: expect.objectContaining({ handleWitnesses: { 'document-1': witness }, requireHandleWitness: true }),
    }), {});
  });
});

describe('createRunPresence', () => {
  function harness(title = 'Photo.jpg — GIMPshop Web') {
    const listeners = new Set<(event: BeforeUnloadEvent) => void>();
    const wakeLock = { acquire: vi.fn(), release: vi.fn() };
    let titleChanged: (() => void) | null = null;
    const disconnect = vi.fn();
    const page = { title };
    const presence = createRunPresence({
      wakeLock,
      document: page,
      window: {
        addEventListener: ((type: string, listener: (event: BeforeUnloadEvent) => void) => { if (type === 'beforeunload') listeners.add(listener); }) as Window['addEventListener'],
        removeEventListener: ((type: string, listener: (event: BeforeUnloadEvent) => void) => { if (type === 'beforeunload') listeners.delete(listener); }) as Window['removeEventListener'],
      },
      observeTitle: (onChange) => { titleChanged = onChange; return disconnect; },
    });
    const unload = () => {
      const event = { preventDefault: vi.fn(), returnValue: undefined as unknown };
      for (const listener of listeners) listener(event as unknown as BeforeUnloadEvent);
      return event;
    };
    return { presence, wakeLock, page, listeners, unload, disconnect, rewriteTitle: (next: string) => { page.title = next; titleChanged?.(); } };
  }

  it('holds the wake lock, the leave warning and the progress title exactly while a run works here', () => {
    const h = harness();
    h.presence.update(null);
    expect(h.wakeLock.acquire).not.toHaveBeenCalled();
    expect(h.listeners.size).toBe(0);
    expect(hasActiveAutomationJobInTab()).toBe(false);
    expect(h.unload().preventDefault).not.toHaveBeenCalled();

    h.presence.update(0);
    h.presence.update(37);
    expect(h.wakeLock.acquire).toHaveBeenCalledTimes(1);
    expect(h.listeners.size).toBe(1);
    expect(hasActiveAutomationJobInTab()).toBe(true);
    expect(h.page.title).toBe('37% · Photo.jpg — GIMPshop Web');
    const warned = h.unload();
    expect(warned.preventDefault).toHaveBeenCalled();
    expect(warned.returnValue).toBe('');

    // Finish, pause or failure all reach the provider as "no run here".
    h.presence.update(null);
    expect(h.wakeLock.release).toHaveBeenCalledTimes(1);
    expect(h.listeners.size).toBe(0);
    expect(hasActiveAutomationJobInTab()).toBe(false);
    expect(h.disconnect).toHaveBeenCalledTimes(1);
    expect(h.page.title).toBe('Photo.jpg — GIMPshop Web');
  });

  it('re-applies the prefix when the editor rewrites the title, and restores the editor\'s latest title on stop', () => {
    const h = harness();
    h.presence.update(12);
    h.rewriteTitle('Other.png* — GIMPshop Web');
    expect(h.page.title).toBe('12% · Other.png* — GIMPshop Web');
    h.presence.update(50);
    expect(h.page.title).toBe('50% · Other.png* — GIMPshop Web');
    h.presence.update(null);
    expect(h.page.title).toBe('Other.png* — GIMPshop Web');
    h.rewriteTitle('Third — GIMPshop Web');
    expect(h.page.title).toBe('Third — GIMPshop Web');
  });

  it('keeps the wake lock and warning but no prefix when progress is unknown, and lets go on unmount', () => {
    const h = harness();
    h.presence.update(-1);
    expect(h.page.title).toBe('Photo.jpg — GIMPshop Web');
    expect(h.wakeLock.acquire).toHaveBeenCalledTimes(1);
    expect(h.listeners.size).toBe(1);
    expect(hasActiveAutomationJobInTab()).toBe(true);
    h.presence.dispose();
    expect(h.wakeLock.release).toHaveBeenCalledTimes(1);
    expect(h.listeners.size).toBe(0);
    expect(hasActiveAutomationJobInTab()).toBe(false);
    h.presence.dispose();
    expect(h.wakeLock.release).toHaveBeenCalledTimes(1);
  });

  it('strips only its own prefix', () => {
    expect(runProgressTitle('5% · 5% · A', null)).toBe('5% · A');
    expect(runProgressTitle('A', 100)).toBe('100% · A');
  });

  it('applies and removes a plain progress prefix', () => {
    expect(runProgressTitle('A', 43)).toBe('43% · A');
    expect(runProgressTitle('43% · A', null)).toBe('A');
  });

  it('places progress after a leading ready marker instead of stacking before it', () => {
    expect(runProgressTitle('● Ready — A', 43)).toBe('● Ready — 43% · A');
    expect(runProgressTitle('● Ready — 42% · A', 43)).toBe('● Ready — 43% · A');
  });

  it('removes progress on stop in both the plain and the ready-marker form', () => {
    expect(runProgressTitle('42% · A', null)).toBe('A');
    expect(runProgressTitle('● Ready — 42% · A', null)).toBe('● Ready — A');
    expect(runProgressTitle('● Ready — A', null)).toBe('● Ready — A');
  });

  it('never stacks prefixes across repeated updates', () => {
    let title = '● Ready — Photo';
    for (let percent = 0; percent <= 100; percent += 1) {
      title = runProgressTitle(title, percent);
      expect(title).toBe(`● Ready — ${percent}% · Photo`);
    }
    title = runProgressTitle(title, null);
    expect(title).toBe('● Ready — Photo');
    expect(runProgressTitle(runProgressTitle(runProgressTitle('A', 5), 6), 7)).toBe('7% · A');
  });

  it('keeps the ready marker in front of progress while a run works in a tab that shows the arrival notice', () => {
    const h = harness('● Ready — Photo.jpg — GIMPshop Web');
    h.presence.update(43);
    expect(h.page.title).toBe('● Ready — 43% · Photo.jpg — GIMPshop Web');
    h.rewriteTitle('● Ready — Other.png — GIMPshop Web');
    expect(h.page.title).toBe('● Ready — 43% · Other.png — GIMPshop Web');
    h.presence.update(null);
    expect(h.page.title).toBe('● Ready — Other.png — GIMPshop Web');
  });
});

describe('runningHereProgress', () => {
  const running = (ownerId: string, extra: Partial<AutomationJobRecord> = {}) => ({
    id: `job-${ownerId}`, status: 'running', lease: { ownerId, fencingEpoch: 1, expiresAt: 1 },
    steps: [{ status: 'succeeded' }, { status: 'running' }], ...extra,
  }) as unknown as AutomationJobRecord;

  it('reports only a running job leased to this tab', () => {
    const queued = { id: 'q', status: 'queued', lease: null, steps: [] } as unknown as AutomationJobRecord;
    const paused = { id: 'p', status: 'paused', lease: null, steps: [] } as unknown as AutomationJobRecord;
    expect(runningHereProgress([queued, paused, running('other-tab')], 'this-tab')).toBeNull();
    expect(runningHereProgress([queued, running('this-tab')], 'this-tab')).toBe(50);
    expect(runningHereProgress([running('this-tab', { batchSummary: { total: 8, completed: 3 } } as never)], 'this-tab')).toBe(37);
    expect(runningHereProgress([running('this-tab', { steps: [] })], 'this-tab')).toBe(-1);
  });
});

describe('findProjectMethodAutoResumeBlocker', () => {
  function handle(state: PermissionState) {
    const requestPermission = vi.fn(async () => 'granted' as PermissionState);
    const queryPermission = vi.fn(async () => state);
    return { value: { kind: 'file', name: 'photo.png', queryPermission, requestPermission } as unknown as FileSystemFileHandle, queryPermission, requestPermission };
  }
  async function orphan() {
    const s = await methodJobTestSetup();
    const job = (await s.database.load('method-job')).job!;
    return { ...s, job };
  }

  it('lets a run continue when every remaining photo is readable without asking', async () => {
    const s = await orphan();
    const granted = handle('granted');
    s.project.documents[0]!.source = { kind: 'handle', handle: granted.value };
    expect(await findProjectMethodAutoResumeBlocker(s.job, async () => s.project)).toBeNull();
    expect(granted.queryPermission).toHaveBeenCalledWith({ mode: 'read' });
    expect(granted.requestPermission).not.toHaveBeenCalled();
  });

  it('refuses without prompting when one on-disk photo would need permission', async () => {
    const s = await orphan();
    const prompt = handle('prompt');
    s.project.documents[1]!.source = { kind: 'handle', handle: prompt.value };
    expect(await findProjectMethodAutoResumeBlocker(s.job, async () => s.project)).toBe('photos-need-access');
    expect(prompt.requestPermission).not.toHaveBeenCalled();
  });

  it('refuses when a remaining photo is gone, the project changed identity, or the project cannot load', async () => {
    const s = await orphan();
    const missing = { ...s.project, documents: s.project.documents.slice(0, 2) };
    expect(await findProjectMethodAutoResumeBlocker(s.job, async () => missing)).toBe('photo-gone');
    expect(await findProjectMethodAutoResumeBlocker(s.job, async () => ({ ...s.project, createdAt: 99 }))).toBe('project-gone');
    expect(await findProjectMethodAutoResumeBlocker(s.job, async () => { throw new Error('unreadable'); })).toBe('library-unreadable');
    const placeholder = structuredClone(s.project);
    placeholder.documents[2]!.source = { kind: 'placeholder', reason: 'remote-handle' };
    expect(await findProjectMethodAutoResumeBlocker(s.job, async () => placeholder)).toBe('photo-gone');
  });

  it('ignores photos already finished: only targets from the next ordinal count', async () => {
    const s = await orphan();
    const prompt = handle('prompt');
    s.project.documents[0]!.source = { kind: 'handle', handle: prompt.value };
    const job = { ...s.job, batchSummary: { ...s.job.batchSummary!, nextOrdinal: 1, completed: 1 } } as AutomationJobRecord;
    expect(await findProjectMethodAutoResumeBlocker(job, async () => s.project)).toBeNull();
    expect(prompt.queryPermission).not.toHaveBeenCalled();
  });
});

describe('createRunPresence and a desktop quit with work on', () => {
  it('stops refusing the unload once the desktop Quit Anyway is answered, and refuses again once it is withdrawn', () => {
    const target = new EventTarget();
    const presence = createRunPresence({ wakeLock: { acquire: vi.fn(), release: vi.fn() }, document: { title: 'Photo' }, window: target as never });
    presence.update(40);
    const unload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(unload()).toBe(true);
    target.dispatchEvent(new Event(DESKTOP_QUIT_ANSWERED_EVENT));
    expect(unload()).toBe(false);
    target.dispatchEvent(new Event(DESKTOP_QUIT_WITHDRAWN_EVENT));
    expect(unload()).toBe(true);
    // The strings the desktop app dispatches (desktop/ may not import src/).
    expect([DESKTOP_QUIT_ANSWERED_EVENT, DESKTOP_QUIT_WITHDRAWN_EVENT]).toEqual(['gimpshop-desktop-quit-answered', 'gimpshop-desktop-quit-withdrawn']);
    presence.dispose();
  });
});

describe('createCoordinatorHeartbeatTimer', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('returns a worker-backed heartbeatTimer when Worker is defined and terminates the worker on clear', () => {
    const created: Array<{
      started: Map<number, number>;
      terminated: boolean;
      onmessage: ((event: MessageEvent<{ id: number }>) => void) | null;
      tickAll(): void;
    }> = [];
    class FakeWorker {
      readonly started = new Map<number, number>();
      terminated = false;
      onmessage: ((event: MessageEvent<{ id: number }>) => void) | null = null;
      constructor() {
        created.push(this);
      }
      postMessage(message: { type: 'start'; id: number; ms: number } | { type: 'stop'; id: number }) {
        if (message.type === 'start') this.started.set(message.id, message.ms);
        else this.started.delete(message.id);
      }
      terminate() {
        this.terminated = true;
        this.started.clear();
      }
      addEventListener() { /* noop */ }
      tickAll() {
        for (const id of this.started.keys()) this.onmessage?.({ data: { id } } as MessageEvent<{ id: number }>);
      }
    }
    vi.stubGlobal('Worker', FakeWorker);

    const timer = createCoordinatorHeartbeatTimer();
    expect(timer).toBeDefined();
    expect(created).toHaveLength(0);

    const tick = vi.fn();
    const handle = timer!.set(tick, 3_000);
    expect(created).toHaveLength(1);
    expect([...created[0]!.started.values()]).toEqual([3_000]);
    created[0]!.tickAll();
    expect(tick).toHaveBeenCalledTimes(1);

    timer!.clear(handle);
    expect(created[0]!.terminated).toBe(true);
  });

  it('returns undefined when Worker is absent so the coordinator keeps its page-timer default', () => {
    vi.stubGlobal('Worker', undefined);
    expect(createCoordinatorHeartbeatTimer()).toBeUndefined();
  });

  it('falls back cleanly to setInterval when Worker construction throws', () => {
    vi.useFakeTimers();
    class ThrowingWorker {
      constructor() {
        throw new Error('worker blocked');
      }
    }
    vi.stubGlobal('Worker', ThrowingWorker);

    const timer = createCoordinatorHeartbeatTimer();
    expect(timer).toBeDefined();
    const tick = vi.fn();
    const handle = timer!.set(tick, 3_000);
    vi.advanceTimersByTime(6_000);
    expect(tick).toHaveBeenCalledTimes(2);
    timer!.clear(handle);
    vi.advanceTimersByTime(6_000);
    expect(tick).toHaveBeenCalledTimes(2);
  });
});
