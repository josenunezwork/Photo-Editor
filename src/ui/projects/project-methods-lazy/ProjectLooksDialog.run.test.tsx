// @vitest-environment jsdom
import { chooseSelectOption, selectValueText } from './projectMethodSelectTestHelpers';
import { webcrypto } from 'node:crypto';
import { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { sampleTestProof, sampleTestVersion, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { readProjectMethodCoverage, type ProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { createProjectMethodSubmission } from '@/lib/automation/project/jobs/projectMethodPlan';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationJobItem, AutomationJobRecord, AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import { subscribeProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectLooksDialog, type ProjectLooksDialogProps } from './ProjectLooksDialog';
import * as brandMarks from './projectMethodBrandMarks';
import { handBuiltMethodVersion } from './projectMethodHandBuilt';
import { PROJECT_METHOD_PROOF_SHEET_COPY as PROOF_SHEET_COPY } from './projectMethodProofSheetCopy';
import { serializeProjectLookFile } from './projectMethodShare';
import { PROJECT_ROLE_METHOD_COPY as ROLE_COPY } from './projectRoleMethodCopy';
import { PROJECT_METHOD_EDIT_COPY as EDIT_COPY } from './projectMethodEditCopy';
import { DELETE_LOOK_COPY } from '@/ui/projects/look-versions/lookVersionCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { BUTTON, PRIMARY } from './projectMethodsStyles';
import { PROJECT_METHOD_RUNNING_COPY as RUNNING_COPY } from './projectMethodRunningCopy';
import { takeClosedProjectMethodRun } from '@/ui/projects/projectMethodsRequest';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH } from './projectMethodTeachStepCopy';
import type { ProjectMethodNeedCheckGroup } from './projectMethodNeedCheckModel';

/** A scope choice is a native radio for four or more options and a toggle-group item for fewer. */
const on = (el: HTMLElement) => (el as HTMLInputElement).checked ?? el.getAttribute('aria-checked') === 'true';

const ports = vi.hoisted(() => ({ saved: vi.fn(), saveLook: vi.fn(), coverage: vi.fn(), submit: vi.fn(), readSource: vi.fn(), repeatState: vi.fn(), unsavedEdit: vi.fn() }));
// This device already has the object model: Run is not held for the model question (proven in its own test).
vi.mock('@/ui/projects/away/objectModelAsk', async (original) => ({
  ...(await original<typeof import('@/ui/projects/away/objectModelAsk')>()),
  objectModelReady: async () => true,
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(),
  readSavedProjectMethods: ports.saved,
  saveProvenProjectMethod: ports.saveLook,
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: ports.readSource }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: ports.submit }) }));
vi.mock('./projectMethodKeepHost', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodKeepHost')>(), projectMethodRepeatEditorState: ports.repeatState,
  projectMethodSourceHasUnsavedEdit: ports.unsavedEdit,
}));
vi.mock('./ProjectMethodTeachStep', () => ({
  default: ({ onCancel, onSaved }: { onCancel: () => void; onSaved: (saved: { name: string; version: number }) => void }) => <>
    <button onClick={onCancel} type="button">{TEACH.cancel}</button>
    <button onClick={() => onSaved({ name: 'Updated look', version: 2 })} type="button">{TEACH.teachStepSaveToLook}</button>
  </>,
}));
const affectedRows: string[] = [];
vi.mock('./LookResultsReview', () => ({ LookResultsReview: ({ jobId, onApplyAgain, onRetryChangedPhoto, onTryGroupAgain, onSelectInProject, onTeachStep }: {
  jobId: string;
  onApplyAgain?: (id: string, undoneOperationId: string) => void;
  onRetryChangedPhoto?: (id: string) => void;
  onTryGroupAgain?: (photoIds: readonly string[]) => void;
  onSelectInProject?: (photoIds: readonly string[]) => void;
  onTeachStep?: (input: { group: ProjectMethodNeedCheckGroup; readyPhotoIds: readonly string[]; opener: HTMLButtonElement }) => void;
}) => (
  <div data-review-job={jobId}>
    {onApplyAgain ? <button onClick={() => onApplyAgain('photo-3', 'undone-operation')} type="button">{COPY.applyAgain}</button> : null}
    {onRetryChangedPhoto ? <button onClick={() => onRetryChangedPhoto('photo-3')} type="button">{COPY.applyAgain} Photo 3</button> : null}
    {onTryGroupAgain ? <button onClick={() => onTryGroupAgain(['photo-1', 'photo-2', 'photo-3'])} type="button">{COPY.tryGroupAgain(3)}</button> : null}
    {onSelectInProject ? <button onClick={() => onSelectInProject(['photo-2', 'photo-4'])} type="button">{COPY.selectGroupInProject(2)}</button> : null}
    {onTeachStep ? <button onClick={event => onTeachStep({
      group: { groupKey: 'margin-text', kind: 'margin-text', title: '', fix: '', canRetryWithSettings: false,
        rows: affectedRows.map((documentRefId, ordinal) => ({ ordinal, documentRefId, state: 'needs-check', reason: null })) },
      readyPhotoIds: [], opener: event.currentTarget,
    })} type="button">{TEACH.teachStepAction}</button> : null}
  </div>
) }));

beforeEach(() => { vi.stubGlobal('crypto', webcrypto); });
afterEach(() => { cleanup(); vi.resetAllMocks(); vi.unstubAllGlobals(); useAutomationJobsStore.setState({ jobs: [] }); });

async function catalogue() {
  const version = await sampleTestVersion();
  const { proof, sources } = await sampleTestProof(version, 5);
  const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 1, updatedAt: 1, documents: sources.map(source => ({
    id: source.identity, title: source.identity, width: source.width, height: source.height, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: source.identity },
  })) };
  const ids = sources.map(source => source.identity);
  const method = { methodId: version.methodId, name: version.definition.name, versions: [{ version, proof, stale: false }] };
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.saveLook.mockResolvedValue('saved');
  ports.readSource.mockImplementation(async (_project, id) => sources.find(source => source.identity === id));
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 2, prepared: 1, total: 5, newPhotoIds: ids.slice(3) }]]));
  ports.submit.mockResolvedValue({ status: 'created', job: { id: 'scoped-review' } });
  return { project, ids, method, sources, version, proof };
}

function withArrivals(project: LibraryProject, methodId: string, photoIds: readonly string[]): LibraryProject {
  useAutomationJobsStore.setState({ jobs: [{
    id: 'previous-run', status: 'succeeded', createdAt: 2, updatedAt: 2,
    plan: { kind: 'project-method-v1', recipeId: methodId, target: { kind: 'project', projectId: project.id },
      projectMethod: { projectCreatedAt: project.createdAt, targets: [] } },
  } as unknown as AutomationJobRecord] });
  return { ...project, documents: project.documents.map(ref => photoIds.includes(ref.id) ? { ...ref, addedAt: 3 } : ref) };
}

function mount(props: Pick<ProjectLooksDialogProps, 'newPhotos' | 'project' | 'selectedIds' | 'reviewJobId' | 'staleLookId' | 'onExportKept' | 'targetPhotoIds' | 'repeatGoal' | 'leftAlone' | 'fixKinds'>, onClose = vi.fn()) {
  return render(<TooltipProvider><ProjectLooksDialog {...props} actions={null} onClose={onClose} /></TooltipProvider>);
}

function holdBrandMarkLearning() {
  const learn = vi.spyOn(brandMarks, 'learnProjectBrandMarks').mockImplementation(() => new Promise(() => {}));
  onTestFinished(() => { learn.mockRestore(); });
}

it('returns focus to the project when a section review has no connected opener', async () => {
  const { project, method } = await catalogue();
  const withReview = withArrivals(project, method.methodId, []);
  function Host() {
    const [open, setOpen] = useState(true);
    return <TooltipProvider>
      <button data-project-detail-back type="button">Projects</button>
      {open ? <ProjectLooksDialog actions={null} project={withReview} selectedIds={[]}
        reviewJobId="previous-run" reviewSection="checks" onClose={() => setOpen(false)} /> : null}
    </TooltipProvider>;
  }

  render(<Host />);
  await screen.findByRole('dialog');
  await userEvent.setup().keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Projects' })));
});

it('returns focus to the button that opens a review now when the one pressed was redrawn', async () => {
  const { project, method } = await catalogue();
  const withReview = withArrivals(project, method.methodId, []);
  function Host() {
    const [open, setOpen] = useState(false);
    return <TooltipProvider>
      <button data-project-detail-back type="button">Projects</button>
      <button data-project-methods-open type="button">Looks</button>
      <button data-project-method-review-open="true" key={String(open)} onClick={() => setOpen(true)} type="button">Full Review</button>
      {open ? <ProjectLooksDialog actions={null} project={withReview} selectedIds={[]}
        reviewJobId="previous-run" reviewSection="checks" onClose={() => setOpen(false)} /> : null}
    </TooltipProvider>;
  }

  render(<Host />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Full Review' }));
  await screen.findByRole('dialog');
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Full Review' })));
});

it.each([COPY.back, TEACH.cancel])('preserves review controls and restores the Teach opener on %s', async returnLabel => {
  const { project, method } = await catalogue();
  const withReview = withArrivals(project, method.methodId, []);
  mount({ project: withReview, reviewJobId: 'previous-run', selectedIds: [] });
  const user = userEvent.setup();
  const opener = await screen.findByRole('button', { name: TEACH.teachStepAction });
  opener.scrollIntoView = vi.fn();
  await user.click(opener);
  await screen.findByRole('button', { name: TEACH.cancel });
  expect(screen.queryByRole('button', { name: TEACH.teachStepAction })).toBeNull();

  await user.click(screen.getByRole('button', { name: returnLabel }));
  expect(await screen.findByRole('button', { name: TEACH.teachStepAction })).toBe(opener);
  await waitFor(() => expect(document.activeElement).toBe(opener));
  expect(opener.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
});

it('reopens Review for version checks when Teach saves a new look version', async () => {
  const { project, method } = await catalogue();
  mount({ project: withArrivals(project, method.methodId, []), reviewJobId: 'previous-run', selectedIds: [] });
  const user = userEvent.setup();
  const opener = await screen.findByRole('button', { name: TEACH.teachStepAction });
  await user.click(opener);
  await user.click(await screen.findByRole('button', { name: TEACH.teachStepSaveToLook }));
  expect(await screen.findByRole('button', { name: TEACH.teachStepAction })).not.toBe(opener);
  expect(screen.getByText(TEACH.stepAddedNotice('Updated look', COPY.version(2)))).toBeTruthy();
});

it('opens Teach a Step directly from a saved look More menu before any review run', async () => {
  const { project, method } = await catalogue();
  const photo = project.documents[0]!;
  const extra = { ...photo, id: 'sixth-photo', source: { kind: 'snapshot' as const, tileDocumentId: 'sixth-photo' } };
  mount({ project: { ...project, documents: [...project.documents, extra] }, selectedIds: [] });
  const user = userEvent.setup();
  await screen.findByText(method.name);
  const more = screen.getByRole('button', { name: COPY.reviewMore });
  await user.click(more);
  await user.click(await screen.findByRole('menuitem', { name: TEACH.teachStepAction }));
  await user.click(await screen.findByRole('button', { name: TEACH.cancel }));
  expect(screen.getByText(method.name)).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(more));
  expect(ports.submit).not.toHaveBeenCalled();
});

it('refreshes saved looks from a scoped peer hint and keeps an unsaved rename available', async () => {
  const { project, method } = await catalogue();
  let receive: ((event: MessageEvent<unknown>) => void) | undefined;
  vi.stubGlobal('BroadcastChannel', class {
    set onmessage(handler: typeof receive) { receive = handler; }
    close() {}
  });
  const user = userEvent.setup();
  const { container } = mount({ project, selectedIds: [] });
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: COPY.rename }));
  fireEvent.change(screen.getByRole('textbox', { name: COPY.renameTo }), { target: { value: 'My draft name' } });
  ports.saved.mockResolvedValue({ methods: [{ ...method, name: 'Peer name' }] });
  const hint = (projectId: string) => receive?.(new MessageEvent('message', { data: { kind: 'looks-changed', projectId } }));
  await act(async () => { hint('another'); });
  expect(ports.saved).toHaveBeenCalledTimes(1);
  await act(async () => { hint(project.id); });
  expect(screen.getByText('Peer name')).toBeTruthy();
  expect((screen.getByRole('textbox', { name: COPY.renameTo }) as HTMLInputElement).value).toBe('My draft name');

  ports.saved.mockResolvedValue({ methods: [] });
  await act(async () => { hint(project.id); });
  expect(screen.queryByText('Peer name')).toBeNull();
  expect((screen.getByRole('textbox', { name: COPY.renameTo }) as HTMLInputElement).value).toBe('My draft name');
  expect((screen.getByRole('button', { name: COPY.renameContinue }) as HTMLButtonElement).disabled).toBe(true);
  expect(container.ownerDocument.querySelector('[data-project-methods-view="list"]')).not.toBeNull();
});

it('opens directly at Apply, uses exactly the notice photos even with an unrelated selection, and opens their review', async () => {
  const { ids, method, project: base } = await catalogue();
  const photoIds = ids.slice(3);
  const project = withArrivals(base, method.methodId, photoIds);
  const { container } = mount({ project, selectedIds: ids.slice(0, 3), newPhotos: { methodId: method.methodId, photoIds } });
  await screen.findByRole('heading', { name: COPY.runTitle });
  await screen.findByText(COPY.runNew(2));
  expect(screen.queryByRole('radio')).toBeNull();
  expect(ports.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(container.ownerDocument.querySelector('[data-review-job="scoped-review"]')).not.toBeNull());
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, reviewDrafts: true, targets: photoIds.map(documentRefId => ({ documentRefId })) });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual(photoIds);
});

it.each([true, false])('describes first-run notice photos as waiting to try the look (preselected look: %s)', async preselected => {
  const { ids, method, project } = await catalogue();
  mount({ project, selectedIds: [], newPhotos: {
    ...(preselected && { methodId: method.methodId }), photoIds: ids.slice(3), waitingToTry: true,
  } });
  if (!preselected) {
    // The row's "Apply to 2 Photos" says the waiting count, so the status line leaves it out.
    await screen.findByText(COPY.coverage(2, 5, 1));
    expect(screen.queryByText(COPY.coverage(2, 5, 1, 0, 2))).toBeNull();
    expect(screen.queryByText(COPY.coverage(2, 5, 1, 2))).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: COPY.applyWaiting(2) }));
  }
  await screen.findByText(PROJECT_CARD_COPY.tryPhotoScope(2));
  expect(screen.queryByText(COPY.runNew(2))).toBeNull();
});

it('counts a look’s kept photos as the project page does once one is left out, one rejected and one finished by hand', async () => {
  const { ids, method, project: base } = await catalogue();
  const project = { ...base, documents: base.documents.map(ref => ref.id === ids[1] ? { ...ref, flag: 'reject' as const } : ref) };
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 3, total: 5, prepared: 0, newPhotoIds: [],
    keptPhotoIds: new Set(ids.slice(0, 3)), runPhotoIds: new Set(ids.slice(0, 4)) }]]));
  // The fifth photo was finished by hand too, but this look was never run on it.
  const fixKinds = new Map([[ids[0]!, 'left-out'], [ids[3]!, 'by-hand'], [ids[4]!, 'by-hand']] as const);
  mount({ project, selectedIds: [], fixKinds });
  expect(await screen.findByText(COPY.coverage(2, 5, 0, 0, 0, 2))).toBeTruthy();
  expect(COPY.coverage(2, 5, 0, 0, 0, 2)).toBe('2 of 5 kept · 2 left out');
});

it('keeps the arrival wording when the notice opens a chooser and the chosen look has never run', async () => {
  const { ids, project, method } = await catalogue();
  const arrivals = ids.slice(3);
  mount({ project: withArrivals(project, 'another-look', arrivals), selectedIds: [], newPhotos: { photoIds: arrivals } });
  await screen.findByText(COPY.coverage(2, 5, 1));
  fireEvent.click(await screen.findByRole('button', { name: COPY.applyNew(arrivals.length) }));
  await screen.findByText(COPY.runNew(arrivals.length));
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.recipeId).toBe(method.methodId);
  expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, targets: arrivals.map(documentRefId => ({ documentRefId })) });
});

it('keeps a two-photo finding on-device and scoped through applying a saved look', async () => {
  const { ids, method, project } = await catalogue();
  const targetPhotoIds = ids.slice(3);
  mount({ project, selectedIds: ids.slice(0, 3), targetPhotoIds });
  await screen.findByText(method.name);
  expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.applyNew(2) })).toBeNull();
  expect((screen.getByRole('button', { name: COPY.newMethod }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.applySelected }));
  await screen.findByText(COPY.runSelection(2));
  expect(screen.queryByRole('radio')).toBeNull();
  expect(ports.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, offlineOnly: true, targets: targetPhotoIds.map(documentRefId => ({ documentRefId })) });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual(targetPhotoIds);
});

it('offers all 600 photos and submits a single job for the entire project', async () => {
  const { project, sources } = await catalogue();
  const ids = Array.from({ length: 600 }, (_, index) => `catalogue-${index}`);
  project.documents = ids.map(id => ({ ...project.documents[0]!, id, title: id,
    source: { kind: 'snapshot', tileDocumentId: id } }));
  ports.coverage.mockReturnValue(new Map());
  ports.readSource.mockImplementation(async (_project, id) => ({ ...sources[0]!, identity: id }));
  const onClose = vi.fn();
  mount({ project, selectedIds: [] }, onClose);

  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  expect(screen.getByText(COPY.runProject(ids.length))).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(ports.readSource).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));

  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1), { timeout: 10_000 });
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod?.targets.map(target => target.documentRefId)).toEqual(ids);
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual(ids);
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(document.querySelectorAll('[data-review-job]')).toHaveLength(0);
}, 15_000);

it('says the photos left alone on the page before Apply, leaves them out of the run, and files the choice under the look', async () => {
  const { project, method } = await catalogue();
  ports.coverage.mockReturnValue(new Map());
  const aside = project.documents.slice(0, 2).map(ref => ref.id);
  const onLookUsed = vi.fn();
  mount({ project, selectedIds: [], leftAlone: { lookId: null, ids: new Set(aside), onLookUsed } }, vi.fn());
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  expect(screen.getByText(COPY.runProjectLeavingAlone(3, 2))).toBeTruthy();
  expect(screen.getByText('3 photos in the project (2 left alone)')).toBeTruthy();
  expect(screen.queryByText(COPY.runProject(5))).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod?.targets.map(target => target.documentRefId)).toEqual(project.documents.slice(2).map(ref => ref.id));
  expect(onLookUsed).toHaveBeenCalledWith(method.methodId);
});

it('applies a look to every photo when the left-alone choice belongs to another look', async () => {
  const { project } = await catalogue();
  ports.coverage.mockReturnValue(new Map());
  mount({ project, selectedIds: [], leftAlone: { lookId: 'another-look', ids: new Set([project.documents[0]!.id]) } }, vi.fn());
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  expect(screen.getByText(COPY.runProject(5))).toBeTruthy();
});

it('fills Apply, not New Look, when a saved look can be applied', async () => {
  const { project } = await catalogue();
  mount({ project, selectedIds: [] }, vi.fn());
  const apply = await screen.findByRole('button', { name: COPY.apply });
  const filled = screen.getAllByRole('button').filter(button => button.className === PRIMARY);
  expect(filled).toEqual([apply]);
  expect(screen.getByRole('button', { name: COPY.newMethod }).className).toBe(BUTTON);
});

async function openWholeProjectApply(unmountOnClose = false) {
  const { project } = await catalogue();
  ports.coverage.mockReturnValue(new Map());
  const onClose = vi.fn(() => { if (unmountOnClose) cleanup(); });
  mount({ project, selectedIds: [] }, onClose);
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  await screen.findByText(COPY.runProject(project.documents.length));
  return { onClose };
}

it('Apply Look on the whole project records the run, closes to the page and focuses its run status', async () => {
  takeClosedProjectMethodRun('shop');
  const status = document.body.appendChild(document.createElement('div'));
  status.tabIndex = -1;
  status.setAttribute('data-project-method-run-status', 'true');
  onTestFinished(() => { status.remove(); });
  const { onClose } = await openWholeProjectApply(true);
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  expect(takeClosedProjectMethodRun('shop')).toBe('scoped-review');
  expect(document.querySelector('[data-review-job]')).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(status));
});

it('focuses the page band, not the header launcher that comes before it in the page', async () => {
  takeClosedProjectMethodRun('shop');
  const launcher = document.body.appendChild(document.createElement('button'));
  launcher.setAttribute('data-project-methods-open', 'true');
  const band = document.body.appendChild(document.createElement('section'));
  band.tabIndex = -1;
  band.setAttribute('data-project-method-band', 'true');
  onTestFinished(() => { launcher.remove(); band.remove(); });
  const { onClose } = await openWholeProjectApply(true);
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(document.activeElement).toBe(band));
});

it('keeps the dialog open with its message when the run is refused', async () => {
  takeClosedProjectMethodRun('shop');
  const { onClose } = await openWholeProjectApply();
  ports.submit.mockResolvedValue({ status: 'conflict' });
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await screen.findByText(COPY.runFailed);
  expect(onClose).not.toHaveBeenCalled();
  expect(takeClosedProjectMethodRun('shop')).toBeNull();
});

it('Apply and Watch Here keeps the in-dialog running view instead of returning to the page', async () => {
  takeClosedProjectMethodRun('shop');
  const { onClose } = await openWholeProjectApply();
  // It starts the run, so its label says so; Apply Look stays the one primary beside it.
  const watch = screen.getByRole('button', { name: 'Apply and Watch Here' });
  expect(watch.classList.contains('bg-action')).toBe(false);
  expect(watch.nextElementSibling?.textContent).toMatch(/^Apply Look to \d+ Photos$/);
  expect(watch.nextElementSibling?.classList.contains('bg-action')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: RUNNING_COPY.watchHere }));
  await waitFor(() => expect(document.querySelector('[data-review-job="scoped-review"]')).not.toBeNull());
  expect(onClose).not.toHaveBeenCalled();
  expect(takeClosedProjectMethodRun('shop')).toBeNull();
});

it('starts a fresh run of the reviewed look with its offline setting for just the changed photo', async () => {
  const { ids, project, sources, version, proof } = await catalogue();
  const refId = ids[3]!;
  const source = (await methodSampleWitness(refId, sources[3]!))!;
  const reviewed = await createProjectMethodSubmission({ project, version, proof, dedupeKey: 'reviewed',
    targets: [{ documentRefId: refId, source }], browserOnly: true, offlineOnly: true });
  useAutomationJobsStore.setState({ jobs: [{ id: 'reviewed', plan: reviewed.plan } as AutomationJobRecord] });
  mount({ project, selectedIds: ids.slice(0, 3), reviewJobId: 'reviewed' });
  fireEvent.click(await screen.findByRole('button', { name: COPY.applyAgain }));
  await screen.findByText(COPY.runAgainPhoto(refId));
  expect(ports.submit).not.toHaveBeenCalled();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, offlineOnly: true, targets: [{ documentRefId: refId }] });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual([refId]);
});

it.each(['saved', 'unsaved'] as const)('retries a single changed photo only from its saved head (%s)', async state => {
  const { ids, project, sources, version, proof } = await catalogue();
  const refId = ids[3]!;
  const original = (await methodSampleWitness(refId, sources[3]!))!;
  const reviewed = await createProjectMethodSubmission({
    project, version, proof, dedupeKey: 'reviewed', targets: [{ documentRefId: refId, source: original }], browserOnly: true, offlineOnly: true,
  });
  const editedProject: LibraryProject = {
    ...project,
    documents: project.documents.map(ref => ref.id === refId ? {
      ...ref, width: sources[4]!.width, height: sources[4]!.height,
      source: { kind: 'snapshot', tileDocumentId: 'saved-edit' }, revisionAtAdd: 7,
    } : ref),
  };
  const editedSource = { ...sources[4]!, identity: refId };
  ports.readSource.mockResolvedValue(editedSource);
  useAutomationJobsStore.setState({ jobs: [{ id: 'reviewed', plan: reviewed.plan } as AutomationJobRecord] });
  mount({ project: editedProject, selectedIds: ids.slice(0, 3), reviewJobId: 'reviewed' });
  fireEvent.click(await screen.findByRole('button', { name: `${COPY.applyAgain} Photo 3` }));
  await screen.findByText(COPY.runAgainPhoto(refId));
  expect(screen.queryByRole('radio')).toBeNull();
  expect(ports.submit).not.toHaveBeenCalled();
  expect(ports.readSource).not.toHaveBeenCalled();

  if (state === 'unsaved') ports.unsavedEdit.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  if (state === 'unsaved') {
    await screen.findByText(COPY.saveBeforeApplyAgain);
    expect(ports.submit).not.toHaveBeenCalled();
    expect(ports.readSource).not.toHaveBeenCalled();
    return;
  }
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({
    versionJson: reviewed.plan.projectMethod!.versionJson,
    proofJson: reviewed.plan.projectMethod!.proofJson,
    browserOnly: true, offlineOnly: true, reviewDrafts: true,
    targets: [{ documentRefId: refId, headTileDocumentId: 'saved-edit', revisionAtAdd: 7 }],
  });
  const [target] = submission.plan.projectMethod!.targets;
  expect(JSON.parse(target!.sourceJson)).toEqual(await methodSampleWitness(refId, editedSource));
  expect(ports.readSource).toHaveBeenCalledExactlyOnceWith(editedProject, refId, expect.anything());
});

it.each(['as review opens', 'at Run'] as const)('keeps an unsaved Redo out of a fresh run %s', async when => {
  const { ids, project, sources, version, proof } = await catalogue();
  const refId = ids[3]!;
  const source = (await methodSampleWitness(refId, sources[3]!))!;
  const reviewed = await createProjectMethodSubmission({ project, version, proof, dedupeKey: 'reviewed',
    targets: [{ documentRefId: refId, source }], browserOnly: true });
  useAutomationJobsStore.setState({ jobs: [{ id: 'reviewed', plan: reviewed.plan } as AutomationJobRecord] });
  mount({ project, selectedIds: [], reviewJobId: 'reviewed' });
  if (when === 'as review opens') ports.repeatState.mockReturnValue('redone');
  fireEvent.click(await screen.findByRole('button', { name: COPY.applyAgain }));
  if (when === 'at Run') {
    ports.repeatState.mockReturnValue('redone');
    fireEvent.click(await screen.findByRole('button', { name: /^Apply Look( to|$)/ }));
  }
  await screen.findByText(COPY.keepOutcome['redone-undo-first']);
  expect(screen.queryByText(COPY.saveBeforeApplyAgain)).toBeNull();
  expect(ports.submit).not.toHaveBeenCalled();
  expect(ports.readSource).not.toHaveBeenCalled();
});

it('shows per-look coverage and both actions from the normal list, then uses only the requested subset from a scoped list', async () => {
  const { ids, method, project: base } = await catalogue();
  const project = withArrivals(base, method.methodId, ids.slice(3));
  const ordinary = mount({ project, selectedIds: ids.slice(0, 3) });
  await screen.findByText(COPY.coverage(2, 5, 1));
  const row = document.querySelector(`[data-project-method-saved="${method.methodId}"]`) as HTMLElement;
  // One short status line: version, kept, ready; the new count lives on the Apply to 2 New Photos button only.
  const status = row.querySelector('[data-project-method-saved-meta="true"]')!;
  expect(status.textContent).toBe(`${COPY.version(1)} · 2 of 5 kept · 1 ready`);
  expect(status.textContent).not.toContain('new');
  const rowButtons = within(row).getAllByRole('button');
  expect(rowButtons.map(button => button.textContent?.trim())).toEqual([
    EDIT_COPY.editLook,
    COPY.applyNew(2),
    COPY.apply,
    COPY.reviewMore,
  ]);
  expect(within(row).getByRole('button', { name: COPY.apply }).classList.contains('bg-action')).toBe(false);
  expect(within(row).getByRole('button', { name: COPY.applyNew(2) }).classList.contains('bg-action')).toBe(true);
  expect(screen.getByRole('button', { name: COPY.newMethod }).classList.contains('bg-action')).toBe(false);
  fireEvent.click(within(row).getByRole('button', { name: COPY.applyNew(2) }));
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runNew(2) }))).toBe(true);
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runSelection(3) }))).toBe(false);
  // Three choices still use the vertical list: a segmented control sized every cell to the longest label.
  const scopeGroup = screen.getByRole('radiogroup', { name: 'Apply to' });
  expect(scopeGroup.className.split(/\s+/)).toContain('flex-col');
  expect(within(scopeGroup).getAllByRole('radio')).toHaveLength(3);
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runProject(5) }))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const normalNewSubmission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(normalNewSubmission.plan.projectMethod).toMatchObject({
    browserOnly: true,
    targets: ids.slice(3).map(documentRefId => ({ documentRefId })),
  });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual(ids.slice(3));
  ordinary.unmount();

  ports.submit.mockClear();
  ports.readSource.mockClear();
  mount({ project, selectedIds: [], newPhotos: { photoIds: [ids[4]!] } });
  const newPhotos = await screen.findByRole('button', { name: COPY.applyNew(1) });
  expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  fireEvent.click(newPhotos);
  expect(screen.getByText(COPY.runNew(1))).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const scopedSubmission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(scopedSubmission.plan.projectMethod).toMatchObject({
    browserOnly: true,
    targets: [{ documentRefId: ids[4]! }],
  });
});

it('leaves out a photo whose result could never be kept, and says so before the run', async () => {
  const { ids, method, project } = await catalogue();
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 0, prepared: 0, total: 5, newPhotoIds: [] }]]));
  const large = { ...project, documents: project.documents.map(ref => ref.id === ids[0] ? { ...ref, width: 9000, height: 12000 } : ref) };
  mount({ project: large, selectedIds: [] });
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  expect(screen.getByText(COPY.runTooLargeOriginals(1))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.run(4) }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  expect((ports.submit.mock.calls[0]![0] as AutomationJobSubmission).plan.projectMethod?.targets.map(t => t.documentRefId)).toEqual(ids.slice(1));
});

it('keeps the selected-photos entry scoped by default when no higher-priority scope applies, and preselects scopes in priority order', async () => {
  const { ids, method, project } = await catalogue();
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 5, prepared: 0, total: 5, newPhotoIds: [] }]]));
  const withSelection = mount({ project, selectedIds: ids.slice(0, 3) });
  const row = (await screen.findByText(method.name)).closest('[data-project-method-saved]') as HTMLElement;
  expect(within(row).getAllByRole('button').map(button => button.textContent?.trim())).toEqual([EDIT_COPY.editLook, COPY.apply, COPY.reviewMore]);
  fireEvent.click(within(row).getByRole('button', { name: COPY.apply }));
  const selection = screen.getByRole<HTMLInputElement>('radio', { name: COPY.runSelection(3) });
  expect(on(selection)).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  expect((ports.submit.mock.calls[0]![0] as AutomationJobSubmission).plan.projectMethod?.targets.map(t => t.documentRefId)).toEqual(ids.slice(0, 3));
  withSelection.unmount();

  ports.submit.mockClear();
  ports.readSource.mockClear();
  const wholeProject = mount({ project, selectedIds: [] });
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  expect(screen.getByText(COPY.runProject(5))).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const projectSubmission = ports.submit.mock.calls[0]![0] as AutomationJobSubmission;
  expect(projectSubmission.plan.projectMethod?.targets.map(t => t.documentRefId)).toEqual(ids);
  expect(projectSubmission.plan.projectMethod?.browserOnly).toBeUndefined();
  wholeProject.unmount();

  // Mixed-size project with new photos, matching size group, selection, and whole project all available at once.
  ports.submit.mockClear();
  ports.readSource.mockClear();
  const smallIds = ids.slice(0, 4);
  const mixedDocs = [
    ...project.documents.slice(0, 4).map(doc => ({ ...doc, width: 32, height: 32 })),
    ...Array.from({ length: 4 }, (_, i) => ({
      id: `m-${i}`, title: `Mailbox ${i}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `m-${i}` },
    })),
  ];
  const mixedProject = withArrivals({ id: 'mixed-priority', name: 'Mixed Priority', createdAt: 1, updatedAt: 1, documents: mixedDocs },
    method.methodId, smallIds.slice(2));
  ports.saved.mockResolvedValue({ methods: [method] });

  // 1) New photos beats matching size group, selection, and project.
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 2, prepared: 0, total: 8, newPhotoIds: smallIds.slice(2) }]]));
  const allFour = mount({ project: mixedProject, selectedIds: ['m-0', 'm-1'] });
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  const radios = screen.getAllByRole<HTMLInputElement>('radio');
  expect(radios.map(radio => radio.labels?.[0]?.textContent)).toEqual([
    COPY.runNew(2),
    COPY.runSizeGroup(4, 32, 32),
    COPY.runSelection(2),
    COPY.runProject(8),
  ]);
  expect(radios.map(on)).toEqual([true, false, false, false]);
  fireEvent.click(screen.getByRole('radio', { name: COPY.runProject(8) }));
  fireEvent.click(screen.getByRole('button', { name: COPY.back }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.applyNew(2) }));
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runNew(2) }))).toBe(true);
  allFour.unmount();

  // 2) Without new photos, matching size group beats selection and project, and submits the exact group ids.
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 4, prepared: 0, total: 8, newPhotoIds: [] }]]));
  const groupDefault = mount({ project: mixedProject, selectedIds: ['m-0', 'm-1'] });
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runSizeGroup(4, 32, 32) }))).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  expect((ports.submit.mock.calls[0]![0] as AutomationJobSubmission).plan.projectMethod?.targets.map(t => t.documentRefId))
    .toEqual(smallIds);
  groupDefault.unmount();
});

it.each([false, true])('blocks a stale look in the list or a direct new-photos confirmation (direct=%s)', async direct => {
  const { ids, method, project } = await catalogue();
  const saved = method.versions[0]!;
  const stale = { ...await staleSampleTestLook(saved.version, saved.proof), stale: true };
  ports.saved.mockResolvedValue({ methods: [{ ...method, versions: [stale] }] });
  mount({ project, selectedIds: [], newPhotos: direct ? { methodId: method.methodId, photoIds: ids.slice(3) } : undefined });
  await screen.findByText(COPY.editorUpdatedLook);
  expect(screen.getAllByRole('button', { name: COPY.retryStaleLook })).toHaveLength(1);
  for (const name of [/^Apply Look( to|$)/, COPY.apply, COPY.applyNew(2)]) expect(screen.queryByRole('button', { name })).toBeNull();
  expect(ports.readSource).not.toHaveBeenCalled();
  expect(ports.submit).not.toHaveBeenCalled();
});

it('opens Samples directly from the stale look waiting action without starting a run', async () => {
  const { method, project } = await catalogue();
  const { version, proof } = method.versions[0]!;
  const stale = await staleSampleTestLook(version, proof);
  ports.saved.mockResolvedValue({ methods: [{ ...method, versions: [{ ...stale, stale: true }] }] });
  mount({ project, selectedIds: [], staleLookId: method.methodId });

  await screen.findByRole('heading', { name: COPY.samplesTitle });
  expect(ports.submit).not.toHaveBeenCalled();
});

it('counts smaller photos in the run scope and selects just those photos without starting a job', async () => {
  const { ids, project } = await catalogue();
  const documents = project.documents.map((photo, index) => ({ ...photo, width: index < 2 ? 16 : 32, height: 32 }));
  const close = vi.fn();
  const select = vi.fn();
  const unsubscribe = subscribeProjectReviewPhotos(select);
  try {
    render(<TooltipProvider><ProjectLooksDialog actions={null} onClose={close} project={{ ...project, documents }} selectedIds={ids.slice(2)} /></TooltipProvider>);
    fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
    fireEvent.click(screen.getByRole('radio', { name: COPY.runSelection(3) }));
    expect(screen.queryByRole('button', { name: COPY.selectSmallerPhotos })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: COPY.runProject(5) }));
    expect(screen.getByText(COPY.smallerPhotos(2, 32, 32))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.selectSmallerPhotos }));
    expect(select).toHaveBeenCalledExactlyOnceWith(project.id, ids.slice(0, 2));
    expect(close).toHaveBeenCalledTimes(1);
    expect(ports.submit).not.toHaveBeenCalled();
  } finally { unsubscribe(); }
});

it('warns in the apply confirmation when a saved look is much smaller than originals in scope', async () => {
  const { ids, project } = await catalogue();
  const documents = project.documents.map((photo, index) => ({ ...photo, width: index < 2 ? 1000 : 32, height: index < 2 ? 1000 : 32 }));
  const close = vi.fn();
  const select = vi.fn();
  const unsubscribe = subscribeProjectReviewPhotos(select);
  try {
    render(<TooltipProvider><ProjectLooksDialog actions={null} onClose={close} project={{ ...project, documents }} selectedIds={ids.slice(2)} /></TooltipProvider>);
    fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
    fireEvent.click(screen.getByRole('radio', { name: COPY.runSelection(3) }));
    expect(screen.queryByText(/Smaller than the original/)).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: COPY.runProject(5) }));
    // The same notes list as Choose Samples.
    const notes = screen.getByRole('list', { name: COPY.sampleNotesLabel });
    expect(within(notes).getByText(COPY.smallerThanOriginalPhotos(2, 1000, 1000, 32, 32))).toBeTruthy();
    fireEvent.click(within(notes).getByRole('button', { name: COPY.selectLargerPhotos }));
    expect(select).toHaveBeenCalledExactlyOnceWith(project.id, ids.slice(0, 2));
    expect(close).toHaveBeenCalledTimes(1);
    expect(ports.submit).not.toHaveBeenCalled();
  } finally { unsubscribe(); }
});

it('counts smaller photos only inside a fixed group and keeps the look-wide export out of the group', async () => {
  const { ids, project } = await catalogue();
  const documents = project.documents.map((photo, index) => ({ ...photo, width: index < 2 ? 16 : 32, height: 32 }));
  const select = vi.fn();
  const unsubscribe = subscribeProjectReviewPhotos(select);
  try {
    render(<TooltipProvider><ProjectLooksDialog actions={null} onClose={vi.fn()} onExportKept={vi.fn()} project={{ ...project, documents }}
      selectedIds={[]} targetPhotoIds={ids.slice(1, 4)} /></TooltipProvider>);
    const applyToGroup = await screen.findByRole('button', { name: COPY.applySelected });
    expect(screen.queryByRole('button', { name: COPY.reviewMore })).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.exportKept })).toBeNull();
    fireEvent.click(applyToGroup);
    expect(screen.getByText(COPY.smallerPhotos(1, 32, 32))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.selectSmallerPhotos }));
    expect(select).toHaveBeenCalledExactlyOnceWith(project.id, [ids[1]]);
    expect(ports.submit).not.toHaveBeenCalled();
  } finally { unsubscribe(); }
});

it('pre-fills the smaller size group with the donor margin, background, shadow and lighting reference', async () => {
  holdBrandMarkLearning();
  const donorVersion = await handBuiltMethodVersion({
    name: 'Mailbox look', request: COPY.requestDefault, margin: 0.14,
    background: '#f2f2f2', shadow: 'remove', size: { width: 1000, height: 1000 },
    referenceTone: { profileDigest: 'b'.repeat(64),
      tone: { mode: 'reference', evidence: 'project-photo', photoId: 'm-1', linearRgb: null, luminance: 0.3 } },
  });
  const proof = { trials: ['m-0', 'm-1', 'm-2'].map(id => ({ sample: { id } })) } as unknown as Awaited<ReturnType<typeof sampleTestProof>>['proof'];
  const documents = [
    ...Array.from({ length: 43 }, (_, index) => ({
      id: `m-${index}`, title: `Mailbox ${index}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `m-${index}` },
    })),
    ...Array.from({ length: 75 }, (_, index) => ({
      id: `l-${index}`, title: `Locker ${index}`, width: 320, height: 320, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `l-${index}` },
    })),
  ];
  const mixedProject: LibraryProject = { id: 'mixed-shop', name: 'Mixed Shop', createdAt: 1, updatedAt: 1, documents };
  const method = { methodId: donorVersion.methodId, name: donorVersion.definition.name, versions: [{ version: donorVersion, proof, stale: false }] };
  ports.saved.mockResolvedValue({ methods: [method] });
  ports.coverage.mockReturnValue(new Map());

  mount({ project: mixedProject, selectedIds: [] });
  await screen.findByRole('button', { name: 'Apply a look to the 75 smaller photos…' });
  const savedRow = document.querySelector(`[data-project-method-saved="${method.methodId}"]`) as HTMLElement;
  expect(within(savedRow).getAllByRole('button').map(button => button.textContent?.trim())).toEqual([EDIT_COPY.editLook, COPY.apply, COPY.reviewMore]);
  const user = userEvent.setup();
  await user.click(within(savedRow).getByRole('button', { name: COPY.reviewMore }));
  const mixedMenu = await screen.findAllByRole('menuitem');
  expect(mixedMenu.slice(0, 4).map(item => item.textContent)).toEqual([EDIT_COPY.editLook, COPY.rename, TEACH.teachStepAction, COPY.manageVersions]);
  await user.keyboard('{Escape}');
  fireEvent.click(within(savedRow).getByRole('button', { name: COPY.apply }));
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runSizeGroup(43, 1000, 1000) }))).toBe(true);
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runProject(118) }))).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: COPY.back }));
  fireEvent.click(await screen.findByRole('button', { name: 'Apply a look to the 75 smaller photos…' }));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.continue })).toHaveProperty('disabled', false));
  expect(screen.getByText(COPY.mixedSizesGroupSummary(75, 320, 320), { exact: false })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
  expect(selectValueText(COPY.resultSizeLabel)).toContain(COPY.sameAsPhotos(320, 320));
  expect(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow')).toBe('14');
  expect(screen.getByRole('radio', { name: COPY.lightGrey }).getAttribute('aria-checked')).toBe('true');
  expect(screen.getByRole('radio', { name: COPY.removeShadow }).getAttribute('aria-checked')).toBe('true');
  expect(selectValueText(COPY.referenceToneLabel)).not.toContain(COPY.referenceToneNone);
});

it('places secondary look actions in the row More menu in order, omits inapplicable items, and exports kept photos', async () => {
  const { ids, method, project } = await catalogue();
  const keptReads = await import('@/lib/automation/project/jobs/projectMethodKeptReads');
  const readKept = vi.spyOn(keptReads, 'readProjectMethodKeptPhotoIds').mockResolvedValue(ids.slice(0, 2));
  const onExportKept = vi.fn();
  const user = userEvent.setup();
  const first = mount({ project, selectedIds: [], onExportKept });
  await screen.findByText(method.name);
  for (const name of [TEACH.teachStepAction, COPY.manageVersions, PROOF_SHEET_COPY.launch, COPY.exportKept, COPY.saveLookFile, COPY.rename]) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
  expect(screen.getByRole('button', { name: EDIT_COPY.editLook })).toBeTruthy();
  const meta = document.querySelector('[data-project-method-saved-meta="true"]') as HTMLElement;
  expect(meta.className.split(/\s+/)).toContain('truncate');
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  const items = await screen.findAllByRole('menuitem');
  // Look changes first (Edit, Rename, teach a step, versions), then outputs, then Delete.
  expect(items.map(item => item.textContent)).toEqual([
    EDIT_COPY.editLook,
    COPY.rename,
    COPY.manageVersions,
    PROOF_SHEET_COPY.launch,
    COPY.exportKept,
    COPY.saveLookFile,
    DELETE_LOOK_COPY.launch,
  ]);
  expect(items[0]?.getAttribute('title')).toBe(EDIT_COPY.editLookHelp);
  expect(items.every(item => !item.hasAttribute('data-disabled'))).toBe(true);
  await user.click(screen.getByRole('menuitem', { name: COPY.exportKept }));
  await waitFor(() => expect(readKept).toHaveBeenCalledWith(project, method.methodId, expect.anything()));
  await waitFor(() => expect(onExportKept).toHaveBeenCalledWith(ids.slice(0, 2), method.name, false));
  first.unmount();

  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 0, prepared: 0, total: 5, newPhotoIds: [] }]]));
  const second = mount({ project, selectedIds: [], onExportKept });
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  const minimalItems = await screen.findAllByRole('menuitem');
  expect(minimalItems.map(item => item.textContent)).toEqual([EDIT_COPY.editLook, COPY.rename, COPY.manageVersions, COPY.saveLookFile, DELETE_LOOK_COPY.launch]);
  second.unmount();
  readKept.mockRestore();
});

it('explains plainly when saved looks come from a newer version and offers no destructive action', async () => {
  const { method, project } = await catalogue();
  let receive: ((event: MessageEvent<unknown>) => void) | undefined;
  vi.stubGlobal('BroadcastChannel', class {
    set onmessage(handler: typeof receive) { receive = handler; }
    close() {}
  });

  ports.saved.mockResolvedValue(null);
  const unreadable = mount({ project, selectedIds: [] });
  const loadNotice = await screen.findByText(COPY.loadFailed);
  expect(loadNotice.textContent).toMatch(/newer version/i);
  expect(loadNotice.textContent).toMatch(/reload/i);
  expect(screen.queryByRole('button', { name: COPY.deleteVersion })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.reviewMore })).toBeNull();
  unreadable.unmount();

  ports.saved.mockResolvedValue({ methods: [], unavailableCount: 1 });
  const quarantined = mount({ project, selectedIds: [] });
  const versionNotice = await screen.findByText(COPY.newerVersionLooks(1));
  expect(versionNotice.textContent).toMatch(/newer version/i);
  expect(versionNotice.textContent).toMatch(/reload/i);
  expect(screen.queryByText(COPY.noSaved)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.deleteVersion })).toBeNull();
  quarantined.unmount();

  ports.saved.mockResolvedValue({ methods: [method], unreadableMethodIds: ['damaged-look'] });
  const partly = mount({ project, selectedIds: [] });
  await screen.findByText(method.name);
  expect(screen.getAllByText(COPY.unreadableLooks(1))).toHaveLength(1);
  partly.unmount();

  ports.saved.mockResolvedValue({ methods: [method] });
  mount({ project, selectedIds: [] });
  await screen.findByText(method.name);
  ports.saved.mockResolvedValue(null);
  await act(async () => {
    receive?.(new MessageEvent('message', { data: { kind: 'looks-changed', projectId: project.id } }));
  });
  await screen.findByText(COPY.loadFailed);
  expect(screen.queryByText(method.name)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.deleteVersion })).toBeNull();
});

it('suppresses mixed-size split for a fixed scope or imported look and steps Back through the chooser', async () => {
  holdBrandMarkLearning();
  const { method: fileMethod } = await catalogue();
  const lookJson = await serializeProjectLookFile(fileMethod, fileMethod.versions[0]!);
  const donorVersion = await handBuiltMethodVersion({
    name: 'Mailbox look', request: COPY.requestDefault, margin: 0.12,
    background: '#ffffff', shadow: 'keep', size: { width: 1000, height: 1000 },
  });
  const proof = { trials: ['m-0', 'm-1', 'm-2'].map(id => ({ sample: { id } })) } as unknown as Awaited<ReturnType<typeof sampleTestProof>>['proof'];
  const documents = [
    ...Array.from({ length: 43 }, (_, index) => ({
      id: `m-${index}`, title: `Mailbox ${index}`, width: 1000, height: 1000, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `m-${index}` },
    })),
    ...Array.from({ length: 75 }, (_, index) => ({
      id: `l-${index}`, title: `Locker ${index}`, width: 320, height: 320, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: `l-${index}` },
    })),
  ];
  const mixedProject: LibraryProject = { id: 'mixed-composed', name: 'Mixed Composed', createdAt: 1, updatedAt: 1, documents };
  const savedMethod = { methodId: donorVersion.methodId, name: donorVersion.definition.name, versions: [{ version: donorVersion, proof, stale: false }] };
  ports.saved.mockResolvedValue({ methods: [savedMethod] });
  ports.coverage.mockReturnValue(new Map());

  const fixedGroup = ['m-0', 'm-1', 'm-2', 'l-0', 'l-1', 'l-2'];
  const scopedRender = mount({ project: mixedProject, selectedIds: [], targetPhotoIds: fixedGroup });
  await screen.findByText('Mailbox look');
  expect(document.querySelector('[data-project-method-uncovered-sizes]')).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  expect(screen.getByRole('button', { name: COPY.applySelected })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.newMethod }));
  expect(document.querySelector('[data-project-method-size-split]')).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.continue })).toHaveProperty('disabled', false));
  const sampleOptionIds = () => screen.getAllByRole('button').flatMap(button => button.getAttribute('data-project-method-sample-option') ?? []);
  // The inventory now streams in while logos are learned, so wait for all six photos in scope.
  await waitFor(() => expect(sampleOptionIds()).toHaveLength(6));
  const fixedOptions = sampleOptionIds();
  expect(fixedOptions.every(id => fixedGroup.includes(id))).toBe(true);
  scopedRender.unmount();

  mount({ project: mixedProject, selectedIds: [] });
  fireEvent.click(await screen.findByRole('button', { name: COPY.newMethod }));
  expect(document.querySelector('[data-project-method-size-split]')).not.toBeNull();
  expect(screen.getByRole('button', { name: COPY.openLookFile })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Start with the 43' }));
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.continue })).toHaveProperty('disabled', false));
  expect(screen.getByText(COPY.mixedSizesGroupSummary(43, 1000, 1000), { exact: false })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.back }));
  expect(document.querySelector('[data-project-method-size-split]')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.back }));
  await screen.findByRole('heading', { name: COPY.savedTitle });

  fireEvent.click(screen.getByRole('button', { name: COPY.newMethod }));
  expect(document.querySelector('[data-project-method-size-split]')).not.toBeNull();
  const input = document.querySelector<HTMLInputElement>('[data-project-method-file-input]')!;
  fireEvent.change(input, { target: { files: [new File([lookJson], 'look.json', { type: 'application/json' })] } });
  await screen.findByText(COPY.importedLookBanner(fileMethod.name));
  expect(document.querySelector('[data-project-method-size-split]')).toBeNull();
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.tryOnSamples })).toHaveProperty('disabled', false));
  expect(screen.getByText(COPY.scope(118, false), { exact: false }).textContent).toMatch(/118 photos in this project\.$/);
});

it('scopes Try Again from a need-check group to just those photos through proof, run, and return to review', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const { ids, project, sources, version, proof } = await catalogue();
  const groupIds = ids.slice(1, 4);
  const targetWitnesses = await Promise.all(ids.map(async (id, i) => ({
    documentRefId: id,
    source: (await methodSampleWitness(id, sources[i]!))!,
  })));
  const reviewed = await createProjectMethodSubmission({
    project, version, proof, dedupeKey: 'reviewed-all', targets: targetWitnesses, browserOnly: true,
  });
  useAutomationJobsStore.setState({ jobs: [{ id: 'reviewed-all', plan: reviewed.plan } as AutomationJobRecord] });

  const onReviewJob = vi.fn();
  const { container } = render(
    <TooltipProvider>
      <ProjectLooksDialog actions={null} onClose={vi.fn()} onReviewJob={onReviewJob} project={project} reviewJobId="reviewed-all" selectedIds={[]} />
    </TooltipProvider>,
  );

  fireEvent.click(await screen.findByRole('button', { name: COPY.tryGroupAgain(3) }));
  await screen.findByRole('heading', { name: COPY.requestTitle });
  expect(onReviewJob).toHaveBeenCalledWith(null, groupIds);
  expect(screen.queryByRole('heading', { name: COPY.engineTitle })).toBeNull();

  await chooseSelectOption(COPY.resultSizeLabel, COPY.customSize);
  fireEvent.change(screen.getByRole('spinbutton', { name: COPY.sizeWidth }), { target: { value: '32' } });
  fireEvent.change(screen.getByRole('spinbutton', { name: COPY.sizeHeight }), { target: { value: '32' } });

  fireEvent.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  await waitFor(() => {
    expect(container.ownerDocument.querySelectorAll('[data-project-method-sample]')).toHaveLength(3);
    expect(container.ownerDocument.querySelector('[data-project-method-sample-progress]')).toBeNull();
  });
  const acceptAll = await screen.findByRole('button', { name: COPY.acceptRemaining });
  await waitFor(() => expect((acceptAll as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(acceptAll);

  const saveButton = await screen.findByRole('button', { name: COPY.saveLook });
  await waitFor(() => expect((saveButton as HTMLButtonElement).disabled).toBe(false));
  ports.readSource.mockClear();
  fireEvent.click(saveButton);

  await screen.findByRole('heading', { name: COPY.runTitle });
  expect(screen.getByText(COPY.runSelection(3))).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));

  await waitFor(() => expect(container.ownerDocument.querySelector('[data-review-job="scoped-review"]')).not.toBeNull());
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({
    browserOnly: true,
    offlineOnly: true,
    targets: groupIds.map(documentRefId => ({ documentRefId })),
  });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual(groupIds);
});

it('selects just a need-check group’s photos in the project and closes without starting a job', async () => {
  const { project } = await catalogue();
  const close = vi.fn();
  const select = vi.fn();
  const unsubscribe = subscribeProjectReviewPhotos(select);
  try {
    render(
      <TooltipProvider>
        <ProjectLooksDialog actions={null} onClose={close} project={project} reviewJobId="reviewed-all" selectedIds={[]} />
      </TooltipProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: COPY.selectGroupInProject(2) }));
    expect(select).toHaveBeenCalledExactlyOnceWith(project.id, ['photo-2', 'photo-4']);
    expect(close).toHaveBeenCalledTimes(1);
    expect(ports.submit).not.toHaveBeenCalled();
  } finally {
    unsubscribe();
  }
});

it('offers arrivals and replacements as new while an older edited original waits to be tried', async () => {
  const { ids, project: baseProject, sources, version, proof } = await catalogue();
  const seededProject: LibraryProject = {
    ...baseProject,
    documents: baseProject.documents.map(doc => ({ ...doc, revisionAtAdd: 1, versions: [] })),
  };
  const witnesses = await Promise.all(ids.slice(0, 4).map(async (id, index) => ({
    documentRefId: id,
    source: (await methodSampleWitness(id, sources[index]!))!,
  })));
  const submission = await createProjectMethodSubmission({
    id: 'coverage-job',
    dedupeKey: 'coverage-job',
    project: seededProject,
    version,
    proof,
    targets: witnesses,
  });
  const jobRecord = {
    id: 'coverage-job',
    status: 'succeeded',
    createdAt: 10,
    updatedAt: 20,
    plan: submission.plan,
  } as unknown as AutomationJobRecord;
  const items: AutomationJobItem[] = [
    // Photo 0: finished Keep, then manually edited later -> stays kept.
    {
      ordinal: 0,
      documentRefId: ids[0]!,
      status: 'succeeded',
      startedAt: 11,
      methodResult: {} as AutomationJobItem['methodResult'],
      methodKeep: {
        state: 'kept',
        publication: { headTileDocumentId: 'kept-0', documentRevision: 2 },
      } as AutomationJobItem['methodKeep'],
    } as AutomationJobItem,
    // Photo 1: finished Keep, then superseded by an import replace -> uncovered.
    {
      ordinal: 1,
      documentRefId: ids[1]!,
      status: 'succeeded',
      startedAt: 11,
      methodResult: {} as AutomationJobItem['methodResult'],
      methodKeep: {
        state: 'kept',
        publication: { headTileDocumentId: 'kept-1', documentRevision: 2 },
      } as AutomationJobItem['methodKeep'],
    } as AutomationJobItem,
    // Photo 2: unkept result on exact target head, revision, and version count -> prepared.
    {
      ordinal: 2,
      documentRefId: ids[2]!,
      status: 'succeeded',
      startedAt: 11,
      methodResult: {} as AutomationJobItem['methodResult'],
    } as AutomationJobItem,
    // Photo 3: unkept result whose version count moved since the run -> uncovered.
    {
      ordinal: 3,
      documentRefId: ids[3]!,
      status: 'succeeded',
      startedAt: 11,
      methodResult: {} as AutomationJobItem['methodResult'],
    } as AutomationJobItem,
  ];

  const evolvedProject: LibraryProject = {
    ...baseProject,
    documents: baseProject.documents.map((doc, index) => {
      if (index === 0) {
        return {
          ...doc,
          revisionAtAdd: 3,
          source: { kind: 'snapshot', tileDocumentId: 'manual-edit-0' },
          versions: [{ id: 'ver-0', tileDocumentId: 'kept-0', savedAt: 15, estimatedBytes: 64, revisionAtSave: 2 }],
        };
      }
      if (index === 1) {
        return {
          ...doc,
          revisionAtAdd: 4,
          source: { kind: 'snapshot', tileDocumentId: 'replaced-1' },
          versions: [{ id: 'ver-rep-1', tileDocumentId: 'kept-1', savedAt: 16, estimatedBytes: 64, revisionAtSave: 2 }],
          replacedSource: {
            tileDocumentId: 'replaced-1',
            archivedVersionId: 'ver-rep-1',
            priorVersionIds: ['ver-rep-1'],
          },
        };
      }
      if (index === 2) {
        return { ...doc, revisionAtAdd: 1, versions: [] };
      }
      if (index === 3) {
        return {
          ...doc,
          revisionAtAdd: 1,
          versions: [{ id: 'ver-extra-3', tileDocumentId: 'older-3', savedAt: 17, estimatedBytes: 64, revisionAtSave: 1 }],
        };
      }
      return { ...doc, addedAt: 12 };
    }),
  };

  ports.coverage.mockImplementation((proj: LibraryProject, methods: readonly { methodId: string }[] | null, enabled: boolean) => {
    const [result, setResult] = useState<ReadonlyMap<string, ProjectMethodCoverage> | null>(null);
    useEffect(() => {
      if (!enabled || !methods?.length) return;
      let active = true;
      void readProjectMethodCoverage(proj, methods.map(entry => entry.methodId), {
        list: async () => ({ jobs: [jobRecord], corruptCount: 0 }),
        listItems: async () => ({ items, corruptCount: 0 }),
      }).then(next => {
        if (active) setResult(next);
      });
      return () => { active = false; };
    }, [enabled, methods, proj]);
    return enabled ? result : null;
  });

  useAutomationJobsStore.setState({ jobs: [jobRecord] });
  mount({ project: evolvedProject, selectedIds: [ids[0]!, ids[2]!] });
  await screen.findByText(COPY.coverage(1, 5, 1));
  expect(screen.getByRole('button', { name: COPY.applyNew(2) })).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  const newRadio = await screen.findByRole<HTMLInputElement>('radio', { name: COPY.runNew(2) });
  expect(on(newRadio)).toBe(true);
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runWaiting(1) }))).toBe(false);
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runSelection(2) }))).toBe(false);
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runProject(5) }))).toBe(false);

  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submitted = ports.submit.mock.calls[0]![0] as AutomationJobSubmission;
  expect(submitted.plan.projectMethod).toMatchObject({
    browserOnly: true,
    targets: [ids[1]!, ids[4]!].map(documentRefId => ({ documentRefId })),
  });
});

it('labels existing photos as waiting on the first run and preserves their scoped Apply action', async () => {
  const { ids, method, project } = await catalogue();
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 0, prepared: 0, total: 5, newPhotoIds: ids }]]));
  const first = mount({ project, selectedIds: [] });
  await screen.findByText(COPY.coverage(0, 5, 0, 0, 5));
  expect(screen.queryByRole('button', { name: COPY.applyNew(5) })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.apply }));
  expect(on(screen.getByRole<HTMLInputElement>('radio', { name: COPY.runWaiting(5) }))).toBe(true);
  expect(screen.queryByRole('radio', { name: COPY.runNew(5) })).toBeNull();
  first.unmount();

  const noticeIds = [ids[1]!];
  mount({ project, selectedIds: [], newPhotos: { photoIds: noticeIds } });
  fireEvent.click(await screen.findByRole('button', { name: COPY.applyWaiting(1) }));
  await screen.findByText(COPY.runWaiting(1));
  fireEvent.click(screen.getByRole('button', { name: /^Apply Look( to|$)/ }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({
    browserOnly: true, targets: noticeIds.map(documentRefId => ({ documentRefId })),
  });
});

it('disables Review Results until ledger selection resolves, then opens the newest run with unkept Ready results while keeping live-run priority', async () => {
  const { ids, project, version, proof, sources } = await catalogue();
  const makeTarget = async (id: string) => ({
    documentRefId: id,
    source: (await methodSampleWitness(id, sources.find(s => s.identity === id)!))!,
  });
  const olderSub = await createProjectMethodSubmission({
    id: 'older-ready-run',
    dedupeKey: 'older-ready-run',
    project,
    version,
    proof,
    targets: [await makeTarget(ids[0]!)],
  });
  const newerKeptSub = await createProjectMethodSubmission({
    id: 'newer-kept-run',
    dedupeKey: 'newer-kept-run',
    project,
    version,
    proof,
    targets: [await makeTarget(ids[1]!)],
  });
  const olderJob = {
    id: 'older-ready-run',
    status: 'succeeded',
    createdAt: 100,
    updatedAt: 100,
    lease: null,
    plan: olderSub.plan,
    steps: [],
    artifacts: [],
  } as unknown as AutomationJobRecord;
  const newerKeptJob = {
    id: 'newer-kept-run',
    status: 'succeeded',
    createdAt: 200,
    updatedAt: 200,
    lease: null,
    plan: newerKeptSub.plan,
    steps: [],
    artifacts: [],
  } as unknown as AutomationJobRecord;

  let releaseLedgers!: () => void;
  const ledgerGate = new Promise<void>(resolve => { releaseLedgers = resolve; });
  const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockImplementation(async jobId => {
    await ledgerGate;
    if (jobId === 'newer-kept-run') {
      return {
        corruptCount: 0,
        items: [{
          jobId,
          ordinal: 0,
          attachmentId: 'm:0',
          documentRefId: ids[1]!,
          status: 'succeeded',
          startedAt: 1,
          endedAt: 2,
          exportCount: 0,
          skipReason: null,
          methodResult: { candidateId: 'c1', payloadDigest: 'a'.repeat(64), storageBytes: 16, executionJson: '{}' },
          methodKeep: {
            operationId: 'op-1',
            state: 'kept',
            publication: {
              operationId: 'op-1',
              commandId: 'cmd-1',
              versionId: 'v-1',
              headTileDocumentId: ids[1]!,
              priorHeadTileDocumentId: ids[1]!,
              documentRevision: 0,
            },
          },
        } as unknown as AutomationJobItem],
      };
    }
    return {
      corruptCount: 0,
      items: [{
        jobId,
        ordinal: 0,
        attachmentId: 'm:0',
        documentRefId: ids[0]!,
        status: 'succeeded',
        startedAt: 1,
        endedAt: 2,
        exportCount: 0,
        skipReason: null,
        methodResult: { candidateId: 'c0', payloadDigest: 'b'.repeat(64), storageBytes: 16, executionJson: '{}' },
      } as unknown as AutomationJobItem],
    };
  });

  try {
    useAutomationJobsStore.setState({ jobs: [newerKeptJob, olderJob] });
    mount({ project, selectedIds: [] });

    // Before ledger lookup resolves, Review Results MUST be disabled (cannot open the wrong newer kept run).
    const reviewBtn = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.reviewTitle });
    expect(reviewBtn.disabled).toBe(true);
    fireEvent.click(reviewBtn);
    expect(document.querySelector('[data-review-job]')).toBeNull();

    // Once ledger lookup resolves, Review Results enables and opens the older run with unkept Ready work.
    await act(async () => { releaseLedgers(); });
    await waitFor(() => expect(reviewBtn.disabled).toBe(false));
    fireEvent.click(reviewBtn);
    expect(await screen.findByText((_, el) => el?.getAttribute('data-review-job') === 'older-ready-run')).toBeTruthy();

    // A newer live (running) run keeps priority over older Ready work.
    cleanup();
    const liveJob = {
      ...newerKeptJob,
      id: 'newest-live-run',
      status: 'running',
      createdAt: 300,
      updatedAt: 300,
    } as unknown as AutomationJobRecord;
    useAutomationJobsStore.setState({ jobs: [liveJob, olderJob] });
    mount({ project, selectedIds: [] });
    const liveReviewBtn = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.reviewTitle });
    await waitFor(() => expect(liveReviewBtn.disabled).toBe(false));
    fireEvent.click(liveReviewBtn);
    expect(await screen.findByText((_, el) => el?.getAttribute('data-review-job') === 'newest-live-run')).toBeTruthy();
  } finally {
    listItemsSpy.mockRestore();
  }
});

it('leaves Review Results disabled with a retry when the ledger read fails instead of opening a fallback run', async () => {
  const { ids, project, sources, version, proof } = await catalogue();
  const makeTarget = async (index: number) => ({
    documentRefId: ids[index]!,
    source: (await methodSampleWitness(ids[index]!, sources[index]!))!,
  });
  const olderSub = await createProjectMethodSubmission({
    id: 'older-ready-run',
    dedupeKey: 'older-ready-retry',
    project,
    version,
    proof,
    targets: [await makeTarget(0)],
  });
  const newerKeptSub = await createProjectMethodSubmission({
    id: 'newer-kept-run',
    dedupeKey: 'newer-kept-retry',
    project,
    version,
    proof,
    targets: [await makeTarget(1)],
  });
  const olderJob = {
    id: 'older-ready-run',
    status: 'succeeded',
    createdAt: 100,
    updatedAt: 100,
    lease: null,
    plan: olderSub.plan,
    steps: [],
    artifacts: [],
  } as unknown as AutomationJobRecord;
  const newerKeptJob = {
    id: 'newer-kept-run',
    status: 'succeeded',
    createdAt: 200,
    updatedAt: 200,
    lease: null,
    plan: newerKeptSub.plan,
    steps: [],
    artifacts: [],
  } as unknown as AutomationJobRecord;

  let shouldFail = true;
  const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockImplementation(async jobId => {
    if (shouldFail) throw new Error('ledger read failed');
    if (jobId === 'newer-kept-run') {
      return {
        corruptCount: 0,
        items: [{
          jobId,
          ordinal: 0,
          attachmentId: 'm:0',
          documentRefId: ids[1]!,
          status: 'succeeded',
          startedAt: 1,
          endedAt: 2,
          exportCount: 0,
          skipReason: null,
          methodResult: { candidateId: 'c1', payloadDigest: 'a'.repeat(64), storageBytes: 16, executionJson: '{}' },
          methodKeep: {
            operationId: 'op-1',
            state: 'kept',
            publication: {
              operationId: 'op-1',
              commandId: 'cmd-1',
              versionId: 'v-1',
              headTileDocumentId: ids[1]!,
              priorHeadTileDocumentId: ids[1]!,
              documentRevision: 0,
            },
          },
        } as unknown as AutomationJobItem],
      };
    }
    return {
      corruptCount: 0,
      items: [{
        jobId,
        ordinal: 0,
        attachmentId: 'm:0',
        documentRefId: ids[0]!,
        status: 'succeeded',
        startedAt: 1,
        endedAt: 2,
        exportCount: 0,
        skipReason: null,
        methodResult: { candidateId: 'c0', payloadDigest: 'b'.repeat(64), storageBytes: 16, executionJson: '{}' },
      } as unknown as AutomationJobItem],
    };
  });

  try {
    useAutomationJobsStore.setState({ jobs: [newerKeptJob, olderJob] });
    mount({ project, selectedIds: [] });

    // Failed ledger read must leave Review Results disabled and show a retry, never falling back to the newer kept run.
    const reviewBtn = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.reviewTitle });
    await screen.findByText(COPY.reviewLookupFailed);
    const retryBtn = screen.getByRole<HTMLButtonElement>('button', { name: COPY.retryReviewLookup });
    expect(reviewBtn.disabled).toBe(true);
    fireEvent.click(reviewBtn);
    expect(document.querySelector('[data-review-job]')).toBeNull();

    // Retrying once storage recovers resolves to the older run with unkept Ready work.
    shouldFail = false;
    fireEvent.click(retryBtn);
    await waitFor(() => expect(reviewBtn.disabled).toBe(false));
    expect(screen.queryByText(COPY.reviewLookupFailed)).toBeNull();
    fireEvent.click(reviewBtn);
    expect(await screen.findByText((_, el) => el?.getAttribute('data-review-job') === 'older-ready-run')).toBeTruthy();
  } finally {
    listItemsSpy.mockRestore();
  }
});


it('opens a focused local repeat instead of the studio sample workflow after Keep', async () => {
  const { project } = await catalogue();
  mount({ project, selectedIds: [], repeatGoal: 'Reduce subject exposure.' });
  const dialog = await screen.findByRole('dialog', { name: ROLE_COPY.heading });
  expect(await within(dialog).findByText(ROLE_COPY.noMatch)).toBeTruthy();
  expect(within(dialog).queryByRole('button', { name: COPY.continue })).toBeNull();
  expect(within(dialog).getByRole('button', { name: ROLE_COPY.openQueue })).toBeTruthy();
});

it('edits a fresh saved look from its row without a job, restoring settings and samples, and saves nothing on close', async () => {
  const { project, method, proof } = await catalogue();
  const sampled = { ...project, documents: project.documents.map((ref, index) => ({ ...ref, id: `sample-${index}` })) };
  const user = userEvent.setup();
  const view = mount({ project: sampled, selectedIds: [] });
  await screen.findByText(method.name);
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: EDIT_COPY.editLook }));
  const root = view.container.ownerDocument;
  await waitFor(() => expect(root.querySelector('[data-project-methods-view="request"]')).not.toBeNull());
  expect(screen.getByRole('slider', { name: COPY.margin }).getAttribute('aria-valuenow')).toBe('10');
  expect((screen.getByRole('textbox', { name: COPY.backgroundHex }) as HTMLInputElement).value.toLowerCase()).toBe('#ffffff');
  expect(proof.trials.length).toBe(5);
  await user.click(screen.getByRole('button', { name: COPY.back }));
  await waitFor(() => expect(root.querySelector('[data-project-methods-view]')?.getAttribute('data-project-methods-view')).not.toBe('request'));
  expect(ports.saveLook).not.toHaveBeenCalled();
  expect(ports.submit).not.toHaveBeenCalled();
});

it('updates an app-generated look name when settings change, while preserving a typed name', async () => {
  const { handBuiltMethodVersion } = await import('./projectMethodHandBuilt');
  const { projectMethodSettingsName } = await import('./ProjectMethodRequest');
  const autoSettings = { name: '', request: '', margin: 0.15, background: '#ffffff', shadow: 'keep' as const, size: { width: 64, height: 64 } };
  const autoName = projectMethodSettingsName(autoSettings);
  const autoVersion = await handBuiltMethodVersion({ ...autoSettings, name: autoName });
  const { proof, sources } = await sampleTestProof(autoVersion, 5);
  const project: LibraryProject = {
    id: 'shop-names', name: 'Shop', createdAt: 1, updatedAt: 1,
    documents: sources.map((source, index) => ({
      id: proof.trials[index]!.sample.id, title: source.identity, width: source.width, height: source.height, layerCount: 1,
      thumbnail: null, addedAt: 1, source: { kind: 'snapshot' as const, tileDocumentId: source.identity },
    })),
  };
  ports.saved.mockResolvedValue({ methods: [{ methodId: autoVersion.methodId, name: autoName, versions: [{ version: autoVersion, proof, stale: false }] }] });
  ports.coverage.mockReturnValue(new Map());
  ports.readSource.mockImplementation(async (_p: LibraryProject, id: string) => {
    const idx = proof.trials.findIndex(t => t.sample.id === id);
    return sources[idx >= 0 ? idx : 0]!;
  });
  const user = userEvent.setup();
  const first = mount({ project, selectedIds: [] });
  await screen.findByText(autoName);
  await user.click(screen.getByRole('button', { name: EDIT_COPY.editLook }));
  await waitFor(() => expect(document.querySelector('[data-project-methods-view="request"]')).not.toBeNull());
  // Change background to Light gray and try on samples: the app-generated name updates to match.
  await user.click(screen.getByRole('radio', { name: COPY.lightGrey }));
  await user.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  const field = await screen.findByRole('textbox', { name: COPY.nameLabel });
  expect(field).toHaveProperty('value', COPY.handName(COPY.lightGrey, 15, 64, 64));
  first.unmount();

  // A name the person typed stays even after settings change.
  const customVersion = await handBuiltMethodVersion({ ...autoSettings, name: 'Spring Shoes' });
  const customProof = (await sampleTestProof(customVersion, 5)).proof;
  ports.saved.mockResolvedValue({ methods: [{ methodId: customVersion.methodId, name: 'Spring Shoes', versions: [{ version: customVersion, proof: customProof, stale: false }] }] });
  mount({ project, selectedIds: [] });
  await screen.findByText('Spring Shoes');
  await user.click(screen.getByRole('button', { name: EDIT_COPY.editLook }));
  await waitFor(() => expect(document.querySelector('[data-project-methods-view="request"]')).not.toBeNull());
  await user.click(screen.getByRole('radio', { name: COPY.lightGrey }));
  await user.click(screen.getByRole('button', { name: COPY.tryOnSamples }));
  expect(await screen.findByRole('textbox', { name: COPY.nameLabel })).toHaveProperty('value', 'Spring Shoes');
});

it('opens Choose Samples when fewer than three saved sample photos remain', async () => {
  const { project, method } = await catalogue();
  const view = mount({ project, selectedIds: [] });
  await screen.findByText(method.name);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  await user.click(await screen.findByRole('menuitem', { name: EDIT_COPY.editLook }));
  await waitFor(() => expect(view.container.ownerDocument.querySelector('[data-project-methods-view="samples"]')).not.toBeNull());
  expect(ports.saveLook).not.toHaveBeenCalled();
  expect(ports.submit).not.toHaveBeenCalled();
});

it('offers no Edit Look on a stale look or a fixed-scope list', async () => {
  const { project, method, ids, version, proof } = await catalogue();
  ports.saved.mockResolvedValue({ methods: [{ ...method, versions: [{ version, proof, stale: true }] }] });
  const stale = mount({ project, selectedIds: [] });
  await screen.findByText(method.name);
  expect(screen.queryByRole('button', { name: EDIT_COPY.editLook })).toBeNull();
  await userEvent.setup().click(screen.getByRole('button', { name: COPY.reviewMore }));
  expect(screen.queryByRole('menuitem', { name: EDIT_COPY.editLook })).toBeNull();
  stale.unmount();
  ports.saved.mockResolvedValue({ methods: [method] });
  mount({ project, selectedIds: [], targetPhotoIds: ids.slice(0, 2) });
  await screen.findByText(method.name);
  expect(screen.queryByRole('button', { name: EDIT_COPY.editLook })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.reviewMore })).toBeNull();
});

it('defaults the next run to the photos a saved Teach step was for, with the wider scope one click away', async () => {
  const { project, ids, method } = await catalogue();
  affectedRows.splice(0, affectedRows.length, ids[0]!, ids[1]!);
  onTestFinished(() => { affectedRows.length = 0; });
  mount({ project: withArrivals(project, method.methodId, []), reviewJobId: 'previous-run', selectedIds: [] });
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: TEACH.teachStepAction }));
  await user.click(await screen.findByRole('button', { name: TEACH.teachStepSaveToLook }));
  await user.click(await screen.findByRole('button', { name: COPY.back }));
  await user.click(await screen.findByRole('button', { name: COPY.apply }));
  const radios = screen.getAllByRole<HTMLInputElement>('radio');
  expect(radios[0]!.labels?.[0]?.textContent).toBe('The 2 photos this change was for');
  expect(on(radios[0]!)).toBe(true);
  expect(radios.map(radio => radio.labels?.[0]?.textContent)).toContain(COPY.runProject(5));
});

it('does not auto-pick the new-photos scope when every uncovered arrival is left alone', async () => {
  const { project: base, ids, method } = await catalogue();
  const arrivalId = ids[4]!;
  const project = withArrivals(base, method.methodId, [arrivalId]);
  ports.coverage.mockReturnValue(null);

  const leftAlone = { lookId: method.methodId, ids: new Set([arrivalId]) };
  const view = mount({ project, selectedIds: [], leftAlone });
  fireEvent.click(await screen.findByRole('button', { name: COPY.apply }));
  await screen.findByText(COPY.runProjectLeavingAlone(4, 1));

  // Coverage resolves while the only uncovered arrival is left alone: pendingAutoNewScope must not switch to 'new'.
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 4, total: 5, prepared: 0, newPhotoIds: [arrivalId] }]]));
  view.rerender(<TooltipProvider><ProjectLooksDialog actions={null} leftAlone={leftAlone} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  expect(screen.getByText(COPY.runProjectLeavingAlone(4, 1))).toBeTruthy();

  // If the left-alone set later clears on this view, scope stays on project instead of flipping to a stale 'new' choice.
  view.rerender(<TooltipProvider><ProjectLooksDialog actions={null} leftAlone={{ lookId: method.methodId, ids: new Set() }} onClose={vi.fn()} project={project} selectedIds={[]} /></TooltipProvider>);
  const radios = screen.getAllByRole<HTMLInputElement>('radio');
  const projectOption = radios.find(radio => radio.labels?.[0]?.textContent === COPY.runProject(5))!;
  const newOption = radios.find(radio => radio.labels?.[0]?.textContent === COPY.runNew(1))!;
  expect(on(projectOption)).toBe(true);
  expect(on(newOption)).toBe(false);
});
