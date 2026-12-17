// @vitest-environment jsdom
// Every paid or delivery start in the collection task runs once, however fast it is asked for:
// two clicks in the same task (before React re-renders) plus Enter while the first is pending.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chooseSelectOptionWhenReady } from '@/ui/automation/agentRun/chooseSelectOption';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { CollectionTask } from './CollectionTask';
import { COLLECTION_COPY as COPY } from './collectionCopy';
import { COLLECTION_EDITION_COPY as EDITION_COPY } from './collectionEditionCopy';
import { COLLECTION_INDIVIDUAL_COPY as INDIVIDUAL_COPY } from './collectionIndividualCopy';
import { COLLECTION_REFERENCE_COPY as REFERENCE_COPY } from './collectionReferenceCopy';

const mocks = vi.hoisted(() => {
  const state = { view: { phase: 'idle', snapshot: null as unknown, error: null, pauseReason: null as string | null, requiresResume: false, requiresNewCollection: false }, reviewCandidate: false, link: null as unknown };
  const controller = { getSnapshot: vi.fn(() => state.view), subscribe: vi.fn(() => () => {}), start: vi.fn(async () => true), stop: vi.fn(async () => {}), resume: vi.fn(), resumePending: vi.fn(), continue: vi.fn() };
  const actions = { revoke: vi.fn(), canDeliver: vi.fn(async () => true), inspectDestination: vi.fn(async () => 'granted'), chooseDestination: vi.fn(), renewDestination: vi.fn(), prepareRetry: vi.fn(), retryUncertain: vi.fn(), requestDownload: vi.fn(), deliverAvailable: vi.fn() };
  const lifecycle = { current: {} as unknown };
  const learning = { lifecycle, beginSources: vi.fn(async () => ({})), selected: null, setSelected: vi.fn(), develop: vi.fn(), isOpening: false, invalidate: vi.fn(), cancel: vi.fn() };
  const individual = { selected: null, opening: false, sourceRequired: false, open: vi.fn(), chooseOriginal: vi.fn(), invalidate: vi.fn(), cancel: vi.fn() };
  const revision = { busy: false, store: {}, edition: { state: 'frozen' }, editions: [], taskLinks: [], subsetLinks: [], refresh: vi.fn(async () => true), invalidate: vi.fn(), sourceRequired: null };
  return { state, controller, actions, learning, individual, revision, status: vi.fn(), library: vi.fn(), list: vi.fn(), read: vi.fn(), ticket: vi.fn(), census: vi.fn(), clear: vi.fn(), reattachCensus: vi.fn(async () => {}), prepare: vi.fn(), merge: vi.fn(), factory: vi.fn(() => controller) };
});
vi.mock('@/lib/automation/generalImage/collection/collectionLearningHandoff', () => ({ captureCollectionLearningDraftLifecycle: vi.fn(async () => ({})), isCollectionLearningDraftLifecycleCurrent: vi.fn(async () => true) }));
vi.mock('@/automationRuntime/generalImage/generalImageCollectionCanaryReview', () => ({ isGeneralImageCollectionCanaryReviewResumeCandidate: () => mocks.state.reviewCandidate }));
vi.mock('@/automationRuntime/generalImage/generalImageCollectionController', () => ({ createGeneralImageCollectionController: mocks.factory }));
vi.mock('@/lib/automation/generalImage/collection/collectionClient', () => ({ createGeneralImageCollectionWorkerClient: () => ({ status: mocks.status }) }));
vi.mock('@/lib/automation/generalImage/collection/collectionStore', () => ({ generalImageCollectionStore: { list: mocks.list, read: mocks.read, captureProjectTicket: mocks.ticket } }));
vi.mock('@/lib/automation/generalImage/collection/collectionSourceRegistry', () => ({ CollectionSourceRegistry: class { clear = mocks.clear; census = mocks.census; reattachCensus = mocks.reattachCensus; has = () => true; } }));
vi.mock('@/lib/automation/generalImage/collection/collectionFilesystem', () => ({ createCollectionFilesystem: () => ({ supported: true }) }));
vi.mock('@/lib/automation/generalImage/collection/collectionDeliveryActions', () => ({ createCollectionDeliveryActions: () => mocks.actions }));
vi.mock('@/lib/automation/generalImage/collection/collectionRepairSubsetMerge', () => ({ prepareCollectionSubsetAdmission: vi.fn(), acknowledgeCollectionSubsetAdmission: vi.fn(), markCollectionSubsetAdmissionUncertain: vi.fn(), mergeReviewedCollectionSubset: mocks.merge }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({ listProjectMethods: mocks.library }));
vi.mock('./collectionPrepare', () => ({ isCollectionExecutionReady: () => true, isCollectionMethodEligible: () => true, prepareCollectionManifest: mocks.prepare }));
vi.mock('./collectionReattachment', () => ({ readCollectionReattachmentCandidates: vi.fn(async () => [{ memberId: 'first' }]), collectionReattachmentReadiness: () => ({ ready: true, missing: false }) }));
vi.mock('./useCollectionLearning', () => ({ useCollectionLearning: () => mocks.learning }));
vi.mock('./useCollectionIndividual', () => ({ useCollectionIndividual: () => mocks.individual }));
vi.mock('./useCollectionRevision', () => ({ useCollectionRevision: () => mocks.revision }));
vi.mock('./CollectionRunSummary', () => ({ CollectionRunSummary: () => null }));
vi.mock('./CollectionSampleStatus', () => ({ CollectionSampleStatus: () => null }));
vi.mock('./CollectionRepairActivity', () => ({ CollectionRepairActivity: () => null }));
vi.mock('./CollectionRequestSummary', () => ({ CollectionRequestSummary: () => null }));
vi.mock('./CollectionAllowance', () => ({ CollectionAllowance: () => null }));
vi.mock('./CollectionCounts', () => ({ CollectionCounts: () => null }));
vi.mock('./CollectionInspection', () => ({ CollectionInspection: () => null }));
vi.mock('./CollectionReferenceStatus', async () => {
  const { useEffect } = await import('react');
  return { CollectionReferenceStatus: ({ onAvailabilityChange }: { onAvailabilityChange: (available: boolean) => void }) => { useEffect(() => onAvailabilityChange(true), [onAvailabilityChange]); return null; } };
});
vi.mock('./CollectionStoredPage', () => ({ CollectionStoredPage: ({ onSelectReplacement }: { onSelectReplacement?: (item: { memberId: string }, selected: boolean) => void }) => onSelectReplacement ? <button type="button" onClick={() => onSelectReplacement({ memberId: 'first' }, true)}>Pick replacement</button> : null }));
vi.mock('./CollectionEditionPanel', () => ({ CollectionEditionPanel: ({ onOpenBatch }: { onOpenBatch: (link: unknown) => void }) => <button type="button" onClick={() => onOpenBatch(mocks.state.link)}>Open batch</button> }));

const method = { methodId: 'method', contentDigest: 'a'.repeat(64), version: 1, definition: { name: 'Warm', parameters: [], referenceSlots: [], artifact: { kind: 'python' } } };
const status = { runtime: 'ready', providerReady: true, provider: 'openai', modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true } };
const descriptor = { memberId: 'first', ordinal: 0, sourceIdentity: { originalSha256: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), width: 1, height: 1, encodedBytes: 80, decodeRevision: 'general-image-raster-decode-v1' } };
const saved = { fence: { projectId: 'project-1', collectionId: 'collection', projectIncarnation: 'p', collectionEpoch: 'e', generation: 1, forgetEpoch: 0, eraseEpoch: 0 }, manifestDigest: 'd'.repeat(64), manifest: { goal: 'Warm these photos', members: [] }, counts: { total: 1, images: 1, unsupported: 0, duplicates: 0 }, stopped: false };
mocks.state.link = { collectionId: 'collection', manifestDigest: saved.manifestDigest, status: 'admitted' };

/** A promise the test settles by hand, so the first start stays pending while the repeats arrive. */
function deferred<T>() { let resolve = (_value: T) => {}; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockReset(); mocks.library.mockReset(); mocks.list.mockReset(); mocks.ticket.mockReset();
  mocks.actions.chooseDestination.mockReset(); mocks.actions.deliverAvailable.mockReset();
  mocks.controller.resume.mockReset(); mocks.controller.resumePending.mockReset(); mocks.controller.stop.mockReset();
  mocks.merge.mockReset();
  mocks.state.view = { phase: 'idle', snapshot: null, error: null, pauseReason: null, requiresResume: false, requiresNewCollection: false };
  mocks.state.reviewCandidate = false; mocks.learning.lifecycle.current = {};
  mocks.controller.stop.mockResolvedValue(undefined);
  mocks.library.mockResolvedValue({ status: 'ready', methods: [method], fence: { incarnation: 'project', epoch: 'epoch' } });
  mocks.list.mockResolvedValue([saved]); mocks.read.mockResolvedValue(saved); mocks.ticket.mockResolvedValue({});
  mocks.census.mockImplementation(async (_files, options) => { const entry = { memberId: 'first', ordinal: 0, name: 'private.png', status: 'ready', descriptor }; options.onProgress(entry, 1, 1); return [entry]; });
  mocks.prepare.mockResolvedValue({ manifest: { collectionId: 'collection' }, manifestDigest: 'c'.repeat(64), names: [] });
});
afterEach(cleanup);
function panel() { return render(<CollectionTask initialGoal="Warm these photos" initialStatus={status as never} initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" onClose={vi.fn()} />); }

/** Two clicks in one task, before React re-renders, then Enter on the still-focused control while the first start is pending. */
async function repeatStart(name: string | RegExp) {
  const button = await screen.findByRole('button', { name });
  await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
  button.focus();
  act(() => { button.click(); button.click(); });
  await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('true'));
  expect(document.activeElement).toBe(button);
  await userEvent.setup().keyboard('{Enter}');
  return button;
}
async function openSaved() {
  panel();
  fireEvent.click(await screen.findByRole('button', { name: COPY.openHistory(saved.manifest.goal) }));
  await screen.findByRole('button', { name: COPY.newCollection });
}
/** Resumes a saved collection through the trial-review path so the task holds a live controller in the given paused view. */
async function liveController(pauseReason: string) {
  mocks.state.reviewCandidate = true;
  await openSaved();
  mocks.controller.resume.mockImplementationOnce(async () => { mocks.state.view = { ...mocks.state.view, phase: 'paused', pauseReason, snapshot: saved }; return true; });
  fireEvent.click(screen.getByRole('button', { name: INDIVIDUAL_COPY.resumeReview }));
  await waitFor(() => expect(mocks.controller.resume).toHaveBeenCalledTimes(1));
  mocks.state.reviewCandidate = false;
}

describe('collection starts run once', () => {
  it('Test starts one trial', async () => {
    panel();
    await chooseSelectOptionWhenReady(screen.getByRole('combobox', { name: COPY.method }), /Warm/);
    fireEvent.change(screen.getByLabelText(COPY.files), { target: { files: [new File(['png'], 'private.png', { type: 'image/png' })] } });
    await screen.findByText('private.png');
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    const before = mocks.library.mock.calls.length;
    const library = deferred<unknown>();
    mocks.library.mockImplementationOnce(() => library.promise);
    await repeatStart(COPY.test);
    expect(mocks.library.mock.calls.length - before).toBe(1);
    await act(async () => { library.resolve({ status: 'ready', methods: [method], fence: { incarnation: 'project', epoch: 'epoch' } }); });
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
    expect(mocks.factory).toHaveBeenCalledTimes(1);
  });

  it('Resume restarts the collection once', async () => {
    await openSaved();
    fireEvent.change(screen.getByLabelText(COPY.reattach), { target: { files: [new File(['png'], 'private.png', { type: 'image/png' })] } });
    await waitFor(() => expect((screen.getByRole('button', { name: COPY.resume }) as HTMLButtonElement).disabled).toBe(false));
    // A stopped live controller lets a second resume through to a fresh controller unless the latch holds it.
    mocks.state.view = { ...mocks.state.view, phase: 'stopped', snapshot: saved };
    const run = deferred<boolean>();
    mocks.controller.resume.mockImplementationOnce(() => run.promise);
    await repeatStart(COPY.resume);
    expect(mocks.controller.resume).toHaveBeenCalledTimes(1);
    expect(mocks.factory).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve(true); });
  });

  it('Continue reference resumes once', async () => {
    await liveController('reference');
    const run = deferred<boolean>();
    mocks.controller.resumePending.mockImplementationOnce(() => run.promise);
    await repeatStart(REFERENCE_COPY.continueReference);
    expect(mocks.controller.resumePending).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve(true); });
  });

  it('Resume processing resumes once', async () => {
    await liveController('destination');
    const run = deferred<boolean>();
    mocks.controller.resumePending.mockImplementationOnce(() => run.promise);
    await repeatStart(COPY.resumeProcessing);
    expect(mocks.controller.resumePending).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve(true); });
  });

  it('Deliver retained delivers once', async () => {
    await openSaved();
    const run = deferred<unknown>();
    mocks.actions.deliverAvailable.mockImplementationOnce(() => run.promise);
    await repeatStart(COPY.deliverRetained);
    expect(mocks.actions.deliverAvailable).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve({ written: 0, uncertain: 0, failed: 0 }); });
  });

  it('Merge merges the reviewed batch once', async () => {
    await openSaved();
    fireEvent.click(screen.getByRole('button', { name: 'Open batch' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pick replacement' }));
    const run = deferred<unknown>();
    mocks.merge.mockImplementationOnce(() => run.promise);
    await repeatStart(EDITION_COPY.merge);
    expect(mocks.merge).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve({ edition: mocks.revision.edition }); });
  });

  it('Retain for downloads resumes once', async () => {
    await liveController('destination');
    const run = deferred<boolean>();
    mocks.controller.resumePending.mockImplementation(() => run.promise);
    await repeatStart(COPY.retainedDownloads);
    expect(mocks.controller.resumePending).toHaveBeenCalledTimes(1);
    expect(mocks.controller.resumePending).toHaveBeenCalledWith({ retainForDownload: true });
    await act(async () => { run.resolve(true); });
  });

  it('Resume processing followed by Retain for downloads in one task resumes once', async () => {
    await liveController('destination');
    const run = deferred<boolean>();
    mocks.controller.resumePending.mockImplementation(() => run.promise);
    const resumeBtn = await screen.findByRole('button', { name: COPY.resumeProcessing });
    const retainBtn = await screen.findByRole('button', { name: COPY.retainedDownloads });
    act(() => { resumeBtn.click(); retainBtn.click(); });
    expect(mocks.controller.resumePending).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve(true); });
  });

  it('Choose destination in the same task cannot clear busy while Resume processing is pending', async () => {
    await liveController('destination');
    const run = deferred<boolean>();
    mocks.controller.resumePending.mockImplementation(() => run.promise);
    mocks.actions.chooseDestination.mockRejectedValueOnce(new Error('cancelled'));
    const resumeBtn = await screen.findByRole('button', { name: COPY.resumeProcessing });
    const destBtn = screen.getByRole('button', { name: COPY.destination });
    await act(async () => { resumeBtn.click(); destBtn.click(); });
    expect(mocks.actions.chooseDestination).not.toHaveBeenCalled();
    expect(resumeBtn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(resumeBtn);
    expect(mocks.controller.resumePending).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve(true); });
  });

  it('Choose destination in the same task cannot clear busy while Deliver retained is pending', async () => {
    await openSaved();
    const run = deferred<unknown>();
    mocks.actions.deliverAvailable.mockImplementation(() => run.promise);
    mocks.actions.chooseDestination.mockRejectedValueOnce(new Error('cancelled'));
    const deliverBtn = await screen.findByRole('button', { name: COPY.deliverRetained });
    const destBtn = screen.getByRole('button', { name: COPY.destination });
    await act(async () => { deliverBtn.click(); destBtn.click(); });
    expect(mocks.actions.chooseDestination).not.toHaveBeenCalled();
    expect(deliverBtn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(deliverBtn);
    expect(mocks.actions.deliverAvailable).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve({ written: 0, uncertain: 0, failed: 0 }); });
  });

  it('Choose destination in the same task cannot clear busy while Continue reference is pending', async () => {
    await liveController('reference');
    const run = deferred<boolean>();
    mocks.controller.resumePending.mockImplementation(() => run.promise);
    mocks.actions.chooseDestination.mockRejectedValueOnce(new Error('cancelled'));
    const continueBtn = await screen.findByRole('button', { name: REFERENCE_COPY.continueReference });
    const destBtn = screen.getByRole('button', { name: COPY.destination });
    await act(async () => { continueBtn.click(); destBtn.click(); });
    expect(mocks.actions.chooseDestination).not.toHaveBeenCalled();
    expect(continueBtn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(continueBtn);
    expect(mocks.controller.resumePending).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve(true); });
  });

  it('Choose destination in the same task cannot clear busy while Merge is pending', async () => {
    await openSaved();
    fireEvent.click(screen.getByRole('button', { name: 'Open batch' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Pick replacement' }));
    const run = deferred<unknown>();
    mocks.merge.mockImplementation(() => run.promise);
    mocks.actions.chooseDestination.mockRejectedValueOnce(new Error('cancelled'));
    const mergeBtn = await screen.findByRole('button', { name: EDITION_COPY.merge });
    const destBtn = screen.getByRole('button', { name: COPY.destination });
    await act(async () => { mergeBtn.click(); destBtn.click(); });
    expect(mocks.actions.chooseDestination).not.toHaveBeenCalled();
    expect(mergeBtn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(mergeBtn);
    expect(mocks.merge).toHaveBeenCalledTimes(1);
    await act(async () => { run.resolve({ edition: mocks.revision.edition }); });
  });

  it('Open history in the same task cannot clear busy while Test is pending', async () => {
    panel();
    await chooseSelectOptionWhenReady(screen.getByRole('combobox', { name: COPY.method }), /Warm/);
    fireEvent.change(screen.getByLabelText(COPY.files), { target: { files: [new File(['png'], 'private.png', { type: 'image/png' })] } });
    await screen.findByText('private.png');
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    const library = deferred<unknown>();
    mocks.library.mockImplementationOnce(() => library.promise);
    mocks.read.mockRejectedValueOnce(new Error('missing'));
    const testBtn = screen.getByRole('button', { name: COPY.test });
    const historyBtn = screen.getByRole('button', { name: COPY.openHistory(saved.manifest.goal) });
    const beforeLib = mocks.library.mock.calls.length;
    await act(async () => { testBtn.click(); historyBtn.click(); });
    expect(mocks.read).not.toHaveBeenCalled();
    expect(testBtn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(testBtn);
    expect(mocks.library.mock.calls.length - beforeLib).toBe(1);
    await act(async () => { library.resolve({ status: 'ready', methods: [method], fence: { incarnation: 'project', epoch: 'epoch' } }); });
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
  });

  it('a superseded operation settling does not clear Stop busy state', async () => {
    await liveController('destination');
    const resumeRun = deferred<boolean>();
    const stopRun = deferred<void>();
    mocks.controller.resumePending.mockImplementation(() => resumeRun.promise);
    mocks.controller.stop.mockImplementationOnce(() => stopRun.promise);
    const resumeBtn = await screen.findByRole('button', { name: COPY.resumeProcessing });
    const retainBtn = screen.getByRole('button', { name: COPY.retainedDownloads });
    fireEvent.click(resumeBtn);
    await waitFor(() => expect(retainBtn.getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(screen.getByRole('button', { name: COPY.stop }));
    await act(async () => { resumeRun.resolve(true); });
    expect(retainBtn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(retainBtn);
    expect(mocks.controller.resumePending).toHaveBeenCalledTimes(1);
    await act(async () => { stopRun.resolve(undefined); });
    await waitFor(() => expect(retainBtn.hasAttribute('aria-disabled')).toBe(false));
  });
});
