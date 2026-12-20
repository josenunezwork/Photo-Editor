// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationJobsDatabase } from '@/lib/automation/project/jobs/database';
import type { ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import { readLeftAlone } from '@/lib/automation/project/record/lookScope';
import { createProjectRecordDb, type ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { ProjectLookLabel } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';

// The hook reaches the record only through the page's one handle; here that handle sits on a fresh fake database.
const handle = vi.hoisted(() => ({ record: null as ProjectRecordDb | null }));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({ projectRecord: () => handle.record }));
// The waiting test's coverage: every photo in `waitingIds` has no result under the look.
const coverage = vi.hoisted(() => ({ waitingIds: [] as string[] }));
vi.mock('@/lib/automation/project/jobs/projectMethodCoverage', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodCoverage')>(),
  readProjectMethodCoverage: async () => new Map<string, ProjectMethodCoverage>([
    ['look', { kept: 0, prepared: 0, total: coverage.waitingIds.length, newPhotoIds: [...coverage.waitingIds] }],
  ]),
  projectMethodArrivalPhotoIds: () => new Set<string>(),
}));

import type { SavedProjectMethod } from '@/ui/projects/project-methods-lazy/projectMethodSavedLooks';
import { useProjectMethodCoverage } from '@/ui/projects/useProjectMethodCoverage';
import { useProjectWaiting } from '@/ui/projects/useProjectWaiting';
import { resetLookScopeForTests, useLookScope } from './useLookScope';

const project = { id: 'p', createdAt: 1, documents: [] } as unknown as LibraryProject;
const KEY = { projectId: 'p', projectCreatedAt: 1 };
const NO_STATES: ReadonlyMap<string, ProjectPhotoResolvedLookState> = new Map();
const ids = (count: number, from = 0) => Array.from({ length: count }, (_, i) => `ref-${from + i}`);

let n = 0;
beforeEach(async () => {
  n += 1;
  const database = new AutomationJobsDatabase({ databaseName: `use-look-scope-${n}`, indexedDb: new IDBFactory() });
  await database.list();
  handle.record = createProjectRecordDb(database, { now: () => 10, keyRange: IDBKeyRange });
});
afterEach(() => { cleanup(); resetLookScopeForTests(); coverage.waitingIds = []; });

const recorded = async (look = 'look') => [...(await readLeftAlone(handle.record!, KEY)).byLook.get(look) ?? []].sort();

describe('useLookScope', () => {
  it('holds a choice made before the look exists across a remount, and commitPending writes it once under the look', async () => {
    const first = renderHook(() => useLookScope(project, null, NO_STATES));
    await act(async () => { expect(await first.result.current.leaveAlone(['ref-1', 'ref-2', 'ref-2'])).toBe(2); });
    first.unmount();
    const { result } = renderHook(() => useLookScope(project, null, NO_STATES));
    expect([...result.current.leftAloneIds].sort()).toEqual(['ref-1', 'ref-2']);
    expect(await recorded()).toEqual([]);

    await act(async () => { await result.current.commitPending('look'); });
    await act(async () => { await result.current.commitPending('look'); });
    expect(await recorded()).toEqual(['ref-1', 'ref-2']);
    expect((await handle.record!.readEventsOfType(KEY, 'left-alone-decided')).rows).toHaveLength(2);
  });

  it('does not take a photo with a draft, a kept result or a fix', async () => {
    const states = new Map<string, ProjectPhotoResolvedLookState>([
      ['ready', 'ready'], ['kept', 'kept'], ['fixed', 'fixed'], ['held', 'held'], ['check', 'needs-check'], ['plain', 'none'],
    ]);
    const { result } = renderHook(() => useLookScope(project, 'look', states));
    let taken = -1;
    await act(async () => { taken = await result.current.leaveAlone(['ready', 'kept', 'fixed', 'held', 'check', 'plain', 'unseen']); });
    expect(taken).toBe(2);
    expect([...result.current.leftAloneIds].sort()).toEqual(['plain', 'unseen']);
    expect(await recorded()).toEqual(['plain', 'unseen']);
  });

  it('with every write refused, still resolves and holds the choice for the visit', async () => {
    handle.record = {
      ...handle.record!,
      appendEvent: async () => ({ ok: false, refusal: 'record-full' }),
      appendEvents: async () => ({ ok: false, refusal: 'record-full' }),
    };
    const { result } = renderHook(() => useLookScope(project, 'look', NO_STATES));
    await act(async () => { expect(await result.current.leaveAlone(['ref-1', 'ref-2'])).toBe(2); });
    await waitFor(() => expect([...result.current.leftAloneIds].sort()).toEqual(['ref-1', 'ref-2']));
    expect(await recorded()).toEqual([]);
  });

  it('brings photos back with Use the Look on These Too, and the record says so', async () => {
    const { result } = renderHook(() => useLookScope(project, 'look', NO_STATES));
    await act(async () => { await result.current.leaveAlone(ids(4)); });
    await act(async () => { expect(await result.current.useOnTheseToo(['ref-0', 'ref-3', 'not-left-alone'])).toBe(2); });
    expect([...result.current.leftAloneIds].sort()).toEqual(['ref-1', 'ref-2']);
    expect(await recorded()).toEqual(['ref-1', 'ref-2']);
  });
});

describe('the waiting count', () => {
  const looks: readonly ProjectLookLabel[] = [{ methodId: 'look', name: 'White', stale: false } as unknown as ProjectLookLabel];

  it('offers no new photos for left-alone photos, and offers the ones brought back', async () => {
    coverage.waitingIds = ids(36);
    const scope = renderHook(() => useLookScope(project, 'look', NO_STATES));
    await act(async () => { await scope.result.current.leaveAlone(ids(36)); });
    const waiting = renderHook(() => useProjectWaiting(project, { looks }));
    // Give the async read every chance to land: nothing may be offered.
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
    expect(waiting.result.current.waiting).toBeNull();

    await act(async () => { await scope.result.current.useOnTheseToo(ids(10)); });
    await waitFor(() => {
      const destination = waiting.result.current.waiting?.destination;
      expect(destination?.kind === 'new-photos' && [...destination.photoIds].sort()).toEqual(ids(10).sort());
    });
  });
});

describe("the Looks dialog's waiting photos", () => {
  it('leave out left-alone photos and take back the ones brought back', async () => {
    coverage.waitingIds = ids(6);
    const methods = [{ methodId: 'look', versions: [] }] as unknown as readonly SavedProjectMethod[];
    const scope = renderHook(() => useLookScope(project, 'look', NO_STATES));
    await act(async () => { await scope.result.current.leaveAlone(ids(4)); });
    const dialog = renderHook(() => useProjectMethodCoverage(project, methods, true));
    await waitFor(() => expect(dialog.result.current?.get('look')?.newPhotoIds).toEqual(['ref-4', 'ref-5']));
    await act(async () => { await scope.result.current.useOnTheseToo(['ref-0']); });
    await waitFor(() => expect(dialog.result.current?.get('look')?.newPhotoIds).toEqual(['ref-0', 'ref-4', 'ref-5']));
  });
});
