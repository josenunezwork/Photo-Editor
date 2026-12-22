// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectMethodScope } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { loadFixes } from '@/ui/projects/projectMethodFixes';
import { recordFix, clearFix } from '@/ui/projects/projectMethodFixRecords';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { captureGroupDecision, createProjectMethodGroupDecisions } from './projectMethodGroupDecisions';
import { captureReviewedDelivery } from './projectMethodNeedCheckModel';

const IDS = ['ready-a', 'ready-b', 'check-c', 'ready-d'] as const;
const JOB = 'job-1';
const head = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });
const fixHead = (id: string) => ({ tileDocumentId: `tile-${id}`, revisionAtAdd: null, versionCount: 0 });

const project: LibraryProject = {
  id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: IDS.map(id => ({
    id, title: id, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` },
  })),
};
const rows: ProjectMethodResultRow[] = IDS.map((id, ordinal) => ({
  ordinal, documentRefId: id, state: id.startsWith('check') ? 'needs-check' : 'ready', reason: 'r', recordedHead: head(id),
} as ProjectMethodResultRow));
const scope: ProjectMethodScope = {
  versionJson: '{}', proofJson: '{}', projectCreatedAt: 1,
  targets: IDS.map(id => ({ documentRefId: id, sourceJson: '{}', ...head(id) })),
};
const store = () => createProjectMethodGroupDecisions(project);
const photoOf = (id: string) => project.documents.find(ref => ref.id === id)!;
const fix = (id: string, kind: 'original' | 'left-out', now: number) => recordFix(project,
  { jobId: JOB, ordinal: IDS.indexOf(id as typeof IDS[number]), kind, recordedHead: fixHead(id) }, photoOf(id), undefined, now);
const capture = (originalIds: readonly string[] = [], fixes = true) => {
  const saved = loadFixes(project);
  return captureReviewedDelivery(project, scope, [], rows, store().load(JOB), [], originalIds,
    fixes && saved.ok ? { jobId: JOB, fixes: saved.fixes } : undefined);
};
const delivered = (result: ReturnType<typeof capture>) => result?.map(photo => [photo.ref.id, 'originalDecision' in photo.disposition]);

beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); localStorage.clear(); });

describe('reviewed delivery and the Fix ledger', () => {
  it('delivers the unedited original for a Ready card fixed with Use the Original', () => {
    expect(fix('ready-a', 'original', 10)).toBe(true);
    expect(delivered(capture())).toEqual([['ready-a', true]]);
    expect(capture()![0]!.head).toEqual(head('ready-a'));
  });

  it('leaves a Ready card out when it is fixed with Leave It Out', () => {
    fix('ready-a', 'original', 10);
    fix('ready-b', 'left-out', 11);
    expect(delivered(capture())).toEqual([['ready-a', true]]);
  });

  it('delivers exactly what it did before when the ledger has nothing for the job', () => {
    expect(capture()).toBeNull();
    const group = captureGroupDecision(JOB, 'r', 'original', [{ ordinal: 2, documentRefId: 'check-c', recordedHead: head('check-c') }]);
    expect(store().setGroupDecision(group)).toEqual({ ok: true });
    const withLedger = capture(['check-c']);
    const without = capture(['check-c'], false);
    expect(withLedger).toEqual(without);
    expect(delivered(without)).toEqual([['check-c', true]]);
  });

  it('lets the newer of a group decision and a ledger record win', () => {
    vi.setSystemTime(100);
    const original = captureGroupDecision(JOB, 'r', 'original', [{ ordinal: 2, documentRefId: 'check-c', recordedHead: head('check-c') }]);
    expect(store().setGroupDecision(original)).toEqual({ ok: true });
    // The ledger is newer: Leave It Out drops the original the group decision would have delivered.
    fix('check-c', 'left-out', 200);
    expect(capture(['check-c'])).toBeNull();
    // The ledger is older: the group decision still delivers.
    clearFix(project, JOB, 2);
    fix('check-c', 'left-out', 50);
    expect(delivered(capture(['check-c']))).toEqual([['check-c', true]]);
    // A newer Use the Original beats an older group omit and adds the photo; an older one does not.
    clearFix(project, JOB, 2);
    const read = store().load(JOB);
    const entries = read.ok ? [...read.records.values()] : [];
    expect(store().undo({ jobId: JOB, entries })).toEqual({ ok: true });
    vi.setSystemTime(300);
    expect(store().setGroupDecision(captureGroupDecision(JOB, 'r', 'omit',
      [{ ordinal: 2, documentRefId: 'check-c', recordedHead: head('check-c') }]))).toEqual({ ok: true });
    fix('check-c', 'original', 400);
    expect(delivered(capture())).toEqual([['check-c', true]]);
    fix('check-c', 'original', 250);
    expect(capture()).toBeNull();
  });

  it('ignores a fix whose photo head changed after the fix', () => {
    fix('ready-a', 'original', 10);
    const edited = { ...project, documents: project.documents.map(ref => ref.id === 'ready-a'
      ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'edited' } } : ref) };
    const saved = loadFixes(project);
    expect(captureReviewedDelivery(edited, scope, [], rows, store().load(JOB), [], [],
      { jobId: JOB, fixes: saved.ok ? saved.fixes : [] })).toBeNull();
  });

  it('ignores a fix recorded for a different job', () => {
    fix('ready-a', 'original', 10);
    const saved = loadFixes(project);
    expect(captureReviewedDelivery(project, scope, [], rows, store().load(JOB), [], [],
      { jobId: 'other-job', fixes: saved.ok ? saved.fixes : [] })).toBeNull();
  });
});
