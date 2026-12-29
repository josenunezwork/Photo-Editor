// @vitest-environment jsdom
import { hubActivityLine } from '@/automationRuntime/AutomationWorkspaceHost';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { captureGroupDecision, createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { recordFix } from '@/ui/projects/projectMethodFixRecords';
import { activityRunSummary } from './automationJobsCopy';
import { automationJobStatCounts } from './automationJobsViewModel';
import { watchLookRunOpenChecks } from './lookRunOpenChecks';

const photo = (id: string): LibraryDocumentRef => ({ id, title: id, width: 100, height: 100, thumbnail: null, addedAt: 1, layerCount: 1,
  revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } });
const photos = ['a', 'b', 'c'].map(photo);
const project: LibraryProject = { id: 'project-1', name: 'Catalogue', createdAt: 1, updatedAt: 1, documents: photos };

/** A finished run over `refs`: the ones in `checks` were left to the person, the rest got a draft. */
function run(id: string, createdAt: number, refs: readonly LibraryDocumentRef[], checks: readonly string[]) {
  const job = { id, createdAt, updatedAt: createdAt, status: 'succeeded', outcome: { kind: 'succeeded', completedAt: createdAt }, artifacts: [],
    batchSummary: { total: refs.length, completed: refs.length, processed: refs.length - checks.length, skipped: checks.length, needsCheck: checks.length, exported: 0 },
    plan: { kind: 'project-method-v1', recipeId: 'white', recipeVersion: '1', recipeSnapshot: { name: 'White' },
      target: { kind: 'project', projectId: project.id },
      projectMethod: { projectCreatedAt: 1, versionJson: JSON.stringify({ contentDigest: 'look' }), targets: refs.map(ref => ({
        documentRefId: ref.id, headTileDocumentId: `tile-${ref.id}`, revisionAtAdd: 1, versionCount: 0 })) } },
  } as unknown as AutomationJobRecord;
  const items = refs.map((ref, ordinal) => ({ ordinal, documentRefId: ref.id,
    ...(checks.includes(ref.id) ? { status: 'skipped', needsCheck: true } : { status: 'succeeded', methodResult: {} }) }) as unknown as AutomationJobItem);
  return { job, items };
}
function watch(runs: readonly ReturnType<typeof run>[], projects: readonly LibraryProject[] = [project]) {
  const onCounts = vi.fn<(counts: ReadonlyMap<string, number>) => void>();
  const read = vi.fn(async (id: string) => ({ items: runs.find(entry => entry.job.id === id)!.items }));
  const stop = watchLookRunOpenChecks(runs.map(entry => entry.job), projects, onCounts, read);
  return { onCounts, read, stop, latest: () => onCounts.mock.lastCall?.[0] };
}
beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });
const runHead = (ref: LibraryDocumentRef) => ({ tileDocumentId: `tile-${ref.id}`, revisionAtAdd: 1, versionCount: 0 });
/** The photo's place in every run of these tests that holds it. */
const ordinalOf = (ref: LibraryDocumentRef) => photos.findIndex(({ id }) => id === ref.id);
const leaveOut = (ref: LibraryDocumentRef) => expect(recordFix(project,
  { jobId: 'run', ordinal: ordinalOf(ref), kind: 'left-out', recordedHead: runHead(ref) }, ref)).toBe(true);

it('counts down as the person resolves the photos a run left them, and never past the recorded number', async () => {
  const one = run('run', 10, photos, ['a', 'b']);
  const { latest, onCounts, stop } = watch([one]);
  await vi.waitFor(() => expect(latest()?.get('run')).toBe(2));
  const line = () => activityRunSummary('succeeded', automationJobStatCounts(one.job, latest()?.get('run')));
  expect(line()).toBe('1 done · 2 need you');
  leaveOut(photos[0]!);
  expect(line()).toBe('1 done · 1 resolved · 1 needs you');
  leaveOut(photos[1]!);
  expect(line()).toBe('1 done · 2 resolved');
  // Not read yet, or unreadable: the row keeps what the run recorded.
  expect(activityRunSummary('succeeded', automationJobStatCounts(one.job))).toBe('1 done · 2 need you');
  const calls = onCounts.mock.calls.length;
  stop();
  leaveOut(photos[2]!);
  expect(onCounts).toHaveBeenCalledTimes(calls);
});

it('drops a photo that a newer run of the same look prepared, or that left the project', async () => {
  const older = run('older', 10, photos, ['a', 'b']);
  const { latest } = watch([older, run('newer', 20, [photos[0]!], [])]);
  await vi.waitFor(() => expect(latest()?.get('older')).toBe(1));
  const removed = watch([older], [{ ...project, documents: photos.slice(2) }]);
  await vi.waitFor(() => expect(removed.latest()?.get('older')).toBe(0));
});

it('reads no ledger for runs that left nothing, or for a project in Recently deleted', async () => {
  const clean = watch([run('run', 10, photos, [])]);
  await vi.waitFor(() => expect(clean.onCounts).toHaveBeenCalled());
  expect(clean.read).not.toHaveBeenCalled();
  const deleted = watch([run('run', 10, photos, ['a'])], [{ ...project, deletedAt: 5 }]);
  await vi.waitFor(() => expect(deleted.onCounts).toHaveBeenCalled());
  expect(deleted.read).not.toHaveBeenCalled();
});

it('never calls a photo resolved because the ledger lost it', async () => {
  const one = run('run', 10, photos, ['a', 'b']);
  const empty = watch([{ ...one, items: [] }]);
  await vi.waitFor(() => expect(empty.latest()?.get('run')).toBe(2));
  const short = watch([{ ...one, items: one.items.slice(1) }]);
  await vi.waitFor(() => expect(short.latest()?.get('run')).toBe(2));
});

it('counts a photo settled with Full Review’s own buttons, and one taken back there, as the project page does', async () => {
  const { latest } = watch([run('run', 10, photos, ['a', 'b'])]);
  await vi.waitFor(() => expect(latest()?.get('run')).toBe(2));
  const store = createProjectMethodGroupDecisions(project);
  const [ref] = photos as [LibraryDocumentRef];
  const { tileDocumentId, ...head } = runHead(ref);
  expect(store.setGroupDecision(captureGroupDecision('run', 'margin-text', 'original',
    [{ ordinal: 0, documentRefId: ref.id, recordedHead: { headTileDocumentId: tileDocumentId, ...head } }]))).toEqual({ ok: true });
  expect(latest()?.get('run')).toBe(1);
  // An earlier version's Undo took back the decision and left the Fix ledger's copy of the answer.
  expect(recordFix(project, { jobId: 'run', ordinal: 0, kind: 'original', recordedHead: runHead(ref) }, ref)).toBe(true);
  expect(latest()?.get('run')).toBe(1);
  const read = store.load('run');
  expect(read.ok && store.undo({ jobId: 'run', entries: [...read.records.values()] })).toEqual({ ok: true });
  expect(latest()?.get('run')).toBe(2);
});

it('says in the Hub corner that the look is on photos just answered, not that they need you', () => {
  expect(hubActivityLine([], 0, [], undefined, 0)).toBeNull();
  expect(hubActivityLine([], 0, [], undefined, 9)).toBe('Applying the look to 9 photos');
});
