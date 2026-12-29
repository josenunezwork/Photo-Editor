import { IDBFactory } from 'fake-indexeddb';
import { AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE } from '@/lib/automation/recipe/executionGate';
import { describe, expect, it, vi } from 'vitest';

// Records the memory and mask store sweep, which runNext loads on demand
// just before the jobs database garbage collection.
const storeSweep = vi.hoisted(() => ({ order: null as string[] | null, calls: 0 }));
vi.mock('@/lib/automation/project/memory/maintenance', () => ({
  collectLocalAutomationStores: async () => {
    storeSweep.calls += 1;
    storeSweep.order?.push('sweep');
  },
}));

import type { AutomationRecipe } from '@/lib/automation/recipe/recipes';
import type {
  AutomationCriticEvidencePortV1,
  AutomationRuntime,
  runAutomationProjectBatch,
  runAutomationProjectBatchWhileExclusive,
} from '@/lib/automation/recipe/runtime';
import type { LibraryProject } from '@/lib/library/types';
import {
  AUTOMATION_JOB_ITEMS_STORE,
  AUTOMATION_JOBS_DB_VERSION,
  AutomationJobsDatabase,
} from './database';
import { buildProjectBatchSubmission } from './projectBatchPlan';
import { buildProjectLookRolloutSubmissionV1 } from './projectLookRolloutPlan';
import { createProjectLookExecutableRecipeV1 } from '@/lib/automation/recipe/libraryVersionOutput';
import {
  AutomationJobCoordinator,
  autoResumeRefusalFromMessage,
  projectBatchCancellationReportSummary,
  projectBatchPartialReportSummary,
  projectBatchReportSummary,
  type AutoResumeBlocker,
} from './coordinator';
import {
  hasAutomationJobAttentionCondition,
  type AutomationJobPlan,
} from './types';
import { settleCreativeSeriesStoppedTargetV1 } from './creativeSeriesContinuation';

const TEST_MUTATION_AUTHORITY = Object.freeze({
  assertActive: () => undefined,
  isolationToken: Object.freeze({}) as never,
});

const recipe: AutomationRecipe = {
  id: 'batch-look',
  name: 'Batch Look',
  description: 'Apply look.',
  loop: 'product-cleanup',
  tags: ['test'],
  steps: [{ type: 'apply-look-preset', presetId: 'clarity-pop' }, { type: 'export', export: { format: 'png', fileSuffix: 'reviewed' } }],
};

function project(id = 'project-1', updatedAt = 10): LibraryProject {
  return {
    id,
    name: 'Campaign',
    createdAt: 1,
    updatedAt,
    documents: [
      {
        id: `${id}-doc`,
        title: 'asset.png',
        width: 1,
        height: 1,
        layerCount: 1,
        thumbnail: null,
        addedAt: 1,
        source: { kind: 'snapshot', tileDocumentId: 'private-tile-id' },
      },
    ],
  };
}

function runtime(calls: string[]): AutomationRuntime {
  return {
    retainProjectResult: async () => ({ tileDocumentId: 'retained-result', projectUpdatedAt: 11 }),
    actions: {
      exportComposite: async () => undefined,
      fitToWindow: () => undefined,
      resizeCanvas: () => undefined,
      withTransientImageDocument: async (file, callback) => {
        calls.push(`open:${file.name}`);
        return callback({
          assertActive: () => undefined,
          documentId: 'temporary',
          leaseId: 'lease',
          mutationAuthority: TEST_MUTATION_AUTHORITY,
          sourceDocumentId: 'source',
          sourceTabId: 'source-tab',
          tabId: 'temporary',
        });
      },
    },
    editor: {
      addTextLayer: () => undefined,
      applyLayerStylePreset: () => undefined,
      applyLookPreset: (id) => calls.push(`look:${id}`),
      applyCapturedLookPreset: (preset) => calls.push(`look:${preset.id}`),
      applyTextStylePreset: () => undefined,
      getDocumentName: () => 'asset.png',
      hasDocument: () => true,
      setBackgroundColor: () => undefined,
      setForegroundColor: () => undefined,
    },
  };
}

function adaptivePlan(): AutomationJobPlan {
  return {
    schemaVersion: 1,
    kind: 'project-batch-v1',
    recipeId: 'adaptive-export',
    recipeVersion: 'project-updated-at:10',
    recipeSnapshot: {
      id: 'adaptive-export', name: 'Adaptive Export', description: 'Export an approved adaptive result.', loop: 'proofing-handoff', tags: ['adaptive'],
      steps: [{ type: 'export', export: { fileSuffix: 'adaptive', format: 'png', background: 'transparent', scale: 1 } }],
    },
    target: { kind: 'project', projectId: 'project-1' },
    parameters: {},
    attachments: [{ kind: 'project-document', id: 'adaptive-attachment', projectId: 'project-1', documentRefId: 'project-1-doc', name: 'asset.png', approvedCanary: true }],
    steps: [{ id: 'preflight', label: 'Verify Project', sideEffect: 'none' }, { id: 'run-batch', label: 'Run Project Batch', sideEffect: 'external' }, { id: 'record-report', label: 'Record Batch Report', sideEffect: 'none' }],
    goalEnvelopeSnapshot: { version: 'adaptive-goal-envelope-v1', profileId: 'project-l', goalDigest: 'a'.repeat(64), operations: [{ operation: 'set-layer-opacity', parameterBounds: [{ key: 'opacityBps', min: 1, max: 9999, unit: 'basis-points' }] }], requiredPostconditions: [{ metric: 'opacity-basis-points', comparator: 'gte', value: 1, tolerance: 0 }], measurement: { scope: 'active-layer', metrics: ['opacity-basis-points'], maxSamples: 1 }, maxTargets: 1, maxMutationsPerTarget: 1 },
    envelopeFingerprint: 'b'.repeat(64),
    envelopeProvenance: { kind: 'reviewed-adaptive-envelope-v1', reviewedAt: 1, approvedCanaryDocumentRefId: 'project-1-doc' },
  };
}

/** A deliberately single-target-shaped runner receipt: V3 invokes this seam once per ledger item. */
function completedTarget(
  documents: readonly LibraryProject['documents'][number][],
  exportName?: string,
) {
  const document = documents[0];
  if (!document || documents.length !== 1)
    throw new Error(
      'V3 coordinator must invoke the batch seam for exactly one target.',
    );
  const file = new File(['bytes'], document.title, { type: 'image/png' });
  const steps = exportName
    ? [
        {
          index: 0,
          label: 'Export',
          status: 'ran' as const,
          type: 'export' as const,
          artifact: {
            fileName: exportName,
            format: 'png' as const,
            quality: 1,
            scale: 1,
          },
        },
      ]
    : [];
  return {
    materialization: {
      errors: [],
      files: [file],
      entries: [{ documentId: document.id, title: document.title, file }],
    },
    result: {
      exportFiles: exportName ? [exportName] : [],
      files: [
        {
          name: file.name,
          result: {
            documentName: file.name,
            exportFiles: exportName ? [exportName] : [],
            notes: [],
            parameters: {},
            recipeId: 'batch-look',
            recipeName: 'Batch Look',
            steps,
          },
        },
      ],
      notes: [],
      processedFileCount: 1,
      recipeId: 'batch-look',
      recipeName: 'Batch Look',
    },
  };
}

async function submit(
  database: AutomationJobsDatabase,
  current: LibraryProject,
): Promise<void> {
  const result = await database.submit(
    buildProjectBatchSubmission(
      {
        dedupeKey: `invoke-${current.id}`,
        projectId: current.id,
        projectUpdatedAt: current.updatedAt,
        documentRefIds: current.documents.map((document) => document.id),
        recipe,
      },
      current,
    ),
  );
  expect(result.status).toBe('created');
}

async function putRawJobItem(
  factory: IDBFactory,
  databaseName: string,
  value: unknown,
): Promise<void> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(databaseName, AUTOMATION_JOBS_DB_VERSION);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('raw jobs database open failed'));
  });
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction(AUTOMATION_JOB_ITEMS_STORE, 'readwrite');
    tx.objectStore(AUTOMATION_JOB_ITEMS_STORE).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error('raw job item write failed'));
  });
  database.close();
}

describe('AutomationJobCoordinator', () => {
  it('records a low-confidence cutout as a skipped photo needing a check and continues the batch', async () => {
    const database = new AutomationJobsDatabase({ databaseName: `coord-cutout-${Math.random()}`, indexedDb: new IDBFactory() });
    const current = project();
    current.documents.push({ ...current.documents[0]!, id: 'second-photo' });
    await submit(database, current);
    const queued = (await database.list()).jobs[0]!;
    const run = vi.fn(async (_recipe, documents) => {
      const result: Awaited<ReturnType<typeof runAutomationProjectBatch>> = completedTarget(documents);
      if (documents[0]!.id !== 'second-photo') result.result.files[0]!.result.needsCheck = 'Needs a check: uncertain matte';
      return result;
    });
    await new AutomationJobCoordinator({ database, ownerId: 'cutout-tab', getProject: async () => current, getRuntime: () => runtime([]), runProjectBatch: run }).runNext();
    const items = (await database.listItems(queued.id)).items;
    expect(items[0]).toMatchObject({ status: 'skipped', exportCount: 0, skipReason: 'Needs a check: uncertain matte' });
    expect(items[1]).toMatchObject({ status: 'succeeded' });
    expect(items[0]?.needsCheck).toBe(true);
    const review = await database.readTargetResultsSnapshot(queued.id);
    expect(review.status === 'available' && review.snapshot.rows[0]?.needsCheck).toBe(true);
    expect((await database.load(queued.id)).job?.batchSummary).toMatchObject({ processed: 1, skipped: 1, needsCheck: 1 });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('records a photo the steps left alone as skipped, not as needing the person', async () => {
    const database = new AutomationJobsDatabase({ databaseName: `coord-left-alone-${Math.random()}`, indexedDb: new IDBFactory() });
    const current = project();
    await submit(database, current);
    const queued = (await database.list()).jobs[0]!;
    const run = vi.fn(async (_recipe, documents) => {
      const result: Awaited<ReturnType<typeof runAutomationProjectBatch>> = completedTarget(documents);
      Object.assign(result.result.files[0]!.result, { needsCheck: 'Already has it.', leftAlone: true });
      return result;
    });
    await new AutomationJobCoordinator({ database, ownerId: 'left-alone-tab', getProject: async () => current, getRuntime: () => runtime([]), runProjectBatch: run }).runNext();
    const item = (await database.listItems(queued.id)).items[0]!;
    expect(item).toMatchObject({ status: 'skipped', skipReason: 'Already has it.' });
    expect(item.needsCheck).toBeUndefined();
    expect((await database.load(queued.id)).job?.batchSummary?.needsCheck ?? 0).toBe(0);
  });

  it('treats a future not-before job as idle, then claims it at the boundary', async () => {
    let clock = 1_000;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-not-before-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    const current = project();
    await submit(database, current);
    const scheduled = (await database.list()).jobs[0];
    if (!scheduled) throw new Error('expected scheduled project job');
    await database.setNotBefore(scheduled.id, 2_000);
    const claim = vi.spyOn(database, 'claim');
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'not-before-tab',
      now: () => clock,
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: async (_recipe, documents) => completedTarget(documents),
    });

    await expect(coordinator.runNext()).resolves.toEqual({ status: 'idle' });
    expect(claim).not.toHaveBeenCalled();

    clock = 2_000;
    await expect(coordinator.runNext()).resolves.toMatchObject({ status: 'ran' });
    expect(claim).toHaveBeenCalledOnce();
    expect((await database.load(scheduled.id)).job?.status).toBe('succeeded');
  });

  it('keeps queued adaptive records visible and unclaimed in the default reader release', async () => {
    const database = new AutomationJobsDatabase({ databaseName: `coord-adaptive-reader-${Math.random()}`, indexedDb: new IDBFactory() });
    await database.submit({ id: 'adaptive-reader', dedupeKey: 'adaptive-reader', plan: adaptivePlan() });
    const result = await new AutomationJobCoordinator({
      database, ownerId: 'reader', getProject: async () => project(), getRuntime: () => runtime([]),
    }).runNext();
    expect(result).toEqual({ status: 'blocked', jobId: 'adaptive-reader' });
    expect((await database.load('adaptive-reader')).job?.status).toBe('queued');
  });

  it('does not claim unsupported adaptive records even when a future capability flag is requested', async () => {
    const database = new AutomationJobsDatabase({ databaseName: `coord-adaptive-unsupported-${Math.random()}`, indexedDb: new IDBFactory() });
    const supported = adaptivePlan();
    const unsupported: AutomationJobPlan = {
      ...supported,
      recipeSnapshot: {
        ...supported.recipeSnapshot,
        steps: [{ type: 'operator-note', note: 'No reviewed export.' }],
      },
    };
    await database.submit({ id: 'adaptive-unsupported', dedupeKey: 'adaptive-unsupported', plan: unsupported });
    const result = await new AutomationJobCoordinator({
      database, ownerId: 'reader', getProject: async () => project(), getRuntime: () => runtime([]), adaptiveExecutionCapability: true,
    }).runNext();
    expect(result).toEqual({ status: 'blocked', jobId: 'adaptive-unsupported' });
    expect((await database.load('adaptive-unsupported')).job?.status).toBe('queued');
  });

  it('leaves adaptive records queued while claiming an eligible legacy job', async () => {
    const database = new AutomationJobsDatabase({ databaseName: `coord-adaptive-legacy-${Math.random()}`, indexedDb: new IDBFactory() });
    await database.submit({ id: 'adaptive-first', dedupeKey: 'adaptive-first', plan: adaptivePlan() });
    const current = project();
    await submit(database, current);
    const calls: string[] = [];
    const result = await new AutomationJobCoordinator({
      database, ownerId: 'reader', getProject: async () => current, getRuntime: () => runtime(calls),
      runProjectBatch: async (_recipe, documents) => completedTarget(documents),
    }).runNext();
    expect(result.status).toBe('ran');
    expect((await database.load('adaptive-first')).job?.status).toBe('queued');
    expect((await database.list()).jobs.some((job) => job.id !== 'adaptive-first' && job.status === 'succeeded')).toBe(true);
  });

  it('recovers then garbage-collects inside runNext before listing candidates, without repeated cleanup in a pump loop', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-gc-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const order: string[] = [];
    storeSweep.order = order;
    storeSweep.calls = 0;
    const recover = vi
      .spyOn(database, 'recoverStaleRunning')
      .mockImplementation(async () => {
        order.push('recover');
        return { recovered: 0, corruptCount: 0 };
      });
    const collect = vi
      .spyOn(database, 'garbageCollect')
      .mockImplementation(async () => {
        order.push('gc');
        return {
          deletedJobs: 0,
          deletedEvents: 0,
          deletedItems: 0,
          corruptCount: 0,
        };
      });
    const list = vi.spyOn(database, 'list').mockImplementation(async () => {
      order.push('list');
      return { jobs: [], corruptCount: 0 };
    });
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => null,
      getRuntime: () => runtime([]),
    });

    await expect(coordinator.runNext()).resolves.toEqual({ status: 'idle' });
    await expect(coordinator.runNext()).resolves.toEqual({ status: 'idle' });

    expect(order.slice(0, 4)).toEqual(['recover', 'sweep', 'gc', 'list']);
    expect(recover).toHaveBeenCalledTimes(2);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(storeSweep.calls).toBe(1);
    storeSweep.order = null;
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('interrupts another tab\'s orphaned run at once only when runNext is told it holds the execution lock', async () => {
    const clock = 1_000;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-orphan-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    await submit(database, project('orphan-project'));
    const orphan = (await database.list()).jobs[0]!;
    const claim = await database.claim(orphan.id, 'closed-tab', 12_000);
    if (claim.status !== 'claimed') throw new Error('expected orphan claim');
    const recover = vi.spyOn(database, 'recoverStaleRunning');
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'tab-b',
      now: () => clock,
      getProject: async () => null,
      getRuntime: () => runtime([]),
    });

    await expect(coordinator.runNext()).resolves.toEqual({ status: 'idle' });
    expect(recover).toHaveBeenLastCalledWith();
    expect((await database.load(orphan.id)).job).toMatchObject({ status: 'running', lease: { ownerId: 'closed-tab' } });

    await expect(coordinator.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).resolves.toEqual({ status: 'idle' });
    expect(recover).toHaveBeenLastCalledWith({ exclusiveOwnerId: 'tab-b' });
    expect((await database.load(orphan.id)).job).toMatchObject({ status: 'interrupted', lease: null });
  });

  it('holds the editor lock for the whole of a run that drives the editor', async () => {
    const database = new AutomationJobsDatabase({ databaseName: `coord-editor-lock-${Math.random()}`, indexedDb: new IDBFactory() });
    await submit(database, project('editor-lock-project'));
    let holding = false;
    const seen: boolean[] = [];
    const coordinator = new AutomationJobCoordinator({ database, ownerId: 'tab', getProject: async () => project('editor-lock-project'), getRuntime: () => runtime([]),
      editorGate: { runExclusive: async (work) => { holding = true; try { return await work(); } finally { holding = false; } } },
      runProjectBatch: async (_recipe, documents) => { seen.push(holding); return completedTarget(documents); } });
    await expect(coordinator.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).resolves.toMatchObject({ status: 'ran' });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain(false);
    expect(holding).toBe(false);
  });

  it('degrades a corrupt stale cancellation receipt without wedging unrelated queued project work', async () => {
    let clock = 0;
    const factory = new IDBFactory();
    const databaseName = `coord-corrupt-stale-cancel-${Math.random()}`;
    const database = new AutomationJobsDatabase({
      databaseName,
      indexedDb: factory,
      now: () => clock,
    });
    const corruptProject = project('corrupt-project');
    const validProject = project('valid-project');
    await submit(database, corruptProject);
    await submit(database, validProject);
    const corruptJob = (await database.list()).jobs.find(
      (job) =>
        job.plan.target.kind === 'project' &&
        job.plan.target.projectId === corruptProject.id,
    );
    if (!corruptJob) throw new Error('expected corrupt project job');
    const claim = await database.claim(corruptJob.id, 'stale-tab', 10);
    if (claim.status !== 'claimed')
      throw new Error('expected corrupt project claim');
    await database.requestControl(corruptJob.id, 'cancel', 'operator');
    const item = (await database.listItems(corruptJob.id)).items[0]!;
    await putRawJobItem(factory, databaseName, {
      ...item,
      attachmentId: 'mismatched-attachment',
    });
    clock = 11;

    const invoked: string[] = [];
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'healthy-tab',
      now: () => clock,
      getProject: async (projectId) =>
        projectId === validProject.id ? validProject : null,
      getRuntime: () => runtime([]),
      runProjectBatch: async (_recipe, documents) => {
        invoked.push(documents[0]!.id);
        return completedTarget(documents);
      },
    }).runNext();
    expect(result).toMatchObject({ status: 'ran' });
    expect(invoked).toEqual([validProject.documents[0]!.id]);

    const recovered = (await database.load(corruptJob.id)).job;
    expect(recovered).toMatchObject({
      status: 'cancelled',
      batchSummary: { activeOrdinal: null, resumeSafety: 'uncertain' },
    });
    const degradedReport = recovered?.artifacts.find(
      (artifact) => artifact.id === `report:${corruptJob.id}`,
    );
    expect(degradedReport).toMatchObject({
      kind: 'report',
      name: 'Project Batch Cancellation Report',
      summary: expect.stringContaining(
        'counts are unavailable because the checkpoint ledger is corrupt.',
      ),
    });
    expect(
      degradedReport?.kind === 'report' ? degradedReport.metrics : undefined,
    ).toBeUndefined();
    if (!recovered) throw new Error('expected degraded recovered record');
    expect(hasAutomationJobAttentionCondition(recovered)).toBe(true);
    expect((await database.listItems(corruptJob.id)).corruptCount).toBe(0);
    expect((await database.listItems(corruptJob.id)).items[0]).toMatchObject({
      attachmentId: 'mismatched-attachment',
    });
    expect(
      (await database.list()).jobs.find(
        (job) =>
          job.plan.target.kind === 'project' &&
          job.plan.target.projectId === validProject.id,
      )?.status,
    ).toBe('succeeded');
  });

  it('renews durably after a synchronous step exceeds the original lease without duplicating the target', async () => {
    let clock = 0;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-expiry-equality-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    const current = project();
    await submit(database, current);
    let downloads = 0;
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      now: () => clock,
      runProjectBatch: async (
        _recipe,
        _documents,
        _runtime,
        _variables,
        _deps,
        _guard,
      ) => {
        // A long synchronous GPU/image operation prevents the heartbeat from
        // running. Its next cooperative checkpoint must renew against the
        // durable owner/fence rather than infer loss from the local deadline.
        clock = 12_001;
        // The coordinator performs the boundary checkpoint after this runner
        // returns, so a third-party runner does not need to infer lease time.
        downloads += 1;
        return completedTarget(_documents, 'renewed.png');
      },
    }).runNext();
    expect(result).toMatchObject({ status: 'ran' });
    expect(downloads).toBe(1);
    const record = (await database.list()).jobs[0];
    expect(record).toMatchObject({
      status: 'succeeded',
      batchSummary: { completed: 1, resumeSafety: 'safe' },
    });
    expect((await database.listItems(record!.id)).items).toMatchObject([
      { status: 'succeeded' },
    ]);
  });

  it('awaits a near-expiry checkpoint renewal before allowing subsequent work', async () => {
    let clock = 0;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-near-expiry-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    const current = project();
    await submit(database, current);
    let checkpointed = false;
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      now: () => clock,
      runProjectBatch: async (
        _recipe,
        _documents,
        _runtime,
        _variables,
        _deps,
        guard,
      ) => {
        clock = 11_999;
        await guard?.checkpoint?.();
        // The renewed deadline, not the original 12 s claim deadline, remains
        // authoritative for the rest of this target.
        clock = 12_001;
        guard?.assertActive();
        checkpointed = true;
        return completedTarget(_documents);
      },
    }).runNext();
    expect(result).toMatchObject({ status: 'ran' });
    expect(checkpointed).toBe(true);
    expect((await database.list()).jobs[0]?.status).toBe('succeeded');
  });

  it('shares an in-flight renewal between a checkpoint and heartbeat', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-shared-renewal-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const originalRenew = database.renewLease.bind(database);
    let renewalCalls = 0;
    let holdRenewal = false;
    let releaseRenewal: (() => void) | undefined;
    const heldRenewal = new Promise<void>((resolve) => {
      releaseRenewal = resolve;
    });
    vi.spyOn(database, 'renewLease').mockImplementation(async (...args) => {
      renewalCalls += 1;
      if (holdRenewal) await heldRenewal;
      return originalRenew(...args);
    });
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      heartbeatMs: 1,
      runProjectBatch: async (
        _recipe,
        _documents,
        _runtime,
        _variables,
        _deps,
        guard,
      ) => {
        holdRenewal = true;
        const renewalsBeforeCheckpoint = renewalCalls;
        const checkpoint = guard?.checkpoint?.();
        await new Promise<void>((resolve) => setTimeout(resolve, 8));
        expect(renewalCalls).toBe(renewalsBeforeCheckpoint + 1);
        if (!releaseRenewal) throw new Error('Renewal was not started.');
        holdRenewal = false;
        releaseRenewal();
        await checkpoint;
        return completedTarget(_documents);
      },
    }).runNext();
    expect(result).toMatchObject({ status: 'ran' });
    expect(renewalCalls).toBeGreaterThanOrEqual(1);
  });

  it('leaves queued generic jobs untouched', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-generic-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const generic: AutomationJobPlan = {
      schemaVersion: 1,
      kind: 'generic-v1',
      recipeId: 'generic',
      recipeVersion: '1',
      recipeSnapshot: {
        id: 'generic',
        name: 'Generic',
        description: 'Generic test.',
        loop: 'proofing-handoff',
        tags: ['test'],
        steps: [{ type: 'operator-note', note: 'No-op.' }],
      },
      target: { kind: 'attachments' },
      parameters: {},
      attachments: [],
      steps: [{ id: 'note', label: 'Note', sideEffect: 'none' }],
    };
    await database.submit({ dedupeKey: 'generic-invocation', plan: generic });
    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => null,
        getRuntime: () => runtime([]),
      }).runNext(),
    ).resolves.toEqual({ status: 'idle' });
    expect((await database.list()).jobs[0]?.status).toBe('queued');
  });

  it('dedupes only the same invocation key, allowing intentional repeated runs', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-repeat-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    const request = {
      projectId: current.id,
      projectUpdatedAt: current.updatedAt,
      documentRefIds: current.documents.map((document) => document.id),
      recipe,
    };
    expect(
      (
        await database.submit(
          buildProjectBatchSubmission(
            { ...request, dedupeKey: 'invocation-a' },
            current,
          ),
        )
      ).status,
    ).toBe('created');
    expect(
      (
        await database.submit(
          buildProjectBatchSubmission(
            { ...request, dedupeKey: 'invocation-a' },
            current,
          ),
        )
      ).status,
    ).toBe('deduped');
    expect(
      (
        await database.submit(
          buildProjectBatchSubmission(
            { ...request, dedupeKey: 'invocation-b' },
            current,
          ),
        )
      ).status,
    ).toBe('created');
    expect((await database.list()).jobs).toHaveLength(2);
  });

  it('runs a reviewed project batch and records metadata-only report milestones', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const calls: string[] = [];
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime(calls),
      materialization: {
        loadSnapshotFile: async (ref) =>
          new File(['bytes'], ref.title, { type: 'image/png' }),
      },
    });
    await expect(coordinator.runNext()).resolves.toMatchObject({
      status: 'ran',
    });
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('succeeded');
    expect(job?.steps.map((step) => step.status)).toEqual([
      'succeeded',
      'succeeded',
      'succeeded',
    ]);
    expect(
      job?.artifacts.find((artifact) => artifact.kind === 'report'),
    ).toMatchObject({
      kind: 'report',
      summary: expect.stringMatching(
        /Project: Campaign \(project-1\)[\s\S]*Processed: 1; skipped: 0; browser download requests initiated: 1\.[\s\S]*not retained/,
      ),
    });
    expect(JSON.stringify(job)).not.toContain('private-tile-id');
    expect(calls).toEqual(['open:asset.png', 'look:clarity-pop']);
  });

  it('renews after a stalled canary materialization before strict phase and target-boundary writes', async () => {
    let clock = 0;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-canary-stall-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    const current = project();
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'canary-stall',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe,
          approvedCanaryDocumentRefId: current.documents[0]!.id,
        },
        current,
      ),
    );
    let targets = 0;
    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => current,
        getRuntime: () => runtime([]),
        now: () => clock,
        materialization: {
          loadSnapshotFile: async (ref) => {
            clock = 12_001;
            return new File(['bytes'], ref.title, { type: 'image/png' });
          },
        },
        runProjectBatch: async (_recipe, documents) => {
          targets += 1;
          return completedTarget(documents);
        },
      }).runNext(),
    ).resolves.toMatchObject({ status: 'ran' });
    expect(targets).toBe(1);
    expect((await database.list()).jobs[0]).toMatchObject({
      status: 'succeeded',
      batchSummary: { completed: 1, resumeSafety: 'safe' },
    });
  });

  it('makes deterministic bounded report summaries with only operational metadata', () => {
    const summary = projectBatchReportSummary({
      projectName: 'Campaign',
      projectId: 'project-1',
      recipeName: 'Batch Look',
      processed: 2,
      skipped: 4,
      exports: 3,
      skippedReasons: ['Read permission was denied.', 'Snapshot unavailable.'],
      completedAt: 0,
    });
    expect(summary).toContain('Completed: 1970-01-01T00:00:00.000Z');
    expect(summary).toContain('browser download requests initiated: 3.');
    expect(summary).toContain(
      'Outputs are not retained; this record cannot confirm local filesystem persistence.',
    );
    expect(summary).not.toContain('Output bytes were downloaded');
    expect(summary).toContain(
      'Skipped reasons: Read permission was denied. | Snapshot unavailable.',
    );
    expect(summary.length).toBeLessThanOrEqual(800);
    expect(
      projectBatchReportSummary({
        projectName: 'Campaign',
        projectId: 'project-1',
        recipeName: 'Batch Look',
        processed: 0,
        skipped: 0,
        exports: 0,
        skippedReasons: [],
        completedAt: Number.MAX_VALUE,
      }),
    ).toContain('Completed: time unavailable');
    const provenanceSummary = projectBatchReportSummary({
      projectName: 'Campaign',
      projectId: 'project-1',
      recipeName: 'Batch Look',
      processed: 0,
      skipped: 0,
      exports: 0,
      skippedReasons: [],
      completedAt: 0,
      plannerProvenance: {
        kind: 'ai-treatment-plan-v1',
        providerLabel: 'Gemini',
        modelLabel: 'gemini-fast',
        planFingerprint: 'fnv1a64:0123456789abcdef',
        plannedAt: '2026-07-27T12:00:00.000Z',
        planSource: 'local-companion',
        intentMode: 'describe-goal',
        plannerRole: 'fast',
      },
    });
    expect(provenanceSummary).toContain(
      'Reported planner (unverified): Gemini · gemini-fast · fast · describe-goal · fnv1a64:0123456789abcdef',
    );
  });

  it('omits Mission planner fingerprints from every terminal report shape while retaining its reported route', () => {
    const plannerProvenance = {
      kind: 'ai-treatment-plan-v1' as const,
      providerLabel: 'Gemini',
      modelLabel: 'gemini-fast',
      planFingerprint: 'fnv1a64:0123456789abcdef',
      plannedAt: '2026-07-27T12:00:00.000Z',
      planSource: 'local-companion' as const,
      intentMode: 'describe-goal' as const,
      plannerRole: 'fast' as const,
    };
    const identity = {
      projectName: 'Campaign',
      projectId: 'project-1',
      recipeName: 'Batch Look',
      plannerProvenance,
      omitPlannerFingerprint: true,
    };
    const terminalReports = [
      projectBatchReportSummary({
        ...identity,
        processed: 1,
        skipped: 0,
        exports: 1,
        skippedReasons: [],
        completedAt: 0,
      }),
      projectBatchPartialReportSummary({
        ...identity,
        processed: 1,
        exports: 1,
        error: 'Interrupted.',
        completedAt: 0,
      }),
      projectBatchCancellationReportSummary({
        ...identity,
        processed: 1,
        skipped: 0,
        exports: 1,
        remaining: 0,
        uncertain: 0,
        skippedReasons: [],
        uncertainReasons: [],
        cancelledAt: 0,
      }),
    ];
    for (const report of terminalReports) {
      expect(report).toContain(
        'Reported planner (unverified): Gemini · gemini-fast · fast · describe-goal',
      );
      expect(report).not.toContain(plannerProvenance.planFingerprint);
    }
  });

  it('bounds and sanitizes display fields without truncating mandatory report facts', () => {
    const identity = {
      projectName: `Campaign\nFORGED PROJECT ${'P'.repeat(400)}`,
      projectId: `project\u0000FORGED-ID-${'I'.repeat(1_100)}`,
      recipeName: `Batch\nFORGED RECIPE ${'R'.repeat(400)}`,
      plannerProvenance: {
        kind: 'ai-treatment-plan-v1' as const,
        providerLabel: 'Provider'.repeat(50),
        modelLabel: 'Model'.repeat(60),
        planFingerprint: 'fnv1a64:0123456789abcdef',
        plannedAt: '2026-07-28T12:00:00.000Z',
        planSource: 'local-companion' as const,
        intentMode: 'describe-goal' as const,
        plannerRole: 'fast' as const,
      },
    };
    const cancellation = projectBatchCancellationReportSummary({
      ...identity,
      processed: 12,
      skipped: 34,
      exports: 56,
      remaining: 78,
      uncertain: 1,
      skippedReasons: Array.from(
        { length: 5 },
        (_, index) => `Skipped reason ${index} ${'S'.repeat(200)}`,
      ),
      uncertainReasons: Array.from(
        { length: 5 },
        (_, index) => `Uncertain reason ${index} ${'U'.repeat(200)}`,
      ),
      cancelledAt: 0,
    });
    expect(cancellation.length).toBeLessThanOrEqual(800);
    expect(cancellation).toContain(
      'Canceled outcome: 12 processed; 34 skipped; 78 remaining; 1 uncertain; browser download requests initiated: 56.',
    );
    expect(cancellation).toContain('Canceled: 1970-01-01T00:00:00.000Z');
    expect(cancellation).toContain(
      'Outputs are not retained; this record cannot confirm local filesystem persistence.',
    );
    expect(cancellation.match(/Additional reasons omitted\./g)).toHaveLength(2);
    expect(cancellation).not.toContain('\nFORGED');
    expect(cancellation).not.toContain('\u0000');

    const completed = projectBatchReportSummary({
      ...identity,
      processed: 12,
      skipped: 34,
      exports: 56,
      skippedReasons: Array.from(
        { length: 5 },
        (_, index) => `Skipped reason ${index} ${'S'.repeat(200)}`,
      ),
      completedAt: 0,
    });
    expect(completed.length).toBeLessThanOrEqual(800);
    expect(completed).toContain(
      'Processed: 12; skipped: 34; browser download requests initiated: 56.',
    );
    expect(completed).toContain('Completed: 1970-01-01T00:00:00.000Z');
    expect(completed).toContain(
      'Outputs are not retained; this record cannot confirm local filesystem persistence.',
    );
    expect(completed).toContain('Additional reasons omitted.');

    const partial = projectBatchPartialReportSummary({
      ...identity,
      processed: 12,
      exports: 56,
      error: `Failure\nFORGED OUTCOME ${'E'.repeat(1_000)}`,
      completedAt: 0,
    });
    expect(partial.length).toBeLessThanOrEqual(800);
    expect(partial).toContain(
      'Partial outcome: 12 completed targets; skipped: unknown; browser download requests initiated: 56.',
    );
    expect(partial).toContain(
      'Outputs are not retained; this record cannot confirm local filesystem persistence. Review this uncertain attempt before retrying.',
    );
    expect(partial).not.toContain('\nFORGED');
  });

  it('fails changed or deleted projects before snapshot materialization', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-stale-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const reviewed = project();
    await submit(database, reviewed);
    const materialize = vi.fn(
      async (ref: LibraryProject['documents'][number]) =>
        new File(['bytes'], ref.title),
    );
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => ({ ...reviewed, updatedAt: 11 }),
      getRuntime: () => runtime([]),
      materialization: { loadSnapshotFile: materialize },
    });
    await coordinator.runNext();
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('failed');
    expect(job?.outcome?.kind).toBe('failed');
    expect(materialize).not.toHaveBeenCalled();
  });

  it('records a real zero-file safe skip in the terminal report without replay or uncertainty', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-partial-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    current.documents = [
      ...current.documents,
      {
        ...current.documents[0]!,
        id: 'missing-doc',
        title: 'missing.png',
        source: { kind: 'snapshot', tileDocumentId: 'missing-private-tile' },
      },
    ];
    await submit(database, current);
    const materialize = vi.fn(
      async (ref: LibraryProject['documents'][number]) =>
        ref.id === 'missing-doc'
          ? null
          : new File(['bytes'], ref.title, { type: 'image/png' }),
    );
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      materialization: { loadSnapshotFile: materialize },
    }).runNext();
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('succeeded');
    const items = await database.listItems(job?.id ?? 'missing');
    expect(items.items.map((item) => item.status)).toEqual([
      'succeeded',
      'skipped',
    ]);
    expect(job?.batchSummary).toMatchObject({
      total: 2,
      completed: 2,
      processed: 1,
      skipped: 1,
      resumeSafety: 'safe',
    });
    expect(job?.steps.some((step) => step.status === 'uncertain')).toBe(false);
    expect(
      job?.artifacts.find((artifact) => artifact.kind === 'report'),
    ).toMatchObject({
      summary: expect.stringContaining(
        'Skipped reasons: Could not reconstruct the saved snapshot for "missing.png".',
      ),
      metrics: { processed: 1, skipped: 1, exported: 1 },
    });
    expect(materialize).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(job)).not.toContain('missing-private-tile');
  });

  it('fails closed before target execution when a V3 checkpoint ledger is corrupt or incomplete', async () => {
    for (const ledger of [
      { items: [], corruptCount: 1 },
      { items: [], corruptCount: 0 },
    ]) {
      const database = new AutomationJobsDatabase({
        databaseName: `coord-ledger-invalid-${Math.random()}`,
        indexedDb: new IDBFactory(),
      });
      const current = project();
      await submit(database, current);
      const ran = vi.fn(
        async (
          _recipe: AutomationRecipe,
          documents: readonly LibraryProject['documents'][number][],
        ) => completedTarget(documents),
      );
      vi.spyOn(database, 'listItems').mockResolvedValueOnce(ledger);
      await expect(
        new AutomationJobCoordinator({
          database,
          ownerId: 'tab-a',
          getProject: async () => current,
          getRuntime: () => runtime([]),
          runProjectBatch: ran,
        }).runNext(),
      ).resolves.toMatchObject({ status: 'ran' });
      expect(ran).not.toHaveBeenCalled();
      expect((await database.list()).jobs[0]).toMatchObject({
        status: 'failed',
        outcome: {
          kind: 'failed',
          error: expect.stringMatching(/checkpoint ledger/),
        },
      });
    }
  });

  it('fails closed before target execution when claimed V3 summary totals are forged', async () => {
    for (const field of [
      'completed',
      'processed',
      'skipped',
      'exported',
      'nextOrdinal',
    ] as const) {
      const database = new AutomationJobsDatabase({
        databaseName: `coord-ledger-summary-${field}-${Math.random()}`,
        indexedDb: new IDBFactory(),
      });
      const current = project();
      await submit(database, current);
      const claim = database.claim.bind(database);
      vi.spyOn(database, 'claim').mockImplementation(async (...args) => {
        const result = await claim(...args);
        if (result.status !== 'claimed') return result;
        return {
          ...result,
          job: {
            ...result.job,
            batchSummary: { ...result.job.batchSummary!, [field]: 1 },
          },
        };
      });
      const ran = vi.fn(
        async (
          _recipe: AutomationRecipe,
          documents: readonly LibraryProject['documents'][number][],
        ) => completedTarget(documents),
      );
      await new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => current,
        getRuntime: () => runtime([]),
        runProjectBatch: ran,
      }).runNext();
      expect(ran).not.toHaveBeenCalled();
      expect((await database.list()).jobs[0]).toMatchObject({
        status: 'failed',
        outcome: {
          kind: 'failed',
          error: expect.stringMatching(/checkpoint totals/),
        },
      });
    }
  });

  it('fails closed before target execution when the V3 terminal prefix is noncontiguous', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-ledger-noncontiguous-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    current.documents = [
      ...current.documents,
      {
        ...current.documents[0]!,
        id: 'second',
        title: 'second.png',
        source: { kind: 'snapshot', tileDocumentId: 'second-tile' },
      },
    ];
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    const initialClaim = await database.claim(jobId, 'seed', 10_000);
    if (initialClaim.status !== 'claimed')
      throw new Error('Expected seed claim.');
    await database.beginItem(jobId, initialClaim.fence, 0);
    await database.finishItem(jobId, initialClaim.fence, 0, 0);
    await database.requestControl(jobId, 'pause', 'seed');
    await database.transition(jobId, initialClaim.fence, { status: 'paused' });
    await database.requestControl(jobId, 'resume', 'seed');
    const ledger = await database.listItems(jobId);
    vi.spyOn(database, 'listItems').mockResolvedValueOnce({
      corruptCount: 0,
      items: [
        {
          ...ledger.items[0]!,
          status: 'pending',
          startedAt: null,
          endedAt: null,
        },
        { ...ledger.items[1]!, status: 'succeeded', startedAt: 1, endedAt: 1 },
      ],
    });
    const ran = vi.fn(
      async (
        _recipe: AutomationRecipe,
        documents: readonly LibraryProject['documents'][number][],
      ) => completedTarget(documents),
    );
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: ran,
    }).runNext();
    expect(ran).not.toHaveBeenCalled();
    expect((await database.load(jobId)).job).toMatchObject({
      status: 'failed',
      outcome: { error: expect.stringMatching(/terminal prefix/) },
    });
  });

  it('fails an approved-canary materialization mismatch before any other target can run', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-canary-mismatch-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    current.documents = [
      ...current.documents,
      {
        ...current.documents[0]!,
        id: 'second',
        title: 'second.png',
        source: { kind: 'snapshot', tileDocumentId: 'second-private-tile' },
      },
    ];
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'canary-mismatch',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe,
          approvedCanaryDocumentRefId: current.documents[0]!.id,
        },
        current,
      ),
    );
    const calls: string[] = [];
    const materialize = vi.fn(async () => null);
    const ran = vi.fn(
      async (
        _recipe: AutomationRecipe,
        documents: readonly LibraryProject['documents'][number][],
      ) => completedTarget(documents),
    );
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime(calls),
      materialization: { loadSnapshotFile: materialize },
      runProjectBatch: ran,
    }).runNext();
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('failed');
    expect(materialize).toHaveBeenCalledTimes(1);
    expect(ran).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(job?.artifacts).toEqual([]);
  });

  it('isolates a runner failure without retaining materialized file data', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-fail-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: async () => {
        throw new Error('look engine exploded');
      },
    }).runNext();
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('interrupted');
    expect(
      (await database.listItems(job?.id ?? 'missing')).items[0],
    ).toMatchObject({
      status: 'uncertain',
      skipReason: expect.stringMatching(/look engine exploded/),
    });
    expect(JSON.stringify(job)).not.toContain('private-file-bytes');
  });

  it('contains heartbeat storage failures and stops through the run guard', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-heartbeat-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    vi.spyOn(database, 'renewLease').mockRejectedValueOnce(
      new Error('temporary IndexedDB failure'),
    );
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      heartbeatMs: 1,
      runProjectBatch: async (
        _recipe,
        _documents,
        _runtime,
        _variables,
        _deps,
        guard,
      ) => {
        await new Promise<void>((resolve) => setTimeout(resolve, 12));
        await guard?.checkpoint?.();
        throw new Error('guard should have stopped execution');
      },
    }).runNext();
    expect(result).toMatchObject({ status: 'lost-fence' });
  });

  it('cancels at the confirmed target boundary before a report is committed', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-cancel-finish-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => current,
        getRuntime: () => runtime([]),
        runProjectBatch: async (_recipe, documents) => {
          await database.requestControl(jobId, 'cancel', 'operator');
          return completedTarget(documents);
        },
      }).runNext(),
    ).resolves.toMatchObject({ status: 'ran' });
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('cancelled');
    expect(job?.lease).toBeNull();
    expect(job?.outcome).toMatchObject({ kind: 'cancelled' });
    expect(job?.steps.find((step) => step.id === 'run-batch')?.status).toBe(
      'skipped',
    );
    expect(job?.steps.some((step) => step.status === 'uncertain')).toBe(false);
    expect(
      job?.artifacts.filter(
        (artifact) =>
          artifact.kind === 'report' && artifact.id === `report:${jobId}`,
      ),
    ).toHaveLength(1);
    expect(
      job?.artifacts.find((artifact) => artifact.kind === 'report'),
    ).toMatchObject({
      summary: expect.stringContaining(
        'Canceled outcome: 1 processed; 0 skipped; 0 remaining; 0 uncertain; browser download requests initiated: 0.',
      ),
      metrics: { processed: 1, skipped: 0, exported: 0 },
    });
  });

  it('replaces an earlier canonical completion report with the shared ledger-derived cancellation report', async () => {
    let clock = 0;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-cancel-replace-report-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    const crashed = await database.claim(jobId, 'crashed-tab', 10);
    if (crashed.status !== 'claimed') throw new Error('expected seeded claim');
    await database.appendArtifact(jobId, crashed.fence, {
      kind: 'report',
      id: `report:${jobId}`,
      name: 'Project Batch Report',
      summary: 'Earlier completion report.',
      metrics: { processed: 0, skipped: 0, exported: 0 },
      createdAt: clock,
    });
    clock = 10;
    await database.recoverStaleRunning();
    await database.requestControl(jobId, 'resume', 'operator');

    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => current,
        getRuntime: () => runtime([]),
        now: () => clock,
        runProjectBatch: async (_recipe, documents) => {
          await database.requestControl(jobId, 'cancel', 'operator');
          return completedTarget(documents);
        },
      }).runNext(),
    ).resolves.toMatchObject({ status: 'ran' });

    const cancelled = (await database.load(jobId)).job;
    const reports =
      cancelled?.artifacts.filter(
        (artifact) => artifact.id === `report:${jobId}`,
      ) ?? [];
    expect(cancelled?.status).toBe('cancelled');
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      kind: 'report',
      name: 'Project Batch Cancellation Report',
      summary: expect.stringContaining(
        'Canceled outcome: 1 processed; 0 skipped; 0 remaining; 0 uncertain; browser download requests initiated: 0.',
      ),
    });
    expect(
      reports[0]?.kind === 'report' ? reports[0].summary : '',
    ).not.toContain('Earlier completion report.');
  });

  it('records exactly one copy-ready cancellation receipt for an uncertain active target', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-cancel-uncertain-receipt-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: async () => {
        await database.requestControl(jobId, 'cancel', 'operator');
        throw new Error(
          'The render stopped after an unconfirmed output request.',
        );
      },
    }).runNext();
    const job = (await database.load(jobId)).job;
    expect(job).toMatchObject({
      status: 'cancelled',
      batchSummary: {
        processed: 0,
        skipped: 0,
        exported: 0,
        completed: 0,
        resumeSafety: 'uncertain',
      },
    });
    expect((await database.listItems(jobId)).items[0]).toMatchObject({
      status: 'uncertain',
    });
    const reports =
      job?.artifacts.filter(
        (artifact) =>
          artifact.kind === 'report' && artifact.id === `report:${jobId}`,
      ) ?? [];
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      summary: expect.stringContaining(
        'Canceled outcome: 0 processed; 0 skipped; 0 remaining; 1 uncertain; browser download requests initiated: 0.',
      ),
      metrics: { processed: 0, skipped: 0, exported: 0 },
    });
  });

  it('cancels before the first target without inventing uncertain work', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-cancel-before-target-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    const ran = vi.fn(
      async (
        _recipe: AutomationRecipe,
        documents: readonly LibraryProject['documents'][number][],
      ) => completedTarget(documents),
    );
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => {
        await database.requestControl(jobId, 'cancel', 'operator');
        return current;
      },
      getRuntime: () => runtime([]),
      runProjectBatch: ran,
    }).runNext();
    expect(result).toMatchObject({ status: 'ran' });
    expect(ran).not.toHaveBeenCalled();
    const job = (await database.load(jobId)).job;
    expect(job).toMatchObject({
      status: 'cancelled',
      outcome: { kind: 'cancelled' },
    });
    expect(job?.steps.find((step) => step.id === 'run-batch')?.status).toBe(
      'skipped',
    );
    expect(job?.steps.some((step) => step.status === 'uncertain')).toBe(false);
  });

  it('atomically records the cancellation report when cancellation wins before a missing-project failure', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-cancel-missing-project-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    const finalize = vi.spyOn(database, 'finalizeProjectBatchCancellation');
    const ran = vi.fn(
      async (
        _recipe: AutomationRecipe,
        documents: readonly LibraryProject['documents'][number][],
      ) => completedTarget(documents),
    );
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => {
        await database.requestControl(jobId, 'cancel', 'operator');
        return null;
      },
      getRuntime: () => runtime([]),
      runProjectBatch: ran,
    }).runNext();

    expect(result).toMatchObject({ status: 'ran' });
    expect(ran).not.toHaveBeenCalled();
    expect(finalize).toHaveBeenCalledTimes(1);
    const job = (await database.load(jobId)).job;
    expect(job).toMatchObject({
      status: 'cancelled',
      outcome: { kind: 'cancelled' },
    });
    expect(
      job?.artifacts.filter((artifact) => artifact.id === `report:${jobId}`),
    ).toHaveLength(1);
    expect(
      job?.artifacts.find((artifact) => artifact.id === `report:${jobId}`),
    ).toMatchObject({
      kind: 'report',
      name: 'Project Batch Cancellation Report',
      summary: expect.stringContaining(
        'Canceled outcome: 0 processed; 0 skipped; 1 remaining; 0 uncertain; browser download requests initiated: 0.',
      ),
    });
  });

  it('reports lost-fence rather than ran when a before-first-target cancel cannot commit', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-cancel-before-target-fenced-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    vi.spyOn(database, 'finalizeProjectBatchCancellation').mockResolvedValue({
      status: 'fenced',
    });
    const ran = vi.fn(
      async (
        _recipe: AutomationRecipe,
        documents: readonly LibraryProject['documents'][number][],
      ) => completedTarget(documents),
    );
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => {
        await database.requestControl(jobId, 'cancel', 'operator');
        return current;
      },
      getRuntime: () => runtime([]),
      runProjectBatch: ran,
    }).runNext();
    expect(result).toMatchObject({ status: 'lost-fence' });
    expect(ran).not.toHaveBeenCalled();
    expect((await database.load(jobId)).job?.status).toBe('running');
  });

  it('gives cancel precedence over a pending pause request', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-cancel-failure-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => current,
        getRuntime: () => runtime([]),
        runProjectBatch: async (_recipe, documents) => {
          await database.requestControl(jobId, 'pause', 'operator');
          await database.requestControl(jobId, 'cancel', 'operator');
          return completedTarget(documents);
        },
      }).runNext(),
    ).resolves.toMatchObject({ status: 'ran' });
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('cancelled');
    expect(job?.lease).toBeNull();
    expect(job?.outcome).toMatchObject({ kind: 'cancelled' });
  });

  it('stops at the current boundary when the durable pause transition loses its fence', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-pause-fenced-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    current.documents = [
      ...current.documents,
      {
        ...current.documents[0]!,
        id: 'second',
        title: 'second.png',
        source: { kind: 'snapshot', tileDocumentId: 'second-tile' },
      },
    ];
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    const transition = database.transition.bind(database);
    vi.spyOn(database, 'transition').mockImplementation(
      async (id, fence, completion) =>
        completion.status === 'paused'
          ? { status: 'fenced' }
          : transition(id, fence, completion),
    );
    const invoked: string[] = [];
    const result = await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: async (_recipe, documents) => {
        invoked.push(documents[0]!.id);
        await database.requestControl(jobId, 'pause', 'operator');
        return completedTarget(documents);
      },
    }).runNext();
    expect(result).toMatchObject({ status: 'lost-fence' });
    expect(invoked).toEqual(['project-1-doc']);
    expect((await database.load(jobId)).job?.status).toBe('running');
  });

  it('pauses after the current target, resumes only pending targets, and publishes ledger progress', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-pause-resume-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    current.documents = [
      ...current.documents,
      {
        ...current.documents[0]!,
        id: 'second',
        title: 'second.png',
        source: { kind: 'snapshot', tileDocumentId: 'second-private-tile' },
      },
    ];
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    const invoked: string[] = [];
    const changed: string[] = [];
    let requestPause = true;
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      onChanged: (id) => changed.push(id),
      runProjectBatch: async (_recipe, documents) => {
        invoked.push(documents[0]!.id);
        if (requestPause) {
          requestPause = false;
          await database.requestControl(jobId, 'pause', 'operator');
        }
        return completedTarget(documents);
      },
    });
    await expect(coordinator.runNext()).resolves.toMatchObject({
      status: 'ran',
    });
    expect((await database.load(jobId)).job).toMatchObject({
      status: 'paused',
      batchSummary: { completed: 1, nextOrdinal: 1, resumeSafety: 'safe' },
    });
    expect(invoked).toEqual(['project-1-doc']);
    await expect(
      database.requestControl(jobId, 'resume', 'operator'),
    ).resolves.toMatchObject({ status: 'updated' });
    await expect(coordinator.runNext()).resolves.toMatchObject({
      status: 'ran',
    });
    expect(invoked).toEqual(['project-1-doc', 'second']);
    expect(
      (await database.listItems(jobId)).items.map((item) => item.status),
    ).toEqual(['succeeded', 'succeeded']);
    expect((await database.load(jobId)).job).toMatchObject({
      status: 'succeeded',
      batchSummary: { processed: 2, completed: 2, nextOrdinal: 2 },
    });
    expect(changed).toContain(jobId);
    expect(
      (await database.listEvents(jobId)).events.some(
        (event) =>
          event.payload.type === 'progress' &&
          event.payload.completed === 2 &&
          event.payload.total === 2,
      ),
    ).toBe(true);
  });

  it('stops heartbeat renewals after a terminal v3 batch', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-heartbeat-stop-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const renew = vi.spyOn(database, 'renewLease');
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      heartbeatMs: 1,
      runProjectBatch: async (
        _recipe,
        documents,
        _runtime,
        _variables,
        _deps,
        guard,
      ) => {
        await guard?.checkpoint?.();
        return completedTarget(documents);
      },
    }).runNext();
    const callsAtTerminal = renew.mock.calls.length;
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(renew.mock.calls.length).toBe(callsAtTerminal);
  });

  it('bounds audit samples and progress records while preserving the terminal report', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-audit-caps-${Math.random()}`,
      indexedDb: new IDBFactory(),
      policy: { maxArtifactsPerJob: 3, maxEventsPerJob: 3 },
    });
    const current = project();
    current.documents = Array.from({ length: 5 }, (_, ordinal) => ({
      ...current.documents[0]!,
      id: `asset-${ordinal}`,
      title: `asset-${ordinal}.png`,
      source: {
        kind: 'snapshot' as const,
        tileDocumentId: `private-${ordinal}`,
      },
    }));
    const exportRecipe: AutomationRecipe = {
      ...recipe,
      steps: [{ type: 'export', export: { format: 'png', fileSuffix: 'web' } }],
    };
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'audit-caps',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe: exportRecipe,
        },
        current,
      ),
    );
    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => current,
        getRuntime: () => runtime([]),
        runProjectBatch: async (
          _recipe,
          documents,
          _runtime,
          _variables,
          _deps,
          _guard,
          _observer,
          stepObserver,
        ) => {
          const document = documents[0]!;
          const fileName = `${document.id}-web.png`;
          await stepObserver?.({
            documentId: document.id,
            title: document.title,
            file: new File(['bytes'], document.title),
            index: 0,
            step: {
              index: 0,
              label: 'Export',
              status: 'ran',
              type: 'export',
              artifact: { fileName, format: 'png', quality: 1, scale: 1 },
            },
          });
          return completedTarget(documents, fileName);
        },
      }).runNext(),
    ).resolves.toMatchObject({ status: 'ran' });
    const job = (await database.list()).jobs[0]!;
    expect(job.status).toBe('succeeded');
    expect(job.batchSummary).toMatchObject({
      total: 5,
      processed: 5,
      exported: 5,
    });
    expect(
      job.artifacts.filter((artifact) => artifact.kind === 'file-export'),
    ).toHaveLength(2);
    expect(
      job.artifacts.find((artifact) => artifact.kind === 'report'),
    ).toBeDefined();
    expect(
      (await database.listEvents(job.id)).events.length,
    ).toBeLessThanOrEqual(3);
  });

  it('coalesces high-frequency target notifications while retaining urgent lifecycle notifications', async () => {
    // This assertion is about the coalescer's 75 ms window, not wall-clock
    // throughput. Under the full suite, IndexedDB/event-loop contention can
    // stretch the 30-target replay past several real timer windows and make
    // the count depend on unrelated test load. Keep the timer deterministic
    // while leaving promise/IndexedDB scheduling real.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const database = new AutomationJobsDatabase({
        databaseName: `coord-change-coalescing-${Math.random()}`,
        indexedDb: new IDBFactory(),
      });
      const current = project();
      current.documents = Array.from({ length: 30 }, (_, ordinal) => ({
        ...current.documents[0]!,
        id: `asset-${ordinal}`,
        title: `asset-${ordinal}.png`,
        source: {
          kind: 'snapshot' as const,
          tileDocumentId: `tile-${ordinal}`,
        },
      }));
      await submit(database, current);
      const notifications: boolean[] = [];
      let releaseLastTarget: (() => void) | undefined;
      const lastTargetStarted = new Promise<void>((resolve) => {
        releaseLastTarget = resolve;
      });
      let lastTargetObserved: (() => void) | undefined;
      const lastTargetWaiting = new Promise<void>((resolve) => {
        lastTargetObserved = resolve;
      });
      const run = new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => current,
        getRuntime: () => runtime([]),
        onChanged: (_id, options) =>
          notifications.push(options?.urgent ?? true),
        runProjectBatch: async (_recipe, documents) => {
          if (documents[0]!.id === 'asset-29') {
            lastTargetObserved?.();
            await lastTargetStarted;
          }
          return completedTarget(documents);
        },
      }).runNext();
      await lastTargetWaiting;
      await vi.advanceTimersByTimeAsync(100);
      expect(notifications.filter((urgent) => !urgent)).toHaveLength(1);
      releaseLastTarget?.();
      await run;
      expect(notifications.filter((urgent) => urgent).length).toBeGreaterThan(
        0,
      );
      expect(notifications.length).toBeLessThan(12);
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers a stale report phase without loading a deleted project or replaying completed targets', async () => {
    let clock = 0;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-recover-report-pending-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    const current = project();
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'recover-report-pending',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((document) => document.id),
          recipe,
          approvedCanaryDocumentRefId: current.documents[0]!.id,
        },
        current,
      ),
    );
    const jobId = (await database.list()).jobs[0]!.id;
    const claim = await database.claim(jobId, 'crashed-tab', 10);
    if (claim.status !== 'claimed') throw new Error('Expected a claimed job.');
    await database.updateStep(jobId, claim.fence, 'preflight', {
      status: 'running',
    });
    await database.updateStep(jobId, claim.fence, 'preflight', {
      status: 'succeeded',
    });
    await database.updateStep(jobId, claim.fence, 'run-batch', {
      status: 'running',
    });
    const item = (await database.listItems(jobId)).items[0]!;
    await database.beginItem(jobId, claim.fence, item.ordinal);
    await database.finishItem(jobId, claim.fence, item.ordinal, 0);
    await database.updateStep(jobId, claim.fence, 'run-batch', {
      status: 'succeeded',
    });
    clock = 10;
    await database.recoverStaleRunning();
    await database.requestControl(jobId, 'resume', 'operator');
    const reruns = vi.fn(
      async (
        _recipe: AutomationRecipe,
        documents: readonly LibraryProject['documents'][number][],
      ) => completedTarget(documents),
    );
    const getProject = vi.fn(async () => null);
    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'new-tab',
        getProject,
        getRuntime: () => runtime([]),
        runProjectBatch: reruns,
      }).runNext(),
    ).resolves.toMatchObject({ status: 'ran' });
    const recovered = (await database.load(jobId)).job;
    expect(recovered?.status).toBe('succeeded');
    expect(getProject).not.toHaveBeenCalled();
    expect(reruns).not.toHaveBeenCalled();
    expect(
      recovered?.artifacts.filter(
        (artifact) =>
          artifact.kind === 'report' && artifact.id === `report:${jobId}`,
      ),
    ).toHaveLength(1);
  });

  it('terminalizes a recovered job with an existing report without duplicating it or replaying targets', async () => {
    let clock = 0;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-recover-existing-report-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    const claim = await database.claim(jobId, 'crashed-tab', 10);
    if (claim.status !== 'claimed') throw new Error('Expected a claimed job.');
    await database.updateStep(jobId, claim.fence, 'preflight', {
      status: 'running',
    });
    await database.updateStep(jobId, claim.fence, 'preflight', {
      status: 'succeeded',
    });
    await database.updateStep(jobId, claim.fence, 'run-batch', {
      status: 'running',
    });
    const item = (await database.listItems(jobId)).items[0]!;
    await database.beginItem(jobId, claim.fence, item.ordinal);
    await database.finishItem(jobId, claim.fence, item.ordinal, 0);
    await database.updateStep(jobId, claim.fence, 'run-batch', {
      status: 'succeeded',
    });
    await database.updateStep(jobId, claim.fence, 'record-report', {
      status: 'running',
    });
    await database.appendArtifact(jobId, claim.fence, {
      kind: 'report',
      id: `report:${jobId}`,
      name: 'Project Batch Report',
      summary: 'Existing durable report.',
      metrics: { processed: 1, skipped: 0, exported: 0 },
      createdAt: clock,
    });
    await database.updateStep(jobId, claim.fence, 'record-report', {
      status: 'succeeded',
    });
    clock = 10;
    await database.recoverStaleRunning();
    await database.requestControl(jobId, 'resume', 'operator');
    const reruns = vi.fn(
      async (
        _recipe: AutomationRecipe,
        documents: readonly LibraryProject['documents'][number][],
      ) => completedTarget(documents),
    );
    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'new-tab',
        getProject: async () => current,
        getRuntime: () => runtime([]),
        runProjectBatch: reruns,
      }).runNext(),
    ).resolves.toMatchObject({ status: 'ran' });
    const recovered = (await database.load(jobId)).job;
    expect(recovered?.status).toBe('succeeded');
    expect(reruns).not.toHaveBeenCalled();
    expect(
      recovered?.artifacts.filter(
        (artifact) =>
          artifact.kind === 'report' && artifact.id === `report:${jobId}`,
      ),
    ).toHaveLength(1);
  });

  it('marks the active v3 target uncertain when its runner fails', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-stream-failure-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    current.documents = [
      ...current.documents,
      {
        ...current.documents[0]!,
        id: 'second',
        title: 'same.png',
        source: { kind: 'snapshot', tileDocumentId: 'second-tile' },
      },
    ];
    const exportRecipe: AutomationRecipe = {
      ...recipe,
      steps: [{ type: 'export', export: { format: 'png', fileSuffix: 'web' } }],
    };
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'stream-failure',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe: exportRecipe,
        },
        current,
      ),
    );
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: async (
        _recipe,
        documents,
        _runtime,
        _variables,
        _deps,
        _guard,
        observer,
      ) => {
        const first = new File(['bytes'], documents[0]!.title, {
          type: 'image/png',
        });
        await observer?.({
          documentId: documents[0]!.id,
          title: documents[0]!.title,
          file: first,
          index: 0,
          result: {
            documentName: first.name,
            exportFiles: ['same-web.png'],
            notes: [],
            parameters: {},
            recipeId: 'batch-look',
            recipeName: 'Batch Look',
            steps: [
              {
                index: 0,
                label: 'Export',
                status: 'ran',
                type: 'export',
                artifact: {
                  fileName: 'same-web.png',
                  format: 'png',
                  quality: 1,
                  scale: 1,
                },
              },
            ],
          },
        });
        throw new Error('second source failed');
      },
    }).runNext();
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('interrupted');
    expect(
      (await database.listItems(job?.id ?? 'missing')).items[0],
    ).toMatchObject({
      status: 'uncertain',
      skipReason: expect.stringMatching(/second source failed/),
    });
    expect(job?.batchSummary).toMatchObject({
      resumeSafety: 'uncertain',
      nextOrdinal: 0,
    });
  });

  it('requires review when an export completes before a later recipe step fails', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-export-then-fail-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    const exportThenFail: AutomationRecipe = {
      ...recipe,
      steps: [
        { type: 'export', export: { format: 'png', fileSuffix: 'proof' } },
        { type: 'apply-look-preset', presetId: 'clarity-pop' },
      ],
    };
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'export-then-fail',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe: exportThenFail,
        },
        current,
      ),
    );
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: async (
        _recipe,
        documents,
        _runtime,
        _variables,
        _deps,
        _guard,
        _observer,
        stepObserver,
      ) => {
        const file = new File(['bytes'], documents[0]!.title, {
          type: 'image/png',
        });
        await stepObserver?.({
          documentId: documents[0]!.id,
          title: documents[0]!.title,
          file,
          index: 0,
          step: {
            index: 0,
            label: 'Export',
            status: 'ran',
            type: 'export',
            artifact: {
              fileName: 'asset-proof.png',
              format: 'png',
              quality: 1,
              scale: 1,
            },
          },
        });
        throw new Error('look engine exploded');
      },
    }).runNext();
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('interrupted');
    expect(
      (await database.listItems(job?.id ?? 'missing')).items[0],
    ).toMatchObject({
      status: 'uncertain',
      skipReason: expect.stringMatching(/look engine exploded/),
    });
    // The export receipt is durable even though the target itself is unsafe to
    // replay. It proves a browser request was initiated, never persistence.
    expect(job?.batchSummary).toMatchObject({
      exported: 1,
      resumeSafety: 'uncertain',
    });
    expect(
      (await database.listItems(job?.id ?? 'missing')).items[0],
    ).toMatchObject({ exportCount: 1 });
    expect(
      job?.artifacts.filter((artifact) => artifact.kind === 'file-export'),
    ).toHaveLength(1);
  });

  it('writes a cancellation report with the confirmed export when a later operator note is cancelled', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-export-then-cancel-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    const exportThenNote: AutomationRecipe = {
      ...recipe,
      steps: [
        { type: 'export', export: { format: 'png', fileSuffix: 'proof' } },
        { type: 'operator-note', note: 'Review the finished output.' },
      ],
    };
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'export-then-cancel',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe: exportThenNote,
        },
        current,
      ),
    );
    const jobId = (await database.list()).jobs[0]!.id;
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: async (
        _recipe,
        documents,
        _runtime,
        _variables,
        _deps,
        _guard,
        _observer,
        stepObserver,
      ) => {
        const file = new File(['bytes'], documents[0]!.title, {
          type: 'image/png',
        });
        await stepObserver?.({
          documentId: documents[0]!.id,
          title: documents[0]!.title,
          file,
          index: 0,
          step: {
            index: 0,
            label: 'Export',
            status: 'ran',
            type: 'export',
            artifact: {
              fileName: 'asset-proof.png',
              format: 'png',
              quality: 1,
              scale: 1,
            },
          },
        });
        await database.requestControl(jobId, 'cancel', 'operator');
        throw new Error('Operator note was cancelled.');
      },
    }).runNext();
    const job = (await database.load(jobId)).job;
    expect(job?.status).toBe('cancelled');
    expect(job?.batchSummary).toMatchObject({
      exported: 1,
      resumeSafety: 'uncertain',
    });
    expect((await database.listItems(jobId)).items[0]).toMatchObject({
      status: 'uncertain',
      exportCount: 1,
    });
    expect(
      job?.artifacts.filter((artifact) => artifact.kind === 'file-export'),
    ).toHaveLength(1);
    expect(
      job?.artifacts.find((artifact) => artifact.kind === 'report'),
    ).toMatchObject({ metrics: { exported: 1 } });
  });

  it('renews and receipts a long completed export before cancellation stops the next recipe step', async () => {
    let clock = 0;
    const database = new AutomationJobsDatabase({
      databaseName: `coord-long-export-cancel-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => clock,
    });
    const current = project();
    const exportThenLook: AutomationRecipe = {
      ...recipe,
      steps: [
        { type: 'export', export: { format: 'png', fileSuffix: 'proof' } },
        { type: 'apply-look-preset', presetId: 'clarity-pop' },
      ],
    };
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'long-export-cancel',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe: exportThenLook,
        },
        current,
      ),
    );
    const jobId = (await database.list()).jobs[0]!.id;
    const calls: string[] = [];
    const activeRuntime = runtime(calls);
    if (!activeRuntime.actions) throw new Error('Expected canvas actions.');
    activeRuntime.actions.exportComposite = async (request) => {
      clock = 12_001;
      await request.beforeDownload?.();
      await database.requestControl(jobId, 'cancel', 'operator');
    };

    await expect(
      new AutomationJobCoordinator({
        database,
        ownerId: 'tab-a',
        getProject: async () => current,
        getRuntime: () => activeRuntime,
        now: () => clock,
        materialization: {
          loadSnapshotFile: async (ref) =>
            new File(['bytes'], ref.title, { type: 'image/png' }),
        },
      }).runNext(),
    ).resolves.toMatchObject({ status: 'ran' });
    const job = (await database.load(jobId)).job;
    expect(job).toMatchObject({
      status: 'cancelled',
      batchSummary: { exported: 1, resumeSafety: 'uncertain' },
    });
    expect((await database.listItems(jobId)).items[0]).toMatchObject({
      status: 'uncertain',
      exportCount: 1,
    });
    expect(
      job?.artifacts.filter((artifact) => artifact.kind === 'file-export'),
    ).toHaveLength(1);
    expect(
      job?.artifacts.find((artifact) => artifact.kind === 'report'),
    ).toMatchObject({ metrics: { exported: 1 } });
    expect(calls).toEqual(['open:asset.png']);
  });

  it('does not let a heartbeat renewal hide a completed-export receipt when cancellation wins', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-heartbeat-export-cancel-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    await submit(database, current);
    const jobId = (await database.list()).jobs[0]!.id;
    const originalRenew = database.renewLease.bind(database);
    let startedRenewal: (() => void) | undefined;
    const heldRenewal = new Promise<void>((resolve) => {
      startedRenewal = resolve;
    });
    let renewals = 0;
    let holdRenewal = false;
    vi.spyOn(database, 'renewLease').mockImplementation(async (...args) => {
      renewals += 1;
      if (holdRenewal) await heldRenewal;
      return originalRenew(...args);
    });
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      heartbeatMs: 1,
      runProjectBatch: async (
        _recipe,
        documents,
        _runtime,
        _variables,
        _deps,
        guard,
        _observer,
        stepObserver,
      ) => {
        holdRenewal = true;
        await new Promise<void>((resolve) => setTimeout(resolve, 8));
        if (!startedRenewal) throw new Error('Expected a heartbeat renewal.');
        await database.requestControl(jobId, 'cancel', 'operator');
        const deferredReceiptCheckpoint = guard?.checkpoint?.({
          afterExternalSideEffect: true,
        });
        holdRenewal = false;
        startedRenewal();
        await deferredReceiptCheckpoint;
        const file = new File(['bytes'], documents[0]!.title, {
          type: 'image/png',
        });
        await stepObserver?.({
          documentId: documents[0]!.id,
          title: documents[0]!.title,
          file,
          index: 0,
          step: {
            index: 0,
            label: 'Export',
            status: 'ran',
            type: 'export',
            artifact: {
              fileName: 'asset-proof.png',
              format: 'png',
              quality: 1,
              scale: 1,
            },
          },
        });
        guard?.assertActive();
        throw new Error('The next step must not start.');
      },
    }).runNext();
    const job = (await database.load(jobId)).job;
    expect(renewals).toBeGreaterThanOrEqual(1);
    expect(job).toMatchObject({
      status: 'cancelled',
      batchSummary: { exported: 1, resumeSafety: 'uncertain' },
    });
    expect((await database.listItems(jobId)).items[0]).toMatchObject({
      status: 'uncertain',
      exportCount: 1,
    });
    expect(
      job?.artifacts.filter((artifact) => artifact.kind === 'file-export'),
    ).toHaveLength(1);
  });

  it('uses the queued look snapshot when the live resolver deletes it after preflight', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-look-toctou-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    const captured = {
      id: 'clarity-pop',
      label: 'Queued Clarity',
      nodes: [
        { type: 'brightness-contrast' as const, params: { contrast: 0.2 } },
      ],
    };
    let deleted = false;
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'look-toctou',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe,
          resolveLookPreset: (id) =>
            !deleted && id === captured.id ? captured : undefined,
        },
        current,
      ),
    );
    const calls: string[] = [];
    const capturedRuntime = runtime(calls);
    capturedRuntime.editor.applyCapturedLookPreset = (preset) =>
      calls.push(`captured:${preset.label}`);
    capturedRuntime.editor.applyLookPreset = () => calls.push('live-id-lookup');
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => capturedRuntime,
      resolveLookPreset: (id) =>
        !deleted && id === captured.id ? captured : undefined,
      materialization: {
        loadSnapshotFile: async (ref) => {
          deleted = true;
          return new File(['bytes'], ref.title, { type: 'image/png' });
        },
      },
    }).runNext();
    expect((await database.list()).jobs[0]?.status).toBe('succeeded');
    expect(calls).toEqual(['open:asset.png', 'captured:Queued Clarity']);
  });

  it('keeps a confirmed export count when later receipt sampling cannot be written', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-artifact-write-failure-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = project();
    const exportRecipe: AutomationRecipe = {
      ...recipe,
      steps: [{ type: 'export', export: { format: 'png', fileSuffix: 'web' } }],
    };
    await database.submit(
      buildProjectBatchSubmission(
        {
          dedupeKey: 'artifact-write-failure',
          projectId: current.id,
          projectUpdatedAt: current.updatedAt,
          documentRefIds: current.documents.map((item) => item.id),
          recipe: exportRecipe,
        },
        current,
      ),
    );
    vi.spyOn(database, 'recordItemExport').mockResolvedValueOnce({
      status: 'invalid-transition',
    });
    await new AutomationJobCoordinator({
      database,
      ownerId: 'tab-a',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: async (
        _recipe,
        documents,
        _runtime,
        _variables,
        _deps,
        _guard,
        _observer,
        stepObserver,
      ) => {
        const file = new File(['bytes'], documents[0]!.title, {
          type: 'image/png',
        });
        await stepObserver?.({
          documentId: documents[0]!.id,
          title: documents[0]!.title,
          file,
          index: 0,
          step: {
            index: 0,
            label: 'Export',
            status: 'ran',
            type: 'export',
            artifact: {
              fileName: 'asset-web.png',
              format: 'png',
              quality: 1,
              scale: 1,
            },
          },
        });
        return completedTarget(documents, 'asset-web.png');
      },
    }).runNext();
    const job = (await database.list()).jobs[0];
    expect(job?.status).toBe('interrupted');
    expect(
      (await database.listItems(job?.id ?? 'missing')).items[0],
    ).toMatchObject({ status: 'uncertain' });
    // The mocked storage failure prevents a durable claim about the export;
    // the target is still explicitly uncertain and never replayed.
    expect(job?.batchSummary).toMatchObject({
      exported: 0,
      resumeSafety: 'uncertain',
    });
    expect(job?.artifacts).toHaveLength(0);
  });

  it('leaves interrupted records untouched and allows only one coordinator claim across distinct jobs', async () => {
    const factory = new IDBFactory();
    const name = `coord-race-${Math.random()}`;
    const one = new AutomationJobsDatabase({
      databaseName: name,
      indexedDb: factory,
    });
    const two = new AutomationJobsDatabase({
      databaseName: name,
      indexedDb: factory,
    });
    const first = project('one');
    const second = project('two');
    await submit(one, first);
    await submit(one, second);
    const getProject = async (id: string) => (id === 'one' ? first : second);
    const materialization = {
      loadSnapshotFile: async (ref: LibraryProject['documents'][number]) =>
        new File(['bytes'], ref.title),
    };
    const results = await Promise.all([
      new AutomationJobCoordinator({
        database: one,
        ownerId: 'tab-a',
        getProject,
        getRuntime: () => runtime([]),
        materialization,
      }).runNext(),
      new AutomationJobCoordinator({
        database: two,
        ownerId: 'tab-b',
        getProject,
        getRuntime: () => runtime([]),
        materialization,
      }).runNext(),
    ]);
    expect(results.filter((result) => result.status === 'ran')).toHaveLength(1);
    expect(
      results.filter((result) => result.status === 'blocked'),
    ).toHaveLength(1);
  });
});

describe('CR8 — advisory critic evidence through the durable pump', () => {
  const inspection = (highlights: number) => Object.freeze({
    version: 'agent-image-inspection-v1' as const,
    scope: 'document' as const,
    sampleCount: 64,
    metrics: {
      clipping: { highlights, shadows: 0 },
      'white-balance': { redGreen: 5_000, blueGreen: 5_000 },
      'zone-stats': { highlightsMean: 8_000, midtonesMean: 5_000, shadowsMean: 2_000 },
      saturation: { gamutClipped: 0, meanChroma: 1_200, p95Chroma: 4_000 },
      'luminance-histogram': Object.fromEntries(
        Array.from({ length: 16 }, (_unused, bin) => [`bin${String(bin).padStart(2, '0')}`, 600]),
      ),
    },
    digest: 'e'.repeat(64),
  });

  /**
   * A seam that honours the internal options argument, as the durable runner
   * does. The public nine-argument type is what the coordinator declares, so
   * the ten-argument shape is narrowed back to it at the call site — exactly
   * the asymmetry `ProjectBatchExecutorDeps.runProjectBatch` documents.
   */
  function observingRunner(): typeof runAutomationProjectBatch {
    const runner: typeof runAutomationProjectBatchWhileExclusive = async (
      _recipe, documents, _runtime, _variables, _deps, _guard, _observer, _stepObserver, _looks, options,
    ) => {
      const lease = {
        assertActive: () => undefined, documentId: 'temporary', leaseId: 'lease',
        mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: 'source', sourceTabId: 'source-tab', tabId: 'temporary',
      };
      await options?.transientLeaseObserver?.onOpened?.(lease);
      await options?.transientLeaseObserver?.onBeforeClose?.(lease);
      return completedTarget(documents, 'asset-proof.png');
    };
    return runner;
  }

  function criticRuntime(port: AutomationCriticEvidencePortV1): AutomationRuntime {
    const base = runtime([]);
    return {
      actions: { ...base.actions!, criticEvidence: port },
      editor: { ...base.editor, getDocumentWitness: () => ({ documentId: 'temporary', revision: 4 }) },
    };
  }

  it('settles a finding-bearing receipt without changing status, ordinals, or attention', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-critic-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => 1_000,
    });
    const current = project();
    await submit(database, current);
    const port: AutomationCriticEvidencePortV1 = {
      begin: async () => ({}) as never,
      finish: async () => ({ before: inspection(0), after: inspection(240), diff: null }),
      revoke: () => undefined,
    };
    const coordinator = new AutomationJobCoordinator({
      database, ownerId: 'critic-tab', getProject: async () => current,
      getRuntime: () => criticRuntime(port),
      runProjectBatch: observingRunner(),
    });

    await expect(coordinator.runNext()).resolves.toMatchObject({ status: 'ran' });
    const record = (await database.list()).jobs[0]!;
    expect(record.status).toBe('succeeded');
    // A finding is advisory: nothing about the job's own state moved.
    expect(hasAutomationJobAttentionCondition(record)).toBe(false);
    const items = await database.listItems(record.id);
    expect(items.corruptCount).toBe(0);
    expect(items.items.map((item) => item.ordinal)).toEqual([0]);
    expect(items.items[0]).toMatchObject({
      status: 'succeeded',
      criticReceipt: {
        kind: 'automation-job-critic-v1',
        executionAuthority: 'none',
        deltas: [{ criticId: 'highlight-clipping-introduced', deltaBp: 240 }],
        notMeasured: ['perceptual-change-negligible', 'perceptual-change-large'],
      },
    });
  });

  it('produces the identical job record when no evidence port exists, with no receipt at all', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-critic-absent-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => 1_000,
    });
    const current = project();
    await submit(database, current);
    const coordinator = new AutomationJobCoordinator({
      database, ownerId: 'no-critic-tab', getProject: async () => current,
      getRuntime: () => runtime([]),
      runProjectBatch: observingRunner(),
    });

    await expect(coordinator.runNext()).resolves.toMatchObject({ status: 'ran' });
    const record = (await database.list()).jobs[0]!;
    expect(record.status).toBe('succeeded');
    expect(record.batchSummary).toMatchObject({ processed: 1, skipped: 0, completed: 1 });
    const items = await database.listItems(record.id);
    expect(items.items[0]).toMatchObject({ status: 'succeeded', exportCount: 1 });
    expect(items.items[0]?.criticReceipt).toBeUndefined();
  });

  it('keeps an unmeasurable target succeeding, with every critic reported as not measured', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-critic-null-${Math.random()}`,
      indexedDb: new IDBFactory(),
      now: () => 1_000,
    });
    const current = project();
    await submit(database, current);
    const port: AutomationCriticEvidencePortV1 = {
      begin: async () => null,
      finish: async () => null,
      revoke: () => undefined,
    };
    const coordinator = new AutomationJobCoordinator({
      database, ownerId: 'null-critic-tab', getProject: async () => current,
      getRuntime: () => criticRuntime(port),
      runProjectBatch: observingRunner(),
    });

    await expect(coordinator.runNext()).resolves.toMatchObject({ status: 'ran' });
    const record = (await database.list()).jobs[0]!;
    expect(record.status).toBe('succeeded');
    const items = await database.listItems(record.id);
    expect(items.items[0]?.criticReceipt).toMatchObject({ deltas: [] });
    expect(items.items[0]?.criticReceipt?.notMeasured).toHaveLength(8);
  });
});

describe('CR9 — a rollout runs only while its session grant is alive', () => {
  const MINTED: AutomationRecipe = {
    id: 'agent-run-minted',
    name: 'Minted look',
    description: 'One committed edit from a reviewed local run.',
    loop: 'product-cleanup',
    tags: ['agent-run', 'agent-run-recipe-mint-v1'],
    steps: [{ type: 'minted-adjustment-add', op: 'exposure', scope: 'document', params: { exposure: 0.35 } }],
  };

  function rolloutProject(updatedAt = 10): LibraryProject {
    return {
      id: 'project-1',
      name: 'Campaign',
      createdAt: 1,
      updatedAt,
      documents: [
        { id: 'doc-canary', title: 'canary.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'library/canary' } },
        { id: 'doc-a', title: 'a.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, storageBytes: 10, source: { kind: 'snapshot', tileDocumentId: 'library/head-a' } },
      ],
    };
  }

  async function submitRollout(database: AutomationJobsDatabase, current: LibraryProject, series = false): Promise<string> {
    const compiled = await createProjectLookExecutableRecipeV1(MINTED);
    if (compiled.status !== 'accepted') throw new Error(`expected acceptance, got ${compiled.reason}`);
    const submission = buildProjectLookRolloutSubmissionV1({
      dedupeKey: 'rollout-1',
      assignmentId: 'assignment-1',
      assignmentRecordDigest: 'assignment-digest',
      project: current,
      canaryDocumentRefId: 'doc-canary',
      executable: compiled.executable,
      targets: current.documents.slice(1).map((ref, ordinal) => ({ documentRefId: ref.id, ordinal, headTileDocumentId: ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '', versionCount: 0 })),
      excluded: [],
    });
    if (series) {
      submission.plan.kind = 'creative-series-adaptation-v1';
      submission.plan.creativeSeries = { intentJson: '{}', manifestJson: '{}', acceptanceJson: '{}', manifestDigest: 'a'.repeat(64) };
    }
    const result = await database.submit(submission);
    if (result.status !== 'created') throw new Error(`expected creation, got ${result.status}`);
    return result.job.id;
  }

  it('never claims a queued rollout when no grant exists in this tab', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-rollout-nogrant-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = rolloutProject();
    const jobId = await submitRollout(database, current);
    const claim = vi.spyOn(database, 'claim');
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'no-grant-tab',
      getProject: async () => current,
      getRuntime: () => runtime([]),
    });

    // This is the reload case: the plan, the ledger, and the item rows all
    // survived; the permission did not.
    await expect(coordinator.runNext()).resolves.toEqual({ status: 'idle' });
    expect(claim).not.toHaveBeenCalled();
    const parked = (await database.list()).jobs.find((job) => job.id === jobId);
    expect(parked?.status).toBe('queued');
  });

  it('parks inert series evidence on reload and never falls back to the uniform recipe gate', async () => {
    const database = new AutomationJobsDatabase({ databaseName: 'series-no-fallback', indexedDb: new IDBFactory() });
    const current = rolloutProject(); const jobId = await submitRollout(database, current, true);
    const options = { database, ownerId: 'series-tab', getProject: async () => current, getRuntime: () => runtime([]) };
    const claim = vi.spyOn(database, 'claim');
    expect(await new AutomationJobCoordinator(options).runNext()).toEqual({ status: 'idle' }); expect(claim).not.toHaveBeenCalled();
    const uniformClaim = vi.fn(() => true); const capture = vi.fn(async () => ({ tileDocumentId: 'impossible', estimatedBytes: 4, fidelity: 'editable' as const }));
    const coordinator = new AutomationJobCoordinator({ ...options, projectLookRolloutGate: {
      hasLiveGrant: () => true, claimTarget: uniformClaim, revoke: () => undefined,
      createTargetPort: () => ({ readTargetRef: () => null, mintTargetRestorePoint: async () => ({ status: 'refused', reason: 'unused' }), commitHead: async () => ({ status: 'refused', reason: 'unused' }), captureEditableSnapshot: capture, createVersionId: () => 'version', now: () => 1 }),
    } });
    await coordinator.runNext();
    expect(uniformClaim).not.toHaveBeenCalled(); expect(capture).not.toHaveBeenCalled();
    const unstarted = (await database.listItems(jobId)).items[0];
    expect(unstarted?.libraryVersion).toBeUndefined(); expect(unstarted?.status).toBe('skipped');
    expect((await database.load(jobId)).job?.status).toBe('interrupted');
  });

  it('records a clean first series skip and parks every remaining target for fresh review', async () => {
    const database = new AutomationJobsDatabase({ databaseName: 'series-clean-skip', indexedDb: new IDBFactory() });
    const current = rolloutProject(); current.documents.push({ ...current.documents[1]!, id: 'doc-b', source: { kind: 'snapshot', tileDocumentId: 'library/head-b' } });
    const jobId = await submitRollout(database, current, true);
    const compiled = await createProjectLookExecutableRecipeV1(MINTED); if (compiled.status !== 'accepted') throw new Error('fixture executable');
    const port = { readTargetRef: () => null, mintTargetRestorePoint: async () => ({ status: 'refused' as const, reason: 'unused' }), commitHead: async () => ({ status: 'refused' as const, reason: 'unused' }), captureEditableSnapshot: async () => ({ tileDocumentId: 'unused', estimatedBytes: 4, fidelity: 'editable' as const }), createVersionId: () => 'version', now: () => 1 };
    const prepare = vi.fn(async () => ({ executable: compiled.executable, port, finish: vi.fn() })); const revoke = vi.fn();
    const coordinator = new AutomationJobCoordinator({ database, ownerId: 'series-tab', getProject: async () => current,
      cloudBackupBlocksLocalMutation: () => false,
      // This host lacks the exact editable transient seam, which is a proven
      // clean skip before native mutation. It must still stop the whole series.
      getRuntime: () => runtime([]), projectLookRolloutGate: { hasLiveGrant: () => true, claimTarget: () => true, createTargetPort: () => port, prepareSeriesTarget: prepare, revoke } });
    await coordinator.runNext();
    expect(prepare).toHaveBeenCalledOnce(); expect(revoke).toHaveBeenCalledWith(jobId, 'series-target-skipped');
    expect((await database.listItems(jobId)).items.map(item => item.status)).toEqual(['skipped', 'pending']);
    expect((await database.load(jobId)).job?.status).toBe('interrupted');
  });

  // R54 — a Stop that lands after the recorded intent leaves an UNCONFIRMED receipt on
  // the stopped target. The receipt is written before the restore point is minted and the
  // recipe runs only after a durable `prepared` receipt, so a stored `intent` proves the
  // head was never installed. Both endings below are real Stop endings: a refused mint is
  // a clean skip, a thrown binding is an uncertain item, and neither published anything.
  for (const ending of ['refused-mint', 'thrown-binding'] as const) {
    it(`settles a series target stopped at ${ending} as retryable, not as unresolved publication`, async () => {
      const database = new AutomationJobsDatabase({ databaseName: `series-stop-${ending}`, indexedDb: new IDBFactory() });
      const current = rolloutProject(); const jobId = await submitRollout(database, current, true);
      const compiled = await createProjectLookExecutableRecipeV1(MINTED); if (compiled.status !== 'accepted') throw new Error('fixture executable');
      const commitHead = vi.fn(async () => ({ status: 'refused' as const, reason: 'unused' }));
      const captureEditableSnapshot = vi.fn(async () => ({ tileDocumentId: 'unused', estimatedBytes: 4, fidelity: 'editable' as const }));
      const port = {
        readTargetRef: () => ({ isSnapshot: true, headTileDocumentId: 'library/head-a', versionCount: 0 }),
        // The Stop revoked this execution before the restore point existed.
        mintTargetRestorePoint: async () => {
          if (ending === 'thrown-binding') throw new Error('This series draft is no longer bound to the reviewed set.');
          return { status: 'refused' as const, reason: 'This series draft is no longer bound to the reviewed set.' };
        },
        commitHead, captureEditableSnapshot, createVersionId: () => 'version-a', now: () => 7,
      };
      const lease = { assertActive: () => undefined, documentId: 'transient', leaseId: 'lease', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: 'source', sourceTabId: 'source-tab', tabId: 'transient' };
      const base = runtime([]);
      const seriesRuntime: AutomationRuntime = { ...base, actions: { ...base.actions!, withTransientLibrarySnapshotDocument: async (_request, callback) => callback(lease) } };
      const coordinator = new AutomationJobCoordinator({ database, ownerId: 'series-tab', getProject: async () => current,
        cloudBackupBlocksLocalMutation: () => false,
        getRuntime: () => seriesRuntime, projectLookRolloutGate: { hasLiveGrant: () => true, claimTarget: () => true, createTargetPort: () => port,
          prepareSeriesTarget: async () => ({ executable: compiled.executable, port, finish: () => undefined }), revoke: () => undefined } });
      await coordinator.runNext();

      const stopped = (await database.listItems(jobId)).items[0]!;
      expect(stopped.status).toBe(ending === 'refused-mint' ? 'skipped' : 'uncertain');
      // The proof of no publication: an `intent` receipt, no installed head, and a
      // Library head that is still exactly the pre-run tile the receipt names.
      expect(stopped.libraryVersion).toMatchObject({ state: 'intent', currentTileId: null, priorTileId: 'library/head-a' });
      expect(commitHead).not.toHaveBeenCalled(); expect(captureEditableSnapshot).not.toHaveBeenCalled();
      expect(current.documents[1]?.source).toEqual({ kind: 'snapshot', tileDocumentId: 'library/head-a' });
      expect((await database.load(jobId)).job?.status).toBe('interrupted');
      expect(settleCreativeSeriesStoppedTargetV1(stopped, current.documents[1])).toBe('cancelled');
    });
  }

  it('claims it once a live grant exists, and parks it again when the port vanishes', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-rollout-grant-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = rolloutProject();
    const jobId = await submitRollout(database, current);
    let live = true;
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'granted-tab',
      getProject: async () => current,
      getRuntime: () => runtime([]),
      projectLookRolloutGate: {
        hasLiveGrant: () => live,
        claimTarget: () => true,
        // A grant that cannot supply its Library operations is not a grant.
        createTargetPort: () => null,
        revoke: () => undefined,
      },
    });

    await expect(coordinator.runNext()).resolves.toEqual({ status: 'ineligible', jobId });

    live = false;
    const claim = vi.spyOn(database, 'claim');
    await expect(coordinator.runNext()).resolves.toEqual({ status: 'idle' });
    expect(claim).not.toHaveBeenCalled();
  });

  it('spends one count per target and skips the target when the count is gone', async () => {
    const database = new AutomationJobsDatabase({
      databaseName: `coord-rollout-count-${Math.random()}`,
      indexedDb: new IDBFactory(),
    });
    const current = rolloutProject();
    const jobId = await submitRollout(database, current);
    const claims: string[] = [];
    const coordinator = new AutomationJobCoordinator({
      database,
      ownerId: 'counted-tab',
      cloudBackupBlocksLocalMutation: () => false,
      getProject: async () => current,
      getRuntime: () => runtime([]),
      projectLookRolloutGate: {
        hasLiveGrant: () => true,
        claimTarget: (_jobId, documentRefId) => { claims.push(documentRefId); return false; },
        createTargetPort: () => ({
          readTargetRef: () => ({ isSnapshot: true, headTileDocumentId: 'library/head-a', versionCount: 0 }),
          mintTargetRestorePoint: async () => { throw new Error('the target must never be reached without a count'); },
          commitHead: async () => { throw new Error('the head must never be committed without a count'); },
          captureEditableSnapshot: async () => { throw new Error('nothing may be captured without a count'); },
          createVersionId: () => 'reserved-1',
          now: () => 1,
        }),
        revoke: () => undefined,
      },
    });

    await coordinator.runNext();

    expect(claims).toEqual(['doc-a']);
    const items = await database.listItems(jobId);
    expect(items.items[0]?.status).toBe('skipped');
    expect(items.items[0]?.skipReason).toBe('This rollout permission ended before this photo ran.');
    // Nothing was reserved, and no receipt claims otherwise.
    expect(items.items[0]?.libraryVersion).toBeUndefined();
  });
});

// Each case builds a real saved Look and the first runs it on three photos: slow on a loaded machine.
describe('pn2-auto-resume — a Look run whose tab closed continues in the next tab when safe', { timeout: 90_000 }, () => {
  async function orphanedLookRun(options: { blocker?: AutoResumeBlocker; canClaim?: () => boolean } = {}) {
    const clock = 1_000;
    const { methodJobTestSetup } = await import('./projectMethodTestFixtures');
    const s = await methodJobTestSetup(() => clock);
    const findAutoResumeBlocker = vi.fn(async () => options.blocker ?? null);
    const coordinator = new AutomationJobCoordinator({
      database: s.database, ownerId: 'next-tab', now: () => clock, getRuntime: () => null, getProject: async () => s.project,
      projectMethod: { readSource: s.publication.readSource }, findAutoResumeBlocker,
      ...(options.canClaim ? { canClaim: options.canClaim } : {}),
    });
    return { ...s, findAutoResumeBlocker, next: coordinator };
  }
  async function closeTab(database: AutomationJobsDatabase, ownerId = 'closed-tab') {
    const claim = await database.claim('method-job', ownerId, 12_000);
    if (claim.status !== 'claimed') throw new Error('expected the closed tab to hold the run');
    return claim.fence;
  }

  it('resumes a safe orphan, claims it for this tab and records why, with no person action', async () => {
    const s = await orphanedLookRun();
    await closeTab(s.database);
    const control = vi.spyOn(s.database, 'resumeOrphanedRun');
    const claim = vi.spyOn(s.database, 'claim');
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toMatchObject({ status: 'ran', jobId: 'method-job' });
    expect(control).toHaveBeenCalledWith('method-job', expect.any(Number), 'automatic-recovery');
    expect(claim).toHaveBeenCalledWith('method-job', 'next-tab', expect.any(Number));
    expect((await s.database.load('method-job')).job?.status).toBe('succeeded');
    const events = await s.database.listEvents('method-job');
    expect(events.events.some(event => event.payload.type === 'info' && event.payload.message === 'Continued after the tab closed.')).toBe(true);
    expect(s.next.autoResumeRefusal('method-job')).toBeNull();
  });

  it('leaves an orphan with a photo in flight interrupted as an uncertain ledger', async () => {
    const s = await orphanedLookRun();
    const fence = await closeTab(s.database);
    expect(await s.database.beginItem('method-job', fence, 0)).toMatchObject({ status: 'updated' });
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');
    expect(s.next.autoResumeRefusal('method-job')).toBe('uncertain-ledger');
    expect(s.findAutoResumeBlocker).not.toHaveBeenCalled();
    const notes = (await s.database.listEvents('method-job')).events
      .flatMap(event => event.payload.type === 'info' ? [autoResumeRefusalFromMessage(event.payload.message)] : []);
    expect(notes).toEqual(['uncertain-ledger']);
  });

  it('honours a Stop asked for before the tab closed', async () => {
    const s = await orphanedLookRun();
    await closeTab(s.database);
    expect(await s.database.requestControl('method-job', 'pause', 'person')).toMatchObject({ status: 'updated' });
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');
    expect(s.next.autoResumeRefusal('method-job')).toBe('control-pending');
  });

  it('never resumes a run cancelled before the tab closed', async () => {
    const s = await orphanedLookRun();
    await closeTab(s.database);
    expect(await s.database.requestControl('method-job', 'cancel', 'person')).toMatchObject({ status: 'updated' });
    const control = vi.spyOn(s.database, 'resumeOrphanedRun');
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('cancelled');
    expect(control).not.toHaveBeenCalled();
  });

  it('waits for a person when the photos cannot be read without a prompt', async () => {
    const s = await orphanedLookRun({ blocker: 'photo-gone' });
    await closeTab(s.database);
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');
    expect(s.next.autoResumeRefusal('method-job')).toBe('photo-gone');
    const texts = (await s.database.listEvents('method-job')).events.map(({ payload }) => payload.type === 'info' ? autoResumeRefusalFromMessage(payload.message) : null);
    expect(texts).toContain('photo-gone');
    // Written by versions before the reasons were told apart.
    expect(autoResumeRefusalFromMessage('Not continued after the tab closed: sources-need-access')).toBe('sources-need-access');
  });

  it('stops a crash loop: a third automatic resume without progress is refused', async () => {
    const s = await orphanedLookRun({ canClaim: () => false });
    for (const owner of ['dead-1', 'dead-2']) {
      await closeTab(s.database, owner);
      expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toMatchObject({ status: 'ineligible' });
      expect((await s.database.load('method-job')).job?.status).toBe('queued');
    }
    await closeTab(s.database, 'dead-3');
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');
    expect(s.next.autoResumeRefusal('method-job')).toBe('no-progress');
  });

  it('stops a crash loop across reloads: each new tab reads the stored attempts, not its own memory', async () => {
    const s = await orphanedLookRun();
    const freshTab = (ownerId: string) => new AutomationJobCoordinator({
      database: s.database, ownerId, now: () => 1_000, getRuntime: () => null, getProject: async () => s.project,
      projectMethod: { readSource: s.publication.readSource }, findAutoResumeBlocker: async () => null, canClaim: () => false,
    });
    for (const [dead, next] of [['dead-1', 'reload-1'], ['dead-2', 'reload-2']] as const) {
      await closeTab(s.database, dead);
      expect(await freshTab(next).runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toMatchObject({ status: 'ineligible' });
      expect((await s.database.load('method-job')).job?.status).toBe('queued');
    }
    await closeTab(s.database, 'dead-3');
    const third = freshTab('reload-3');
    expect(await third.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    const job = (await s.database.load('method-job')).job!;
    expect(job.status).toBe('interrupted');
    expect(job.attempts.length).toBeLessThan(s.database.policy.maxAttemptsPerJob);
    expect(third.autoResumeRefusal('method-job')).toBe('no-progress');
  });

  it('honours a Stop pressed on the interrupted run between recovery and the automatic resume', async () => {
    const s = await orphanedLookRun();
    await closeTab(s.database);
    const list = s.database.list.bind(s.database);
    let raced = false;
    vi.spyOn(s.database, 'list').mockImplementation(async () => {
      const listing = await list();
      if (!raced && listing.jobs.some(job => job.id === 'method-job' && job.status === 'interrupted')) {
        raced = true;
        // Another live tab's Stop: pause needs no execution lock.
        expect(await s.database.requestControl('method-job', 'pause', 'person')).toMatchObject({ status: 'updated' });
      }
      return listing;
    });
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect(raced).toBe(true);
    expect((await s.database.load('method-job')).job?.status).toBe('paused');
    expect(s.next.autoResumeRefusal('method-job')).toBe('control-pending');
  });

  it('honours a Stop that lands just before the recovery transaction', async () => {
    const s = await orphanedLookRun();
    await closeTab(s.database);
    const recover = s.database.recoverStaleRunningReporting.bind(s.database);
    vi.spyOn(s.database, 'recoverStaleRunningReporting').mockImplementation(async (options) => {
      // Another live tab's Stop on the still-running record; pause needs no execution lock.
      expect(await s.database.requestControl('method-job', 'pause', 'person')).toMatchObject({ status: 'updated' });
      return recover(options);
    });
    expect(await s.next.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');
    expect(s.next.autoResumeRefusal('method-job')).toBe('control-pending');
  });

  it('resumes or notes an unleased run only while it is the exact record recovery wrote', async () => {
    const s = await orphanedLookRun();
    await closeTab(s.database);
    await expect(s.database.appendInterruptedRunNote('method-job', 0, 'note')).rejects.toThrow();
    const { runs } = await s.database.recoverStaleRunningReporting({ exclusiveOwnerId: 'next-tab' });
    expect(runs).toEqual([expect.objectContaining({ jobId: 'method-job', ownerId: 'closed-tab', controlBeforeRecovery: 'none', status: 'interrupted' })]);
    const written = runs[0]!.updatedAt;
    expect(await s.database.resumeOrphanedRun('method-job', written - 1, 'automatic-recovery')).toEqual({ status: 'invalid-transition' });
    await s.database.appendInterruptedRunNote('method-job', written, 'note');
    // The note itself changes the record, so the resume it would race is refused.
    expect(await s.database.resumeOrphanedRun('method-job', written, 'automatic-recovery')).toEqual({ status: 'invalid-transition' });
    const current = (await s.database.load('method-job')).job!;
    expect(await s.database.resumeOrphanedRun('method-job', current.updatedAt, 'automatic-recovery')).toMatchObject({ status: 'updated', job: { status: 'queued' } });
  });

  it('keeps today\'s rule in the same tab: an expired lease without the execution lock is not resumed', async () => {
    let clock = 1_000;
    const { methodJobTestSetup } = await import('./projectMethodTestFixtures');
    const s = await methodJobTestSetup(() => clock);
    const findAutoResumeBlocker = vi.fn(async () => null);
    const next = new AutomationJobCoordinator({ database: s.database, ownerId: 'next-tab', now: () => clock, getRuntime: () => null,
      getProject: async () => s.project, projectMethod: { readSource: s.publication.readSource }, findAutoResumeBlocker });
    await closeTab(s.database);
    clock += 13_000;
    expect(await next.runNext()).toEqual({ status: 'idle' });
    expect((await s.database.load('method-job')).job?.status).toBe('interrupted');
    expect(findAutoResumeBlocker).not.toHaveBeenCalled();
  });

  it('never resumes an orphaned batch export, which has effects outside the device', async () => {
    const database = new AutomationJobsDatabase({ databaseName: `coord-auto-resume-batch-${Math.random()}`, indexedDb: new IDBFactory(), now: () => 1_000 });
    await submit(database, project('batch-project'));
    const orphan = (await database.list()).jobs[0]!;
    expect(await database.claim(orphan.id, 'closed-tab', 12_000)).toMatchObject({ status: 'claimed' });
    const findAutoResumeBlocker = vi.fn(async () => null);
    const control = vi.spyOn(database, 'resumeOrphanedRun');
    const coordinator = new AutomationJobCoordinator({ database, ownerId: 'next-tab', now: () => 1_000, getRuntime: () => runtime([]),
      getProject: async () => project('batch-project'), projectMethod: { readSource: vi.fn() }, findAutoResumeBlocker });
    expect(await coordinator.runNext(AUTOMATION_EXECUTION_ALREADY_EXCLUSIVE)).toEqual({ status: 'idle' });
    expect((await database.load(orphan.id)).job?.status).toBe('interrupted');
    expect(control).not.toHaveBeenCalled();
    expect(findAutoResumeBlocker).not.toHaveBeenCalled();
  });
});
