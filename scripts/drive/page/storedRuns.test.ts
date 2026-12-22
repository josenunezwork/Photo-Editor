/** The stored-run seed on fake IndexedDB: every kind reaches every ending it can, through the store's own calls. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { STORED_RUN_ENDINGS, STORED_RUN_KINDS, seedStoredRunWith, type StoredRunPorts } from './storedRuns';

const project: LibraryProject = { id: 'project-1', name: 'Sample products', createdAt: 1, updatedAt: 1, documents: Array.from({ length: 5 }, (_, index) => ({
  id: `photo-${index.toString()}`, title: `Photo ${index.toString()}`, thumbnail: null, addedAt: 1, width: 80, height: 80, layerCount: 1, revisionAtAdd: 1,
  source: { kind: 'snapshot' as const, tileDocumentId: `head-${index.toString()}`, fidelity: 'editable' as const }, versions: [],
})) };

const ports = (): StoredRunPorts => ({
  database: new AutomationJobsDatabase({ indexedDb: new IDBFactory(), databaseName: `drive-${crypto.randomUUID()}`, readProject: async () => project }),
  project,
  lookRun: async () => {
    const { submission, project: lookProject } = await methodJobTestSetup();
    return { submission, project: lookProject };
  },
});

const STATUS = { canceled: 'cancelled', 'canceled-waiting': 'cancelled', 'canceled-uncertain': 'cancelled', failed: 'failed', interrupted: 'interrupted', running: 'running' } as const;

describe('seedStoredRun', () => {
  const cases = STORED_RUN_KINDS.filter(kind => kind !== 'ask').flatMap(kind => STORED_RUN_ENDINGS.map(ending => ({ kind, ending })));

  it.each(cases)('leaves a $kind run $ending', async ({ kind, ending }) => {
    const p = ports();
    const { jobId } = await seedStoredRunWith(p, { kind, ending });
    const { job } = await p.database.load(jobId);
    expect(job?.status).toBe(STATUS[ending]);
    const report = job!.artifacts.find(artifact => artifact.kind === 'report');
    if (STATUS[ending] === 'cancelled' && kind !== 'steps') expect(report).toMatchObject({ summary: expect.stringContaining('Cancelled outcome: ') });
    else expect(report).toBeUndefined();
    if (ending === 'canceled-uncertain' && kind !== 'steps') expect(job!.batchSummary?.resumeSafety).toBe('uncertain');
  });

  it('stores an Ask run only as cut off by a reload, which its record calls paused', async () => {
    const p = ports();
    const { jobId } = await seedStoredRunWith(p, { kind: 'ask', ending: 'interrupted' });
    expect((await p.database.load(jobId)).job?.status).toBe('paused');
    await expect(seedStoredRunWith(p, { kind: 'ask', ending: 'canceled' })).rejects.toThrow(/only stored cut off by a reload/u);
  });

  it('is loaded by no app code, nor is any other part of the drive or the stand-in engine', () => {
    const src = join(__dirname, '../../../src');
    const loaded = /['"`][^'"`\n]*scripts\/(?:drive|standin)\/[^'"`\n]*['"`]|storedRuns/u;
    const importers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter(file => /\.[cm]?[jt]sx?$/u.test(file) && !/\.test\.tsx?$/u.test(file) && loaded.test(readFileSync(join(src, file), 'utf8')));
    expect(importers).toEqual([]);
  });
});
