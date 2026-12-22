import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { describe, expect, it, vi } from 'vitest';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { LibraryProject } from '@/lib/library/types';
import { buildProjectBatchSubmission } from './projectBatchPlan';
import {
  AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1,
  compactCriticReceiptV1,
  executeProjectBatchPlan,
  executeProjectBatchTarget,
  prepareProjectBatchCriticEvidence,
  prepareProjectBatchExecution,
} from './projectBatchExecutor';
import type { AutomationCriticEvidencePortV1, AutomationRuntime } from '@/lib/automation/recipe/runtime';
import { captureSourceFileContentWitness } from '@/lib/automation/core/sourceFileWitness';
import { PROJECT_BATCH_ACTION_POLICY_ERROR } from '@/lib/automation/project/projectBatchActionPolicy';
import { STEP_DOES_NOT_FIT_COPY } from '@/lib/automation/recipe/mintedSteps';
import { AUTOMATION_MINTED_RECIPE_TAG } from '@/lib/automation/recipe/recipeValidation';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { AUTOMATION_JOB_CRITIC_IDS } from './types';

const TEST_MUTATION_AUTHORITY = Object.freeze({
  assertActive: () => undefined,
  isolationToken: Object.freeze({}) as never,
});

const recipe: AutomationRecipe = {
  id: 'batch-note', name: 'Batch note', description: 'Add a note.', loop: 'proofing-handoff', tags: ['test'],
  steps: [{ type: 'operator-note', note: 'Reviewed.' }, { type: 'export', export: { format: 'png', fileSuffix: 'reviewed' } }],
};

function project(): LibraryProject {
  return {
    id: 'project-1', name: 'Campaign', createdAt: 1, updatedAt: 42,
    documents: [
      { id: 'a', title: 'a.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-a' } },
      { id: 'b', title: 'b.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-b' } },
      { id: 'c', title: 'c.png', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'tile-c' } },
    ],
  };
}

function plan(documentRefIds: readonly string[]) {
  const current = project();
  return buildProjectBatchSubmission({ dedupeKey: `selection-${documentRefIds.join('-')}`, projectId: current.id, projectUpdatedAt: current.updatedAt, documentRefIds, recipe }, current).plan;
}

describe('project batch executor', () => {
  it('fails a malicious persisted action before beginning or materializing a target', async () => {
    const rawPlan = plan(['a']);
    rawPlan.recipeSnapshot = { ...rawPlan.recipeSnapshot, steps: [{ type: 'apply-photo-action', action: 'content-aware-fill' }] };
    const materialize = vi.fn(async () => new File(['saved'], 'a.png'));
    const runProjectBatch = vi.fn();
    await expect(executeProjectBatchPlan(rawPlan, project(), {
      runtime: {} as AutomationRuntime,
      materialization: { loadSnapshotFile: materialize },
      runProjectBatch,
    })).rejects.toThrow(PROJECT_BATCH_ACTION_POLICY_ERROR);
    expect(materialize).not.toHaveBeenCalled();
    expect(runProjectBatch).not.toHaveBeenCalled();
  });

  it('runs only the reviewed project-order-preserving subset', () => {
    const prepared = prepareProjectBatchExecution(plan(['a', 'c']), project());
    expect(prepared.project.documents.map((document) => document.id)).toEqual(['a', 'c']);
  });

  it('retains each successful recipe result on its exact project photo before closing the lease', async () => {
    const events: string[] = [];
    const retainProjectResult = vi.fn(async () => { events.push('saved'); return { tileDocumentId: 'result-a', projectUpdatedAt: 43 }; });
    const runtime = {
      retainProjectResult,
      actions: { isolateSubject: async () => ({ status: 'applied', outcome: { status: 'applied', sideEffect: 'document', documentRevisionBefore: 1, documentRevisionAfter: 2 } }), exportComposite: async () => { events.push('export'); }, fitToWindow: vi.fn(), resizeCanvas: vi.fn(),
        withTransientImageDocument: async (_file: File, callback: (lease: import('@/lib/automation/agent/canvasPort').AutomationTransientDocumentLease) => Promise<unknown>) => {
          const result = await callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' });
          events.push('closed'); return result;
        },
      },
      editor: { getDocumentName: () => 'photo.png', hasDocument: () => true },
    } as unknown as AutomationRuntime;
    const current = project();
    const raw = buildProjectBatchSubmission({ dedupeKey: 'changed', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a'], recipe: { ...recipe, steps: [{ type: 'isolate-subject' }, ...recipe.steps] } }, current).plan;
    const prepared = prepareProjectBatchExecution(raw, current);
    const result = await executeProjectBatchTarget(prepared, 'a', { runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') } });
    expect(retainProjectResult).toHaveBeenCalledWith('project-1', prepared.project.documents[0], expect.objectContaining({ documentId: 'd' }), undefined);
    expect(events).toEqual(['export', 'saved', 'closed']);
    expect(result.retainedResult).toEqual({ tileDocumentId: 'result-a', projectUpdatedAt: 43 });
  });

  it('saves a version for steps that never export, the shape History saves', async () => {
    const retainProjectResult = vi.fn(async () => ({ tileDocumentId: 'result-a', projectUpdatedAt: 43 }));
    const exportComposite = vi.fn();
    const runtime = {
      retainProjectResult,
      actions: { exportComposite, isolateSubject: async () => ({ status: 'applied', outcome: { status: 'applied', sideEffect: 'document', documentRevisionBefore: 1, documentRevisionAfter: 2 } }),
        withTransientImageDocument: async (_file: File, callback: (lease: import('@/lib/automation/agent/canvasPort').AutomationTransientDocumentLease) => Promise<unknown>) =>
          callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }),
      },
      editor: { getDocumentName: () => 'photo.png', hasDocument: () => true },
    } as unknown as AutomationRuntime;
    const current = project();
    const raw = buildProjectBatchSubmission({ dedupeKey: 'steps-only', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a'], recipe: { ...recipe, steps: [{ type: 'isolate-subject' }] } }, current).plan;
    const result = await executeProjectBatchTarget(prepareProjectBatchExecution(raw, current), 'a', { runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') } });
    expect(result.retainedResult).toEqual({ tileDocumentId: 'result-a', projectUpdatedAt: 43 });
    expect(retainProjectResult).toHaveBeenCalledTimes(1);
    expect(exportComposite).not.toHaveBeenCalled();
  });

  it.each([
    ['a locked layer', { locked: true }, { type: 'minted-layer-property' as const, opacityBps: 4_000 }, STEP_DOES_NOT_FIT_COPY.layer],
    ['a change it already has', {}, { type: 'minted-layer-property' as const, visible: true }, STEP_DOES_NOT_FIT_COPY.already],
  ])('skips a photo with %s and says why, instead of stopping the run', async (_name, layer, step, reason) => {
    const retainProjectResult = vi.fn();
    const blank = createBlankDocument(8, 8, 'a.png');
    useEditorStore.getState().setDocument({ ...blank, layers: blank.layers.map(entry => ({ ...entry, ...layer })) });
    const authority = { assertActive: () => undefined, isolationToken: undefined as never };
    const runtime = {
      retainProjectResult,
      actions: { exportComposite: vi.fn(),
        withTransientImageDocument: async (_file: File, callback: (lease: import('@/lib/automation/agent/canvasPort').AutomationTransientDocumentLease) => Promise<unknown>) =>
          callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: authority, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }),
      },
      editor: { getDocumentName: () => 'photo.png', hasDocument: () => true },
    } as unknown as AutomationRuntime;
    const current = project();
    const raw = buildProjectBatchSubmission({ dedupeKey: 'unfit', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a'], recipe: { ...recipe, tags: [AUTOMATION_MINTED_RECIPE_TAG], steps: [step] } }, current).plan;
    const result = await executeProjectBatchTarget(prepareProjectBatchExecution(raw, current), 'a', { runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') } });
    expect(result.run.result.files[0]?.result).toMatchObject({ needsCheck: reason, leftAlone: true });
    expect(retainProjectResult).not.toHaveBeenCalled();
  });

  it.each([
    ['saves a photo changed only by a layer style', false],
    ['skips a photo a layer style could not change, never reporting it as done', true],
  ])('%s', async (_name, refused) => {
    let revision = 1;
    const retainProjectResult = vi.fn(async () => ({ tileDocumentId: 'result-a', projectUpdatedAt: 43 }));
    const runtime = {
      retainProjectResult,
      actions: { exportComposite: vi.fn(),
        withTransientImageDocument: async (_file: File, callback: (lease: import('@/lib/automation/agent/canvasPort').AutomationTransientDocumentLease) => Promise<unknown>) =>
          callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }),
      },
      editor: { getDocumentName: () => 'photo.png', hasDocument: () => true, getDocumentWitness: () => ({ documentId: 'd', revision }),
        applyLayerStylePreset: () => { if (!refused) revision += 1; } },
    } as unknown as AutomationRuntime;
    const current = project();
    const raw = buildProjectBatchSubmission({ dedupeKey: 'style-only', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a'], recipe: { ...recipe, steps: [{ type: 'apply-layer-style-preset', presetId: 'soft-shadow' }] } }, current).plan;
    const result = await executeProjectBatchTarget(prepareProjectBatchExecution(raw, current), 'a', { runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') } });
    expect(retainProjectResult).toHaveBeenCalledTimes(refused ? 0 : 1);
    expect(result.run.result.files[0]?.result.needsCheck).toBe(refused ? STEP_DOES_NOT_FIT_COPY.unchanged : undefined);
  });

  it('stops instead of skipping when a later step fails after a file may have downloaded', async () => {
    const runtime = {
      retainProjectResult: vi.fn(),
      actions: { exportComposite: vi.fn(), fitToWindow: () => { throw new TextureLimitError('Too large'); },
        withTransientImageDocument: async (_file: File, callback: (lease: import('@/lib/automation/agent/canvasPort').AutomationTransientDocumentLease) => Promise<unknown>) =>
          callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }),
      },
      editor: { getDocumentName: () => 'photo.png', hasDocument: () => true },
    } as unknown as AutomationRuntime;
    const current = project();
    const raw = buildProjectBatchSubmission({ dedupeKey: 'late-limit', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a'], recipe: { ...recipe, steps: [recipe.steps[1]!, { type: 'fit-to-window' }] } }, current).plan;
    await expect(executeProjectBatchTarget(prepareProjectBatchExecution(raw, current), 'a', { runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') } }))
      .rejects.toThrow('Too large');
  });

  it.each([false, true])('writes no project version for a needs-check target (snapshot lease: %s)', async native => {
    const retainProjectResult = vi.fn();
    const exportComposite = vi.fn();
    const lease = { assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' };
    const open = vi.fn(async (_source, callback) => callback(lease));
    const runtime = {
      retainProjectResult,
      actions: { exportComposite, isolateSubject: async () => ({ status: 'needs-check', reason: 'Needs a check' }),
        withTransientImageDocument: open, ...(native ? { withTransientLibrarySnapshotDocument: open } : {}) },
      editor: { getDocumentName: () => 'a.png', hasDocument: () => true },
    } as unknown as AutomationRuntime;
    const current = project();
    const raw = buildProjectBatchSubmission({ dedupeKey: 'skipped', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a'], recipe: { ...recipe, steps: [{ type: 'isolate-subject' }, ...recipe.steps] } }, current).plan;
    const result = await executeProjectBatchTarget(prepareProjectBatchExecution(raw, current), 'a', {
      runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') },
    });
    expect(open).toHaveBeenCalledWith(native ? { tileDocumentId: 'tile-a', title: 'a.png' } : expect.any(File), expect.any(Function), { isolateDocument: true, preserveHubOnOpen: true });
    expect(result.run.result.files[0]?.result.needsCheck).toBe('Needs a check');
    expect(exportComposite).not.toHaveBeenCalled();
    expect(retainProjectResult).not.toHaveBeenCalled();
    expect(result.retainedResult).toBeUndefined();
  });

  it('skips a texture-limited source as needs a check without exporting or saving a smaller version', async () => {
    const reason = 'Image is 8495 × 5663 px, above this GPU’s 8192 px texture limit.';
    const exportComposite = vi.fn(), retainProjectResult = vi.fn();
    const runtime = { retainProjectResult, actions: { exportComposite,
      withTransientImageDocument: vi.fn(async () => { throw new TextureLimitError(reason); }),
    }, editor: { hasDocument: () => true } } as unknown as AutomationRuntime;
    const result = await executeProjectBatchTarget(prepareProjectBatchExecution(plan(['a']), project()), 'a', {
      runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') },
    });
    expect(result.run.result.files[0]?.result).toMatchObject({ needsCheck: reason, steps: [], exportFiles: [] });
    expect(exportComposite).not.toHaveBeenCalled();
    expect(retainProjectResult).not.toHaveBeenCalled();
    expect(result.retainedResult).toBeUndefined();
  });

  it('writes no project version for an export-only target', async () => {
    const retainProjectResult = vi.fn();
    const runtime = {
      retainProjectResult,
      actions: { exportComposite: vi.fn(), withTransientImageDocument: async (_source: File, callback: (lease: import('@/lib/automation/agent/canvasPort').AutomationTransientDocumentLease) => Promise<unknown>) => callback({
        assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY,
        sourceDocumentId: null, sourceTabId: 's', tabId: 't',
      }) },
      editor: { getDocumentName: () => 'a.png', hasDocument: () => true },
    } as unknown as AutomationRuntime;
    await executeProjectBatchTarget(prepareProjectBatchExecution(plan(['a']), project()), 'a', {
      runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') },
    });
    expect(retainProjectResult).not.toHaveBeenCalled();
  });

  it('reopens saved sources with their layers instead of opening the flattened reconstruction', async () => {
    const native = vi.fn(async (_request, callback) => callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }));
    const flat = vi.fn();
    const runtime = {
      retainProjectResult: async () => ({ tileDocumentId: 'result-a', projectUpdatedAt: 43 }),
      actions: { exportComposite: vi.fn(async () => undefined), fitToWindow: vi.fn(), resizeCanvas: vi.fn(),
        withTransientImageDocument: flat, withTransientLibrarySnapshotDocument: native },
      editor: { getDocumentName: () => 'a.png', hasDocument: () => true },
    } as unknown as AutomationRuntime;
    await executeProjectBatchTarget(prepareProjectBatchExecution(plan(['a']), project()), 'a', { runtime, materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') } });
    expect(native).toHaveBeenCalledWith({ tileDocumentId: 'tile-a', title: 'a.png' }, expect.any(Function), { isolateDocument: true, preserveHubOnOpen: true });
    expect(flat).not.toHaveBeenCalled();
  });
  it('rejects a stale, missing, or reordered selected ref at strict execution preflight', () => {
    expect(() => prepareProjectBatchExecution(plan(['a']), { ...project(), updatedAt: 43 })).toThrow(/changed after the automation run was queued/i);
    expect(() => prepareProjectBatchExecution(plan(['a', 'c']), { ...project(), documents: project().documents.filter((document) => document.id !== 'c') })).toThrow(/changed or are out of order/i);
    expect(() => prepareProjectBatchExecution(plan(['a', 'c']), { ...project(), documents: [project().documents[2]!, project().documents[0]!, project().documents[1]!] })).toThrow(/changed or are out of order/i);
  });

  it('aborts an approved-canary handle mismatch before opening any other valid target', async () => {
    const changedHandle = { getFile: async () => new File(['changed'], 'a.png', { lastModified: 99 }) } as unknown as FileSystemFileHandle;
    const current = {
      ...project(),
      documents: [
        { ...project().documents[0]!, source: { kind: 'handle' as const, handle: changedHandle } },
        project().documents[1]!,
      ],
    };
    const rawPlan = buildProjectBatchSubmission({
      dedupeKey: 'approved-canary-mismatch', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a', 'b'], recipe,
      handleWitnesses: { a: await captureSourceFileContentWitness(new File(['old'], 'a.png', { lastModified: 1 })) },
      approvedCanaryDocumentRefId: 'a',
    }, current).plan;
    const opened: string[] = [];
    const runtime: AutomationRuntime = {
      actions: {
        exportComposite: vi.fn(async () => undefined), fitToWindow: vi.fn(), resizeCanvas: vi.fn(),
        withTransientImageDocument: async (file, callback) => { opened.push(file.name); return callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }); },
      },
      editor: { addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(), getDocumentName: () => 'photo.png', hasDocument: () => true, setBackgroundColor: vi.fn(), setForegroundColor: vi.fn() },
    };
    await expect(executeProjectBatchPlan(rawPlan, current, { runtime, materialization: { ensureReadPermission: async () => true, loadSnapshotFile: async () => new File(['saved'], 'b.png') } })).rejects.toThrow(/changed after/i);
    expect(opened).toEqual([]);
  });

  it('aborts an approved snapshot canary reconstruction failure before opening later targets', async () => {
    const current = project();
    const rawPlan = buildProjectBatchSubmission({
      dedupeKey: 'approved-snapshot-missing', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a', 'b'], recipe, approvedCanaryDocumentRefId: 'a',
    }, current).plan;
    const opened: string[] = [];
    const runtime: AutomationRuntime = {
      actions: {
        exportComposite: vi.fn(async () => undefined), fitToWindow: vi.fn(), resizeCanvas: vi.fn(),
        withTransientImageDocument: async (file, callback) => { opened.push(file.name); return callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }); },
      },
      editor: { addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(), getDocumentName: () => 'photo.png', hasDocument: () => true, setBackgroundColor: vi.fn(), setForegroundColor: vi.fn() },
    };
    await expect(executeProjectBatchPlan(rawPlan, current, { runtime, materialization: { loadSnapshotFile: async (ref) => ref.id === 'a' ? null : new File(['saved'], 'b.png') } })).rejects.toThrow(/could not reconstruct/i);
    expect(opened).toEqual([]);
  });

  it('records an ordinary unavailable durable target as a zero-file run before editor or export mutation', async () => {
    const editorMutations = vi.fn();
    const opened: string[] = [];
    const exported = vi.fn(async () => undefined);
    const runtime: AutomationRuntime = {
      actions: {
        exportComposite: exported, fitToWindow: vi.fn(), resizeCanvas: vi.fn(),
        withTransientImageDocument: async (file, callback) => { opened.push(file.name); return callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }); },
      },
      editor: { addTextLayer: editorMutations, applyLayerStylePreset: editorMutations, applyLookPreset: editorMutations, applyTextStylePreset: editorMutations, getDocumentName: () => 'photo.png', hasDocument: () => true, setBackgroundColor: editorMutations, setForegroundColor: editorMutations },
    };
    const prepared = prepareProjectBatchExecution(plan(['a']), project());

    const execution = await executeProjectBatchTarget(prepared, 'a', {
      runtime,
      materialization: { loadSnapshotFile: async () => null },
    });

    expect(execution.run.materialization.errors).toMatchObject([{ documentId: 'a', title: 'a.png' }]);
    expect(execution.run.result).toMatchObject({ processedFileCount: 0, exportFiles: [], files: [], notes: [] });
    expect(opened).toEqual([]);
    expect(exported).not.toHaveBeenCalled();
    expect(editorMutations).not.toHaveBeenCalled();
  });

  it('keeps an unavailable durable canary target fatal', async () => {
    const current = project();
    const rawPlan = buildProjectBatchSubmission({
      dedupeKey: 'unavailable-canary-target', projectId: current.id, projectUpdatedAt: current.updatedAt,
      documentRefIds: ['a'], recipe, approvedCanaryDocumentRefId: 'a',
    }, current).plan;
    const opened: string[] = [];
    const runtime: AutomationRuntime = {
      actions: {
        exportComposite: vi.fn(async () => undefined), fitToWindow: vi.fn(), resizeCanvas: vi.fn(),
        withTransientImageDocument: async (file, callback) => { opened.push(file.name); return callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' }); },
      },
      editor: { addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(), getDocumentName: () => 'photo.png', hasDocument: () => true, setBackgroundColor: vi.fn(), setForegroundColor: vi.fn() },
    };
    const prepared = prepareProjectBatchExecution(rawPlan, current);

    await expect(executeProjectBatchTarget(prepared, 'a', {
      runtime,
      materialization: { loadSnapshotFile: async () => null },
    })).rejects.toThrow(/could not reconstruct/i);
    expect(opened).toEqual([]);
  });
});

describe('CR8 — in-transient critic evidence', () => {
  // The five inspection groups the shipped critics read. Every interior
  // luminance bin is occupied, so only a deliberate override moves a critic.
  const inspection = (digest: string, overrides: { highlights?: number } = {}) => Object.freeze({
    version: 'agent-image-inspection-v1' as const,
    scope: 'document' as const,
    sampleCount: 64,
    metrics: {
      clipping: { highlights: overrides.highlights ?? 0, shadows: 0 },
      'white-balance': { redGreen: 5_000, blueGreen: 5_000 },
      'zone-stats': { highlightsMean: 8_000, midtonesMean: 5_000, shadowsMean: 2_000 },
      saturation: { gamutClipped: 0, meanChroma: 1_200, p95Chroma: 4_000 },
      'luminance-histogram': Object.fromEntries(
        Array.from({ length: 16 }, (_unused, bin) => [`bin${String(bin).padStart(2, '0')}`, 600]),
      ),
    },
    digest,
  });

  function evidenceRuntime(port?: AutomationCriticEvidencePortV1) {
    const opened: string[] = [];
    const runtime: AutomationRuntime = {
      retainProjectResult: vi.fn(async () => ({ tileDocumentId: 'result', projectUpdatedAt: 43 })),
      actions: {
        exportComposite: vi.fn(async () => undefined), fitToWindow: vi.fn(), resizeCanvas: vi.fn(),
        ...(port ? { criticEvidence: port } : {}),
        withTransientImageDocument: async (file, callback) => {
          opened.push(file.name);
          return callback({ assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' });
        },
      },
      editor: {
        addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(),
        getDocumentName: () => 'photo.png', hasDocument: () => true, setBackgroundColor: vi.fn(), setForegroundColor: vi.fn(),
        getDocumentWitness: () => ({ documentId: 'd', revision: 3 }),
      },
    };
    return { runtime, opened };
  }

  function recordingPort(overrides: Partial<AutomationCriticEvidencePortV1> = {}) {
    const calls: string[] = [];
    const port: AutomationCriticEvidencePortV1 = {
      begin: async (input) => { calls.push(`begin:${input.documentId}:${input.documentRevision}:${input.leaseId}:${input.metrics.join(',')}`); return {} as never; },
      finish: async () => { calls.push('finish'); return { before: inspection('a'.repeat(64)), after: inspection('b'.repeat(64), { highlights: 240 }), diff: null }; },
      revoke: () => { calls.push('revoke'); },
      ...overrides,
    };
    return { port, calls };
  }

  it('captures the before state inside the lease and the after state before it closes', async () => {
    const { port, calls } = recordingPort();
    const { runtime, opened } = evidenceRuntime(port);
    const collector = await prepareProjectBatchCriticEvidence(port, runtime);
    expect(collector).not.toBeNull();
    const prepared = prepareProjectBatchExecution(plan(['a']), project());

    await executeProjectBatchTarget(prepared, 'a', {
      runtime,
      materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') },
      criticEvidence: collector!,
    });

    expect(opened).toEqual(['a.png']);
    expect(calls[0]).toBe('begin:d:3:l:clipping,white-balance,zone-stats,saturation,luminance-histogram');
    expect(calls).toContain('finish');
    // A real inspection pair with no diff: the two perceptual critics are the
    // only ones that cannot be measured.
    expect(collector!.receipt()).toEqual({
      kind: 'automation-job-critic-v1',
      executionAuthority: 'none',
      deltas: [{ criticId: 'highlight-clipping-introduced', deltaBp: 240 }],
      // This fixture serves no checkpoint diff, so exactly the two perceptual
      // critics are unmeasurable; the other five measured and found nothing.
      notMeasured: ['perceptual-change-negligible', 'perceptual-change-large'],
    });
  });

  it('measures all eight critics when the port serves a real checkpoint diff (cr8c)', async () => {
    // The production port owns a private checkpoint baseline (cr8c), so a
    // ΔE receipt reaches the executor. With it, nothing is unmeasurable — which
    // is the only way the Jobs digest's "clear batch" sentence is reachable.
    const { port } = recordingPort({
      finish: async () => ({
        after: inspection('b'.repeat(64)),
        before: inspection('a'.repeat(64)),
        diff: { metrics: { 'mean-delta-e': 500 } } as never,
      }),
    });
    const { runtime } = evidenceRuntime(port);
    const collector = await prepareProjectBatchCriticEvidence(port, runtime);
    const prepared = prepareProjectBatchExecution(plan(['a']), project());

    await executeProjectBatchTarget(prepared, 'a', {
      criticEvidence: collector!,
      materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') },
      runtime,
    });

    expect(collector!.receipt()).toEqual({
      deltas: [],
      executionAuthority: 'none',
      kind: 'automation-job-critic-v1',
      notMeasured: [],
    });
  });

  it('reports every critic as not measured when the port is absent, returns nothing, or throws', async () => {
    const { runtime } = evidenceRuntime();
    expect(await prepareProjectBatchCriticEvidence(undefined, runtime)).toBeNull();

    for (const overrides of [
      { begin: async () => null },
      { finish: async () => null },
      { begin: async () => { throw new Error('inspection failed'); } },
      { finish: async () => { throw new Error('inspection failed'); } },
    ] as Partial<AutomationCriticEvidencePortV1>[]) {
      const { port } = recordingPort(overrides);
      const { runtime: hostRuntime } = evidenceRuntime(port);
      const collector = await prepareProjectBatchCriticEvidence(port, hostRuntime);
      const prepared = prepareProjectBatchExecution(plan(['a']), project());
      // The target still runs to completion; only the receipt degrades.
      const execution = await executeProjectBatchTarget(prepared, 'a', {
        runtime: hostRuntime,
        materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') },
        criticEvidence: collector!,
      });
      expect(execution.run.result.processedFileCount).toBe(1);
      expect(collector!.receipt()).toEqual(AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1);
    }
  });

  it('refuses to bind evidence to a document the lease does not name', async () => {
    const { port, calls } = recordingPort();
    const { runtime } = evidenceRuntime(port);
    const drifted: AutomationRuntime = {
      ...runtime,
      editor: { ...runtime.editor, getDocumentWitness: () => ({ documentId: 'another-document', revision: 3 }) },
    };
    const collector = await prepareProjectBatchCriticEvidence(port, drifted);
    const prepared = prepareProjectBatchExecution(plan(['a']), project());
    await executeProjectBatchTarget(prepared, 'a', {
      runtime: drifted,
      materialization: { loadSnapshotFile: async () => new File(['saved'], 'a.png') },
      criticEvidence: collector!,
    });
    expect(calls).toEqual([]);
    expect(collector!.receipt()).toEqual(AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1);
  });

  it('revokes an outstanding baseline rather than leaving it live', async () => {
    const { port, calls } = recordingPort();
    const { runtime } = evidenceRuntime(port);
    const collector = await prepareProjectBatchCriticEvidence(port, runtime);
    const lease = { assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' };
    await collector!.begin(lease);
    collector!.revoke();
    collector!.revoke();
    expect(calls.filter((call) => call === 'revoke')).toHaveLength(1);
    // A revoked baseline cannot later be consumed into a receipt.
    await collector!.finish(lease);
    expect(calls).not.toContain('finish');
    expect(collector!.receipt()).toEqual(AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1);
  });

  it('compacts a report to closed ids and bounded integers, and fails closed on anything else', () => {
    expect(compactCriticReceiptV1({
      findings: [
        { code: 'zone-contrast-collapsed', magnitudeBp: 1200.4 },
        { code: 'highlight-clipping-introduced', magnitudeBp: 240 },
      ],
      unverifiable: ['perceptual-change-large', 'perceptual-change-negligible'],
    })).toEqual({
      kind: 'automation-job-critic-v1',
      executionAuthority: 'none',
      // Canonical source order, not report order.
      deltas: [
        { criticId: 'highlight-clipping-introduced', deltaBp: 240 },
        { criticId: 'zone-contrast-collapsed', deltaBp: 1200 },
      ],
      notMeasured: ['perceptual-change-negligible', 'perceptual-change-large'],
    });
    expect(compactCriticReceiptV1({ findings: [], unverifiable: [] })).toEqual({
      kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas: [], notMeasured: [],
    });
    for (const malformed of [
      { findings: [{ code: 'invented-critic', magnitudeBp: 1 }], unverifiable: [] },
      { findings: [{ code: 'white-balance-drifted', magnitudeBp: Number.NaN }], unverifiable: [] },
      { findings: [{ code: 'white-balance-drifted', magnitudeBp: -1 }], unverifiable: [] },
      { findings: [{ code: 'zone-contrast-collapsed', magnitudeBp: 20_001 }], unverifiable: [] },
      { findings: [{ code: 'white-balance-drifted', magnitudeBp: 300 }], unverifiable: ['white-balance-drifted'] },
      { findings: [{ code: 'white-balance-drifted', magnitudeBp: 300 }, { code: 'white-balance-drifted', magnitudeBp: 400 }], unverifiable: [] },
    ]) {
      expect(compactCriticReceiptV1(malformed)).toEqual(AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1);
    }
  });

  it('stores no prose, severity, inspection, or diff evidence in the receipt', () => {
    const receipt = compactCriticReceiptV1({
      findings: [{ code: 'chroma-gamut-clipped', magnitudeBp: 120 }],
      unverifiable: ['tone-banding-suspected'],
    });
    expect(Object.keys(receipt).sort()).toEqual(['deltas', 'executionAuthority', 'kind', 'notMeasured']);
    expect(Object.keys(receipt.deltas[0] ?? {}).sort()).toEqual(['criticId', 'deltaBp']);
    expect(JSON.stringify(receipt)).not.toMatch(/severity|note|caution|digest|inspection|sampleCount|Chromatic/i);
  });
});

describe('CR8 — the Jobs wire vocabulary is the evaluator’s vocabulary', () => {
  // The durable decoder may not import the lazily-pinned evaluator, so parity
  // is proven where the production edge already exists: a report that fires
  // every shipped critic must compact to closed ids without failing closed.
  // A renamed, added, or removed evaluator code makes `compactCriticReceiptV1`
  // reject the whole report, which turns these expectations red.
  const bins = (emptyInterior: number) => Object.fromEntries(
    Array.from({ length: 16 }, (_unused, bin) => [
      `bin${String(bin).padStart(2, '0')}`,
      bin >= 1 && bin <= emptyInterior ? 0 : 600,
    ]),
  );
  const rich = (
    values: { highlights: number; shadows: number; redGreen: number; highlightsMean: number; shadowsMean: number; gamutClipped: number; emptyInterior: number },
  ) => Object.freeze({
    version: 'agent-image-inspection-v1' as const,
    scope: 'document' as const,
    sampleCount: 64,
    metrics: {
      clipping: { highlights: values.highlights, shadows: values.shadows },
      'white-balance': { redGreen: values.redGreen, blueGreen: 5_000 },
      'zone-stats': { highlightsMean: values.highlightsMean, midtonesMean: 5_000, shadowsMean: values.shadowsMean },
      saturation: { gamutClipped: values.gamutClipped, meanChroma: 1_200, p95Chroma: 4_000 },
      'luminance-histogram': bins(values.emptyInterior),
    },
    digest: 'c'.repeat(64),
  });

  async function receiptFor(meanDeltaEBp: number) {
    const port: AutomationCriticEvidencePortV1 = {
      begin: async () => ({}) as never,
      finish: async () => ({
        before: rich({ highlights: 0, shadows: 0, redGreen: 5_000, highlightsMean: 8_000, shadowsMean: 2_000, gamutClipped: 0, emptyInterior: 0 }),
        after: rich({ highlights: 240, shadows: 300, redGreen: 5_400, highlightsMean: 6_000, shadowsMean: 3_000, gamutClipped: 150, emptyInterior: 4 }),
        diff: { metrics: { 'mean-delta-e': meanDeltaEBp } } as never,
      }),
      revoke: () => undefined,
    };
    const runtime: AutomationRuntime = {
      actions: { exportComposite: vi.fn(async () => undefined), fitToWindow: vi.fn(), resizeCanvas: vi.fn(), criticEvidence: port },
      editor: {
        addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(),
        getDocumentName: () => 'photo.png', hasDocument: () => true, setBackgroundColor: vi.fn(), setForegroundColor: vi.fn(),
        getDocumentWitness: () => ({ documentId: 'd', revision: 3 }),
      },
    };
    const collector = await prepareProjectBatchCriticEvidence(port, runtime);
    const lease = { assertActive: () => undefined, documentId: 'd', leaseId: 'l', mutationAuthority: TEST_MUTATION_AUTHORITY, sourceDocumentId: null, sourceTabId: 's', tabId: 't' };
    await collector!.begin(lease);
    await collector!.finish(lease);
    return collector!.receipt();
  }

  it('compacts every shipped critic to a closed wire id in canonical order', async () => {
    // The two perceptual critics are mutually exclusive on one ΔE receipt, so
    // their union across a large and a negligible reading covers all eight.
    const large = await receiptFor(2_000);
    const negligible = await receiptFor(50);
    expect(large).not.toEqual(AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1);
    expect(negligible).not.toEqual(AUTOMATION_JOB_CRITIC_RECEIPT_UNMEASURED_V1);
    expect(large.notMeasured).toEqual([]);
    expect(negligible.notMeasured).toEqual([]);

    const covered = new Set([
      ...large.deltas.map((delta) => delta.criticId),
      ...negligible.deltas.map((delta) => delta.criticId),
    ]);
    expect([...covered].sort()).toEqual([...AUTOMATION_JOB_CRITIC_IDS].sort());
    expect(large.deltas.map((delta) => delta.criticId)).toEqual(
      AUTOMATION_JOB_CRITIC_IDS.filter((id) => id !== 'perceptual-change-negligible'),
    );
    expect(large.deltas).toEqual([
      { criticId: 'highlight-clipping-introduced', deltaBp: 240 },
      { criticId: 'shadow-clipping-introduced', deltaBp: 300 },
      { criticId: 'white-balance-drifted', deltaBp: 400 },
      { criticId: 'perceptual-change-large', deltaBp: 2_000 },
      { criticId: 'zone-contrast-collapsed', deltaBp: 3_000 },
      { criticId: 'chroma-gamut-clipped', deltaBp: 150 },
      { criticId: 'tone-banding-suspected', deltaBp: 2_500 },
    ]);
  });
});
