// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import type { ProjectPhotoOpenRun } from '@/lib/automation/project/jobs/projectMethodCoverage';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectChanges } from '@/state/projectChangeOrder';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { currentPhotoAnswers, standingAnswerKinds } from '@/ui/projects/photoAnswers';
import { PROJECT_METHOD_FIX_COPY as FIX_COPY } from '@/ui/projects/project-methods-lazy/projectMethodFixCopy';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP_COPY } from '@/ui/projects/project-methods-lazy/projectMethodGroupDecisionCopy';

/**
 * A person's answer about a held photo, with the real Fix ledger, decision store and project record behind the press.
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
await import('fake-indexeddb/auto');
const { projectRecord } = await import('@/lib/automation/project/record');
const { ProjectMethodReview } = await import('@/ui/projects/project-methods-lazy/ProjectMethodReview');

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
/** Opens Full Review's confirmation for the whole group. */
async function open(kind: 'original' | 'omit') {
  fireEvent.click(await screen.findByRole('button', { name: GROUP_COPY[kind](PHOTOS) }));
  return within(await screen.findByRole('alertdialog'));
}

/** The answer every reader of the page, hub, Activity and exports goes by, for each photo. */
const run: ProjectPhotoOpenRun = { jobId: 'job', createdAt: 1, madeAt: 2, endedAt: 2, ready: false };
const answers = () => [...standingAnswerKinds(currentPhotoAnswers(project),
  { openRuns: new Map(project.documents.map(ref => [ref.id, [run]])), runCreatedAt: new Map([['job', 1]]) }).values()];
const recorded = async () => (await projectRecord().readEventsOfType({ projectId: project.id, projectCreatedAt: 1 }, 'choice-made')).rows
  .map(event => event.type === 'choice-made' ? `${event.ordinal}:${event.outcome}` : '');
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
