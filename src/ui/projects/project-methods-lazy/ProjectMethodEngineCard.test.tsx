// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { PROJECT_METHOD_AUTHORING, type ProjectMethodAuthoringRequest } from '@/lib/automation/generalImage/methodAuthoringProtocol';
import { GeneralImageWorkerHttpError } from '@/lib/automation/generalImage/errors';
import { ProjectMethodEngineCard, useProjectMethodAuthoringConnection, type ProjectMethodEngineCardProps } from './ProjectMethodEngineCard';
import { ProjectMethodRecoveredReceipt } from './ProjectMethodRecoveredReceipt';
import { ProjectMethodsDialog } from './ProjectMethodsDialog';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import type { ProjectMethodPreview } from './projectMethodAuthoringPreviews';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const mocks = vi.hoisted(() => ({ author: vi.fn(), ready: vi.fn(), prepare: vi.fn(), receipt: vi.fn(), discover: vi.fn(), connect: vi.fn(), readSaved: vi.fn() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => connection,
  subscribe: (listener: () => void) => { connectionListeners.add(listener); return () => connectionListeners.delete(listener); },
  discover: mocks.discover, connect: mocks.connect,
} }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageSessionSetup', () => ({ generalImageSessionSetup: { get: () => ({ pairingAddress: 'loopback-address' }), getOffer: () => null } }));
vi.mock('@/lib/automation/generalImage/client', () => ({ createProjectMethodAuthoringClient: () => ({ author: mocks.author, ready: mocks.ready, receipt: mocks.receipt }) }));
vi.mock('./projectMethodAuthoringPreviews', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodAuthoringPreviews')>(), prepareProjectMethodPreviews: mocks.prepare,
}));
vi.mock('./projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('./projectMethodFlow')>(), readSavedProjectMethods: mocks.readSaved,
}));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({}) }));

const ids = ['a', 'b', 'c'];
const project = { id: 'catalogue', documents: [...ids, 'not-selected'].map(id => ({ id, title: `Photo ${id}`, width: 2, height: 2,
  source: { kind: 'snapshot', tileDocumentId: id } })) } as LibraryProject;
const previews: ProjectMethodPreview[] = ids.map((refId, index) => ({ refId, title: `Photo ${refId}`, byteDigest: refId,
  copy: { id: `sample-${index + 1}`, role: 'sample', width: 2, height: 2, dataUrl: `data:image/jpeg;base64,AAA${index}` } }));
let connection = { phase: 'connected', worker: { workerId: 'fixture' } };
const connectionListeners = new Set<() => void>();
const request = 'Centre each product';

function EngineCard(props: Omit<ProjectMethodEngineCardProps, 'engine'>) {
  const engine = useProjectMethodAuthoringConnection();
  return <ProjectMethodEngineCard {...props} engine={engine} />;
}

beforeEach(() => {
  connection = { phase: 'connected', worker: { workerId: 'fixture' } };
  mocks.ready.mockResolvedValue(true);
  mocks.readSaved.mockResolvedValue({ methods: [] });
  mocks.prepare.mockResolvedValue(previews);
  mocks.author.mockImplementation(async (_input: ProjectMethodAuthoringRequest, _signal: AbortSignal, onCall: (call: number) => void) => {
    onCall(1);
    return { status: 'authored', spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } };
  });
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.resetAllMocks(); });

it('sends nothing on opening or reviewing and sends exactly the displayed copies once on confirmation', async () => {
  const onAuthored = vi.fn();
  render(<EngineCard onAuthored={onAuthored} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  const review = await screen.findByRole('button', { name: COPY.engineReviewShare });
  expect(mocks.author).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: COPY.engineConfirm })).toHaveProperty('disabled', true);
  fireEvent.click(review);
  const shown = await screen.findAllByRole('img');
  expect(shown.map(img => img.getAttribute('src'))).toEqual(previews.map(preview => preview.copy.dataUrl));
  expect(mocks.author).not.toHaveBeenCalled();
  const confirm = screen.getByRole('button', { name: COPY.engineConfirm });
  fireEvent.click(confirm);
  fireEvent.click(confirm);
  await waitFor(() => expect(onAuthored).toHaveBeenCalledOnce());
  expect(mocks.author).toHaveBeenCalledOnce();
  expect(mocks.author.mock.calls[0]?.[0]).toEqual({ version: PROJECT_METHOD_AUTHORING.version, runId: expect.any(String), request,
    samples: previews.map(preview => preview.copy), recipient: 'openai', confirmed: true, capMicros: 2_000_000 });
  expect(onAuthored).toHaveBeenCalledWith(expect.objectContaining({ status: 'authored' }), previews);
  expect(screen.getByText(COPY.engineSpend({ calls: 1, actualMicros: 1234, unsettledMicros: 0 }))).toBeTruthy();
});

it('explains a disconnected engine and keeps the confirmation disabled', () => {
  connection = { phase: 'absent', worker: { workerId: 'fixture' } };
  render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  expect(screen.getByText(COPY.engineNotConnected)).toBeTruthy();
  // No engine, so no cost sheet and nothing that could confirm a send: one line and the way to connect.
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
  expect(screen.queryByText(COPY.engineCap)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.engineCheck }));
  expect(mocks.connect).toHaveBeenCalledTimes(1);
  expect(mocks.author).not.toHaveBeenCalled();
});

it('offers local settings while a paired engine lacks method authoring', async () => {
  mocks.ready.mockResolvedValueOnce(false);
  render(<EngineCard onAuthored={vi.fn()} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  await waitFor(() => expect(mocks.ready).toHaveBeenCalledOnce());
  expect(screen.getByText(COPY.engineUnavailable)).toBeTruthy();
  expect(screen.queryByText(COPY.engineCap)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.engineConfirm })).toBeNull();
});

async function confirmRun(onAuthored = vi.fn()) {
  render(<EngineCard onAuthored={onAuthored} onBusy={vi.fn()} project={project} readSource={vi.fn()} request={request} samples={ids} />);
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineReviewShare }));
  await screen.findAllByRole('img');
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConfirm }));
}

async function openRequest() {
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.continue }));
}

it('leads with on-device settings and lets the person try without a name when the engine is unavailable', async () => {
  connection = { ...connection, phase: 'absent' };
  await openRequest();
  expect(screen.getByRole('heading', { name: COPY.requestTitle })).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: COPY.requestLabel })).toBeNull();
  expect(screen.queryByRole('textbox', { name: COPY.nameLabel })).toBeNull();
  const trySamples = screen.getByRole('button', { name: COPY.tryOnSamples });
  expect(trySamples.compareDocumentPosition(screen.getByText(COPY.engineTitle)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText(COPY.handSummary('white', 7.5, 'keep', false))).toBeTruthy();
  expect(trySamples).toHaveProperty('disabled', false);
  fireEvent.change(screen.getByRole('slider', { name: COPY.margin }), { target: { value: '11.5' } });
  fireEvent.click(screen.getByRole('radio', { name: COPY.lightGrey }));
  fireEvent.click(screen.getByRole('radio', { name: COPY.removeShadow }));
  fireEvent.click(screen.getByRole('checkbox', { name: COPY.anchorClipped }));
  expect(screen.getByText(COPY.handSummary('grey', 11.5, 'remove', true))).toBeTruthy();
  expect(mocks.author).not.toHaveBeenCalled();
});

it('keeps the description through a lost connection and sends it only after preview review and confirmation', async () => {
  mocks.author.mockResolvedValueOnce({ status: 'provider-failed', spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } });
  await openRequest();
  const description = await screen.findByRole('textbox', { name: COPY.requestLabel });
  fireEvent.change(description, { target: { value: request } });
  expect(screen.getByText(COPY.handTitle).parentElement?.tagName).toBe('DETAILS');
  expect(screen.getByText(COPY.handTitle).parentElement).toHaveProperty('open', false);

  act(() => {
    connection = { ...connection, phase: 'interrupted' };
    connectionListeners.forEach(listener => listener());
  });
  expect(screen.queryByRole('textbox', { name: COPY.requestLabel })).toBeNull();
  expect(screen.queryByText(COPY.engineCap)).toBeNull();
  const localTry = screen.getByRole('button', { name: COPY.tryOnSamples });
  expect(localTry).toHaveProperty('disabled', false);

  act(() => {
    connection = { ...connection, phase: 'connected' };
    connectionListeners.forEach(listener => listener());
  });
  expect(await screen.findByRole('textbox', { name: COPY.requestLabel })).toHaveProperty('value', request);
  expect(screen.getByText(COPY.engineSends(ids.length, PROJECT_METHOD_AUTHORING.previewEdge))).toBeTruthy();
  expect(screen.getByText(`${COPY.engineRecipient} ${COPY.engineRest}`)).toBeTruthy();
  expect(screen.getByText(COPY.engineCap)).toBeTruthy();
  expect(screen.getByText(COPY.engineCapHelp)).toBeTruthy();
  const confirm = screen.getByRole('button', { name: COPY.engineConfirm });
  expect(confirm).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('button', { name: COPY.engineReviewShare }));
  expect((await screen.findAllByRole('img')).map(img => img.getAttribute('src'))).toEqual(previews.map(preview => preview.copy.dataUrl));
  fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: '  ' } });
  expect(confirm).toHaveProperty('disabled', true);
  expect(mocks.author).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: COPY.requestLabel }), { target: { value: request } });
  expect(confirm).toHaveProperty('disabled', false);
  fireEvent.click(confirm);
  await screen.findByText(COPY.engineRefusal['provider-failed']);
  expect(mocks.author).toHaveBeenCalledOnce();
  expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ request, recipient: 'openai', capMicros: 2_000_000, confirmed: true, samples: previews.map(preview => preview.copy) });
});

it('reports the charge at risk and recovers the receipt when a sent call loses its connection', async () => {
  const spend = { calls: 1, actualMicros: 0, unsettledMicros: 500_000 };
  mocks.author.mockImplementationOnce(async (_input, _signal, onCall) => {
    onCall(1);
    throw new Error('disconnected');
  });
  mocks.receipt.mockResolvedValueOnce({ active: false, spend });
  await confirmRun();
  await waitFor(() => expect(mocks.receipt).toHaveBeenCalledWith(mocks.author.mock.calls[0]?.[0].runId, expect.any(AbortSignal)));
  expect(await screen.findByText(COPY.engineInterruptedCharge(1, 500_000))).toBeTruthy();
  expect(screen.getByText(/\$0\.50 \(usage not confirmed\)/)).toBeTruthy();
});

it('keeps the paid receipt and gives a matching method its own message without reconnecting', async () => {
  const current = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Current method', request });
  mocks.readSaved.mockResolvedValueOnce({ methods: [{ methodId: current.methodId, name: current.definition.name,
    versions: [{ version: current, proof: { trials: ids.map(id => ({ sample: { id } })) } }] }] });
  mocks.author.mockResolvedValueOnce({ status: 'authored', method: current.definition, model: 'test-model',
    spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } });
  render(<TooltipProvider><ProjectMethodsDialog actions={null} onClose={vi.fn()} project={project} selectedIds={ids} /></TooltipProvider>);
  fireEvent.click(await screen.findByRole('button', { name: COPY.rename }));
  fireEvent.change(screen.getByRole('textbox', { name: COPY.renameTo }), { target: { value: 'Changed name' } });
  fireEvent.click(screen.getByRole('button', { name: COPY.renameContinue }));
  await reviewAndConfirm();
  expect(await screen.findByText(COPY.engineMatchesCurrent)).toBeTruthy();
  expect(screen.getByText(COPY.engineSpend({ calls: 1, actualMicros: 1234, unsettledMicros: 0 }))).toBeTruthy();
  expect(mocks.discover).toHaveBeenCalledOnce();
});

async function reviewAndConfirm() {
  fireEvent.click(await screen.findByRole('button', { name: COPY.engineReviewShare }));
  await screen.findAllByRole('img');
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConfirm }));
}

it('starts engine samples without a name and suggests the opening words at Save', async () => {
  const authored = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Engine suggestion', request });
  mocks.author.mockResolvedValueOnce({ status: 'authored', method: authored.definition, model: 'test-model',
    spend: { calls: 1, actualMicros: 1234, unsettledMicros: 0 } });
  await openRequest();
  const description = 'Bright white background with the shadow still visible';
  fireEvent.change(await screen.findByRole('textbox', { name: COPY.requestLabel }), { target: { value: description } });
  expect(screen.queryByRole('textbox', { name: COPY.nameLabel })).toBeNull();
  await reviewAndConfirm();
  expect(await screen.findByRole('textbox', { name: COPY.nameLabel })).toHaveProperty('value', 'Bright white background with the shadow still');
  expect(mocks.author.mock.calls[0]?.[0]).toMatchObject({ request: description, recipient: 'openai', capMicros: 2_000_000, confirmed: true });
});

it('blocks Escape and the close button while writing and recovers the last receipt after reopening', async () => {
  let settle!: (result: unknown) => void;
  mocks.author.mockImplementationOnce(async (_input, _signal, onCall) => {
    onCall(1);
    return new Promise(resolve => { settle = resolve; });
  });
  const onClose = vi.fn();
  const dialog = <TooltipProvider><ProjectMethodsDialog actions={null} onClose={onClose} project={project} selectedIds={ids} /></TooltipProvider>;
  const first = render(dialog);
  fireEvent.click(await screen.findByRole('button', { name: COPY.continue }));
  await reviewAndConfirm();
  await screen.findByText(COPY.engineWriting(1));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: /close/i })).toBeNull();
  const spend = { calls: 1, actualMicros: 4321, unsettledMicros: 0 };
  settle({ status: 'provider-failed', spend });
  await screen.findByText(COPY.engineSpend(spend));
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
  first.unmount();
  mocks.receipt.mockResolvedValueOnce({ active: false, spend });
  render(dialog);
  await waitFor(() => expect(mocks.receipt).toHaveBeenCalledWith(mocks.author.mock.calls[0]?.[0].runId, expect.any(AbortSignal)));
  expect(await screen.findByText(COPY.engineLastRun)).toBeTruthy();
  expect(screen.getByText(COPY.engineSpend(spend))).toBeTruthy();
  expect(mocks.author).toHaveBeenCalledOnce();
});

it('offers reconnection from the recovered receipt and retains the possible charge while disconnected', () => {
  connection = { phase: 'found', worker: { workerId: 'replacement' } };
  render(<ProjectMethodRecoveredReceipt run={{ runId: crypto.randomUUID(), calls: 1, spend: null }} />);
  expect(screen.getByText(COPY.engineInterruptedCharge(1, 500_000))).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.engineConnect }));
  expect(mocks.connect).toHaveBeenCalledOnce();
  expect(mocks.author).not.toHaveBeenCalled();
});

it('keeps a run active during a busy lookup and automatically recovers the finished receipt', async () => {
  const spend = { calls: 2, actualMicros: 12_345, unsettledMicros: 0 };
  mocks.receipt.mockResolvedValueOnce({ active: true, spend })
    .mockRejectedValueOnce(new GeneralImageWorkerHttpError(429, 'busy'))
    .mockResolvedValueOnce({ active: false, spend });
  render(<ProjectMethodRecoveredReceipt run={{ runId: crypto.randomUUID(), calls: 2, spend: null }} />);
  expect(await screen.findByText(COPY.engineWriting(2))).toBeTruthy();
  await waitFor(() => expect(mocks.receipt).toHaveBeenCalledTimes(2));
  expect(screen.getByText(COPY.engineWriting(2))).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.engineReceiptRetry })).toBeNull();
  expect(await screen.findByText(COPY.engineSpend(spend))).toBeTruthy();
  expect(mocks.receipt).toHaveBeenCalledTimes(3);
});

it('explains that no model calls were sent when the engine confirms a missing receipt and no calls were tracked', async () => {
  mocks.receipt.mockResolvedValueOnce(null);
  render(<ProjectMethodRecoveredReceipt run={{ runId: crypto.randomUUID(), calls: 0, spend: null }} />);
  expect(await screen.findByText(COPY.engineNothingSent)).toBeTruthy();
  expect(screen.queryByText(COPY.engineInterrupted)).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.engineReceiptRetry })).toBeNull();
});

it('retains the sent-call charge when a receipt is missing but calls were tracked', async () => {
  mocks.receipt.mockResolvedValueOnce(null);
  render(<ProjectMethodRecoveredReceipt run={{ runId: crypto.randomUUID(), calls: 2, spend: null }} />);
  expect(await screen.findByRole('button', { name: COPY.engineReceiptRetry })).toBeTruthy();
  expect(screen.getByText(COPY.engineInterruptedCharge(2, 1_000_000))).toBeTruthy();
  expect(screen.queryByText(COPY.engineNothingSent)).toBeNull();
});
