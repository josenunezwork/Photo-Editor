// @vitest-environment jsdom
// While the collection task works, its buttons stay focusable (aria-disabled, not disabled) and ignore clicks.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chooseSelectOptionWhenReady } from '@/ui/automation/agentRun/chooseSelectOption';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { CollectionTask } from './CollectionTask';
import { COLLECTION_COPY as COPY } from './collectionCopy';

const mocks = vi.hoisted(() => {
  const controller = { getSnapshot: vi.fn(() => ({ phase: 'idle', snapshot: null, error: null, pauseReason: null })), subscribe: vi.fn(() => () => {}), start: vi.fn(async () => true), stop: vi.fn(async () => {}), resume: vi.fn(), resumePending: vi.fn(), continue: vi.fn() };
  const actions = { revoke: vi.fn(), canDeliver: vi.fn(async () => false), inspectDestination: vi.fn(async () => 'missing'), chooseDestination: vi.fn(), renewDestination: vi.fn(), prepareRetry: vi.fn(), retryUncertain: vi.fn(), requestDownload: vi.fn(), deliverAvailable: vi.fn() };
  const learning = { lifecycle: { current: {} as unknown }, beginSources: vi.fn(async () => ({})), selected: null, setSelected: vi.fn(), develop: vi.fn(), isOpening: false, invalidate: vi.fn(), cancel: vi.fn() };
  const individual = { selected: null, opening: false, sourceRequired: false, open: vi.fn(), chooseOriginal: vi.fn(), invalidate: vi.fn(), cancel: vi.fn() };
  const revision = { busy: false, store: {}, edition: null, editions: [], taskLinks: [], subsetLinks: [], refresh: vi.fn(async () => true), invalidate: vi.fn(), sourceRequired: null };
  return { controller, actions, learning, individual, revision, status: vi.fn(), library: vi.fn(), list: vi.fn(), read: vi.fn(), withLease: vi.fn(), del: vi.fn(), ticket: vi.fn(), census: vi.fn(), clear: vi.fn(), prepare: vi.fn(), factory: vi.fn(() => controller) };
});
vi.mock('@/lib/automation/generalImage/collection/collectionLearningHandoff', () => ({ captureCollectionLearningDraftLifecycle: vi.fn(async () => ({})), isCollectionLearningDraftLifecycleCurrent: vi.fn(async () => true) }));
vi.mock('@/automationRuntime/generalImage/generalImageCollectionCanaryReview', () => ({ isGeneralImageCollectionCanaryReviewResumeCandidate: () => false }));
vi.mock('@/automationRuntime/generalImage/generalImageCollectionController', () => ({ createGeneralImageCollectionController: mocks.factory }));
vi.mock('@/lib/automation/generalImage/collection/collectionClient', () => ({ createGeneralImageCollectionWorkerClient: () => ({ status: mocks.status }) }));
vi.mock('@/lib/automation/generalImage/collection/collectionStore', () => ({ generalImageCollectionStore: { list: mocks.list, read: mocks.read, withLease: mocks.withLease, delete: mocks.del, captureProjectTicket: mocks.ticket } }));
vi.mock('@/lib/automation/generalImage/collection/collectionSourceRegistry', () => ({ CollectionSourceRegistry: class { clear = mocks.clear; census = mocks.census; } }));
vi.mock('@/lib/automation/generalImage/collection/collectionFilesystem', () => ({ createCollectionFilesystem: () => ({ supported: false }) }));
vi.mock('@/lib/automation/generalImage/collection/collectionDeliveryActions', () => ({ createCollectionDeliveryActions: () => mocks.actions }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({ listProjectMethods: mocks.library }));
vi.mock('./collectionPrepare', () => ({ isCollectionExecutionReady: () => true, isCollectionMethodEligible: () => true, prepareCollectionManifest: mocks.prepare }));
vi.mock('./collectionReattachment', () => ({ readCollectionReattachmentCandidates: vi.fn(async () => []), collectionReattachmentReadiness: () => ({ ready: false, missing: false }) }));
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
vi.mock('./CollectionReferenceStatus', () => ({ CollectionReferenceStatus: () => null }));
vi.mock('./CollectionStoredPage', () => ({ CollectionStoredPage: () => null }));
vi.mock('./CollectionEditionPanel', () => ({ CollectionEditionPanel: () => null }));

const method = { methodId: 'method', contentDigest: 'a'.repeat(64), version: 1, definition: { name: 'Warm', parameters: [], referenceSlots: [], artifact: { kind: 'python' } } };
const status = { runtime: 'ready', providerReady: true, provider: 'openai', modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true } };
const descriptor = { memberId: 'first', ordinal: 0, sourceIdentity: { originalSha256: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), width: 1, height: 1, encodedBytes: 80, decodeRevision: 'general-image-raster-decode-v1' } };
const saved = { fence: { projectId: 'project-1', collectionId: 'collection', projectIncarnation: 'p', collectionEpoch: 'e', generation: 1, forgetEpoch: 0, eraseEpoch: 0 }, manifestDigest: 'd'.repeat(64), manifest: { goal: 'Warm these photos', members: [] }, counts: { total: 1, images: 1, unsupported: 0, duplicates: 0 }, stopped: false };
function deferred<T>() { let resolve = (_value: T) => {}; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockReset(); mocks.withLease.mockReset(); mocks.del.mockReset(); mocks.list.mockReset(); mocks.status.mockReset(); mocks.library.mockReset();
  mocks.library.mockResolvedValue({ status: 'ready', methods: [method], fence: { incarnation: 'project', epoch: 'epoch' } });
  mocks.list.mockResolvedValue([saved]); mocks.read.mockResolvedValue(saved); mocks.ticket.mockResolvedValue({});
  mocks.census.mockImplementation(async (_files, options) => { const entry = { memberId: 'first', ordinal: 0, name: 'private.png', status: 'ready', descriptor }; options.onProgress(entry, 1, 1); return [entry]; });
  mocks.prepare.mockResolvedValue({ manifest: { collectionId: 'collection' }, manifestDigest: 'c'.repeat(64), names: [] });
});
afterEach(cleanup);
const onClose = vi.fn();
function panel() { return render(<CollectionTask initialGoal="Warm these photos" initialStatus={status as never} initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" onClose={onClose} />); }
function inert(button: HTMLElement) { expect(button.getAttribute('aria-disabled')).toBe('true'); expect((button as HTMLButtonElement).disabled).toBe(false); }

it('keeps Test focused and inert while the trial starts, and Back ignores clicks meanwhile', async () => {
  panel();
  await chooseSelectOptionWhenReady(screen.getByRole('combobox', { name: COPY.method }), /Warm/);
  fireEvent.change(screen.getByLabelText(COPY.files), { target: { files: [new File(['png'], 'private.png', { type: 'image/png' })] } });
  await screen.findByText('private.png');
  fireEvent.click(screen.getByLabelText(COPY.visualSharing));
  const library = deferred<unknown>();
  mocks.library.mockImplementationOnce(() => library.promise);
  const test = screen.getByRole('button', { name: COPY.test });
  test.focus(); fireEvent.click(test);
  await waitFor(() => inert(test));
  expect(document.activeElement).toBe(test);
  const back = screen.getByRole('button', { name: COPY.back });
  inert(back); fireEvent.click(back);
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { library.resolve({ status: 'ready', methods: [method], fence: { incarnation: 'project', epoch: 'epoch' } }); });
  await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
});

it('keeps Check Engine focused and inert while the worker is checked', async () => {
  panel();
  const check = deferred<unknown>();
  mocks.status.mockImplementationOnce(() => check.promise);
  const button = screen.getByRole('button', { name: COPY.checkWorker });
  button.focus(); fireEvent.click(button);
  await waitFor(() => inert(button));
  expect(document.activeElement).toBe(button);
  fireEvent.click(button);
  expect(mocks.status).toHaveBeenCalledTimes(1);
  await act(async () => { check.resolve(status); });
  await waitFor(() => expect(button.hasAttribute('aria-disabled')).toBe(false));
});

it('keeps focus inside the delete confirmation while the collection is deleted', async () => {
  panel();
  fireEvent.click(await screen.findByRole('button', { name: COPY.openHistory(saved.manifest.goal) }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.deleteCollection }));
  const dialog = await screen.findByRole('alertdialog');
  const cancel = screen.getByRole('button', { name: COPY.cancel });
  await waitFor(() => expect(document.activeElement).toBe(cancel));
  const removal = deferred<unknown>();
  mocks.read.mockImplementationOnce(() => removal.promise);
  const remove = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent === COPY.deleteCollection)!;
  fireEvent.click(remove);
  await waitFor(() => inert(cancel));
  inert(remove);
  expect(document.activeElement).toBe(cancel);
  fireEvent.click(cancel); fireEvent.click(remove);
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  expect(mocks.read).toHaveBeenCalledTimes(2);
  mocks.withLease.mockResolvedValueOnce(true); mocks.list.mockResolvedValueOnce([]);
  await act(async () => { removal.resolve(saved); });
});

it('runs deleteCollection once on same-task double-click of confirm Delete collection', async () => {
  panel();
  fireEvent.click(await screen.findByRole('button', { name: COPY.openHistory(saved.manifest.goal) }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.deleteCollection }));
  const dialog = await screen.findByRole('alertdialog');
  const removal = deferred<unknown>();
  mocks.read.mockImplementation(() => removal.promise);
  mocks.withLease.mockImplementationOnce(async (_id: string, fn: (lease: unknown) => Promise<unknown>) => fn({}));
  mocks.del.mockResolvedValueOnce(undefined);
  mocks.list.mockResolvedValueOnce([]);
  const remove = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent === COPY.deleteCollection)!;
  const beforeReads = mocks.read.mock.calls.length;
  await act(async () => { remove.click(); remove.click(); });
  expect(mocks.read.mock.calls.length - beforeReads).toBe(1);
  await act(async () => { removal.resolve(saved); });
  await waitFor(() => expect(mocks.del).toHaveBeenCalledTimes(1));
});

it('keeps the delete confirmation alertdialog open when Delete and Cancel are clicked in one task', async () => {
  panel();
  fireEvent.click(await screen.findByRole('button', { name: COPY.openHistory(saved.manifest.goal) }));
  fireEvent.click(await screen.findByRole('button', { name: COPY.deleteCollection }));
  const dialog = await screen.findByRole('alertdialog');
  const cancel = screen.getByRole('button', { name: COPY.cancel });
  const removal = deferred<unknown>();
  mocks.read.mockImplementationOnce(() => removal.promise);
  mocks.withLease.mockResolvedValueOnce(true);
  mocks.list.mockResolvedValueOnce([]);
  const remove = Array.from(dialog.querySelectorAll('button')).find(button => button.textContent === COPY.deleteCollection)!;
  await act(async () => { remove.click(); cancel.click(); });
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  expect(cancel.getAttribute('aria-disabled')).toBe('true');
  await act(async () => { removal.resolve(saved); });
});
