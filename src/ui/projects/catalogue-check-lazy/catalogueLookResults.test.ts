import { expect, it, vi } from 'vitest';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { readCatalogueLookResults } from './catalogueLookResults';

const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['prepared', 'kept', 'stale', 'undone'].map(id => ({ id, title: id, thumbnail: null, width: 1000, height: 1000,
    addedAt: 1, revisionAtAdd: 2, layerCount: 1, source: { kind: 'snapshot', tileDocumentId: `${id}-current` } })) };
const candidate = { candidateId: 'draft', payloadDigest: 'digest', executionJson: '{}', storageBytes: 0 };
const publication = { operationId: 'keep', commandId: 'keep', versionId: 'keep',
  headTileDocumentId: 'kept-current', priorHeadTileDocumentId: 'kept-parent', documentRevision: 2 };
const pending = (documentRefId: string, ordinal: number): AutomationJobItem => ({
  jobId: 'run', ordinal, documentRefId, attachmentId: documentRefId, status: 'succeeded', startedAt: 2,
  endedAt: 3, skipReason: null, exportCount: 0, methodResult: candidate,
});
const items: AutomationJobItem[] = [
  pending('prepared', 0),
  { ...pending('kept', 1), methodKeep: { state: 'kept', operationId: 'keep', publication } },
  pending('stale', 2),
  { ...pending('undone', 3), methodKeep: { state: 'undone', operationId: 'keep', publication } },
];

function job(id: string, createdAt: number, headIds: string[]): AutomationJobRecord {
  const targets = items.map((item, i) => ({ documentRefId: item.documentRefId, headTileDocumentId: headIds[i]!,
    revisionAtAdd: 2, versionCount: 0, sourceJson: '{}' }));
  const plan: AutomationJobRecord['plan'] = {
    schemaVersion: 1, target: { kind: 'project', projectId: project.id }, kind: PROJECT_METHOD_JOB_KIND,
    recipeId: 'look', recipeVersion: '1',
    recipeSnapshot: { id: 'look', name: 'Look', description: '', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] },
    parameters: {}, attachments: [], steps: [],
    projectMethod: { versionJson: '{}', proofJson: '{}', projectCreatedAt: createdAt, targets },
  };
  return { id, plan, schemaVersion: 1, dedupeKey: id, createdAt, updatedAt: 3, pinned: false,
    attempts: [], steps: [], artifacts: [], control: { kind: 'none' }, nextEventSequence: 0, fencingEpoch: 0,
    status: 'succeeded', lease: null, outcome: { kind: 'succeeded', completedAt: 3 } };
}

it('offers only prepared results for current heads and kept results still at the published head', async () => {
  const jobs = [job('run', 1, ['prepared-current', 'kept-parent', 'stale-parent', 'undone-current']),
    job('old-project', 0, ['prepared-current', 'kept-current', 'stale-current', 'undone-current'])];
  const listItems = vi.fn().mockResolvedValue({ items, corruptCount: 0 });
  const result = await readCatalogueLookResults(project, jobs, { listItems }, new AbortController().signal);
  expect([...result]).toEqual([
    ['prepared', { jobId: 'run', ordinal: 0, candidateId: 'draft', digest: 'digest' }],
    ['kept', { jobId: 'run', ordinal: 1, candidateId: 'draft', digest: 'digest', keptOperation: 'keep' }],
  ]);
  expect(listItems.mock.calls).toEqual([['run']]);
});
