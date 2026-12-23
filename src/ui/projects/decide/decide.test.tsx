// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { ProjectPhotoOpenRun } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges, newestProjectChange, newestTakenBackChange } from '@/state/projectChangeOrder';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { recordAskSetHeldFix, undoAskSetHeldFix } from '@/ui/automation/agentRun/creative/partner/askSetHeldFix';
import { NEED_YOU_COPY } from '@/ui/projects/catalogue-flow/needYouCopy';
import { groupDecisionsKey } from '@/ui/projects/groupDecisionRecords';
import { currentPhotoAnswers, standingAnswerKinds } from '@/ui/projects/photoAnswers';
import { redoProjectGridChange, undoProjectGridChange } from '@/ui/projects/projectGridUndo';
import { MAX_PROJECT_METHOD_FIXES } from '@/ui/projects/projectMethodFixes';
import type { ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { createProjectMethodGroupDecisions } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisions';
import { REMEMBER_COPY } from '@/ui/projects/remember/rememberCopy';
import { PROJECT_METHOD_FIX_COPY as FIX_COPY } from '@/ui/projects/project-methods-lazy/projectMethodFixCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP_COPY } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisionCopy';

/**
 * A person's answer about a held photo, pressed on the project page and in Full Review, with the real queue, Fix
 * ledger, decision store and project record behind both.
 */
const items = vi.hoisted(() => ({ value: [] as unknown[], reading: null as Promise<void> | null }));
vi.mock('@/lib/automation/project/jobs/database', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/automation/project/jobs/database')>();
  const { IDBFactory } = await import('fake-indexeddb');
  const record = new real.AutomationJobsDatabase({ databaseName: 'answers', indexedDb: new IDBFactory() });
  return { ...real, automationJobsDatabase: {
    listItems: async () => { await items.reading; return { items: items.value, corruptCount: 0 }; },
    readMethodCandidate: async () => null,
    readProjectMethodMarkSetJson: async () => null,
    transactProjectRecord: record.transactProjectRecord.bind(record),
  } };
});
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }) }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ({}), projectMethodRekeepCardState: () => null,
  withBulkProjectMethodKeepPorts: (_actions: unknown, run: (ports: unknown) => unknown) => run({}),
}));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { projectRecord } = await import('@/lib/automation/project/record');
const { clearNotedAnswer, decideAnswers, noteAnswer } = await import('./answers');
const { ProjectMethodReview } = await import('@/ui/projects/project-methods-lazy/ProjectMethodReview');
const { CatalogueNeedYou } = await import('@/ui/projects/catalogue-flow/CatalogueCheckStrip');

const PHOTOS = 4;
const refId = (ordinal: number) => `p${ordinal}`;
const head = (ordinal: number) => ({ headTileDocumentId: `t-${ordinal}`, revisionAtAdd: null, versionCount: 0 });
const photo = (ordinal: number) => ({ id: refId(ordinal), title: `Photo ${ordinal}`, width: 640, height: 640, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${ordinal}` } }) as LibraryDocumentRef;
let project: LibraryProject;
let round = 0;

beforeEach(async () => {
  round += 1;
  localStorage.clear();
  items.reading = null;
  project = { id: `p-${round}`, name: 'P', createdAt: 1, updatedAt: 1, documents: Array.from({ length: PHOTOS }, (_, ordinal) => photo(ordinal)) } as LibraryProject;
  items.value = project.documents.map((ref, ordinal) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: ref.id, startedAt: 1,
    endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x', methodFailureSourceHead: head(ordinal),
    methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) }));
  const versionJson = JSON.stringify(await sampleTestVersion());
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1, fencingEpoch: 1,
    plan: { kind: 'project-method-v1', recipeId: 'look', target: { kind: 'project', projectId: project.id }, projectMethod: { versionJson, projectCreatedAt: 1,
      targets: project.documents.map((ref, ordinal) => ({ documentRefId: ref.id, sourceJson: '{}', ...head(ordinal) })) } } }] as unknown as AutomationJobRecord[] });
});
afterEach(() => {
  cleanup();
  clearProjectChanges(project.id);
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState({ projects: [] });
  vi.restoreAllMocks();
});

/** What the poll does every few seconds: the same run, read again, in new objects. */
const renewJobs = () => act(() => useAutomationJobsStore.setState(state => ({ jobs: structuredClone(state.jobs) })));
const review = () => render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={null} jobId="job" onDone={vi.fn()} project={project} />);
const page = () => render(<CatalogueNeedYou project={project} jobId="job" held={project.documents} runOrdinal={id => Number(id.slice(1))}
  renderTile={ref => ref.title} />);
/** Opens Full Review's confirmation for the whole group. */
async function open(kind: 'original' | 'omit', count = PHOTOS) {
  fireEvent.click(await screen.findByRole('button', { name: GROUP_COPY[kind](count) }));
  return within(await screen.findByRole('alertdialog'));
}
async function pressInReview(kind: 'original' | 'omit', count = PHOTOS) {
  const dialog = await open(kind, count);
  await act(async () => { fireEvent.click(dialog.getByRole('button', { name: GROUP_COPY[kind](count) })); });
}
const pressOnPage = async (name: string) => {
  await waitFor(() => expect(document.querySelector('[data-need-you-group="cropped-at-edge"]')).not.toBeNull());
  fireEvent.click(screen.getByRole('button', { name }));
};

/** The answer every reader of the page, hub, Activity and exports goes by, for each photo that has one, in order. */
const run: ProjectPhotoOpenRun = { jobId: 'job', createdAt: 1, madeAt: 2, endedAt: 2, ready: false };
const answers = () => {
  const kinds = standingAnswerKinds(currentPhotoAnswers(project),
    { openRuns: new Map(project.documents.map(ref => [ref.id, [run]])), runCreatedAt: new Map([['job', 1]]) });
  return project.documents.flatMap(ref => kinds.get(ref.id) ?? []);
};
const recorded = async () => (await projectRecord().readEventsOfType({ projectId: project.id, projectCreatedAt: 1 }, 'choice-made')).rows
  .map(event => event.type === 'choice-made' ? `${event.ordinal}:${event.outcome}` : '');
const each = (outcome: string) => project.documents.map((_, ordinal) => `${ordinal}:${outcome}`);
const all = (kind: string) => project.documents.map(() => kind);

describe('Full Review’s confirmation', () => {
  it('saves the first time, however long the person read it, and while the jobs list is renewed', async () => {
    review();
    const dialog = await open('original');
    renewJobs();
    let go!: () => void;
    items.reading = new Promise(resolve => { go = resolve; });
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: GROUP_COPY.original(PHOTOS) })); });
    renewJobs();
    await act(async () => { go(); await items.reading; });
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(answers()).toEqual(all('original'));
  });

  it.each(['the run started again', 'one photo changed'])('is refused, writing nothing, once %s', async what => {
    review();
    const dialog = await open('original');
    act(() => {
      if (what === 'one photo changed') useLibraryStore.setState({ projects: [{ ...project, documents: project.documents.map((ref, i) => i ? ref : { ...ref, revisionAtAdd: 9 }) }] });
      else useAutomationJobsStore.setState(state => ({ jobs: state.jobs.map(job => ({ ...job, fencingEpoch: 2 }) as AutomationJobRecord) }));
    });
    await act(async () => { fireEvent.click(dialog.getByRole('button', { name: GROUP_COPY.original(PHOTOS) })); });
    expect(await screen.findByText(GROUP_COPY.stale)).toBeTruthy();
    expect(answers()).toEqual([]);
    expect(localStorage.length).toBe(0);
  });
});

describe('Full Review’s one-photo menu', () => {
  const choose = async (name: string) => {
    fireEvent.keyDown((await screen.findAllByRole('button', { name: FIX_COPY.trigger }))[0]!, { key: 'Enter' });
    await act(async () => { fireEvent.click(await screen.findByRole('menuitem', { name })); });
  };

  it('saves nothing, and says so, when the delivery decision cannot be saved', async () => {
    review();
    const setItem = window.localStorage.setItem.bind(window.localStorage);
    vi.spyOn(window.localStorage, 'setItem').mockImplementation((key: string, value: string) => {
      if (key.startsWith('gimpshop.projectMethodGroupDecisions:')) throw new Error('full');
      setItem(key, value);
    });
    await choose(FIX_COPY.leftOut);
    expect(await screen.findByText(FIX_COPY.notSaved)).toBeTruthy();
    expect(answers()).toEqual([]);
    expect(await recorded()).toEqual([]);
  });
});

describe('a press while the Fix ledger is full', () => {
  const ledgerKey = () => `gimpshop.projectMethodFixes.v1:${project.id}:1`;
  /** A Leave Out saved in the ledger alone: on a Ready card of an earlier run, or on a card of this run before it ended. */
  const alone = (jobId: string, ordinal: number, on: LibraryDocumentRef) => {
    const at = { tileDocumentId: on.id.replace('p', 't-'), revisionAtAdd: null, versionCount: 0 };
    return { jobId, ordinal, documentRefId: on.id, kind: 'left-out', recordedHead: at, fixedHead: at, decidedAt: 1 };
  };
  /** Fills the ledger to its bound, less `room`, with such answers, `first` being the oldest. */
  function fill(first: readonly ReturnType<typeof alone>[] = [], room = 0) {
    const earlier = Array.from({ length: MAX_PROJECT_METHOD_FIXES - room - first.length }, (_, n) => alone('earlier', n, photo(PHOTOS + n)));
    localStorage.setItem(ledgerKey(), JSON.stringify({ v: 1, fixes: [...first, ...earlier] }));
    return localStorage.getItem(ledgerKey());
  }

  it('keeps every answer the ledger alone holds when a group is answered in Full Review, and the group’s too', async () => {
    const full = fill();
    review();
    await pressInReview('original');
    await waitFor(() => expect(answers()).toEqual(all('original')));
    expect(localStorage.getItem(ledgerKey())).toBe(full);
    fireEvent.click(await screen.findByRole('button', { name: GROUP_COPY.undo }));
    await waitFor(() => expect(answers()).toEqual([]));
    expect(localStorage.getItem(ledgerKey())).toBe(full);
  });

  it('gives back the earlier answer of a photo whose new record did not fit, with Cmd+Z', async () => {
    const full = fill([alone('job', 0, photo(0))]);
    page();
    await pressOnPage(NEED_YOU_COPY.originals(PHOTOS));
    await waitFor(() => expect(newestProjectChange(project.id, 1)).not.toBeNull());
    expect(answers()).toEqual(all('original'));
    await act(async () => { await undoProjectGridChange(newestProjectChange(project.id, 1)!); });
    expect(localStorage.getItem(ledgerKey())).toBe(full);
    await act(async () => { await redoProjectGridChange(newestTakenBackChange(project.id, 1)!); });
    expect(answers()).toEqual(all('original'));
  });

  /** The first photo is a group of its own, the others are another. */
  const splitGroups = () => {
    items.value = (items.value as object[]).map((item, ordinal) => ordinal ? { ...item, methodFailureJson: JSON.stringify({ failures: ['margin-text'] }) } : item);
  };
  const undoNewest = () => act(async () => { await undoProjectGridChange(newestProjectChange(project.id, 1)!); });

  it.each([[[1]], [[0, 1]]])('gives back the earlier answers with Cmd+Z of two presses, newest first (earlier answers about photos %j)', async earlier => {
    splitGroups();
    const full = fill(earlier.map(ordinal => alone('job', ordinal, photo(ordinal))));
    review();
    await pressInReview('original', PHOTOS - 1);
    await pressInReview('omit', 1);
    await waitFor(() => expect(answers()).toEqual(['left-out', ...all('original').slice(1)]));
    await undoNewest();
    expect(answers()).toEqual([...earlier.includes(0) ? ['left-out'] : [], ...all('original').slice(1)]);
    await undoNewest();
    expect(localStorage.getItem(ledgerKey())).toBe(full);
  });

  it('does not give back with Cmd+Z an answer it pushed out that was taken back in Full Review since', async () => {
    splitGroups();
    const others = fill([], 1);
    review();
    await pressInReview('omit', 1);
    await pressInReview('original', PHOTOS - 1);
    const batch = screen.getByText('Photo 0', { selector: '[data-project-method-resolved] *' }).closest('div')!;
    fireEvent.click(within(batch).getByRole('button', { name: GROUP_COPY.undo }));
    await waitFor(() => expect(answers()).toEqual(all('original').slice(1)));
    await undoNewest();
    expect(answers()).toEqual([]);
    expect(localStorage.getItem(ledgerKey())).toBe(others);
  });
});

it.each(['taken back', 'unreadable'])('Ask’s Undo returns the answer its Keep replaced unless it was taken back since: in doubt a photo stays out (%s)', async since => {
  page();
  await pressOnPage(NEED_YOU_COPY.leaveOut(PHOTOS));
  await waitFor(() => expect(newestProjectChange(project.id, 1)).not.toBeNull());
  const recordedHead = { tileDocumentId: 't-0', revisionAtAdd: null, versionCount: 0 };
  const kept = recordAskSetHeldFix(project, { jobId: 'job', ordinal: 0, recordedHead }, { ...photo(0), source: { kind: 'snapshot', tileDocumentId: 'kept' } })!;
  if (since === 'unreadable') localStorage.setItem(groupDecisionsKey(project), '{');
  else await act(async () => { await undoProjectGridChange(newestProjectChange(project.id, 1)!); });
  expect(undoAskSetHeldFix(kept)).toBe(true);
  expect(currentPhotoAnswers(project).get('p0')?.map(({ kind }) => kind) ?? []).toEqual(since === 'unreadable' ? ['left-out'] : []);
});

describe('what the project remembers', () => {
  it('has a group answered in Full Review once for each photo, as it has one answered on the page', async () => {
    review();
    await pressInReview('omit');
    await waitFor(async () => expect(await recorded()).toEqual(each('omit')));
    expect(answers()).toEqual(all('left-out'));
  });

  it('follows Undo and Redo, in the order they were pressed', async () => {
    page();
    await pressOnPage(NEED_YOU_COPY.originals(PHOTOS));
    await waitFor(() => expect(newestProjectChange(project.id, 1)).not.toBeNull());
    await act(async () => { await undoProjectGridChange(newestProjectChange(project.id, 1)!); });
    expect(answers()).toEqual([]);
    await act(async () => { await redoProjectGridChange(newestTakenBackChange(project.id, 1)!); });
    expect(answers()).toEqual(all('original'));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect(await recorded()).toEqual([...each('original'), ...each('undone'), ...each('original'), ...each('undone')]));
    expect(answers()).toEqual([]);
  });

  it('follows Full Review’s own Undo too, also of a press from an earlier visit', async () => {
    const store = createProjectMethodGroupDecisions(project);
    const rows = project.documents.map(({ id }, ordinal): ProjectMethodResultRow => ({ ordinal, documentRefId: id, state: 'needs-check', reason: null, recordedHead: head(ordinal) }));
    expect(decideAnswers({ project, run: { jobId: 'job', fencingEpoch: 1, status: 'succeeded' }, store, rows, kind: 'original' }).ok).toBe(true);
    review();
    fireEvent.click(await screen.findByRole('button', { name: GROUP_COPY.undo }));
    await waitFor(async () => expect(await recorded()).toEqual([...each('original'), ...each('undone')]));
    expect(answers()).toEqual([]);
  });

  it('has the answer given on one card while the run was still going, until it is cleared', async () => {
    const row: ProjectMethodResultRow = { ordinal: 1, documentRefId: 'p1', state: 'needs-check', reason: null, recordedHead: head(1) };
    expect(noteAnswer(project, 'job', row, 'left-out')).toBe(true);
    // A Ready result set aside is no answer about a photo the look held.
    expect(noteAnswer(project, 'job', { ...row, ordinal: 2, documentRefId: 'p2', state: 'changed' }, 'left-out')).toBe(true);
    expect(clearNotedAnswer(project, 'job', row)).toBe(true);
    await waitFor(async () => expect(await recorded()).toEqual(['1:omit', '1:undone']));
  });

  it('says so when a choice does not reach it, until one does, and the answer itself is saved', async () => {
    page();
    const append = vi.spyOn(projectRecord(), 'appendEvents').mockResolvedValue({ ok: false, refusal: 'unsafe-row' });
    await pressOnPage(NEED_YOU_COPY.leaveOut(PHOTOS));
    expect(await screen.findByText(REMEMBER_COPY.choiceFailed)).toBeTruthy();
    expect(answers()).toEqual(all('left-out'));
    append.mockRestore();
    // Taken back, there is nothing left for the record to have missed.
    await act(async () => { await undoProjectGridChange(newestProjectChange(project.id, 1)!); });
    await waitFor(() => expect(screen.queryByText(REMEMBER_COPY.choiceFailed)).toBeNull());
    await pressOnPage(NEED_YOU_COPY.leaveOut(PHOTOS));
    await waitFor(async () => expect(await recorded()).toEqual(each('omit')));
  });
});
