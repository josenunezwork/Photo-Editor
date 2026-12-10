import { describe, expect, it } from 'vitest';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodFix, ProjectMethodFixKind } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ProjectMethodCandidateRecord, ProjectMethodReviewOverride } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { readProjectContextEvents, type ProjectContextSourceDeps } from './projectContextSources';
import type { GroupDecisionHistoryRecord } from './projectMethodGroupDecisions';

const project = { id: 'ctx-project', createdAt: 90, documents: [] as LibraryDocumentRef[] };
const LOOK = 'look-a';

function photo(id: string, versions = 0): LibraryDocumentRef {
  return { id, title: id, width: 10, height: 10, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
    ...(versions ? { versions: Array.from({ length: versions }, () => ({})) } : {}) } as unknown as LibraryDocumentRef;
}
const fixHead = (id: string, versions = 0) => ({ tileDocumentId: `tile-${id}`, revisionAtAdd: 1, versionCount: versions });

function job(id: string, recipeId: string, projectId = project.id): AutomationJobRecord {
  return { id, plan: { kind: 'project-method-v1', recipeId, target: { kind: 'project', projectId },
    projectMethod: { projectCreatedAt: project.createdAt } } } as unknown as AutomationJobRecord;
}
const held = (jobId: string, ordinal: number, documentRefId: string, token: string) => ({
  jobId, ordinal, documentRefId, status: 'skipped', needsCheck: true, startedAt: 1, endedAt: 2, exportCount: 0,
  skipReason: token, methodFailureJson: JSON.stringify({ failures: [token] }),
}) as unknown as AutomationJobItem;
const ready = (jobId: string, ordinal: number, documentRefId: string, endedAt: number) => ({
  jobId, ordinal, documentRefId, status: 'succeeded', startedAt: 1, endedAt, exportCount: 0, skipReason: null,
  methodResult: { candidateId: `method:${jobId}:${ordinal}`, payloadDigest: 'd', storageBytes: 1, executionJson: '{}' },
}) as unknown as AutomationJobItem;
const candidate = (override?: ProjectMethodReviewOverride, route?: string) => ({
  ...(override ? { reviewOverride: override } : {}), receipt: route ? { subject: { route } } : {},
}) as unknown as ProjectMethodCandidateRecord;
const fix = (jobId: string, ordinal: number, id: string, kind: ProjectMethodFixKind, recorded = fixHead(id), fixed = recorded,
  decidedAt = 50): ProjectMethodFix => ({ jobId, ordinal, documentRefId: id, kind, recordedHead: recorded, fixedHead: fixed, decidedAt });
const decision = (jobId: string, ordinal: number, reason: string, kind: 'original' | 'omit', decidedAt: number): GroupDecisionHistoryRecord =>
  ({ jobId, ordinal, documentRefId: `d${ordinal}`, recordedHead: { headTileDocumentId: 't', revisionAtAdd: 1, versionCount: 0 },
    kind, decidedAt, reason });

const margin = { kind: 'margin-text-leave-out', marginText: {} } as unknown as ProjectMethodReviewOverride;

function fixture() {
  const documents = [photo('a'), photo('b', 1), photo('c', 1), photo('x')];
  const items: Record<string, AutomationJobItem[]> = {
    'job-1': [
      held('job-1', 0, 'a', 'mark-overlap'), held('job-1', 1, 'b', 'overlay-text'), held('job-1', 2, 'c', 'margin-text'),
      ready('job-1', 3, 'r3', 30), ready('job-1', 4, 'r4', 40), ready('job-1', 5, 'r5', 45), ready('job-1', 6, 'r6', 46),
      ready('job-1', 7, 'r7', 47),
    ],
    'job-other-look': [held('job-other-look', 0, 'x', 'mark-overlap'), ready('job-other-look', 1, 'ox', 60)],
    'job-other-project': [ready('job-other-project', 0, 'p', 70)],
  };
  const candidates: Record<string, ProjectMethodCandidateRecord> = {
    'job-1:3': candidate('keep-size'), 'job-1:4': candidate(margin), 'job-1:5': candidate(undefined, 'product-click'),
    'job-1:6': candidate(), 'job-1:7': candidate('smaller-result'),
    'job-other-look:1': candidate('keep-size'), 'job-other-project:0': candidate('keep-size'),
  };
  const reads: string[] = [];
  const deps: ProjectContextSourceDeps = {
    database: {
      list: async () => ({ jobs: [job('job-1', LOOK), job('job-other-look', 'look-b'), job('job-other-project', LOOK, 'elsewhere')],
        corruptCount: 0 }),
      listItems: async (jobId: string) => ({ items: items[jobId] ?? [], corruptCount: 0 }),
      readMethodCandidate: async (jobId: string, ordinal: number) => { reads.push(`${jobId}:${ordinal}`); return candidates[`${jobId}:${ordinal}`] ?? null; },
    },
    decisions: { loadProjectHistory: () => ({ ok: true, records: [
      decision('job-1', 9, 'capability-subject-mask:invalid-excluded-masks', 'omit', 80),
      decision('job-1', 8, 'more-than-one-product', 'original', 70),
      decision('job-1', 10, 'unknown', 'omit', 65),
      decision('job-other-look', 0, 'mark-overlap', 'omit', 90),
    ] }) },
    loadFixes: () => ({ ok: true, fixes: [
      fix('job-1', 0, 'a', 'original'),
      // Pixels changed: a hand fix, never counted as original.
      fix('job-1', 1, 'b', 'by-hand', fixHead('b'), fixHead('b', 1), 55),
      // Pixels changed but recorded as original: inconsistent, left out (Review's fix groups skip it too).
      fix('job-1', 2, 'c', 'original', fixHead('c'), fixHead('c', 1), 56),
      fix('job-other-look', 0, 'x', 'left-out'),
    ] }),
  };
  return { deps, documents, reads };
}

describe('readProjectContextEvents', () => {
  it('reads group decisions, fixes and Review overrides for the given Look only, with normalised reasons', async () => {
    const { deps, documents, reads } = fixture();
    const events = await readProjectContextEvents({ ...project, documents }, LOOK, deps);
    expect(events).toEqual([
      { jobId: 'job-1', ordinal: 9, reason: 'capability-subject-mask-invalid-excluded-masks', outcome: 'omit', at: 80 },
      { jobId: 'job-1', ordinal: 8, reason: 'more-than-one-product', outcome: 'original', at: 70 },
      { jobId: 'job-1', ordinal: 10, reason: 'unknown', outcome: 'omit', at: 65 },
      { jobId: 'job-1', ordinal: 0, reason: 'mark-overlap', outcome: 'original', at: 50 },
      { jobId: 'job-1', ordinal: 1, reason: 'overlay-text', outcome: 'fixed-by-hand', at: 55 },
      { jobId: 'job-1', ordinal: 3, reason: 'source-enlargement-required', outcome: 'keep-size', at: 30 },
      { jobId: 'job-1', ordinal: 4, reason: 'margin-text', outcome: 'margin-text-leave-out', at: 40 },
      { jobId: 'job-1', ordinal: 5, reason: 'unknown', outcome: 'point-override', at: 45 },
      { jobId: 'job-1', ordinal: 7, reason: 'source-enlargement-required', outcome: 'smaller-result', at: 47 },
    ]);
    // Candidate records are read only for the Look's runs (the named reader, five ready rows of job-1).
    expect(reads).toEqual(['job-1:3', 'job-1:4', 'job-1:5', 'job-1:6', 'job-1:7']);
  });

  it('counts a fix whose pixels changed as fixed-in-ask, never as original', async () => {
    const { deps, documents } = fixture();
    const askDeps: ProjectContextSourceDeps = { ...deps, decisions: { loadProjectHistory: () => ({ ok: false }) },
      loadFixes: () => ({ ok: true, fixes: [fix('job-1', 1, 'b', 'ask', fixHead('b'), fixHead('b', 1), 55)] }) };
    const events = await readProjectContextEvents({ ...project, documents }, LOOK, askDeps);
    expect(events.filter(event => event.ordinal === 1)).toEqual([
      { jobId: 'job-1', ordinal: 1, reason: 'overlay-text', outcome: 'fixed-in-ask', at: 55 },
    ]);
    expect(events.some(event => event.outcome === 'original')).toBe(false);
  });

  it('drops a fix once the photo is saved again after it', async () => {
    const { deps } = fixture();
    const events = await readProjectContextEvents({ ...project, documents: [photo('a', 2), photo('b', 3)] }, LOOK, deps);
    expect(events.filter(event => event.ordinal === 0 || event.ordinal === 1)).toEqual([]);
  });

  it("uses the run's own hold reason for a decided row and the stored group key only as a fallback", async () => {
    const { deps, documents } = fixture();
    const groupDeps: ProjectContextSourceDeps = { ...deps, loadFixes: () => ({ ok: true, fixes: [] }),
      decisions: { loadProjectHistory: () => ({ ok: true, records: [
        // Review group keys, not run tokens: 'logo-overlap' groups the run's 'mark-overlap'.
        { ...decision('job-1', 0, 'logo-overlap', 'omit', 80), documentRefId: 'a' },
        { ...decision('job-1', 1, 'fix-this-photo', 'original', 75), documentRefId: 'b' },
        // The row is gone (ordinal 8 has no item): the stored key is the fallback.
        decision('job-1', 8, 'more-than-one-product', 'original', 70),
        // Same ordinal, another photo: not the decided row, so the fallback applies.
        { ...decision('job-1', 2, 'would-enlarge', 'omit', 60), documentRefId: 'not-c' },
      ] }) } };
    const events = await readProjectContextEvents({ ...project, documents }, LOOK, groupDeps);
    expect(events.filter(event => event.at >= 60)).toEqual([
      { jobId: 'job-1', ordinal: 0, reason: 'mark-overlap', outcome: 'omit', at: 80 },
      { jobId: 'job-1', ordinal: 1, reason: 'overlay-text', outcome: 'original', at: 75 },
      { jobId: 'job-1', ordinal: 8, reason: 'more-than-one-product', outcome: 'original', at: 70 },
      { jobId: 'job-1', ordinal: 2, reason: 'unknown', outcome: 'omit', at: 60 },
    ]);
  });

  it('reads nothing from another Look', async () => {
    const { deps, documents } = fixture();
    expect(await readProjectContextEvents({ ...project, documents }, 'look-missing', deps)).toEqual([]);
  });
});
