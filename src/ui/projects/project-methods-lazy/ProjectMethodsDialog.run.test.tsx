// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { sampleTestProof, sampleTestVersion, staleSampleTestLook } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { createProjectMethodSubmission } from '@/lib/automation/project/jobs/projectMethodPlan';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { AutomationJobRecord, AutomationJobSubmission } from '@/lib/automation/project/jobs/types';
import { subscribeProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ProjectMethodsDialog, type ProjectMethodsDialogProps } from './ProjectMethodsDialog';
import { PROJECT_METHOD_PROOF_SHEET_COPY as PROOF_SHEET_COPY } from './projectMethodProofSheetCopy';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const ports = vi.hoisted(() => ({ saved: vi.fn(), coverage: vi.fn(), submit: vi.fn(), readSource: vi.fn(), repeatState: vi.fn() }));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: ports.saved,
}));
vi.mock('@/ui/projects/useProjectMethodCoverage', () => ({ useProjectMethodCoverage: ports.coverage }));
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', () => ({ readProjectMethodSource: ports.readSource }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: ports.submit }) }));
vi.mock('./projectMethodKeepHost', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodKeepHost')>(), projectMethodRepeatEditorState: ports.repeatState,
}));
vi.mock('./ProjectMethodReview', () => ({ ProjectMethodReview: ({ jobId, onApplyAgain }: { jobId: string; onApplyAgain?: (id: string, undoneOperationId: string) => void }) =>
  <div data-review-job={jobId}>{onApplyAgain ? <button onClick={() => onApplyAgain('photo-3', 'undone-operation')} type="button">{COPY.applyAgain}</button> : null}</div> }));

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
  ports.readSource.mockImplementation(async (_project, id) => sources.find(source => source.identity === id));
  ports.coverage.mockReturnValue(new Map([[method.methodId, { kept: 2, prepared: 1, total: 5, newPhotoIds: ids.slice(3) }]]));
  ports.submit.mockResolvedValue({ status: 'created', job: { id: 'scoped-review' } });
  return { project, ids, method, sources, version, proof };
}

function mount(props: Pick<ProjectMethodsDialogProps, 'newPhotos' | 'project' | 'selectedIds' | 'reviewJobId' | 'staleLookId' | 'onExportKept' | 'targetPhotoIds'>) {
  return render(<TooltipProvider><ProjectMethodsDialog {...props} actions={null} onClose={vi.fn()} /></TooltipProvider>);
}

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
  const { ids, method, project } = await catalogue();
  const photoIds = ids.slice(3);
  const { container } = mount({ project, selectedIds: ids.slice(0, 3), newPhotos: { methodId: method.methodId, photoIds } });
  await screen.findByRole('heading', { name: COPY.runTitle });
  await screen.findByText(COPY.runNew(2));
  expect(screen.queryByRole('radio')).toBeNull();
  expect(ports.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await waitFor(() => expect(container.ownerDocument.querySelector('[data-review-job="scoped-review"]')).not.toBeNull());
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, targets: photoIds.map(documentRefId => ({ documentRefId })) });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual(photoIds);
});

it('keeps a two-photo finding on-device and scoped through applying a saved look', async () => {
  const { ids, method, project } = await catalogue();
  const targetPhotoIds = ids.slice(3);
  mount({ project, selectedIds: ids.slice(0, 3), targetPhotoIds });
  await screen.findByText(method.name);
  expect(screen.queryByRole('button', { name: COPY.applyAll })).toBeNull();
  expect((screen.getByRole('button', { name: COPY.newMethod }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: COPY.applySelected }));
  await screen.findByText(COPY.runSelection(2));
  expect(screen.queryByRole('radio')).toBeNull();
  expect(ports.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, offlineOnly: true, targets: targetPhotoIds.map(documentRefId => ({ documentRefId })) });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual(targetPhotoIds);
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
  fireEvent.click(screen.getByRole('button', { name: COPY.run }));
  await waitFor(() => expect(ports.submit).toHaveBeenCalledTimes(1));
  const submission: AutomationJobSubmission = ports.submit.mock.calls[0]![0];
  expect(submission.plan.projectMethod).toMatchObject({ browserOnly: true, offlineOnly: true, targets: [{ documentRefId: refId }] });
  expect(ports.readSource.mock.calls.map(([, id]) => id)).toEqual([refId]);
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
    fireEvent.click(await screen.findByRole('button', { name: COPY.run }));
  }
  await screen.findByText(COPY.keepOutcome['redone-undo-first']);
  expect(screen.queryByText(COPY.saveBeforeApplyAgain)).toBeNull();
  expect(ports.submit).not.toHaveBeenCalled();
  expect(ports.readSource).not.toHaveBeenCalled();
});

it('shows per-look coverage and both actions from the normal list, then uses only the requested subset from a scoped list', async () => {
  const { ids, project } = await catalogue();
  const ordinary = mount({ project, selectedIds: [] });
  await screen.findByText(COPY.coverage(2, 5, 1, 2));
  expect(screen.getByRole('button', { name: COPY.applyNew(2) })).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.applyAll })).toBeTruthy();
  ordinary.unmount();

  mount({ project, selectedIds: [], newPhotos: { photoIds: [ids[4]!] } });
  const newPhotos = await screen.findByRole('button', { name: COPY.applyNew(1) });
  expect(screen.queryByRole('button', { name: COPY.applyAll })).toBeNull();
  fireEvent.click(newPhotos);
  expect(screen.getByText(COPY.runNew(1))).toBeTruthy();
});

it('keeps the selected-photos entry scoped by default when applying to the selection', async () => {
  const { ids, project } = await catalogue();
  mount({ project, selectedIds: ids.slice(0, 3) });
  fireEvent.click(await screen.findByRole('button', { name: COPY.applySelected }));
  const selection = screen.getByRole<HTMLInputElement>('radio', { name: COPY.runSelection(3) });
  expect(selection.checked).toBe(true);
});

it.each([false, true])('blocks a stale look in the list or a direct new-photos confirmation (direct=%s)', async direct => {
  const { ids, method, project } = await catalogue();
  const saved = method.versions[0]!;
  const stale = { ...await staleSampleTestLook(saved.version, saved.proof), stale: true };
  ports.saved.mockResolvedValue({ methods: [{ ...method, versions: [stale] }] });
  mount({ project, selectedIds: [], newPhotos: direct ? { methodId: method.methodId, photoIds: ids.slice(3) } : undefined });
  await screen.findByText(COPY.staleLook);
  expect(screen.getAllByRole('button', { name: COPY.retryStaleLook })).toHaveLength(1);
  for (const name of [COPY.run, COPY.applyAll, COPY.applyNew(2)]) expect(screen.queryByRole('button', { name })).toBeNull();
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
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={close} project={{ ...project, documents }} selectedIds={ids.slice(2)} /></TooltipProvider>);
    fireEvent.click(await screen.findByRole('button', { name: COPY.applySelected }));
    expect(screen.queryByRole('button', { name: COPY.selectSmallerPhotos })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: COPY.runProject(5) }));
    expect(screen.getByText(COPY.smallerPhotos(2, 32, 32))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.selectSmallerPhotos }));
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
    render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} onExportKept={vi.fn()} project={{ ...project, documents }}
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

it('places secondary look actions in the row More menu in order, omits inapplicable items, and exports kept photos', async () => {
  const { ids, method, project } = await catalogue();
  const coverageModule = await import('@/lib/automation/project/jobs/projectMethodCoverage');
  const readKept = vi.spyOn(coverageModule, 'readProjectMethodKeptPhotoIds').mockResolvedValue(ids.slice(0, 2));
  const onExportKept = vi.fn();
  const user = userEvent.setup();
  const first = mount({ project, selectedIds: [], onExportKept });
  await screen.findByText(method.name);
  for (const name of [COPY.versions, PROOF_SHEET_COPY.launch, COPY.exportKept, COPY.saveLookFile, COPY.rename]) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
  await user.click(screen.getByRole('button', { name: COPY.reviewMore }));
  const items = await screen.findAllByRole('menuitem');
  expect(items.map(item => item.textContent)).toEqual([
    COPY.versions,
    PROOF_SHEET_COPY.launch,
    COPY.exportKept,
    COPY.saveLookFile,
    COPY.rename,
  ]);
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
  expect(minimalItems.map(item => item.textContent)).toEqual([COPY.versions, COPY.saveLookFile, COPY.rename]);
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
