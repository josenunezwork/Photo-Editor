// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { projectRecord } from '@/lib/automation/project/record/projectRecordHandle';
import { readinessOf } from '@/lib/automation/project/record/verifierResult';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { ProjectMethodFullSizeResult } from '@/ui/projects/project-methods-lazy/projectMethodKeepHost';
import { PROJECT_RECORD_MIN_GAP_MS, startProjectRecordSession, useProjectRecord, type ProjectRecordView } from './useProjectRecord';
import { passTime, skippableClock } from '@/test/skippableClock';
import { waitForHook as waitFor } from '@/test/waitForHook';

beforeEach(skippableClock);

// The keep host is mocked so a test can play the part of Keep's full-size pass.
const host = vi.hoisted(() => ({ listeners: new Set<(result: ProjectMethodFullSizeResult) => void>() }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodKeepHost', () => ({
  onFullSizeResult(listener: (result: ProjectMethodFullSizeResult) => void) {
    host.listeners.add(listener);
    return () => { host.listeners.delete(listener); };
  },
}));

const H = (c: string) => c.repeat(64);
const draftJson = JSON.stringify({
  failures: [], outputPixelDigest: H('d'),
  checks: [{ metric: 'subject-fill', required: true, status: 'unavailable', value: null, reason: 'full-size-check-at-keep' }],
});
const fullReceipt = {
  failures: [], outputPixelDigest: H('f'), methodDigest: null, invocationDigest: null, catalogDigest: null, pixelDigest: null,
  checks: [{ metric: 'subject-fill' as const, required: true, status: 'pass' as const, value: 0.01, reason: null }],
} as unknown as ProjectMethodFullSizeResult['receipt'];
const target = (i: number) => ({
  documentRefId: `ref-${i}`, headTileDocumentId: `tile-${i}`, revisionAtAdd: 1, versionCount: 0,
  sourceJson: JSON.stringify({ revision: 'snapshot:1', originalByteDigest: H('2'), pixelDigest: H('1'), width: 1200, height: 800, decoder: 'library-snapshot-composite-v1' }),
});

let n = 0;
let jobId = '';
let project: LibraryProject;
let items: AutomationJobItem[];

async function lookJob(): Promise<AutomationJobRecord> {
  const s = await methodJobTestSetup();
  const real = (await s.database.loadItemWithJob('method-job', 0)).job!;
  const scope = { ...real.plan.projectMethod!, projectCreatedAt: project.createdAt, targets: [target(0), target(1)] };
  // The fixture job is still queued; these tests read a run that has finished.
  return { ...real, id: jobId, status: 'succeeded', plan: { ...real.plan, projectMethod: scope } } as AutomationJobRecord;
}
const item = (ordinal: number, extra: Partial<AutomationJobItem> = {}) =>
  ({ jobId, ordinal, documentRefId: `ref-${ordinal}`, methodResult: { executionJson: draftJson }, ...extra }) as unknown as AutomationJobItem;

beforeEach(async () => {
  n += 1;
  jobId = `record-job-${n}`;
  project = { id: `record-project-${n}`, name: 'P', createdAt: 5, updatedAt: 5, documents: [0, 1].map(i => ({
    id: `ref-${i}`, title: `Photo ${i}`, width: 10, height: 10, layerCount: 1, thumbnail: null, addedAt: 1, revisionAtAdd: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${i}` }, versions: [],
  })) } as LibraryProject;
  items = [item(0), item(1)];
  vi.spyOn(automationJobsDatabase, 'listItems').mockImplementation(async () => ({ items, corruptCount: 0 }));
  vi.spyOn(automationJobsDatabase, 'loadItemWithJob').mockImplementation(async (_id, ordinal) => ({ job: null, item: items.find(row => row.ordinal === ordinal) ?? null }));
  useAutomationJobsStore.setState({ jobs: [await lookJob()], hydrationState: 'ready' });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); host.listeners.clear(); useAutomationJobsStore.setState({ jobs: [] }); });

describe('useProjectRecord', () => {
  it('catches up a look run and shows its draft rows', async () => {
    const { result } = renderHook(() => useProjectRecord(project, jobId));
    await waitFor(() => expect(result.current.evidence).toHaveLength(2));
    expect(result.current.evidence.map(row => [row.refId, readinessOf(row.verifiers)])).toEqual([['ref-0', 'draft'], ['ref-1', 'draft']]);
    expect(result.current.unreadable).toBe(0);
  });

  it('writes no draft row for a photo replaced since its result was made', async () => {
    const replaced = { ...project, documents: project.documents.map(ref => (ref.id === 'ref-1'
      ? { ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'tile-replacement' } } : ref)) } as LibraryProject;
    const { result } = renderHook(() => useProjectRecord(replaced, jobId));
    await waitFor(() => expect(result.current.evidence).toHaveLength(1));
    await passTime(100);
    expect(result.current.evidence.map(row => row.refId)).toEqual(['ref-0']);
  });

  it('does nothing without a look run', async () => {
    const plain = { ...(await lookJob()), id: 'plain', plan: { ...(await lookJob()).plan, projectMethod: undefined } } as AutomationJobRecord;
    useAutomationJobsStore.setState({ jobs: [plain] });
    const none = renderHook(() => useProjectRecord(project, null));
    const notLook = renderHook(() => useProjectRecord(project, 'plain'));
    await passTime(50);
    expect(none.result.current).toMatchObject({ evidence: [], unreadable: 0 });
    expect(notLook.result.current).toMatchObject({ evidence: [], unreadable: 0 });
    await expect(none.result.current.recordMeasured({ jobId: 'plain', ordinal: 0, receipt: fullReceipt })).resolves.toBeUndefined();
    expect(automationJobsDatabase.listItems).not.toHaveBeenCalled();
  });

  it('writes the kept event after a Keep refreshes the jobs list', async () => {
    const { result } = renderHook(() => useProjectRecord(project, jobId));
    await waitFor(() => expect(result.current.evidence).toHaveLength(2));
    items = [item(0, { methodKeep: { operationId: 'op-1', state: 'kept' } } as Partial<AutomationJobItem>), item(1)];
    act(() => { useAutomationJobsStore.setState(state => ({ jobs: state.jobs.map(job => ({ ...job })) })); });
    await passTime(PROJECT_RECORD_MIN_GAP_MS);
    const key = { projectId: project.id, projectCreatedAt: project.createdAt };
    await waitFor(async () => expect((await projectRecord().readEventsOfPhoto(key, 'ref-0')).rows.map(e => e.type)).toEqual(['result-kept']), { timeout: 4_000 });
  });

  it('records a full-size result handed over by Keep, off Keep\'s path, once Keep has kept it', async () => {
    const { result } = renderHook(() => useProjectRecord(project, jobId));
    await waitFor(() => expect(result.current.evidence).toHaveLength(2));
    await waitFor(() => expect(host.listeners.size).toBe(1));
    const [listener] = [...host.listeners];
    // The listener returns at once; the work happens on a later task.
    expect(listener!({ jobId, ordinal: 0, receipt: fullReceipt })).toBeUndefined();
    listener!({ jobId: 'another-job', ordinal: 1, receipt: fullReceipt });
    // Keep has not decided yet: nothing is written for its measurement.
    await passTime(PROJECT_RECORD_MIN_GAP_MS + 200);
    expect(result.current.evidence.filter(row => row.stage === 'full-size')).toEqual([]);
    items = [item(0, { methodKeep: { operationId: 'op-1', state: 'kept' } } as Partial<AutomationJobItem>), item(1)];
    act(() => { useAutomationJobsStore.setState(state => ({ jobs: state.jobs.map(job => ({ ...job })) })); });
    await passTime(PROJECT_RECORD_MIN_GAP_MS);
    await waitFor(() => expect(result.current.evidence).toHaveLength(3), { timeout: 4_000 });
    const full = result.current.evidence.find(row => row.stage === 'full-size')!;
    expect(full.refId).toBe('ref-0');
    expect(readinessOf(full.verifiers)).toBe('ready');
    const key = { projectId: project.id, projectCreatedAt: project.createdAt };
    expect((await projectRecord().readEventsOfPhoto(key, 'ref-0')).rows).toMatchObject([{ type: 'result-kept', outputDigest: H('f') }]);
  }, 10_000);

  it('writes no full-size row for a result Keep then refused', async () => {
    const { result } = renderHook(() => useProjectRecord(project, jobId));
    await waitFor(() => expect(host.listeners.size).toBe(1));
    await waitFor(() => expect(result.current.evidence).toHaveLength(2));
    [...host.listeners][0]!({ jobId, ordinal: 1, receipt: fullReceipt });
    // Keep refused: its journal never says kept, while the jobs list still refreshes.
    act(() => { useAutomationJobsStore.setState(state => ({ jobs: state.jobs.map(job => ({ ...job })) })); });
    await passTime(2 * PROJECT_RECORD_MIN_GAP_MS + 300);
    expect(result.current.evidence.filter(row => row.stage === 'full-size')).toEqual([]);
  }, 10_000);
});

describe('useProjectRecord: what it reads', () => {
  it('records a full-size result by reading only that photo, never the whole run', async () => {
    const { result } = renderHook(() => useProjectRecord(project, jobId));
    await waitFor(() => expect(result.current.evidence).toHaveLength(2));
    await waitFor(() => expect(host.listeners.size).toBe(1));
    vi.mocked(automationJobsDatabase.listItems).mockClear();
    items = items.map(row => ({ ...row, methodKeep: { operationId: `op-${row.ordinal}`, state: 'kept' } }) as AutomationJobItem);
    const [listener] = [...host.listeners];
    listener!({ jobId, ordinal: 1, receipt: fullReceipt });
    listener!({ jobId, ordinal: 0, receipt: fullReceipt });
    await passTime(PROJECT_RECORD_MIN_GAP_MS);
    await waitFor(() => expect(result.current.evidence).toHaveLength(4), { timeout: 4_000 });
    await passTime(PROJECT_RECORD_MIN_GAP_MS + 200);
    expect(automationJobsDatabase.listItems).not.toHaveBeenCalled();
    expect(vi.mocked(automationJobsDatabase.loadItemWithJob).mock.calls.map(call => call[1])).toEqual([1, 0]);
  });

  it('does not read the whole run while it is live, and catches up once it ends', async () => {
    const live = (status: string) => act(() => {
      useAutomationJobsStore.setState(state => ({ jobs: state.jobs.map(job => ({ ...job, status }) as AutomationJobRecord) }));
    });
    live('running');
    const { result } = renderHook(() => useProjectRecord(project, jobId));
    await passTime(300);
    live('running');
    await passTime(PROJECT_RECORD_MIN_GAP_MS + 300);
    expect(automationJobsDatabase.listItems).not.toHaveBeenCalled();
    live('succeeded');
    await passTime(PROJECT_RECORD_MIN_GAP_MS);
    await waitFor(() => expect(result.current.evidence).toHaveLength(2), { timeout: 4_000 });
    expect(automationJobsDatabase.listItems).toHaveBeenCalledTimes(1);
  }, 10_000);
});

describe('useProjectRecord: a run from before taught steps were recorded with their digests', () => {
  it('shows its rows with the digest its own saved look gives the step, and leaves the stored rows alone', async () => {
    const [job] = useAutomationJobsStore.getState().jobs;
    const scope = job!.plan.projectMethod!;
    const version = JSON.parse(scope.versionJson) as { definition: { artifact: object } };
    const mark = { capabilityId: 'cap-1', outputKind: 'exclusion-mask' };
    const versionJson = JSON.stringify({ ...version, definition: { ...version.definition, artifact: { ...version.definition.artifact, capabilities: [{ ...mark, contentDigest: H('7') }] } } });
    const applied = (acted: boolean) => JSON.stringify({ ...JSON.parse(draftJson) as object, appliedCapabilities: [{ ...mark, name: 'Corner mark', acted }] });
    items = [item(0, { methodResult: { executionJson: applied(true) } } as Partial<AutomationJobItem>), item(1, { methodResult: { executionJson: applied(false) } } as Partial<AutomationJobItem>)];
    const write = projectRecord().writeResultEvidence;
    vi.spyOn(projectRecord(), 'writeResultEvidence').mockImplementation(row =>
      write({ ...row, resultClass: 'computed-with-taught-step', actedSteps: [{ stepId: 'cap-1', stepDigest: null }] }));
    useAutomationJobsStore.setState({ jobs: [{ ...job!, plan: { ...job!.plan, projectMethod: { ...scope, versionJson } } }] });
    const { result } = renderHook(() => useProjectRecord(project, jobId));
    await waitFor(() => expect(result.current.evidence).toHaveLength(2));
    expect(result.current.evidence.map(row => [row.resultClass, row.actedSteps])).toEqual([
      ['computed-with-taught-step', [{ stepId: 'cap-1', stepDigest: H('7') }]], ['computed', []]]);
    expect((await projectRecord().readResultEvidenceOfJob(jobId)).rows.map(row => row.actedSteps[0]?.stepDigest)).toEqual([null, null]);
  });
});

describe('useProjectRecord: the full-size pass', () => {
  it('records a pass measurement after that photo\'s draft row, without Keep, and resolves when written', async () => {
    const { result } = renderHook(() => useProjectRecord(project, jobId));
    await waitFor(() => expect(result.current.evidence).toHaveLength(2));
    const key = { projectId: project.id, projectCreatedAt: project.createdAt };
    // The photo is not kept: a pass measurement does not wait for Keep.
    await result.current.recordMeasured({ jobId, ordinal: 1, receipt: fullReceipt });
    const read = await projectRecord().readResultEvidence(key, 'ref-1', `method:${jobId}:1`);
    expect(read.draft).not.toBeNull();
    expect(read.fullSize).not.toBeNull();
    expect(readinessOf(read.fullSize!.verifiers)).toBe('ready');
    await expect(result.current.recordMeasured({ jobId: 'another-job', ordinal: 0, receipt: fullReceipt })).resolves.toBeUndefined();
  });

  it('writes the draft row first when the pass measures before any catch-up ran', async () => {
    const views: ProjectRecordView[] = [];
    const session = startProjectRecordSession(() => project, jobId, view => views.push(view));
    try {
      await session.recordMeasured({ jobId, ordinal: 0, receipt: fullReceipt });
      const key = { projectId: project.id, projectCreatedAt: project.createdAt };
      const read = await projectRecord().readResultEvidence(key, 'ref-0', `method:${jobId}:0`);
      expect([read.draft?.stage, read.fullSize?.stage]).toEqual(['draft', 'full-size']);
    } finally { session.stop(); }
    await expect(session.recordMeasured({ jobId, ordinal: 1, receipt: fullReceipt })).resolves.toBeUndefined();
  });
});

describe('startProjectRecordSession', () => {
  it('joins refresh requests and stops reporting once stopped', { timeout: 10_000 }, async () => {
    const views: ProjectRecordView[] = [];
    const session = startProjectRecordSession(() => project, jobId, view => views.push(view));
    for (let i = 0; i < 5; i += 1) session.refresh();
    await waitFor(() => expect(views).toHaveLength(1));
    // Five more requests right after a pass become one more pass, after the minimum gap.
    for (let i = 0; i < 5; i += 1) session.refresh();
    await passTime(PROJECT_RECORD_MIN_GAP_MS);
    await waitFor(() => expect(views).toHaveLength(2), { timeout: 4_000 });
    await passTime(PROJECT_RECORD_MIN_GAP_MS + 200);
    expect(views).toHaveLength(2);
    expect(vi.mocked(automationJobsDatabase.listItems).mock.calls.length).toBe(2);
    session.stop();
    session.refresh();
    await passTime(50);
    expect(views).toHaveLength(2);
  });
});
