import { describe, expect, it, vi } from 'vitest';

import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { LibraryProject } from '@/lib/library/types';
import { buildProjectBatchSubmission } from './projectBatchPlan';
import { executeProjectBatchPlan, executeProjectBatchTarget, prepareProjectBatchExecution } from './projectBatchExecutor';
import type { AutomationRuntime } from '@/lib/automation/recipe/runtime';
import { captureSourceFileContentWitness } from '@/lib/automation/core/sourceFileWitness';
import { PROJECT_BATCH_ACTION_POLICY_ERROR } from '@/lib/automation/project/projectBatchActionPolicy';

const TEST_MUTATION_AUTHORITY = Object.freeze({
  assertActive: () => undefined,
  isolationToken: Object.freeze({}) as never,
});

const recipe: AutomationRecipe = {
  id: 'batch-note', name: 'Batch note', description: 'Add a note.', loop: 'proofing-handoff', tags: ['test'],
  steps: [{ type: 'operator-note', note: 'Reviewed.' }],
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

  it('rejects a stale, missing, or reordered selected ref at strict execution preflight', () => {
    expect(() => prepareProjectBatchExecution(plan(['a']), { ...project(), updatedAt: 43 })).toThrow(/changed after the automation job was queued/i);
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
      editor: { addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(), getDocumentName: () => null, hasDocument: () => true, setBackgroundColor: vi.fn(), setForegroundColor: vi.fn() },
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
      editor: { addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(), getDocumentName: () => null, hasDocument: () => true, setBackgroundColor: vi.fn(), setForegroundColor: vi.fn() },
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
      editor: { addTextLayer: editorMutations, applyLayerStylePreset: editorMutations, applyLookPreset: editorMutations, applyTextStylePreset: editorMutations, getDocumentName: () => null, hasDocument: () => true, setBackgroundColor: editorMutations, setForegroundColor: editorMutations },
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
      editor: { addTextLayer: vi.fn(), applyLayerStylePreset: vi.fn(), applyLookPreset: vi.fn(), applyTextStylePreset: vi.fn(), getDocumentName: () => null, hasDocument: () => true, setBackgroundColor: vi.fn(), setForegroundColor: vi.fn() },
    };
    const prepared = prepareProjectBatchExecution(rawPlan, current);

    await expect(executeProjectBatchTarget(prepared, 'a', {
      runtime,
      materialization: { loadSnapshotFile: async () => null },
    })).rejects.toThrow(/could not reconstruct/i);
    expect(opened).toEqual([]);
  });
});
