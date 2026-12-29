// @vitest-environment jsdom
import { chooseSelectOptionWhenReady } from '@/ui/automation/agentRun/chooseSelectOption';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { CollectionTask } from './CollectionTask';
import { COLLECTION_SAMPLE_COPY as SAMPLE_COPY } from './collectionSampleCopy';
import { COLLECTION_COPY as COPY } from './collectionCopy';

const mocks = vi.hoisted(() => {
  const controller = { getSnapshot: vi.fn(() => ({ phase: 'idle', snapshot: null, error: null, pauseReason: null })), subscribe: vi.fn(() => () => {}), start: vi.fn(async () => true), stop: vi.fn(async () => {}), resume: vi.fn(), resumePending: vi.fn(), continue: vi.fn() };
  const actions = { revoke: vi.fn(), canDeliver: vi.fn(async () => false), inspectDestination: vi.fn(async () => 'missing'), chooseDestination: vi.fn(), renewDestination: vi.fn(), prepareRetry: vi.fn(), retryUncertain: vi.fn(), requestDownload: vi.fn() };
  return { lifecycle: vi.fn(async () => ({})), controller, actions, status: vi.fn(), setAside: vi.fn(), library: vi.fn(), list: vi.fn(), ticket: vi.fn(), census: vi.fn(), clear: vi.fn(), prepare: vi.fn(), factory: vi.fn(() => controller) };
});
vi.mock('@/lib/automation/generalImage/collection/collectionLearningHandoff', () => ({ captureCollectionLearningDraftLifecycle: mocks.lifecycle, isCollectionLearningDraftLifecycleCurrent: vi.fn(async () => true) }));
vi.mock('@/automationRuntime/generalImage/generalImageCollectionCanaryReview', () => ({ isGeneralImageCollectionCanaryReviewResumeCandidate: () => false }));
vi.mock('./CollectionRunSummary', () => ({ CollectionRunSummary: () => null }));
vi.mock('@/automationRuntime/generalImage/generalImageCollectionController', () => ({ createGeneralImageCollectionController: mocks.factory }));
vi.mock('@/lib/automation/generalImage/collection/collectionClient', () => ({ createGeneralImageCollectionWorkerClient: () => ({ status: mocks.status, setAsideCollectionJournal: mocks.setAside }) }));
vi.mock('@/lib/automation/generalImage/collection/collectionStore', () => ({ generalImageCollectionStore: { list: mocks.list, captureProjectTicket: mocks.ticket } }));
vi.mock('@/lib/automation/generalImage/collection/collectionSourceRegistry', () => ({ CollectionSourceRegistry: class { clear = mocks.clear; census = mocks.census; } }));
vi.mock('@/lib/automation/generalImage/collection/collectionFilesystem', () => ({ createCollectionFilesystem: () => ({ supported: false }) }));
vi.mock('@/lib/automation/generalImage/collection/collectionDeliveryActions', () => ({ createCollectionDeliveryActions: () => mocks.actions }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({ listProjectMethods: mocks.library }));
vi.mock('./collectionPrepare', () => ({ isCollectionExecutionReady: () => true, isCollectionMethodEligible: () => true, prepareCollectionManifest: mocks.prepare }));
const method = { methodId: 'method', contentDigest: 'a'.repeat(64), version: 1, definition: { name: 'Warm', parameters: [], referenceSlots: [], artifact: { kind: 'python' } } };
const status = { runtime: 'ready', providerReady: true, provider: 'openai', modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, collection: { version: 'general-image-collection-v1', ready: true } };
const descriptor = { memberId: 'first', ordinal: 0, sourceIdentity: { originalSha256: 'a'.repeat(64), sourcePixelDigest: 'b'.repeat(64), width: 1, height: 1, encodedBytes: 80, decodeRevision: 'general-image-raster-decode-v1' } };
beforeEach(() => { vi.clearAllMocks(); mocks.lifecycle.mockResolvedValue({}); mocks.library.mockResolvedValue({ status: 'ready', methods: [method], fence: { incarnation: 'project', epoch: 'epoch' } }); mocks.list.mockResolvedValue([]); mocks.ticket.mockResolvedValue({}); mocks.census.mockImplementation(async (_files, options) => { const entry = { memberId: 'first', ordinal: 0, name: 'private.png', status: 'ready', descriptor }; options.onProgress(entry, 1, 1); return [entry]; }); mocks.prepare.mockResolvedValue({ manifest: { collectionId: 'collection' }, manifestDigest: 'c'.repeat(64), names: [{ memberId: 'first', name: 'private.png' }] }); });
afterEach(cleanup);
function panel(initialStatus = status) { return render(<CollectionTask initialGoal="Warm these photos" initialStatus={initialStatus as never} initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" onClose={vi.fn()} />); }

describe('collection explicit submission', () => {
  it('accepts census without a saved method and does not capture an execution ticket during intake', async () => {
    mocks.library.mockResolvedValue({ status: 'ready', methods: [], fence: { incarnation: 'project', epoch: 'epoch' } });
    panel();
    const input = screen.getByLabelText(COPY.files);
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent).toBe(COPY.fileMeaning);
    fireEvent.change(input, { target: { files: [new File(['source'], 'source.png', { type: 'image/png' })] } });
    await waitFor(() => expect(mocks.census).toHaveBeenCalledOnce());
    expect(mocks.ticket).not.toHaveBeenCalled();
    expect(mocks.controller.start).not.toHaveBeenCalled();
  });
  it('refuses hidden parked source intake and worker admission', async () => {
    render(<CollectionTask inactive initialGoal="Warm these photos" initialStatus={status as never} initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText(COPY.files), { target: { files: [new File(['source'], 'source.png')] } });
    fireEvent.click(screen.getByRole('button', { name: COPY.checkWorker }));
    expect(mocks.census).not.toHaveBeenCalled(); expect(mocks.status).not.toHaveBeenCalled(); expect(mocks.ticket).not.toHaveBeenCalled();
  });

  it('prepares a sample only after explicit submit and releases caller preview bytes after selection Start settles', async () => {
    const sampleStatus = { ...status, collectionSelection: { version: 'general-image-collection-sample-trial-v1', ready: true } };
    mocks.census.mockImplementationOnce(async (_files, options) => {
      const entries = [0, 1].map(ordinal => ({ memberId: `member-${ordinal}`, ordinal, name: `private-${ordinal}.png`, status: 'ready', descriptor: { ...descriptor, memberId: `member-${ordinal}`, ordinal, sourceIdentity: { ...descriptor.sourceIdentity, sourcePixelDigest: String(ordinal + 1).repeat(64) } } }));
      entries.forEach((entry, index) => options.onProgress(entry, index + 1, 2)); return entries;
    });
    panel(sampleStatus);
    await chooseSelectOptionWhenReady(screen.getByRole('combobox', { name: COPY.method }), /Warm/);
    fireEvent.change(screen.getByLabelText(COPY.files), { target: { files: [new File(['first'], 'first.png', { type: 'image/png' }), new File(['second'], 'second.png', { type: 'image/png' })] } });
    await screen.findByText('private-1.png');
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByLabelText(SAMPLE_COPY.option));
    expect(mocks.prepare).not.toHaveBeenCalled(); expect(mocks.controller.start).not.toHaveBeenCalled();
    const png = new Uint8Array([1, 2, 3]); const release = vi.fn(() => png.fill(0));
    mocks.prepare.mockImplementationOnce(async (input: { onSamplePrepared: (asset: { release: () => void }) => void }) => { input.onSamplePrepared({ release }); return { manifest: {}, manifestDigest: 'c'.repeat(64), names: [], selectionSheetPng: png }; });
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalled());
    await waitFor(() => expect(release).toHaveBeenCalled()); expect([...png]).toEqual([0, 0, 0]);
    expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({ sampleTrial: true }));
  });

  it('performs sequential local intake without executing, then submits only through the trial gesture', async () => {
    panel();
    await chooseSelectOptionWhenReady(screen.getByRole('combobox', { name: COPY.method }), /Warm/);
    fireEvent.change(screen.getByLabelText(COPY.files), { target: { files: [new File(['png'], 'private.png', { type: 'image/png' })] } });
    await screen.findByText('private.png');
    expect(mocks.ticket).not.toHaveBeenCalled();
    expect(mocks.lifecycle.mock.invocationCallOrder[0]).toBeLessThan(mocks.census.mock.invocationCallOrder[0]!);
    expect(mocks.controller.start).not.toHaveBeenCalled();
    expect(mocks.status).not.toHaveBeenCalled();
    expect(mocks.actions.chooseDestination).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    expect(mocks.controller.start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
    expect(mocks.ticket.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.census.mock.invocationCallOrder[0]!);
    expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({ criteria: ['Warm these photos'], sharePreviews: true }));
    expect(mocks.actions.chooseDestination).not.toHaveBeenCalled();
  });

  it('explains a project containing only incompatible saved methods', async () => {
    mocks.library.mockResolvedValue({ status: 'ready', methods: [{ ...method, definition: { ...method.definition, artifact: { kind: 'composition' } } }], fence: { incarnation: 'project', epoch: 'epoch' } });
    panel();
    expect(await screen.findByText(COPY.noMethods)).toBeTruthy();
    expect(screen.queryByRole('option', { name: /Warm/ })).toBeNull(); // the list was never opened
    expect(mocks.controller.start).not.toHaveBeenCalled();
  });

  it('refuses stale project lifecycle intake before reading selected files', async () => {
    mocks.lifecycle.mockResolvedValue(null as never);
    panel();
    await chooseSelectOptionWhenReady(screen.getByRole('combobox', { name: COPY.method }), /Warm/);
    fireEvent.change(screen.getByLabelText(COPY.files), { target: { files: [new File(['png'], 'private.png', { type: 'image/png' })] } });
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(mocks.census).not.toHaveBeenCalled();
    expect(mocks.controller.start).not.toHaveBeenCalled();
  });

  it('shows why photo sets are off and sets aside a damaged record only after explicit confirmation', async () => {
    mocks.status.mockResolvedValueOnce({ ...status, collection: undefined, collectionJournalProblem: { kind: 'in-use' } });
    panel({ ...status, collection: undefined, collectionJournalProblem: { kind: 'damaged', canSetAside: true } } as never);
    expect(screen.getByText(COPY.journalProblem.damaged)).toBeTruthy();
    expect(mocks.setAside).not.toHaveBeenCalled();

    // Checking an in-use engine shows the in-use reason without a set-aside button.
    fireEvent.click(screen.getByRole('button', { name: COPY.checkWorker }));
    expect(await screen.findByText(COPY.journalProblem['in-use'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.journalSetAside })).toBeNull();

    // Checking a damaged engine with set-aside allowed requires explicit button + confirmation click.
    mocks.status.mockResolvedValueOnce({ ...status, collection: undefined, collectionJournalProblem: { kind: 'damaged', canSetAside: true } });
    fireEvent.click(screen.getByRole('button', { name: COPY.checkWorker }));
    const openDialog = await screen.findByRole('button', { name: COPY.journalSetAside });
    fireEvent.click(openDialog);
    expect(mocks.setAside).not.toHaveBeenCalled();

    mocks.setAside.mockResolvedValueOnce(true);
    mocks.status.mockResolvedValueOnce(status);
    fireEvent.click(screen.getByRole('button', { name: COPY.journalSetAsideConfirm }));
    await waitFor(() => expect(mocks.setAside).toHaveBeenCalledOnce());
    expect(await screen.findByText(COPY.journalSetAsideDone)).toBeTruthy();
    expect(screen.queryByText(COPY.journalProblem.damaged)).toBeNull();
  });
});
