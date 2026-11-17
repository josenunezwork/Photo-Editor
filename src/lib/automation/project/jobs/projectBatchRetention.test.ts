import { describe, expect, it } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import type { AutomationJobItem } from './types';
import { buildProjectBatchSubmission } from './projectBatchPlan';
import { projectBatchRetentionPreimage } from './projectBatchRetention';
import { prepareProjectBatchExecution } from './projectBatchExecutor';

const original: LibraryProject = { id: 'p', name: 'Photos', createdAt: 1, updatedAt: 2, documents: ['a', 'b'].map(id => ({
  id, title: id, addedAt: 1, width: 1, height: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: `original-${id}` },
})) };
const plan = buildProjectBatchSubmission({ dedupeKey: 'retention', projectId: 'p', projectUpdatedAt: 2, documentRefIds: ['a', 'b'],
  recipe: { id: 'r', name: 'Recipe', description: 'Retain results.', tags: [], loop: 'proofing-handoff', steps: [{ type: 'export', export: { format: 'png', fileSuffix: 'result' } }] },
}, original).plan;
const saved = { ...original, updatedAt: 3, documents: original.documents.map(ref => ref.id === 'a' ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'result-a' } } : ref) };
const item: AutomationJobItem = { jobId: 'j', attachmentId: 'a', documentRefId: 'a', ordinal: 0, status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 1, skipReason: null, projectResult: { tileDocumentId: 'result-a', projectUpdatedAt: 3 } };

describe('retained recipe continuation', () => {
  it('accepts only the project revision and result heads saved by its settled targets', () => {
    expect(() => prepareProjectBatchExecution(plan, saved)).toThrow(/changed/);
    expect(prepareProjectBatchExecution(plan, projectBatchRetentionPreimage(plan, saved, [item])).project.documents).toEqual(saved.documents);
  });
  it('rejects a later project change or a moved result', () => {
    expect(() => projectBatchRetentionPreimage(plan, { ...saved, updatedAt: 4 }, [item])).toThrow(/changed/);
    expect(() => projectBatchRetentionPreimage(plan, { ...original, updatedAt: 3 }, [item])).toThrow(/changed/);
  });
  it('preserves strict preflight for old export-only jobs and new jobs with no saved result', () => {
    expect(projectBatchRetentionPreimage(plan, saved, [])).toBe(saved);
    expect(() => prepareProjectBatchExecution(plan, projectBatchRetentionPreimage(plan, saved, []))).toThrow(/changed/);
  });
});
