// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { buildProjectContext } from '@/lib/automation/project/context/projectContext';
import { MIN_PHOTOS_TO_RELAX, MIN_RUNS_TO_RELAX } from '@/lib/automation/project/context/projectInference';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { readProjectContextEvents } from '@/ui/projects/project-methods-lazy/projectContextSources';
import { createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';

const items = vi.hoisted(() => ({ byJob: {} as Record<string, unknown[]> }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async (jobId: string) => ({ items: items.byJob[jobId] ?? [], corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
const { catalogueCheckGroupReason, useCatalogueCheckQueue } = await import('./useCatalogueCheckQueue');
const { resetPendingProjectMethodFixes } = await import('@/ui/projects/project-methods-lazy/ProjectMethodFixMenu');

const LOOK = 'look-a';
const head = (key: string) => ({ headTileDocumentId: `t-${key}`, revisionAtAdd: null, versionCount: 0 });
const id = (jobId: string, ordinal: number) => `${jobId}-p${ordinal}`;
const check = (jobId: string, ordinal: number, failure: string) => ({ jobId, ordinal, attachmentId: `m:${ordinal}`,
  documentRefId: id(jobId, ordinal), startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
  methodFailureSourceHead: head(id(jobId, ordinal)), methodFailureJson: JSON.stringify({ failures: [failure] }) });
const photo = (refId: string) => ({ id: refId, title: refId, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${refId}` } });

let project: LibraryProject;
/** Runs of one Look, each holding its photos for the given raw failures, all ready to decide. */
async function setup(runs: Record<string, readonly string[]>) {
  project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1,
    documents: Object.entries(runs).flatMap(([jobId, failures]) => failures.map((_, ordinal) => photo(id(jobId, ordinal)))) } as unknown as LibraryProject;
  items.byJob = Object.fromEntries(Object.entries(runs).map(([jobId, failures]) =>
    [jobId, failures.map((failure, ordinal) => check(jobId, ordinal, failure))]));
  const versionJson = JSON.stringify(await sampleTestVersion());
  useAutomationJobsStore.setState({ jobs: Object.entries(runs).map(([jobId, failures]) => ({ id: jobId, status: 'succeeded', lease: null, updatedAt: 1,
    plan: { kind: 'project-method-v1', recipeId: LOOK, target: { kind: 'project', projectId: project.id },
      projectMethod: { versionJson, projectCreatedAt: 1,
        targets: failures.map((_, ordinal) => ({ documentRefId: id(jobId, ordinal), ...head(id(jobId, ordinal)) })) } } })) as unknown as AutomationJobRecord[] });
}
async function queue(jobId: string) {
  const hook = renderHook(() => useCatalogueCheckQueue(project, jobId));
  await waitFor(() => expect(hook.result.current.entries?.length).toBeGreaterThan(0));
  return hook;
}
/** One group press on the run's first photo; the decisions it returns. */
async function pressGroup(jobId: string, kind: 'original' | 'left-out' = 'original') {
  const hook = await queue(jobId);
  const entry = hook.result.current.entries![0]!;
  let result = null as ReturnType<typeof hook.result.current.decideGroup> | null;
  act(() => { result = hook.result.current.decideGroup(entry, kind); });
  expect(result!.ok).toBe(true);
  return { hook, decisions: result!.ok ? result!.decisions : [] };
}
const storeKey = 'gimpshop.projectMethodGroupDecisions:' + JSON.stringify(['p', 1]);
const storedReasons = (jobId: string) =>
  (JSON.parse(localStorage.getItem(storeKey)!) as { entries: { jobId: string; ordinal: number; reason?: string }[] }).entries
    .filter(entry => entry.jobId === jobId).map(entry => [entry.ordinal, entry.reason]);
/** The context reader over the stored records alone: the runs no longer have the rows, so the stored reason is all it has. */
async function contextFromStoredRecords() {
  const jobs = useAutomationJobsStore.getState().jobs;
  return readProjectContextEvents(project, LOOK, {
    database: { list: async () => ({ jobs, corruptCount: 0 }), listItems: async () => ({ items: [] as AutomationJobItem[], corruptCount: 0 }),
      readMethodCandidate: async () => null },
    loadFixes: () => ({ ok: true, fixes: [] }), reviewLedger: () => new Map(), forgotten: () => [],
  });
}

beforeEach(() => { localStorage.clear(); resetPendingProjectMethodFixes(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

const row = (failures?: readonly string[]) => (failures ? { failure: { failures } } : {}) as Pick<ProjectMethodResultRow, 'failure'>;

describe('catalogueCheckGroupReason', () => {
  it("stores the members' shared normalised token, never the raw text", () => {
    expect(catalogueCheckGroupReason([row(['overlay-text']), row(['overlay-text'])])).toBe('overlay-text');
    expect(catalogueCheckGroupReason([row(['no-subject; detail the person typed']), row(['no-subject'])])).toBe('no-subject');
  });
  it("keeps 'fix-this-photo' when the members differ or any reason is unknown", () => {
    expect(catalogueCheckGroupReason([row(['overlay-text']), row(['margin-text'])])).toBe('fix-this-photo');
    expect(catalogueCheckGroupReason([row(['overlay-text']), row()])).toBe('fix-this-photo');
    expect(catalogueCheckGroupReason([row(['an engine-authored sentence']), row(['an engine-authored sentence'])])).toBe('fix-this-photo');
    expect(catalogueCheckGroupReason([row([]), row([])])).toBe('fix-this-photo');
    expect(catalogueCheckGroupReason([])).toBe('fix-this-photo');
  });
});

describe('useCatalogueCheckQueue decideGroup stores the group\'s hold token', () => {
  it('a group press on photos held for one reason stores that token on every record', async () => {
    await setup({ 'job-1': ['cropped-at-source-frame', 'cropped-at-source-frame', 'cropped-at-source-frame'] });
    const { decisions } = await pressGroup('job-1');
    expect(decisions.map(decision => decision.record?.ordinal)).toEqual([0, 1, 2]);
    expect(storedReasons('job-1')).toEqual([[0, 'cropped-at-source-frame'], [1, 'cropped-at-source-frame'], [2, 'cropped-at-source-frame']]);
  });

  it('two group presses in two runs count every member under that reason, past the learning threshold', async () => {
    await setup({ 'job-1': ['cropped-at-source-frame', 'cropped-at-source-frame'], 'job-2': ['cropped-at-source-frame', 'cropped-at-source-frame'] });
    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    (await pressGroup('job-1')).hook.unmount();
    vi.spyOn(Date, 'now').mockReturnValue(2_000);
    (await pressGroup('job-2', 'left-out')).hook.unmount();
    const context = buildProjectContext(await contextFromStoredRecords(), 3_000);
    expect(context.reasons).toEqual([{ reason: 'cropped-at-source-frame', outcomes: { original: 2, omit: 2 }, runs: 2, photos: 4,
      newest: 'omit', newestAt: 2_000 }]);
    const [entry] = context.reasons;
    expect(entry!.photos).toBeGreaterThanOrEqual(MIN_PHOTOS_TO_RELAX);
    expect(entry!.runs).toBeGreaterThanOrEqual(MIN_RUNS_TO_RELAX);
  });

  it("an unknown reason still stores 'fix-this-photo', which the context reads as unknown", async () => {
    await setup({ 'job-1': ['an engine-authored sentence', 'an engine-authored sentence'] });
    await pressGroup('job-1');
    expect(storedReasons('job-1')).toEqual([[0, 'fix-this-photo'], [1, 'fix-this-photo']]);
    expect(buildProjectContext(await contextFromStoredRecords(), Date.now()).reasons.map(entry => [entry.reason, entry.photos]))
      .toEqual([['unknown', 2]]);
  });

  it('Undo takes back exactly the press\'s records, the token-carrying ones included', async () => {
    await setup({ 'job-1': ['overlay-text', 'overlay-text', 'overlay-text', 'margin-text'] });
    const { hook, decisions } = await pressGroup('job-1');
    expect(decisions.map(decision => decision.row.ordinal)).toEqual([0, 1, 2]);
    const read = () => { const loaded = createProjectMethodGroupDecisions(project).loadProjectHistory(); return loaded.ok ? loaded.records : null; };
    expect(read()!.map(record => [record.ordinal, record.reason])).toEqual([[0, 'overlay-text'], [1, 'overlay-text'], [2, 'overlay-text']]);
    let undone = 0;
    act(() => { undone = hook.result.current.undo(decisions); });
    expect(undone).toBe(3);
    expect(read()).toEqual([]);
  });

  it("old stored 'fix-this-photo' group records still read, and still count by the run's row when it is there", async () => {
    await setup({ 'job-1': ['overlay-text', 'overlay-text'] });
    // As main wrote a group press before this change.
    localStorage.setItem(storeKey, JSON.stringify({ version: 1, lastDecidedAt: 500, entries: [0, 1].map(ordinal => ({
      ordinal, documentRefId: id('job-1', ordinal), recordedHead: head(id('job-1', ordinal)), jobId: 'job-1', kind: 'omit', decidedAt: 500,
      reason: 'fix-this-photo' })) }));
    const loaded = createProjectMethodGroupDecisions(project).load('job-1');
    expect(loaded.ok && [...loaded.records.values()].map(record => [record.ordinal, record.kind])).toEqual([[0, 'omit'], [1, 'omit']]);
    const history = createProjectMethodGroupDecisions(project).loadProjectHistory();
    expect(history.ok && history.records.map(record => [record.ordinal, record.kind, record.reason]))
      .toEqual([[0, 'omit', 'fix-this-photo'], [1, 'omit', 'fix-this-photo']]);
    // Rows gone: the stored fallback reads as unknown, as before.
    expect((await contextFromStoredRecords()).map(event => event.reason)).toEqual(['unknown', 'unknown']);
    // Rows present: the run's own hold reason, as before.
    const jobs = useAutomationJobsStore.getState().jobs;
    const withRows = await readProjectContextEvents(project, LOOK, {
      database: { list: async () => ({ jobs, corruptCount: 0 }),
        listItems: async (jobId: string) => ({ items: (items.byJob[jobId] ?? []) as AutomationJobItem[], corruptCount: 0 }),
        readMethodCandidate: async () => null },
      loadFixes: () => ({ ok: true, fixes: [] }), reviewLedger: () => new Map(), forgotten: () => [],
    });
    expect(withRows.map(event => event.reason)).toEqual(['overlay-text', 'overlay-text']);
  });
});
