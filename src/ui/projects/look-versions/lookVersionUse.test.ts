import { describe, expect, it } from 'vitest';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord, AutomationJobStatus } from '@/lib/automation/project/jobs/types';
import { keptToRedo, readLookVersionUse, type LookVersionUse } from './lookVersionUse';

const V1 = '1'.repeat(64), V2 = '2'.repeat(64), V3 = '3'.repeat(64);

interface MadeRun { id: string; digest: string; createdAt: number; status?: AutomationJobStatus; methodId?: string; projectId?: string;
  items?: readonly Partial<AutomationJobItem>[] | 'unreadable' | 'damaged' }

function job(run: MadeRun): AutomationJobRecord {
  return { id: run.id, status: run.status ?? 'succeeded', createdAt: run.createdAt,
    plan: { kind: PROJECT_METHOD_JOB_KIND, recipeId: run.methodId ?? 'look', target: { kind: 'project', projectId: run.projectId ?? 'project' },
      projectMethod: { versionJson: JSON.stringify({ methodId: run.methodId ?? 'look', contentDigest: run.digest }) } } } as unknown as AutomationJobRecord;
}
const kept = (photo: string): Partial<AutomationJobItem> => ({ documentRefId: photo, status: 'succeeded', methodResult: {} as never,
  methodKeep: { operationId: `keep-${photo}`, state: 'kept' } });
const undone = (photo: string): Partial<AutomationJobItem> => ({ ...kept(photo), methodKeep: { operationId: `keep-${photo}`, state: 'undone' } });
const draft = (photo: string): Partial<AutomationJobItem> => ({ documentRefId: photo, status: 'succeeded', methodResult: {} as never });
const skipped = (photo: string): Partial<AutomationJobItem> => ({ documentRefId: photo, status: 'skipped' });

function database(runs: readonly MadeRun[], listCorrupt = 0) {
  return {
    list: async () => ({ jobs: runs.map(job), corruptCount: listCorrupt }),
    listItems: async (jobId: string) => {
      const items = runs.find(run => run.id === jobId)?.items ?? [];
      if (items === 'unreadable') throw new Error('unreadable');
      return items === 'damaged' ? { items: [], corruptCount: 1 } : { items: items as AutomationJobItem[], corruptCount: 0 };
    },
  };
}
const read = (runs: readonly MadeRun[], listCorrupt = 0) => readLookVersionUse('project', 'look', database(runs, listCorrupt));
const entry = (kept: number, drafts: number, running = false): LookVersionUse => ({ kept, drafts, running });

describe('readLookVersionUse', () => {
  it('counts kept photos, leaves undone ones out, and counts drafts', async () => {
    const use = await read([{ id: 'a', digest: V1, createdAt: 1, items: [kept('p1'), kept('p2'), undone('p3'), draft('p4'), skipped('p5')] }]);
    expect(use?.get(V1)).toEqual(entry(2, 2));
  });

  it('marks a version used by an unfinished run as running and still counts what it has made', async () => {
    const use = await read([{ id: 'a', digest: V1, createdAt: 1, status: 'running', items: [draft('p1'), { documentRefId: 'p2', status: 'pending' }] }]);
    expect(use?.get(V1)).toEqual(entry(0, 1, true));
  });

  it('treats a run whose items cannot be read as running, and claims none of its photos', async () => {
    expect((await read([{ id: 'a', digest: V1, createdAt: 2, items: 'unreadable' }, { id: 'b', digest: V2, createdAt: 1, items: [kept('p1')] }]))?.get(V1))
      .toEqual(entry(0, 0, true));
    const damaged = await read([{ id: 'a', digest: V1, createdAt: 2, items: 'damaged' }, { id: 'b', digest: V2, createdAt: 1, items: [kept('p1')] }]);
    expect(damaged?.get(V1)).toEqual(entry(0, 0, true));
    expect(damaged?.get(V2)).toEqual(entry(1, 0));
  });

  it('answers null when the run list cannot be read or holds a damaged record', async () => {
    expect(await readLookVersionUse('project', 'look', { list: async () => { throw new Error('closed'); }, listItems: async () => ({ items: [], corruptCount: 0 }) }))
      .toBeNull();
    expect(await read([{ id: 'a', digest: V1, createdAt: 1, items: [kept('p1')] }], 1)).toBeNull();
  });

  it('counts a photo in two runs once, for the newest run it was kept in', async () => {
    const use = await read([
      { id: 'old', digest: V1, createdAt: 1, items: [kept('p1'), draft('p2')] },
      { id: 'new', digest: V2, createdAt: 2, items: [kept('p1'), draft('p2')] },
    ]);
    expect(use?.get(V2)).toEqual(entry(1, 1));
    expect(use?.get(V1)).toEqual(entry(0, 0));
  });

  it('keeps an older Keep counted when the newer run left only a draft or an undone Keep of that photo', async () => {
    const use = await read([
      { id: 'old', digest: V1, createdAt: 1, items: [kept('p1'), kept('p2'), kept('p3')] },
      { id: 'new', digest: V2, createdAt: 2, items: [draft('p1'), undone('p2'), draft('p3')] },
      { id: 'same', digest: V1, createdAt: 3, items: [draft('p3')] },
    ]);
    // p1 and p2 still show their first Keep; p1 also has a newer draft. p3's newest draft is the version it is kept with.
    expect(use?.get(V1)).toEqual(entry(3, 0));
    expect(use?.get(V2)).toEqual(entry(0, 2));
  });

  it('ignores a draft older than the photo’s Keep', async () => {
    const use = await read([
      { id: 'old', digest: V1, createdAt: 1, items: [draft('p1')] },
      { id: 'new', digest: V2, createdAt: 2, items: [kept('p1')] },
    ]);
    expect(use?.get(V1)).toEqual(entry(0, 0));
    expect(use?.get(V2)).toEqual(entry(1, 0));
  });

  it('ignores another look’s runs and another project’s runs', async () => {
    const use = await read([
      { id: 'a', digest: V1, createdAt: 1, items: [kept('p1')] },
      { id: 'other-look', digest: V2, createdAt: 2, methodId: 'other', status: 'running', items: [kept('p2')] },
      { id: 'other-project', digest: V1, createdAt: 3, projectId: 'elsewhere', status: 'running', items: [kept('p1'), kept('p3')] },
    ]);
    expect([...use!.entries()]).toEqual([[V1, entry(1, 0)]]);
  });
});

describe('keptToRedo', () => {
  const use = new Map([[V1, entry(5, 1)], [V2, entry(7, 2)], [V3, entry(3, 0)]]);

  it('counts kept photos of every version but the newest', () => {
    expect(keptToRedo(use, V3)).toBe(12);
    expect(keptToRedo(use, V1)).toBe(10);
    expect(keptToRedo(new Map(), V1)).toBe(0);
  });

  it('leaves out versions that differ from the newest only by name', () => {
    expect(keptToRedo(use, V3, new Set([V2]))).toBe(5);
    expect(keptToRedo(use, V3, new Set([V1, V2]))).toBe(0);
  });
});
