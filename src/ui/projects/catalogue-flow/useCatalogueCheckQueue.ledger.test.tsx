// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { projectChangeName } from '@/lib/library/projectChangeNames';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange, newestTakenBackChange } from '@/state/projectChangeOrder';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { resetPendingProjectMethodFixes } from '@/ui/projects/project-methods-lazy/ProjectMethodFixMenu';
import { redoProjectGridChange, undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { captureGroupDecision, createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { loadFixes, MAX_PROJECT_METHOD_FIXES, subscribeFixes } from '@/ui/projects/projectMethodFixes';
import { recordFix } from '@/ui/projects/projectMethodFixRecords';
import { useCatalogueCheckQueue, type CatalogueCheckDecision, type CatalogueCheckGroupResult } from './useCatalogueCheckQueue';

const items = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: async () => null,
} }));
type Reason = 'cropped' | 'overlay';
const FAILURE: Record<Reason, string> = { cropped: 'cropped-at-source-frame', overlay: 'overlay-text' };
const id = (ordinal: number) => `p${ordinal}`;
const head = (ordinal: number) => ({ headTileDocumentId: `t-${ordinal}`, revisionAtAdd: null, versionCount: 0 });
const check = (ordinal: number, reason: Reason) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: id(ordinal),
  startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
  methodFailureSourceHead: head(ordinal), methodFailureJson: JSON.stringify({ failures: [FAILURE[reason]] }) });
const photo = (ordinal: number) => ({ id: id(ordinal), title: `Photo ${ordinal}`, width: 640, height: 640, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` } });

let project: LibraryProject;
let queue: { readonly current: ReturnType<typeof useCatalogueCheckQueue> };
/** One photo per reason, in order. */
async function setup(reasons: readonly Reason[]) {
  project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: reasons.map((_, ordinal) => photo(ordinal)) } as unknown as LibraryProject;
  items.value = reasons.map((reason, ordinal) => check(ordinal, reason));
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson: JSON.stringify(await sampleTestVersion()), projectCreatedAt: 1,
      targets: reasons.map((_, ordinal) => ({ documentRefId: id(ordinal), ...head(ordinal) })) } } } as unknown as AutomationJobRecord] });
  queue = renderHook(() => useCatalogueCheckQueue(project, 'job')).result;
  await waitFor(() => expect(open()).toHaveLength(reasons.length));
}
/** The photos the queue still lists as needing the person. */
const open = () => queue.current.entries?.map(entry => entry.row.ordinal);
/** One press of the row's buttons: every listed photo settled at once. */
const press = (kind: 'original' | 'left-out', ...photos: readonly number[]): CatalogueCheckGroupResult => {
  let result: CatalogueCheckGroupResult = { ok: false };
  act(() => { result = queue.current.decidePhotos(photos.map(id), kind); });
  return result;
};
const made = (result: CatalogueCheckGroupResult): readonly CatalogueCheckDecision[] => { if (!result.ok) throw new Error('nothing was pressed'); return result.decisions; };
/** The row's Undo; returns how many photos it took back. */
const takeBack = (result: CatalogueCheckGroupResult): number => { let taken = -1; act(() => { taken = queue.current.undo(made(result)); }); return taken; };
const fixes = () => { const read = loadFixes(project); return read.ok ? read.fixes : null; };
const decisions = () => { const read = createProjectMethodGroupDecisions(project).load('job'); return read.ok ? [...read.records.values()] : null; };
const ordinals = (rows: readonly { readonly ordinal: number }[] | null) => rows?.map(row => row.ordinal).sort((a, b) => a - b);

beforeEach(() => { localStorage.clear(); resetPendingProjectMethodFixes(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

const ledgerKey = 'gimpshop.projectMethodFixes.v1:p:1';
const ledgerWrites = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([key]) => String(key).startsWith('gimpshop.projectMethodFixes.v1:')).length;
/** A by-hand fix of a photo that is not in this run, and one of another run: neither is the press's to touch. */
function seedOtherFixes() {
  const other = { id: 'elsewhere', title: 'E', width: 1, height: 1, addedAt: 1, revisionAtAdd: null, versions: [],
    source: { kind: 'snapshot', tileDocumentId: 't-e' } } as never;
  const recordedHead = { tileDocumentId: 't-e', revisionAtAdd: null, versionCount: 0 };
  expect(recordFix(project, { jobId: 'job', ordinal: 900, kind: 'by-hand', recordedHead }, other, undefined, 3)).toBe(true);
  expect(recordFix(project, { jobId: 'older-job', ordinal: 0, kind: 'ask', recordedHead }, other, undefined, 4)).toBe(true);
}
/** A decision recorded for `ordinal` before the press (by hand, so the photo still needs a check on the page). */
function fixByHandBefore(ordinal: number, decidedAt = 5) {
  const recordedHead = { tileDocumentId: `t-${ordinal}`, revisionAtAdd: null, versionCount: 0 };
  expect(recordFix(project, { jobId: 'job', ordinal, kind: 'by-hand', recordedHead }, project.documents[ordinal]!, undefined, decidedAt)).toBe(true);
}
/** A ledger at its bound with records of another run only, oldest first, each repeated by its delivery decision: those a write may drop. */
function fillLedger() {
  expect(createProjectMethodGroupDecisions(project).setGroupDecision(captureGroupDecision('older-job', 'unknown', 'original',
    Array.from({ length: MAX_PROJECT_METHOD_FIXES }, (_, ordinal) => ({ ordinal, documentRefId: 'old',
      recordedHead: { headTileDocumentId: 't-old', revisionAtAdd: null, versionCount: 0 } }))))).toEqual({ ok: true });
  const head = { tileDocumentId: 't-old', revisionAtAdd: null, versionCount: 0 };
  localStorage.setItem(ledgerKey, JSON.stringify({ v: 1, fixes: Array.from({ length: MAX_PROJECT_METHOD_FIXES }, (_, ordinal) => ({
    jobId: 'older-job', ordinal, documentRefId: 'old', kind: 'original', recordedHead: head, fixedHead: head, decidedAt: ordinal })) }));
}
/** Someone fixes `ordinal` by hand after the press: a new record under the same job + ordinal. */
function fixByHandSince(ordinal: number) {
  act(() => {
    const press = fixes()!.find(fix => fix.ordinal === ordinal)!;
    expect(recordFix(project, { jobId: 'job', ordinal, kind: 'by-hand', recordedHead: press.recordedHead }, project.documents[ordinal]!, undefined, press.decidedAt + 1)).toBe(true);
  });
}

describe('useCatalogueCheckQueue: the Fix ledger is written once per press and Undo takes back only its own records', () => {
  it('a 37-photo group press is one ledger write and one listener call, then the one delivery write', async () => {
    await setup(Array.from({ length: 37 }, () => 'cropped' as const));
    const setItem = vi.spyOn(window.localStorage, 'setItem');
    const listener = vi.fn();
    const stop = subscribeFixes(listener);
    press('original', ...Array.from({ length: 37 }, (_, ordinal) => ordinal));
    stop();
    expect(ledgerWrites(setItem)).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(setItem.mock.calls.filter(([key]) => key.startsWith('gimpshop.projectMethodGroupDecisions:'))).toHaveLength(1);
    expect(fixes()).toHaveLength(37);
    expect(decisions()).toHaveLength(37);
  });

  it('a failed delivery write leaves the ledger byte-identical to before the press, other fixes included', async () => {
    await setup(['cropped', 'cropped', 'cropped', 'overlay']);
    act(() => { seedOtherFixes(); fixByHandBefore(1); });
    const before = localStorage.getItem(ledgerKey);
    expect(before).toBeTruthy();
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    const spy = vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key.startsWith('gimpshop.projectMethodGroupDecisions:')) throw new Error('full');
      setItem(key, value);
    });
    expect(press('original', 0, 1, 2)).toEqual({ ok: false });
    expect(ledgerWrites(spy)).toBe(2);
    expect(localStorage.getItem(ledgerKey)).toBe(before);
    expect(decisions()).toEqual([]);
  });

  it('a ledger write that fails writes no record and no decision', async () => {
    await setup(['cropped', 'cropped', 'cropped']);
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    const spy = vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key.startsWith('gimpshop.projectMethodFixes.v1:')) throw new Error('full');
      setItem(key, value);
    });
    expect(press('original', 0, 1, 2)).toEqual({ ok: false });
    expect(ledgerWrites(spy)).toBe(1);
    expect(fixes()).toEqual([]);
    expect(decisions()).toEqual([]);
  });

  it('Undo of a group press keeps a by-hand fix made since under the same photo, and still takes back every decision', async () => {
    await setup(['cropped', 'cropped', 'cropped', 'overlay']);
    act(() => seedOtherFixes());
    const pressed = press('original', 0, 1, 2);
    expect(ordinals(decisions())).toEqual([0, 1, 2]);
    fixByHandSince(1);
    const setItem = vi.spyOn(window.localStorage, 'setItem');
    expect(takeBack(pressed)).toBe(3);
    expect(ledgerWrites(setItem)).toBe(1);
    expect(decisions()).toEqual([]);
    expect(fixes()!.map(fix => [fix.jobId, fix.ordinal, fix.kind])).toEqual([['job', 900, 'by-hand'], ['older-job', 0, 'ask'], ['job', 1, 'by-hand']]);
  });

  it('Undo of one photo keeps a by-hand fix made since the same way', async () => {
    await setup(['cropped', 'overlay']);
    const pressed = press('original', 0);
    expect(ordinals(fixes())).toEqual([0]);
    expect(ordinals(decisions())).toEqual([0]);
    fixByHandSince(0);
    takeBack(pressed);
    expect(decisions()).toEqual([]);
    expect(fixes()!.map(fix => [fix.ordinal, fix.kind])).toEqual([[0, 'by-hand']]);
  });

  it('Undo of one photo with nothing changed since takes back both records', async () => {
    await setup(['cropped', 'overlay']);
    const pressed = press('original', 0);
    takeBack(pressed);
    expect(decisions()).toEqual([]);
    expect(fixes()).toEqual([]);
  });
});

describe('useCatalogueCheckQueue: Undo and rollback put back what the press replaced or dropped', () => {
  it('Undo of one photo puts back the earlier decision of the same photo the press replaced', async () => {
    await setup(['cropped', 'overlay']);
    act(() => fixByHandBefore(0));
    const before = localStorage.getItem(ledgerKey);
    const pressed = press('original', 0);
    expect(fixes()!.map(fix => [fix.ordinal, fix.kind])).toEqual([[0, 'original']]);
    takeBack(pressed);
    expect(decisions()).toEqual([]);
    expect(localStorage.getItem(ledgerKey)).toBe(before);
  });

  it('Undo of a group puts back only the replaced record, in one ledger write, and leaves other fixes alone', async () => {
    await setup(['cropped', 'cropped', 'cropped', 'overlay']);
    act(() => { seedOtherFixes(); fixByHandBefore(1); });
    const before = localStorage.getItem(ledgerKey);
    const pressed = press('original', 0, 1, 2);
    expect(ordinals(decisions())).toEqual([0, 1, 2]);
    const setItem = vi.spyOn(window.localStorage, 'setItem');
    takeBack(pressed);
    expect(ledgerWrites(setItem)).toBe(1);
    expect(decisions()).toEqual([]);
    expect(localStorage.getItem(ledgerKey)).toBe(before);
  });

  it('Undo of a press made at the bound puts back the records it dropped, so the ledger is exactly as before', async () => {
    await setup(['cropped', 'cropped', 'cropped', 'overlay']);
    act(() => fillLedger());
    const before = localStorage.getItem(ledgerKey);
    const pressed = press('original', 0, 1, 2);
    expect(fixes()).toHaveLength(MAX_PROJECT_METHOD_FIXES);
    expect(fixes()!.filter(fix => fix.jobId === 'older-job').map(fix => fix.ordinal).slice(0, 2)).toEqual([3, 4]);
    takeBack(pressed);
    expect(decisions()).toEqual([]);
    expect(localStorage.getItem(ledgerKey)).toBe(before);
  });

  it('a failed delivery write at the bound rolls the ledger back to exactly as before', async () => {
    await setup(['cropped', 'cropped', 'cropped', 'overlay']);
    act(() => fillLedger());
    const before = localStorage.getItem(ledgerKey);
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key.startsWith('gimpshop.projectMethodGroupDecisions:')) throw new Error('full');
      setItem(key, value);
    });
    press('original', 0, 1, 2);
    expect(localStorage.getItem(ledgerKey)).toBe(before);
  });

  it('after a later ledger write, Undo still clears its own records but cannot tell its dropped records from a clear, so leaves them out', async () => {
    await setup(['cropped', 'cropped', 'cropped', 'overlay']);
    act(() => fillLedger());
    const pressed = press('original', 0, 1, 2);
    act(() => { expect(recordFix(project, { jobId: 'job', ordinal: 3, kind: 'by-hand',
      recordedHead: { tileDocumentId: 't-3', revisionAtAdd: null, versionCount: 0 } }, project.documents[3]!, undefined, 7)).toBe(true); });
    takeBack(pressed);
    expect(decisions()).toEqual([]);
    const after = fixes()!;
    expect(after.filter(fix => fix.jobId === 'job').map(fix => [fix.ordinal, fix.kind])).toEqual([[3, 'by-hand']]);
    expect(after.filter(fix => fix.jobId === 'older-job').map(fix => fix.ordinal)[0]).toBe(4);
  });
});

it('does not list a photo whose Use the Original, given in Review before the run ended, already settles it', async () => {
  await setup(['cropped', 'cropped']);
  const recordedHead = { tileDocumentId: 't-0', revisionAtAdd: null, versionCount: 0 };
  const endsAt = (completedAt: number) => act(() => useAutomationJobsStore.setState(state => ({
    jobs: state.jobs.map(job => ({ ...job, updatedAt: completedAt, outcome: { kind: 'succeeded', completedAt } }) as AutomationJobRecord) })));
  endsAt(10);
  act(() => { expect(recordFix(project, { jobId: 'job', ordinal: 0, kind: 'original', recordedHead }, project.documents[0]!, undefined, 5)).toBe(true); });
  await waitFor(() => expect(open()).toEqual([1]));
  // Given after the run ended and without Review's decision, the same record is one an earlier version's Undo left.
  endsAt(4);
  await waitFor(() => expect(open()).toEqual([0, 1]));
});

describe('Use the Original and Leave It Out in the project’s undo order', () => {
  const step = () => newestProjectChange('p', 1);
  const decisionsKey = 'gimpshop.projectMethodGroupDecisions:["p",1]';
  /** Every saved record, without the clock the store only ever moves forward. */
  const saved = () => [localStorage.getItem(ledgerKey), JSON.stringify((JSON.parse(localStorage.getItem(decisionsKey) ?? '{"entries":[]}') as { entries: unknown }).entries)];
  const cmdZ = () => act(async () => { await undoProjectGridChange(step()!); });
  const redo = async () => { let said = ''; await act(async () => { said = await redoProjectGridChange(newestTakenBackChange('p', 1)!); }); return said; };
  async function begin(reasons: readonly Reason[] = ['cropped', 'cropped', 'cropped', 'overlay']) {
    clearProjectChanges('p');
    await setup(reasons);
    useLibraryStore.setState({ projects: [project] });
    act(() => { seedOtherFixes(); fixByHandBefore(1); });
  }
  afterEach(() => { clearProjectChanges('p'); useLibraryStore.setState({ projects: [] }); });

  it('takes a whole group press back as one step to the same bytes, and makes it again', async () => {
    await begin();
    const before = saved();
    press('left-out', 0, 1, 2);
    await waitFor(() => expect(step()?.changes).toHaveLength(3));
    expect(projectChangeName(step()!)).toBe('Leave Out');
    await cmdZ();
    expect(saved()).toEqual(before);
    expect(step()).toBeNull();
    expect(await redo()).toBe(PROJECT_DOCUMENT_SELECTION_COPY.redone('Leave Out'));
    expect(ordinals(decisions())).toEqual([0, 1, 2]);
    await cmdZ();
    expect(saved()).toEqual(before);
  });

  it('leaves the order when the row takes the press back, and has nothing left once Cmd+Z took it back', async () => {
    await begin();
    const pressed = press('original', 0);
    await waitFor(() => expect(step()).not.toBeNull());
    takeBack(pressed);
    await act(async () => { await Promise.resolve(); });
    expect(step()).toBeNull();
    const again = press('original', 0);
    await waitFor(() => expect(step()).not.toBeNull());
    await cmdZ();
    expect(takeBack(again)).toBe(0);
    expect(decisions()).toEqual([]);
  });

  it('refuses to take back a choice settled again since, and keeps the newer one', async () => {
    await begin(['cropped', 'overlay']);
    press('original', 0);
    await waitFor(() => expect(step()).not.toBeNull());
    const store = createProjectMethodGroupDecisions(project);
    act(() => {
      store.undo({ jobId: 'job', entries: decisions()! });
      store.setGroupDecision(captureGroupDecision('job', 'fix-this-photo', 'omit', [{ ordinal: 0, documentRefId: 'p0', recordedHead: head(0) }]));
    });
    let said = '';
    await act(async () => { said = await undoProjectGridChange(step()!); });
    expect(said).toBe(PROJECT_DOCUMENT_SELECTION_COPY.deliveryNothingToUndo);
    expect(decisions()!.map(record => record.kind)).toEqual(['omit']);
    expect(newestTakenBackChange('p', 1)).toBeNull();
  });

  it.each(['a running run', 'a new saved photo', 'a fix made since', 'a removed photo'])('never makes a choice again over %s', async what => {
    await begin(['cropped', 'overlay']);
    press('original', 0);
    await waitFor(() => expect(step()).not.toBeNull());
    await cmdZ();
    act(() => {
      if (what === 'a running run') useAutomationJobsStore.setState(state => ({ jobs: state.jobs.map(job => ({ ...job, status: 'running' }) as AutomationJobRecord) }));
      if (what === 'a new saved photo') useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.map(ref => ({ ...ref, source: { kind: 'snapshot' as const, tileDocumentId: 'new' } })) }] });
      if (what === 'a fix made since') fixByHandBefore(0);
      if (what === 'a removed photo') useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.slice(1) }] });
    });
    const before = saved();
    expect(await redo()).toBe(PROJECT_DOCUMENT_SELECTION_COPY.redoChanged);
    expect(saved()).toEqual(before);
    expect(step()).toBeNull();
  });

  it('keeps the step when storage refuses the write, for another try', async () => {
    await begin(['cropped', 'overlay']);
    press('original', 0);
    await waitFor(() => expect(step()).not.toBeNull());
    const made = step();
    const spy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    await expect(undoProjectGridChange(made!)).rejects.toThrow();
    spy.mockRestore();
    expect(step()).toBe(made);
    expect(ordinals(decisions())).toEqual([0]);
  });

  it('Undo takes back the press Redo made again, never an older one, and its line follows', async () => {
    await begin();
    const first = press('left-out', 0);
    await waitFor(() => expect(step()).not.toBeNull());
    const older = step();
    const second = press('original', 1);
    await waitFor(() => expect(step()).not.toBe(older));
    const undone = () => queue.current.undone(made(second));
    await cmdZ();
    expect(undone()).toBe(true);
    await redo();
    expect(undone()).toBe(false);
    expect(ordinals(decisions())).toEqual([0, 1]);
    expect(takeBack(second)).toBe(1);
    expect(decisions()!.map(record => record.kind)).toEqual(['omit']);
    expect(step()).toBe(older);
    // Redo after the row's own Undo makes the same press again, and Undo still reaches it.
    await redo();
    expect(undone()).toBe(false);
    expect(ordinals(decisions())).toEqual([0, 1]);
    takeBack(second);
    expect(step()).toBe(older);
    takeBack(first);
    expect(decisions()).toEqual([]);
    expect(step()).toBeNull();
    expect(takeBack(first)).toBe(0);
  });

  it('leaves the records of a photo removed since alone, and says it is gone', async () => {
    await begin();
    press('left-out', 0, 1, 2);
    await waitFor(() => expect(step()).not.toBeNull());
    act(() => useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.slice(1) }] }));
    let said = '';
    await act(async () => { said = await undoProjectGridChange(step()!); });
    expect(said).toBe(PROJECT_DOCUMENT_SELECTION_COPY.undoPartly(PROJECT_DOCUMENT_SELECTION_COPY.deliveryUndone, PROJECT_DOCUMENT_SELECTION_COPY.undoSkipped(0, 1)));
    expect(ordinals(decisions())).toEqual([0]);
    expect(newestTakenBackChange('p', 1)).toBeNull();
  });

  it.each([['removed', 'undoPhotosGone'], ['deleted', 'undoProjectDeleted']] as const)('writes nothing for a photo or project %s since', async (what, copy) => {
    await begin(['cropped', 'overlay']);
    press('original', 0);
    await waitFor(() => expect(step()).not.toBeNull());
    act(() => useLibraryStore.setState({ projects: [what === 'removed' ? { ...project, documents: project.documents.slice(1) } : { ...project, deletedAt: 5 }] }));
    const before = saved();
    let said = '';
    await act(async () => { said = await undoProjectGridChange(step()!); });
    expect(said).toBe(PROJECT_DOCUMENT_SELECTION_COPY[copy]);
    expect(saved()).toEqual(before);
  });

  it('keeps Redo, and writes nothing, when storage refuses it', async () => {
    await begin();
    press('left-out', 0, 1, 2);
    await waitFor(() => expect(step()).not.toBeNull());
    await cmdZ();
    const before = saved();
    const undone = newestTakenBackChange('p', 1);
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    const spy = vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key === decisionsKey) throw new Error('full');
      setItem(key, value);
    });
    await act(async () => { await expect(redoProjectGridChange(undone!)).rejects.toThrow(); });
    spy.mockRestore();
    expect(saved()).toEqual(before);
    expect(newestTakenBackChange('p', 1)).toBe(undone);
    await redo();
    expect(ordinals(decisions())).toEqual([0, 1, 2]);
  });

  it('an Undo storage refuses takes nothing back and leaves the choice to both ways of undoing it', async () => {
    await begin(['cropped', 'overlay']);
    const pressed = press('original', 0);
    await waitFor(() => expect(step()).not.toBeNull());
    const kept = step();
    const spy = vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('full'); });
    expect(takeBack(pressed)).toBe(0);
    spy.mockRestore();
    expect(step()).toBe(kept);
    expect(takeBack(pressed)).toBe(1);
    expect(decisions()).toEqual([]);
    expect(step()).toBeNull();
  });
});
