// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION } from '@/lib/automation/generalImage/methodRegionPreparationTypes';
import { CohortTask } from './CohortTask';
import { COHORT_COPY as COPY } from './cohortCopy';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

const mocks = vi.hoisted(() => {
  class IntakeError extends Error { constructor(readonly reason: string, readonly fileName: string | null) { super('intake'); } }
  const listeners = new Set<() => void>();
  let view: Record<string, unknown> = { phase: 'idle', snapshot: null, error: null };
  const controller = { getSnapshot: vi.fn(() => view), subscribe: vi.fn((listener: () => void) => { listeners.add(listener); return () => listeners.delete(listener); }), start: vi.fn(async () => true), continue: vi.fn(async () => true), stop: vi.fn(async () => {}), markOpened: vi.fn(async () => true) };
  return { IntakeError, controller, setView(next: Record<string, unknown>) { view = next; listeners.forEach(listener => listener()); }, reset() { view = { phase: 'idle', snapshot: null, error: null }; listeners.clear(); },
    subset: vi.fn(), prepareSubset: vi.fn(), status: vi.fn(), methods: vi.fn(), ticket: vi.fn(), list: vi.fn(), read: vi.fn(), quarantine: vi.fn(), readSource: vi.fn(), ready: vi.fn(), current: vi.fn(), preparation: vi.fn(), preparationCurrent: vi.fn(), preflight: vi.fn(), prepare: vi.fn(), open: vi.fn(), revoke: vi.fn(), withLease: vi.fn(), remove: vi.fn() };
});
vi.mock('@/lib/automation/generalImage/client', () => ({ createGeneralImageCohortWorkerClient: () => ({ status: mocks.status }) }));
vi.mock('@/lib/automation/generalImage/methodLibrary', () => ({ listProjectMethods: mocks.methods }));
vi.mock('@/lib/automation/generalImage/cohortStore', () => ({ generalImageCohortStore: { captureProjectTicket: mocks.ticket, list: mocks.list, read: mocks.read, quarantineInflight: mocks.quarantine, readSource: mocks.readSource, readReadyResult: mocks.ready, isReadyResultCurrent: mocks.current, readPreparation: mocks.preparation, isPreparationCurrent: mocks.preparationCurrent, withLease: mocks.withLease, delete: mocks.remove } }));
vi.mock('@/automationRuntime/generalImage/generalImageCohortController', () => ({ createGeneralImageCohortController: () => mocks.controller }));
vi.mock('./cohortAssetIntake', () => ({ CohortIntakeError: mocks.IntakeError, preflightCohortFiles: mocks.preflight }));
vi.mock('./cohortOpenResult', () => ({ createCohortOpenGate: () => ({ open: mocks.open, revoke: mocks.revoke }) }));
vi.mock('./cohortSubsetPrepare', () => ({ readCohortSubsetDraft: mocks.subset, prepareCohortSubsetInput: mocks.prepareSubset }));
vi.mock('./cohortPrepare', () => ({ isCohortMethodEligible: () => true, prepareCohortInput: mocks.prepare }));

const method = { methodId: 'method-1', contentDigest: 'a'.repeat(64), version: 1, definition: { name: 'Recolor', referenceSlots: [], parameters: [], artifact: { kind: 'python' } } };
const status = { runtime: 'ready', providerReady: true, provider: 'provider', modelRouting: { critic: { model: 'critic' }, 'expert-critic': { model: 'expert' } }, imageService: null, cohortCapabilities: { ready: true, version: 'general-image-cohort-v1' } };
const image = new Blob(['png'], { type: 'image/png' });
const set = { fence: { projectId: 'project-1', cohortId: 'cohort-1' }, manifest: { routingPolicy: { plannerProvider: 'openai', plannerAdapterRevision: 'openai-responses-v1' }, goal: 'Make it blue', method, visualRequirements: [], items: [{ itemId: 'item-1', invocation: { parameters: [] } }] }, reservedBudget: { modelMicros: 1000, imageMicros: 0, totalMicros: 1000 }, items: [{ itemId: 'item-1', name: 'First.png', state: 'ready', thumbnail: image, resultThumbnail: image, reason: null }] };
const actions = { openFileByMode: vi.fn(async () => ({ opened: true })) };
beforeEach(() => { vi.clearAllMocks(); mocks.reset(); mocks.status.mockResolvedValue(status); mocks.methods.mockResolvedValue({ status: 'ready', methods: [method], fence: { incarnation: 'incarnation', epoch: 'epoch' } }); mocks.ticket.mockResolvedValue({}); mocks.list.mockResolvedValue([]); mocks.preflight.mockResolvedValue([{ itemId: 'item-1', name: 'First.png', width: 1, height: 1, sourcePixelDigest: 'b'.repeat(64), sourcePng: image, thumbnail: image }]); mocks.prepare.mockResolvedValue({ projectId: 'project-1', manifest: {}, manifestDigest: 'c'.repeat(64), sources: [] }); mocks.ready.mockResolvedValue({ png: image }); mocks.readSource.mockResolvedValue(image); mocks.current.mockResolvedValue(true); mocks.open.mockResolvedValue('opened'); vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:test'), revokeObjectURL: vi.fn() }); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function readySetup() {
  render(<TooltipProvider><CohortTask initialGoal="Make it blue" initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" actions={actions as never} onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByRole('option', { name: /Recolor/ });
  fireEvent.change(screen.getByLabelText(COPY.method), { target: { value: `method-1:${'a'.repeat(64)}` } });
  fireEvent.change(screen.getByLabelText(COPY.files), { target: { files: [new File(['test'], 'First.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByRole('button', { name: COPY.checkWorker }));
  await waitFor(() => expect(mocks.status).toHaveBeenCalled());
}

describe('CohortTask', () => {
  it('waits for explicit representative submission and releases transient sheet bytes afterward', async () => {
    mocks.status.mockResolvedValue({ ...status, cohortSelection: { version: 'general-image-cohort-selection-v1', ready: true }, modelRouting: { ...status.modelRouting, routine: { model: 'routine', maxCostMicrosPerCall: 100 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 1000 } } });
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByLabelText(COPY.representative));
    expect(mocks.prepare).not.toHaveBeenCalled();
    expect(mocks.controller.start).not.toHaveBeenCalled();
    expect(screen.getByText(COPY.representativeMeaning)).toBeTruthy();
    const png = new Uint8Array([1, 2, 3]);
    mocks.prepare.mockImplementationOnce(async (input: { onSelectionSheetPrepared: (png: Uint8Array) => void }) => {
      input.onSelectionSheetPrepared(png);
      return { projectId: 'project-1', manifest: {}, manifestDigest: 'c'.repeat(64), sources: [], selectionSheetPng: png };
    });
    fireEvent.click(screen.getByRole('button', { name: COPY.representativeTest }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalled());
    expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({ representative: true, visualSharing: true }));
    await waitFor(() => expect([...png]).toEqual([0, 0, 0]));
  });

  const regionalSet = { ...set, manifest: { ...set.manifest, method: { ...method, definition: { ...method.definition, schema: 'general-image-method-v3' } } } };
  const preparation = { itemId: 'item-1', expectedRevision: undefined, overlayThumbnail: image, overlayPngDigest: 'e'.repeat(64), preparation: { proofRevision: GENERAL_IMAGE_METHOD_REGION_PREPARATION_PROOF_REVISION, logicalOperations: 1, supportOrigin: 'computed', originPreparationId: 'prepared-1', supportKey: '5'.repeat(64), methodContentDigest: 'a'.repeat(64), originalInvocationDigest: 'b'.repeat(64), resolvedInvocationDigest: 'c'.repeat(64), sourceDigest: 'd'.repeat(64), sourceSha256: 'f'.repeat(64), protectionDigest: null, effectiveMaskSha256: '1'.repeat(64), completedOperations: 1, model: { modelId: 'sam', checkpointSha256: '2'.repeat(64), executionRevision: 'fixed' } } };
  it('blocks V3 continuation when support cannot be inspected without inventing an overlay', async () => {
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalled());
    mocks.preparation.mockResolvedValue(null);
    await act(async () => { mocks.setView({ phase: 'held', snapshot: regionalSet, error: null }); });
    expect(await screen.findByText(COPY.canarySupportUnavailable)).toBeTruthy();
    expect((screen.getByRole('button', { name: COPY.continue }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole('img', { name: COPY.support })).toBeNull();
    expect(mocks.controller.continue).not.toHaveBeenCalled();
  });

  it('shows checked support and refuses continuation if its fresh identity differs', async () => {
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalled());
    mocks.preparation.mockResolvedValue(preparation);
    mocks.preparationCurrent.mockResolvedValue(true);
    await act(async () => { mocks.setView({ phase: 'held', snapshot: regionalSet, error: null }); });
    expect(await screen.findByRole('img', { name: COPY.support })).toBeTruthy();
    expect(mocks.controller.continue).not.toHaveBeenCalled();
    mocks.preparation.mockResolvedValue({ ...preparation, overlayPngDigest: '9'.repeat(64) });
    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    expect(await screen.findByText(COPY.canarySupportUnavailable)).toBeTruthy();
    expect(mocks.controller.continue).not.toHaveBeenCalled();
  });

  it('passes a fresh checked preparation only after the explicit regional canary checkpoint', async () => {
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalled());
    mocks.preparation.mockResolvedValue(preparation);
    mocks.preparationCurrent.mockResolvedValue(true);
    await act(async () => { mocks.setView({ phase: 'held', snapshot: regionalSet, error: null }); });
    expect(await screen.findByRole('img', { name: COPY.support })).toBeTruthy();
    expect(mocks.controller.continue).not.toHaveBeenCalled();
    const fresh = { ...preparation };
    mocks.preparation.mockResolvedValue(fresh);
    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    await waitFor(() => expect(mocks.controller.continue).toHaveBeenCalledWith(fresh));
  });

  it('reuses an already checked worker and retains the typed goal without another check', async () => {
    render(<CohortTask initialGoal="Warm the truck" initialStatus={status as never} initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" actions={actions as never} onClose={vi.fn()} />);
    expect((screen.getByLabelText(COPY.goal) as HTMLTextAreaElement).value).toBe('Warm the truck');
    expect(mocks.status).not.toHaveBeenCalled();
    expect(screen.getByText(COPY.recipients('provider', 'critic', 'expert', null))).toBeTruthy();
  });

  it('requires explicit visual sharing before preparing or dispatching a set', async () => {
    await readySetup();
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    expect(screen.getByRole('alert').textContent).toBe(COPY.consentNeeded);
    expect(mocks.preflight).not.toHaveBeenCalled();
    expect(mocks.controller.start).not.toHaveBeenCalled();
  });

  it('stops before image preprocessing when the project ticket is stale', async () => {
    await readySetup(); mocks.ticket.mockResolvedValueOnce(null);
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.projectMethodsUnavailable);
    expect(mocks.preflight).not.toHaveBeenCalled();
    expect(mocks.controller.start).not.toHaveBeenCalled();
  });

  it('explains the two-set limit before preprocessing', async () => {
    await readySetup(); mocks.list.mockResolvedValueOnce([set, { ...set, fence: { ...set.fence, cohortId: 'cohort-2' } }]);
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.setLimit);
    expect(mocks.preflight).not.toHaveBeenCalled();
  });

  it('explains the failing photo and reason without dispatching', async () => {
    await readySetup(); mocks.preflight.mockRejectedValueOnce(new mocks.IntakeError('duplicate', 'First.png'));
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.intakeError('duplicate', 'First.png'));
    expect(mocks.controller.start).not.toHaveBeenCalled();
  });

  it('does not start when the selected project method disappears before admission', async () => {
    await readySetup();
    mocks.methods.mockResolvedValueOnce({ status: 'ready', methods: [] });
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    expect((await screen.findByRole('alert')).textContent).toBe(COPY.projectMethodsUnavailable);
    expect(mocks.controller.start).not.toHaveBeenCalled();
  });

  it('keeps Continue unavailable when the canary result cannot be read', async () => {
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
    mocks.ready.mockResolvedValue(null);
    await act(async () => { mocks.setView({ phase: 'held', snapshot: set, error: null }); });
    await waitFor(() => expect(mocks.ready).toHaveBeenCalled());
    expect((screen.getByRole('button', { name: COPY.continue }) as HTMLButtonElement).disabled).toBe(true);
    expect(mocks.controller.continue).not.toHaveBeenCalled();
  });

  it('holds after the first accepted photo and only continues after the comparison is available', async () => {
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
    expect(mocks.prepare).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'project-1', projectTicket: expect.any(Object), visualSharing: true, imageSharing: false }));
    expect(mocks.ticket).toHaveBeenCalledWith('project-1', { incarnation: 'incarnation', epoch: 'epoch' });
    expect(mocks.ticket.mock.invocationCallOrder[0]).toBeLessThan(mocks.preflight.mock.invocationCallOrder[0]);
    await act(async () => { mocks.setView({ phase: 'held', snapshot: set, error: null }); });
    expect(await screen.findByRole('img', { name: COPY.original })).toBeTruthy();
    expect(screen.getByRole('img', { name: COPY.result })).toBeTruthy();
    expect(mocks.controller.continue).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.continue }));
    await waitFor(() => expect(mocks.controller.continue).toHaveBeenCalledTimes(1));
  });

  it('recovers interrupted work only while holding the set lease', async () => {
    const interrupted = { ...set, items: [{ ...set.items[0], state: 'working' }] };
    const recovered = { ...set, items: [{ ...set.items[0], state: 'unresolved' }] };
    mocks.list.mockResolvedValue([interrupted]);
    mocks.quarantine.mockResolvedValue(recovered);
    mocks.withLease.mockImplementation(async (_id, callback: (lease: object) => Promise<unknown>) => callback({}));
    render(<CohortTask initialGoal="Make it blue" initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" actions={actions as never} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.previousSet('Make it blue') }));
    expect(await screen.findByText(COPY.states.unresolved)).toBeTruthy();
    expect(mocks.quarantine).toHaveBeenCalledWith('project-1', 'cohort-1', expect.any(Object));
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it.each(['stopped', 'owner-released', '<img src=x onerror=alert(1)>'])('shows settled item details and a fresh-start explanation for %s', async reason => {
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
    const failed = { ...set, manifest: { ...set.manifest, items: [...set.manifest.items, { ...set.manifest.items[0], itemId: 'item-2' }] }, items: [{ ...set.items[0], state: 'needs-repair', reason }, { ...set.items[0], itemId: 'item-2', name: 'Second.png', state: 'unresolved', reason: null }] };
    await act(async () => { mocks.setView({ phase: 'running', snapshot: failed, error: null }); });
    expect(screen.queryByText(COPY.freshStart)).toBeNull();
    await act(async () => { mocks.setView({ phase: 'complete', snapshot: failed, error: null }); });
    expect(screen.getByText(`${COPY.details}: ${COPY.itemReason(reason)}`)).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.repair('First.png') })).toBeTruthy();
    expect(screen.getByRole('button', { name: COPY.repair('Second.png') })).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.open('First.png') })).toBeNull();
    expect(mocks.controller.start).toHaveBeenCalledTimes(1);
    expect(mocks.controller.continue).not.toHaveBeenCalled();
  });

  it('opens a settled original once and hands off the exact returned draft', async () => {
    const failed = { ...set, items: [{ ...set.items[0], state: 'needs-repair', revision: 4 }] };
    mocks.list.mockResolvedValue([failed]); mocks.withLease.mockImplementation(async (_id, callback: (lease: object) => Promise<unknown>) => callback({})); mocks.quarantine.mockResolvedValue(failed);
    let finish!: (value: unknown) => void;
    const openRepair = vi.fn(() => new Promise(resolve => { finish = resolve; })); const handoff = vi.fn();
    render(<CohortTask initialGoal="Make it blue" initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" actions={{ ...actions, openGeneralImageRepairSource: openRepair } as never} onClose={vi.fn()} onRepair={handoff} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.previousSet('Make it blue') }));
    const button = await screen.findByRole('button', { name: COPY.repair('First.png') });
    fireEvent.click(button); fireEvent.click(button);
    expect(openRepair).toHaveBeenCalledTimes(1);
    expect((screen.getByRole('button', { name: COPY.newSet }) as HTMLButtonElement).disabled).toBe(true);
    expect(openRepair).toHaveBeenCalledWith({ fence: failed.fence, itemId: 'item-1', expectedRevision: 4 }, expect.any(AbortSignal));
    const draft = { status: 'ready', capture: {}, context: {}, owner: {}, isCurrent: () => true };
    await act(async () => { finish(draft); });
    expect(handoff).toHaveBeenCalledWith(draft, 'pair');
  });

  it('reports an opened document when capture fails without handing off', async () => {
    const failed = { ...set, items: [{ ...set.items[0], state: 'unresolved', revision: 2 }] };
    mocks.list.mockResolvedValue([failed]); mocks.withLease.mockImplementation(async (_id, callback: (lease: object) => Promise<unknown>) => callback({})); mocks.quarantine.mockResolvedValue(failed);
    const handoff = vi.fn();
    render(<CohortTask initialGoal="Make it blue" initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" actions={{ ...actions, openGeneralImageRepairSource: vi.fn(async () => ({ status: 'opened-without-capture', owner: {}, reason: 'capture failed' })) } as never} onClose={vi.fn()} onRepair={handoff} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.previousSet('Make it blue') }));
    fireEvent.click(await screen.findByRole('button', { name: COPY.repair('First.png') }));
    expect(await screen.findByText(COPY.repairOpenedWithoutCapture)).toBeTruthy();
    expect(handoff).not.toHaveBeenCalled();
  });

  it('turns selected historical originals into fresh intake without carrying authority', async () => {
    const history = { ...set, manifest: { ...set.manifest, routingPolicy: {} } };
    mocks.list.mockResolvedValue([history]);
    mocks.withLease.mockImplementation(async (_id, callback: (lease: object) => Promise<unknown>) => callback({})); mocks.quarantine.mockResolvedValue(history);
    const draft = { sourceMethodDigest: method.contentDigest, goal: 'Make it blue', sources: [{ itemId: 'fresh-1', name: 'First.png', sourcePng: image }], values: [{}], checkedOriginals: {} };
    mocks.subset.mockResolvedValue(draft);
    render(<CohortTask initialGoal="Make it blue" initialStatus={status as never} initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" actions={actions as never} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.previousSet('Make it blue') }));
    expect(await screen.findByText(COPY.historicalPolicy)).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.continue })).toBeNull();
    fireEvent.click(await screen.findByLabelText(COPY.selectOriginal('First.png')));
    fireEvent.click(screen.getByRole('button', { name: COPY.createSelected }));
    await screen.findByText(COPY.subsetDraft);
    expect(mocks.subset).toHaveBeenCalledWith({ snapshot: history, selectedItemIds: ['item-1'] });
    expect((screen.getByLabelText(COPY.method) as HTMLSelectElement).value).toBe('');
    expect((screen.getByLabelText(COPY.visualSharing) as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByText(COPY.recipients('provider', 'critic', 'expert', null))).toBeNull();
    expect(mocks.controller.start).not.toHaveBeenCalled();
    expect(mocks.controller.continue).not.toHaveBeenCalled();
    expect(mocks.remove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    expect(screen.getByRole('alert').textContent).toBe(COPY.workerMissing);
  });

  it('restores settings only for exact method content and resets shared names for another method', async () => {
    const sourceMethod = { ...method, definition: { ...method.definition, parameters: [{ name: 'strength', type: 'number', default: 1, min: 0, max: 20 }] } };
    const otherMethod = { ...sourceMethod, methodId: 'method-2', contentDigest: 'd'.repeat(64), definition: { ...sourceMethod.definition, name: 'Different treatment', parameters: [{ name: 'strength', type: 'number', default: 80, min: 50, max: 100 }] } };
    mocks.methods.mockResolvedValue({ status: 'ready', methods: [sourceMethod, otherMethod] });
    mocks.list.mockResolvedValue([set]);
    mocks.withLease.mockImplementation(async (_id, callback: (lease: object) => Promise<unknown>) => callback({})); mocks.quarantine.mockResolvedValue(set);
    mocks.subset.mockResolvedValue({ sourceMethodDigest: sourceMethod.contentDigest, goal: 'Make it blue', sources: [{ itemId: 'fresh-1', name: 'First.png', sourcePng: image }], values: [{ strength: 10 }], checkedOriginals: {} });
    render(<CohortTask initialGoal="Make it blue" initialStatus={status as never} initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" actions={actions as never} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.previousSet('Make it blue') }));
    fireEvent.click(await screen.findByLabelText(COPY.selectOriginal('First.png')));
    fireEvent.click(screen.getByRole('button', { name: COPY.createSelected }));
    await screen.findByText(COPY.subsetDraft);
    fireEvent.change(screen.getByLabelText(COPY.method), { target: { value: `${sourceMethod.methodId}:${sourceMethod.contentDigest}` } });
    expect((screen.getByLabelText('strength') as HTMLInputElement).value).toBe('10');
    fireEvent.change(screen.getByLabelText(COPY.method), { target: { value: `${otherMethod.methodId}:${otherMethod.contentDigest}` } });
    expect((screen.getByLabelText('strength') as HTMLInputElement).value).toBe('80');
    expect(screen.getByText(COPY.subsetSettingsReset)).toBeTruthy();
    fireEvent.change(screen.getByLabelText(COPY.method), { target: { value: `${sourceMethod.methodId}:${sourceMethod.contentDigest}` } });
    expect((screen.getByLabelText('strength') as HTMLInputElement).value).toBe('10');
    expect(mocks.controller.start).not.toHaveBeenCalled();
    expect(mocks.controller.continue).not.toHaveBeenCalled();
  });

  it('keeps another live owner’s set read-only without quarantining it', async () => {
    const live = { ...set, items: [{ ...set.items[0], state: 'working' }] };
    mocks.list.mockResolvedValue([live]); mocks.read.mockResolvedValue(live); mocks.withLease.mockResolvedValue(null);
    render(<CohortTask initialGoal="Make it blue" initialProjectId="project-1" projects={[{ id: 'project-1', name: 'Campaign' }]} pairingAddress="pair" actions={actions as never} onClose={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.previousSet('Make it blue') }));
    expect(await screen.findByText(COPY.activeElsewhere)).toBeTruthy();
    expect(screen.getByText(COPY.states.working)).toBeTruthy();
    expect(mocks.quarantine).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: COPY.deleteSet })).toBeNull();
  });

  it('shows labelled previews and permits full-size inspection before Continue', async () => {
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
    await act(async () => { mocks.setView({ phase: 'held', snapshot: set, error: null }); });
    await screen.findByRole('img', { name: COPY.original });
    expect(screen.getByText(COPY.original)).toBeTruthy();
    expect(screen.getByText(COPY.result)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.enlargeResult }));
    const dialog = screen.getByRole('dialog', { name: COPY.enlargeResult });
    expect(within(dialog).getByRole('img', { name: COPY.result })).toBeTruthy();
    expect(within(dialog).getByText(COPY.nativeSize)).toBeTruthy();
    expect(mocks.controller.continue).not.toHaveBeenCalled();
  });

  it('keeps ready results openable after Stop using a fresh open gesture', async () => {
    await readySetup();
    fireEvent.click(screen.getByLabelText(COPY.visualSharing));
    fireEvent.click(screen.getByRole('button', { name: COPY.test }));
    await waitFor(() => expect(mocks.controller.start).toHaveBeenCalledTimes(1));
    await act(async () => { mocks.setView({ phase: 'running', snapshot: set, error: null }); });
    const stop = screen.getByRole('button', { name: COPY.stop });
    expect(stop.closest('header')).not.toBeNull();
    fireEvent.click(stop);
    await waitFor(() => expect(mocks.controller.stop).toHaveBeenCalledTimes(1));
    expect(mocks.revoke).toHaveBeenCalled();
    await act(async () => { mocks.setView({ phase: 'stopped', snapshot: set, error: null }); });
    fireEvent.click(screen.getByRole('button', { name: COPY.open('First.png') }));
    await waitFor(() => expect(mocks.open).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(COPY.opened)).toBeTruthy();
  });
});
